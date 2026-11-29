// @vitest-environment node
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeRawReplPort } from './helpers/fakeRawReplPort';
import { loadNodeMicroPython, type NodeMp } from './helpers/micropythonNode';

// 以 MicroPython WASM 模擬實機 Raw REPL，驗證傳輸流程（raw-paste、暫存檔改名、驗證、雜湊跳過、開機日誌）

const callOrder: string[] = [];
let vfsFiles: Array<{ name: string; content: string | Uint8Array }> = [];

vi.mock('../src/services/binPackager', () => ({
  getVfsSourceFiles: () => vfsFiles,
}));
vi.mock('../src/services/bitmapCompiler', () => ({
  compileBitmapsForApp: async () => {
    callOrder.push('compile');
    return {};
  },
}));
const requestPortMock = vi.fn();
vi.mock('../src/services/serialTransport', () => ({
  requestCrossPlatformSerialPort: (...args: unknown[]) => {
    callOrder.push('requestPort');
    return requestPortMock(...args);
  },
}));

const { syncViaRawRepl, RawReplSession, extractDeviceTraceback } = await import('../src/services/mpremoteWeb');

let mp: NodeMp;
let out: string[];

beforeAll(async () => {
  ({ mp, out } = await loadNodeMicroPython());
});

beforeEach(() => {
  callOrder.length = 0;
  requestPortMock.mockReset();
  mp.runPython(
    `import os\nfor _n in os.listdir('/'):\n    if _n.endswith('.py') or _n.endswith('.tmp') or _n.endswith('.raw'):\n        os.remove('/' + _n)`
  );
  const big = new Uint8Array(10_000);
  for (let i = 0; i < big.length; i++) big[i] = (i * 31) & 0xff;
  vfsFiles = [
    { name: 'boot.py', content: '# boot\n' },
    { name: 'main.py', content: 'import passport\n# 中文註解\n' },
    { name: 'snd_1.raw', content: big },
  ];
});

function asPort(p: FakeRawReplPort): SerialPort {
  return p as unknown as SerialPort;
}

describe('syncViaRawRepl（MicroPython WASM 模擬實機）', () => {
  it('raw-paste 傳送、先寫暫存再改名、內容正確且不留下 .tmp', async () => {
    const port = new FakeRawReplPort(mp, out, { supportsRawPaste: true, windowSize: 128 });
    const res = await syncViaRawRepl('x', undefined, undefined, undefined, undefined, {
      port: asPort(port),
      bootLogListenMs: 50,
    });
    expect(res.detectedTraceback).toBeNull();
    expect(port.pasteExecCount).toBeGreaterThan(0);
    expect(port.readFile('/main.py')).toBe('import passport\n# 中文註解\n');
    expect(port.readFile('/boot.py')).toBe('# boot\n');
    expect(port.exists('/main.py.tmp')).toBe(false);
    expect(port.exists('/snd_1.raw.tmp')).toBe(false);
    expect(port.closed).toBe(true);
    expect(requestPortMock).not.toHaveBeenCalled();
  });

  it('裝置不支援 raw-paste 時退回一般 raw 模式', async () => {
    const port = new FakeRawReplPort(mp, out, { supportsRawPaste: false });
    await syncViaRawRepl('x', undefined, undefined, undefined, undefined, { port: asPort(port), bootLogListenMs: 50 });
    expect(port.pasteExecCount).toBe(0);
    expect(port.readFile('/main.py')).toContain('import passport');
  });

  it('已存在且內容相同的檔案以 SHA-256 比對後跳過；main.py 覆蓋舊檔', async () => {
    mp.runPython(`f=open('/boot.py','w'); f.write('# boot\\n'); f.close()\nf=open('/main.py','w'); f.write('old'); f.close()`);
    const port = new FakeRawReplPort(mp, out);
    const res = await syncViaRawRepl('x', undefined, undefined, undefined, undefined, { port: asPort(port), bootLogListenMs: 50 });
    expect(res.skippedFiles).toEqual(['/boot.py']);
    expect(port.readFile('/main.py')).toContain('import passport');
  });

  it('未提供 port 時，requestPort 必須在編譯貼圖之前呼叫（避免使用者手勢過期）', async () => {
    const port = new FakeRawReplPort(mp, out);
    requestPortMock.mockResolvedValue(asPort(port));
    await syncViaRawRepl('x', undefined, undefined, undefined, undefined, { bootLogListenMs: 50 });
    expect(callOrder).toEqual(['requestPort', 'compile']);
  });

  it('開機日誌以總期限監聽：沉默 600ms 後才出現的 Traceback 仍能抓到', async () => {
    const port = new FakeRawReplPort(mp, out, {
      bootLog: [
        { delayMs: 50, text: 'booting...\r\n' },
        { delayMs: 700, text: '===PASSPORT_TRACEBACK_BEGIN===\r\nNameError: foo\r\n===PASSPORT_TRACEBACK_END===\r\n' },
      ],
    });
    const logs: string[] = [];
    const res = await syncViaRawRepl('x', undefined, (t) => logs.push(t), undefined, undefined, {
      port: asPort(port),
      bootLogListenMs: 3000,
    });
    expect(res.detectedTraceback).toContain('NameError: foo');
    expect(logs.join('')).toContain('booting');
  });

  it('裝置執行錯誤時拋錯並清理暫存檔', async () => {
    let n = 0;
    const port = new FakeRawReplPort(mp, out, {
      beforeExec: (code) => {
        if (code.includes('a2b_base64') && code.includes('_f.write') && ++n === 2) return 'OSError: 28';
      },
    });
    await expect(
      syncViaRawRepl('x', undefined, undefined, undefined, undefined, { port: asPort(port), forceAll: true, bootLogListenMs: 50 })
    ).rejects.toThrow(/OSError/);
    expect(port.closed).toBe(true);
    expect(port.exists('/boot.py.tmp')).toBe(false);
  });
});

describe('RawReplSession 細節', () => {
  it('readUntil 逾時後不會留下懸空的 read，之後的資料仍能被正確讀取', async () => {
    const port = new FakeRawReplPort(mp, out);
    const s = new RawReplSession(asPort(port));
    await s.open();
    await expect(s.readUntil('NEVER', 30)).rejects.toThrow(/逾時/);
    await s.enterRawRepl();
    expect(await s.execRaw('print(1+1)')).toContain('2');
    await s.close();
  });

  it('enterRawRepl 第一次沒回應時會重試', async () => {
    const port = new FakeRawReplPort(mp, out);
    const s = new RawReplSession(asPort(port));
    await s.open();
    // 讓第一次 Ctrl-A 被吃掉
    const w = port.writable!;
    let swallowed = false;
    const orig = w.getWriter.bind(w);
    void orig;
    const realOnByte = (port as unknown as { onByte: (b: number) => void }).onByte.bind(port);
    (port as unknown as { onByte: (b: number) => void }).onByte = (b: number) => {
      if (b === 0x01 && !swallowed) {
        swallowed = true;
        return;
      }
      realOnByte(b);
    };
    await s.enterRawRepl();
    expect(swallowed).toBe(true);
    expect(await s.execRaw('print("ok")')).toContain('ok');
    await s.close();
  }, 15000);

  it('extractDeviceTraceback 也能抓標準 MicroPython Traceback', () => {
    expect(
      extractDeviceTraceback('x\r\nTraceback (most recent call last):\r\n  File "main.py", line 3\r\nZeroDivisionError: divide by zero\r\n>>> ')
    ).toContain('ZeroDivisionError');
    expect(extractDeviceTraceback('all good')).toBeNull();
  });
});
