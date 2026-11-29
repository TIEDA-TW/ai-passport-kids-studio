import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PassportSimulatorClient } from '../src/services/simulatorClient';

// 假 Worker：記錄 postMessage，測試端手動送出 ready／heartbeat／frame／tickDone
class FakeWorker {
  static last: FakeWorker | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  sent: Array<Record<string, unknown>> = [];
  terminated = false;
  constructor() {
    FakeWorker.last = this;
  }
  postMessage(m: Record<string, unknown>) {
    this.sent.push(m);
  }
  terminate() {
    this.terminated = true;
  }
  emit(data: Record<string, unknown>) {
    this.onmessage?.({ data } as MessageEvent);
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('Worker', FakeWorker);
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('模擬器看門狗', () => {
  it('ready 之前只套用較長的載入逾時：慢手機載入 6 秒不會被誤判為死迴圈', () => {
    const sim = new PassportSimulatorClient();
    const errors: string[] = [];
    sim.onError = (e) => errors.push(e.rawTraceback);
    sim.run('import passport');
    vi.advanceTimersByTime(6000);
    expect(errors).toEqual([]);
    expect(FakeWorker.last!.terminated).toBe(false);
    FakeWorker.last!.emit({ type: 'ready' });
    vi.advanceTimersByTime(2000);
    expect(errors).toEqual([]);
    sim.stop();
  });

  it('ready 之後 3.5 秒沒有心跳 → 判定卡住', () => {
    const sim = new PassportSimulatorClient();
    const errors: string[] = [];
    sim.onError = (e) => errors.push(e.rawTraceback);
    sim.run('import passport');
    FakeWorker.last!.emit({ type: 'ready' });
    vi.advanceTimersByTime(4300);
    expect(errors.some((e) => e.includes('Execution timeout'))).toBe(true);
  });

  it('載入超過 bootTimeoutMs 才判定載入失敗', () => {
    const sim = new PassportSimulatorClient({ bootTimeoutMs: 10_000 });
    const errors: string[] = [];
    sim.onError = (e) => errors.push(e.rawTraceback);
    sim.run('import passport');
    vi.advanceTimersByTime(9000);
    expect(errors).toEqual([]);
    vi.advanceTimersByTime(2000);
    expect(errors.some((e) => e.includes('boot timeout'))).toBe(true);
  });
});

describe('waitForReady／waitForFirstFrame／fastForward', () => {
  it('等待 ready 與第一個畫面事件', async () => {
    const sim = new PassportSimulatorClient();
    sim.attachCanvas(null);
    sim.run('import passport');
    const ready = sim.waitForReady();
    const frame = sim.waitForFirstFrame();
    FakeWorker.last!.emit({ type: 'ready' });
    FakeWorker.last!.emit({ type: 'frame', cmds: [['clear', 0]] });
    await expect(ready).resolves.toBe(true);
    await expect(frame).resolves.toBe(true);
    sim.stop();
  });

  it('出錯時 waitForReady 立即回傳 false', async () => {
    const sim = new PassportSimulatorClient();
    sim.run('import passport');
    const ready = sim.waitForReady();
    FakeWorker.last!.emit({ type: 'error', traceback: 'SyntaxError' });
    await expect(ready).resolves.toBe(false);
  });

  it('fastForward 送出 tick 並回傳 tickDone 結果', async () => {
    const sim = new PassportSimulatorClient();
    sim.run('import passport');
    FakeWorker.last!.emit({ type: 'ready' });
    const p = sim.fastForward(50, { buttons: [{ frame: 3, btn: 'OK', ev: 'press' }] });
    const tick = FakeWorker.last!.sent.find((m) => m.type === 'tick')!;
    expect(tick.frames).toBe(50);
    FakeWorker.last!.emit({ type: 'tickDone', requestId: tick.requestId, frames: 50, maxFrameMs: 3.2, totalMs: 40, loopActive: true });
    await expect(p).resolves.toEqual({ frames: 50, maxFrameMs: 3.2, totalMs: 40, loopActive: true });
    sim.stop();
  });

  it('run 訊息帶上記憶體軟上限', () => {
    const sim = new PassportSimulatorClient({ heapLimitBytes: 64 * 1024 });
    sim.run('import passport');
    expect(FakeWorker.last!.sent[FakeWorker.last!.sent.length - 1].heapLimitBytes).toBe(64 * 1024);
    sim.stop();
  });
});

describe('存檔隔離', () => {
  it('預設（正式模擬器）讀寫 localStorage 存檔', () => {
    localStorage.setItem('ai_passport_sim_app_data_v1', JSON.stringify({ best: 99 }));
    const sim = new PassportSimulatorClient();
    sim.run('import passport');
    const runMsg = FakeWorker.last!.sent.find((m) => m.type === 'run')!;
    expect(runMsg.storage).toEqual({ best: 99 });
    FakeWorker.last!.emit({ type: 'storageUpdate', data: { best: 100 } });
    expect(JSON.parse(localStorage.getItem('ai_passport_sim_app_data_v1')!)).toEqual({ best: 100 });
    sim.stop();
  });

  it('storageKey: null（離屏試玩）不讀也不寫孩子真正的存檔', () => {
    localStorage.setItem('ai_passport_sim_app_data_v1', JSON.stringify({ best: 99 }));
    const sim = new PassportSimulatorClient({ storageKey: null });
    sim.run('import passport');
    const runMsg = FakeWorker.last!.sent.find((m) => m.type === 'run')!;
    expect(runMsg.storage).toEqual({});
    FakeWorker.last!.emit({ type: 'storageUpdate', data: { best: 0 } });
    expect(JSON.parse(localStorage.getItem('ai_passport_sim_app_data_v1')!)).toEqual({ best: 99 });
    sim.stop();
  });
});
