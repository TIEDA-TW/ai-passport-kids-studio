// @vitest-environment node
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUILTIN_TEMPLATES } from '../src/data/templates';

// 在 Node 中直接驅動真正的 micropythonWorker.ts（以 globalThis 假扮 Worker 的 self），
// 驗證：訊息佇列序列化、快轉、記憶體軟上限、沙箱（import js 後拿不到 indexedDB／fetch）與範本在上限下可執行。

interface Posted {
  type: string;
  [k: string]: unknown;
}

const posted: Posted[] = [];
let workerMod: typeof import('../src/services/micropythonWorker');
const g = globalThis as unknown as Record<string, unknown>;
const baseUrl = pathToFileURL(path.resolve(__dirname, '../public')).href;

function send(msg: Record<string, unknown>): void {
  (g.onmessage as (e: { data: unknown }) => void)({ data: msg });
}

async function waitFor(pred: () => boolean, timeoutMs = 15000): Promise<void> {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > timeoutMs) throw new Error('waitFor timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
}

const since = (n: number) => posted.slice(n);

beforeAll(async () => {
  g.self = globalThis;
  g.postMessage = (m: Posted) => posted.push(m);
  // 沙箱會移除這些全域；先放假的值，事後確認被移除
  g.indexedDB = { open: () => 'SECRET' };
  workerMod = await import('../src/services/micropythonWorker');
});

afterAll(() => {
  send({ type: 'stop' });
});

const GAME = `import passport
d = passport.display
frames = 0
presses = []
def on_frame(dt):
    global frames
    frames += 1
    d.clear(passport.BLACK)
    d.text(str(frames), 0, 0)
    d.show()
def on_button(btn, ev):
    presses.append(btn)
    print("BTN", btn, len(presses))
passport.start(on_frame, on_button, fps=20)
`;

describe('micropythonWorker（Node 實跑）', () => {
  it('run 還在載入 WASM 時送來的 button 不會被丟掉（promise 佇列序列化）', async () => {
    const start = posted.length;
    send({ type: 'run', baseUrl, code: GAME, storage: {}, muted: true });
    // 立刻送按鍵：舊版此時 mp 仍為 null，按鍵會被靜默丟棄
    send({ type: 'button', btn: 'OK', ev: 'press' });
    await waitFor(() => since(start).some((m) => m.type === 'stdout' && String(m.line).includes('BTN OK 1')));
    expect(since(start).some((m) => m.type === 'ready')).toBe(true);
    expect(since(start).some((m) => m.type === 'error')).toBe(false);
  }, 30000);

  it('沙箱：Worker 全域的 indexedDB／fetch 被移除，import js 失敗', async () => {
    expect(g.indexedDB).toBeUndefined();
    expect(g.fetch).toBeUndefined();
    const start = posted.length;
    // 直接 import，以及先從 sys.modules 刪掉 None 佔位再 import（實測舊版可用後者繞過）
    const probe = `import passport, sys
try:
    import js
    print("JS1", js.globalThis.indexedDB)
except ImportError:
    print("NOJS1")
try:
    del sys.modules["js"]
except KeyError:
    pass
try:
    import js
    print("JS2", js.globalThis.indexedDB, js.globalThis.fetch)
except ImportError:
    print("NOJS2")
try:
    import jsffi
    print("JSFFI")
except ImportError:
    print("NOJSFFI")
passport.start(None, None)
`;
    send({ type: 'run', baseUrl, code: probe, muted: true });
    await waitFor(() => since(start).some((m) => (m.type === 'stdout' && /JSFFI/.test(String(m.line))) || m.type === 'error'));
    const lines = since(start).filter((m) => m.type === 'stdout').map((m) => String(m.line));
    expect(lines).toEqual(expect.arrayContaining(['NOJS1', 'NOJS2', 'NOJSFFI']));
    expect(since(start).some((m) => m.type === 'error')).toBe(false);
  }, 30000);

  it('lockDownWorkerSandbox 也會移除原型鏈上的 API（以假的 scope 驗證，不影響其他測試）', () => {
    const proto = { fetch: () => 'net', indexedDB: { secret: 1 }, WebSocket: function W() {} };
    const scope = Object.create(proto) as Record<string, unknown>;
    scope.XMLHttpRequest = function X() {};
    workerMod.lockDownWorkerSandbox(scope, null);
    expect(scope.fetch).toBeUndefined();
    expect(scope.indexedDB).toBeUndefined();
    expect(scope.WebSocket).toBeUndefined();
    expect(scope.XMLHttpRequest).toBeUndefined();
  });

  it('快轉：同步執行 N 幀並穿插按鍵，回報幀數與每幀最長耗時', async () => {
    const start = posted.length;
    send({ type: 'run', baseUrl, code: GAME, muted: true });
    await waitFor(() => since(start).some((m) => m.type === 'ready'));
    await new Promise((r) => setTimeout(r, 30));
    const s2 = posted.length;
    send({ type: 'tick', requestId: 7, frames: 100, dtMs: 50, buttons: [{ frame: 10, btn: 'UP', ev: 'press' }, { frame: 50, btn: 'DOWN', ev: 'long' }] });
    await waitFor(() => since(s2).some((m) => m.type === 'tickDone'));
    const done = since(s2).find((m) => m.type === 'tickDone')!;
    expect(done.requestId).toBe(7);
    expect(done.frames).toBe(100);
    expect(typeof done.maxFrameMs).toBe('number');
    expect(done.loopActive).toBe(true);
    // 快轉只送回最後一幀的畫面（tickDone 之後的 frame 來自一般 setInterval 迴圈，不計）
    const upToDone = since(s2).slice(0, since(s2).indexOf(done));
    expect(upToDone.filter((m) => m.type === 'frame').length).toBeLessThanOrEqual(2);
    expect(upToDone.filter((m) => m.type === 'stdout' && String(m.line).startsWith('BTN')).length).toBe(2);
  }, 30000);

  it('記憶體軟上限：超過上限丟出 MemoryError（與實機一致）', async () => {
    const start = posted.length;
    send({ type: 'run', baseUrl, code: 'import passport\nbig = bytearray(200000)\npassport.start(None, None)\n', muted: true, heapLimitBytes: workerMod.DEFAULT_SIM_HEAP_LIMIT_BYTES });
    await waitFor(() => since(start).some((m) => m.type === 'error'));
    const err = since(start).find((m) => m.type === 'error')!;
    expect(String(err.traceback)).toContain('MemoryError');
  }, 30000);

  it('6 個內建範本在預設記憶體上限下可以執行 400 幀與按鍵（含頂層初始化）', async () => {
    for (const tpl of BUILTIN_TEMPLATES) {
      const start = posted.length;
      send({ type: 'run', baseUrl, code: tpl.code, muted: true, heapLimitBytes: workerMod.DEFAULT_SIM_HEAP_LIMIT_BYTES });
      await waitFor(() => since(start).some((m) => m.type === 'ready' || m.type === 'error'));
      await new Promise((r) => setTimeout(r, 20));
      const s2 = posted.length;
      const buttons = Array.from({ length: 40 }, (_, i) => ({ frame: i * 10, btn: ['OK', 'UP', 'DOWN'][i % 3], ev: i % 7 === 0 ? 'long' : 'press' }));
      send({ type: 'tick', requestId: 1, frames: 400, dtMs: 50, buttons });
      await waitFor(() => since(s2).some((m) => m.type === 'tickDone' || m.type === 'error'));
      const errs = since(start).filter((m) => m.type === 'error');
      expect(errs.map((e) => e.traceback), tpl.name).toEqual([]);
    }
  }, 60000);
});
