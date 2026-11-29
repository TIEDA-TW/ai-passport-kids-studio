// @vitest-environment node
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeForeignPort, FakeRawReplPort } from './helpers/fakeRawReplPort';
import { loadNodeMicroPython, type NodeMp } from './helpers/micropythonNode';

// 以 MicroPython WASM 模擬實機 Raw REPL，驗證傳輸流程（raw-paste、暫存檔改名、驗證、雜湊跳過、開機日誌）

const callOrder: string[] = [];
let vfsFiles: Array<{ name: string; content: string | Uint8Array }> = [];

vi.mock('../src/services/binPackager', () => ({
  getVfsSourceFiles: () => vfsFiles,
  STALE_DEVICE_FILES: ['passport.py', 'captive_portal.py', 'font_cache.py', 'asset_cache.py'],
}));
vi.mock('../src/services/bitmapCompiler', () => ({
  compileBitmapsForApp: async () => {
    callOrder.push('compile');
    return {};
  },
}));
const requestPortMock = vi.fn();
vi.mock('../src/services/serialTransport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/serialTransport')>()),
  requestCrossPlatformSerialPort: (...args: unknown[]) => {
    callOrder.push('requestPort');
    return requestPortMock(...args);
  },
}));

const { syncViaRawRepl, RawReplSession, extractDeviceTraceback, classifyProbeResponse, readDeviceBootLog, parsePerfLines, summarizePerf } = await import(
  '../src/services/mpremoteWeb'
);
const serialMod = await import('../src/services/serialTransport');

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

  it('刪除舊版留下、會比 .mpy 優先載入的 passport.py／font_cache.py 等', async () => {
    mp.runPython(`for _n in ('passport.py', 'font_cache.py', 'asset_cache.py', 'captive_portal.py'):\n    f = open('/' + _n, 'w'); f.write('# old'); f.close()`);
    const port = new FakeRawReplPort(mp, out);
    await syncViaRawRepl('x', undefined, undefined, undefined, undefined, { port: asPort(port), bootLogListenMs: 50 });
    for (const n of ['passport.py', 'font_cache.py', 'asset_cache.py', 'captive_portal.py']) {
      expect(port.exists(`/${n}`)).toBe(false);
    }
    expect(port.readFile('/main.py')).toContain('import passport');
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

describe('快速同步：不是本平台系統時快速失敗並確實釋放資源', () => {
  const run = (port: FakeForeignPort, extra: Record<string, unknown> = {}) =>
    syncViaRawRepl('x', undefined, undefined, undefined, undefined, {
      port: port as unknown as SerialPort,
      bootLogListenMs: 50,
      writeTimeoutMs: 300,
      probeWindowMs: 400,
      ...extra,
    });

  it('完全沒有回應 → 約 1.5 秒內判定 no-response，訊息提示改用完整安裝，序列埠已關閉', async () => {
    const port = new FakeForeignPort('silent');
    const t0 = Date.now();
    const err = (await run(port, { probeWindowMs: 1500 }).catch((e) => e)) as InstanceType<typeof serialMod.DeviceTransportError>;
    expect(Date.now() - t0).toBeLessThan(4000);
    expect(serialMod.isDeviceTransportError(err)).toBe(true);
    expect(err.kind).toBe('no-response');
    expect(err.message).toContain('完整安裝');
    expect(err.diagnostics.step).toBe('probe');
    expect(err.diagnostics.probeBytes).toBe(0);
    expect(err.diagnostics.usbId).toBe('303A:1001');
    expect(port.writes).toBe(1); // 只送一次探測，不再重試
    expect(port.closed).toBe(true);
    expect(port.readerCancelled).toBe(true);
  });

  it('有回應但沒有 MicroPython 提示 → not-micropython，診斷含位元組數與跳脫後的預覽', async () => {
    const port = new FakeForeignPort('garbage');
    const err = (await run(port).catch((e) => e)) as InstanceType<typeof serialMod.DeviceTransportError>;
    expect(err.kind).toBe('not-micropython');
    expect(err.message).toContain('不是本平台的系統');
    expect(err.diagnostics.probeBytes).toBe(11);
    expect(err.diagnostics.probePreview).toBe('\\x00\\xff\\x12garbage\\x7f');
    expect(port.closed).toBe(true);
  });

  it('回應 ESP-IDF 日誌 → factory-firmware（原廠系統）', async () => {
    const port = new FakeForeignPort('factory');
    const err = (await run(port).catch((e) => e)) as InstanceType<typeof serialMod.DeviceTransportError>;
    expect(err.kind).toBe('factory-firmware');
    expect(err.message).toContain('原廠系統');
  });

  it('寫入永遠不結束：逾時、強制關閉底層 USB 裝置，不會因 polyfill 的 close() 一起卡死', async () => {
    const port = new FakeForeignPort('stuck');
    let deviceClosed = false;
    serialMod.registerPortMeta(port as unknown as SerialPort, {
      adapter: 'webusb-cdc',
      device: {
        vendorId: 0x303a,
        productId: 0x1001,
        opened: true,
        close: async () => {
          deviceClosed = true;
          port.forceDeviceClose();
        },
      },
    });
    // 讓第一個探測封包被「硬體 FIFO」收下，之後的寫入卡住：模擬 enterRawRepl 期間卡住
    const s = new RawReplSession(port as unknown as SerialPort, { writeTimeoutMs: 200 });
    await s.open();
    await s.writeBytes(new Uint8Array([0x03]));
    const t0 = Date.now();
    await expect(s.writeBytes(new Uint8Array([0x01]))).rejects.toThrow(/逾時/);
    expect(s.poisoned).toBe(true);
    await expect(s.writeBytes(new Uint8Array([0x01]))).rejects.toThrow(/失效/);
    await s.close();
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(deviceClosed).toBe(true);
    expect(port.readerCancelled).toBe(true);
  });

  it('連線看門狗：探測後的流程卡住時整體逾時並釋放（沒有 WebUSB 裝置可強制關閉時也會結束）', async () => {
    // 探測回 >>>（看起來是 MicroPython），之後進入 Raw REPL 的寫入全部卡住，且 close() 也卡住的最壞情況：
    // 寫入期限故意設得比看門狗長，證明是整體看門狗結束了流程
    const port = new FakeForeignPort('prompt-stuck');
    const t0 = Date.now();
    const err = (await run(port, { writeTimeoutMs: 5000, connectWatchdogMs: 600 }).catch((e) => e)) as InstanceType<
      typeof serialMod.DeviceTransportError
    >;
    expect(err.kind).toBe('timeout');
    expect(err.diagnostics.step).toBe('enter-raw-repl');
    expect(err.diagnostics.probeBytes).toBe(6);
    expect(port.writes).toBe(2);
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  it('classifyProbeResponse：MicroPython 提示、raw REPL、本平台標記都算 MicroPython', () => {
    expect(classifyProbeResponse('\r\n>>> ')).toBe('micropython');
    expect(classifyProbeResponse('raw REPL; CTRL-B to exit\r\n>')).toBe('micropython');
    expect(classifyProbeResponse('Traceback (most recent call last):\r\n  File "main.py"\r\nKeyboardInterrupt:')).toBe('micropython');
    expect(classifyProbeResponse('===PASSPORT_IDLE=== x')).toBe('micropython');
    expect(classifyProbeResponse('')).toBe('no-response');
    expect(classifyProbeResponse('\x1b[0;32mI (523) bsp: ready\x1b[0m\r\n')).toBe('factory-firmware');
    expect(classifyProbeResponse('abc')).toBe('not-micropython');
  });

  it('正常底座：正在跑作品（一般 REPL 不在提示字元）時 Ctrl-C 仍能中斷並完成同步', async () => {
    const port = new FakeRawReplPort(mp, out);
    const res = await syncViaRawRepl('x', undefined, undefined, undefined, undefined, { port: asPort(port), bootLogListenMs: 50 });
    expect(res.detectedTraceback).toBeNull();
    expect(port.readFile('/main.py')).toContain('import passport');
  });
});

describe('讀取掌機開機訊息（診斷工具）', () => {
  it('USB-Serial-JTAG：以 RTS 脈衝硬體重置（DTR 先放低），擷取期限到就結束並關閉', async () => {
    const port = new FakeForeignPort('silent');
    const t0 = Date.now();
    const res = await readDeviceBootLog(port as unknown as SerialPort, { durationMs: 600, writeTimeoutMs: 200 });
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(res.resetMethod).toBe('usb-jtag-rts');
    expect(port.signals[0]).toEqual({ dataTerminalReady: false, requestToSend: false });
    expect(port.signals).toContainEqual({ requestToSend: true });
    expect(port.signals[port.signals.length - 1]).toEqual({ requestToSend: false });
    expect(res.usbId).toBe('303A:1001');
    expect(port.closed).toBe(true);
  });

  it('MicroPython 底座：沒有收到資料時改送 Ctrl-D 軟重啟並擷取開機日誌', async () => {
    const port = new FakeRawReplPort(mp, out, { bootLog: [{ delayMs: 20, text: '===PASSPORT_SAFE_MODE===\r\nREASON: test\r\n' }] });
    const res = await readDeviceBootLog(asPort(port), { durationMs: 2200 });
    expect(res.text).toContain('MPY: soft reboot');
    expect(res.text).toContain('PASSPORT_SAFE_MODE');
    expect(res.bytes).toBeGreaterThan(0);
    expect(port.closed).toBe(true);
  });
});

describe('量測執行速度：整理 ===PASSPORT_PERF=== 行', () => {
  const line = (fps: string, logic: number, draw: number, spi: number, extra = '') =>
    `===PASSPORT_PERF=== fps=${fps} target=20 frame_ms=${logic + draw + spi} max_ms=90 logic_ms=${logic} draw_ms=${draw} spi_ms=${spi} spi_kb=90 bands=6.0 io=0 gc=1 late=3 rle=0 bmp_kb=9 free=51234${extra}`;

  it('解析每一行、略過被截斷的最後一行，略過第一筆（含開機載入）後取平均', () => {
    const text = ['MPY: soft reboot', line('9.0', 80, 10, 10), line('12.0', 50, 12, 20), line('12.4', 48, 10, 22), '===PASSPORT_PERF=== fps=12.0 target=20 frame'].join('\r\n');
    const s = parsePerfLines(text);
    expect(s.length).toBe(3);
    expect(s[1]).toMatchObject({ fps: 12, target: 20, logicMs: 50, drawMs: 12, spiMs: 20, bands: 6, free: 51234 });
    const sum = summarizePerf(s)!;
    expect(sum.samples).toBe(2);
    expect(sum.fps).toBe(12.2);
    expect(sum.bottleneck).toBe('logic');
    expect(sum.lowMemory).toBe(false);
  });

  it('接近目標幀率判為順暢；慢在傳輸時指出 spi；記憶體偏低會標記', () => {
    expect(summarizePerf(parsePerfLines([line('19.5', 5, 10, 20), line('19.6', 5, 10, 20), line('19.4', 5, 10, 20)].join('\n')))!.bottleneck).toBe('smooth');
    const slow = summarizePerf(parsePerfLines([line('11', 5, 10, 60), line('11', 5, 10, 60), line('11', 5, 10, 60).replace('free=51234', 'free=9000')].join('\n')))!;
    expect(slow.bottleneck).toBe('spi');
    expect(slow.lowMemory).toBe(true);
    expect(summarizePerf([])).toBeNull();
  });
});

describe('量測執行速度：標題畫面與探測', () => {
  const mk = (fps: string, bands: string) =>
    `===PASSPORT_PERF=== fps=${fps} target=20 frame_ms=60 max_ms=90 logic_ms=10 draw_ms=15 spi_ms=35 spi_kb=120 bands=${bands} io=0 gc=1 late=8 rle=0 bmp_kb=9 free=51234`;

  it('前面停在靜止標題畫面（bands=0、20 fps）不會把卡頓的遊玩畫面平均成順暢', () => {
    const lines = [...Array.from({ length: 8 }, () => mk('20.0', '0.0')), ...Array.from({ length: 4 }, () => mk('9.0', '8.5'))];
    const sum = summarizePerf(parsePerfLines(lines.join('\n')))!;
    expect(sum.bottleneck).not.toBe('smooth');
    expect(sum.bottleneck).toBe('spi');
    expect(sum.fps).toBe(9);
    expect(sum.samples).toBe(4);
  });

  it('作品執行中印出的 PERF 行仍被判定為本平台 MicroPython（快速同步不受影響）', () => {
    expect(classifyProbeResponse(`${mk('18.0', '6.0')}\r\n`)).toBe('micropython');
  });
});
