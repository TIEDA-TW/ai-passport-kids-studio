import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BGM_GAIN_AT_DEFAULT_VOLUME,
  PassportSimulatorClient,
  SFX_GAIN,
} from '../src/services/simulatorClient';

// 極簡 Web Audio 假物件：記錄排程的振盪器、增益與 AudioBuffer 播放
interface FakeOsc {
  type: string;
  freq: number;
  start: number;
  stopped: boolean;
  gainPeak: number;
}

class FakeParam {
  value = 0;
  peak = 0;
  setValueAtTime(v: number) {
    this.value = v;
    this.peak = Math.max(this.peak, v);
  }
  linearRampToValueAtTime(v: number) {
    this.peak = Math.max(this.peak, v);
  }
  exponentialRampToValueAtTime(v: number) {
    this.peak = Math.max(this.peak, v);
  }
}

const created: FakeOsc[] = [];
const buffers: Array<{ duration: number; started: boolean }> = [];

class FakeAudioContext {
  static initialState: 'running' | 'suspended' = 'running';
  state: 'running' | 'suspended' = FakeAudioContext.initialState;
  currentTime = 0;
  destination = {};
  resume() {
    this.state = FakeAudioContext.resumeAllowed ? 'running' : this.state;
    return Promise.resolve();
  }
  static resumeAllowed = true;
  createOscillator() {
    const rec: FakeOsc = { type: '', freq: 0, start: -1, stopped: false, gainPeak: 0 };
    created.push(rec);
    const osc = {
      set type(t: string) {
        rec.type = t;
      },
      frequency: { setValueAtTime: (f: number) => (rec.freq = f), linearRampToValueAtTime: () => undefined },
      connect: (g: { __rec?: FakeOsc }) => {
        if (g) g.__rec = rec;
      },
      disconnect: () => undefined,
      start: (t: number) => (rec.start = t ?? 0),
      stop: (t?: number) => {
        if (t === undefined) rec.stopped = true;
      },
      onended: null,
    };
    return osc;
  }
  createGain() {
    const gain = new FakeParam();
    const node: { gain: FakeParam; __rec?: FakeOsc; connect: () => void; disconnect: () => void } = {
      gain,
      connect: () => {
        if (node.__rec) node.__rec.gainPeak = Math.max(gain.peak, gain.value);
      },
      disconnect: () => undefined,
    };
    return node;
  }
  createBuffer(_ch: number, len: number, rate: number) {
    const data = new Float32Array(len);
    return { duration: len / rate, getChannelData: () => data };
  }
  createBufferSource() {
    const rec = { duration: 0, started: false };
    buffers.push(rec);
    return {
      set buffer(b: { duration: number }) {
        rec.duration = b.duration;
      },
      connect: () => undefined,
      disconnect: () => undefined,
      start: () => (rec.started = true),
      stop: () => undefined,
      onended: null,
    };
  }
}

describe('模擬器 Web Audio 背景音樂與錄音', () => {
  beforeEach(() => {
    created.length = 0;
    buffers.length = 0;
    FakeAudioContext.initialState = 'running';
    FakeAudioContext.resumeAllowed = true;
    (window as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext;
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('bgmStart 以三角波持續音排程，音量明顯大於舊版 0.035 且與音效 (0.06 方波) 平衡', () => {
    const sim = new PassportSimulatorClient();
    sim.handleAudioMessage({ type: 'bgmStart', notes: [[523, 1], [0, 1], [659, 2]], tempoMs: 100, loop: true });
    const voices = created.filter((o) => o.type === 'triangle');
    expect(voices.length).toBeGreaterThan(0);
    expect(voices[0].freq).toBe(523);
    expect(voices[0].gainPeak).toBeCloseTo(BGM_GAIN_AT_DEFAULT_VOLUME, 5);
    expect(BGM_GAIN_AT_DEFAULT_VOLUME).toBeGreaterThan(0.035 * 1.8);
    // 三角波 RMS ≈ 峰值 × 0.577；與方波音效 RMS 比值落在 0.5~1 之間（聽得到但不蓋過音效）
    const ratio = (BGM_GAIN_AT_DEFAULT_VOLUME * 0.577) / SFX_GAIN;
    expect(ratio).toBeGreaterThan(0.5);
    expect(ratio).toBeLessThan(1);
  });

  it('AudioContext 尚未解鎖 (suspended) 時不排程，避免解鎖瞬間所有音符疊成一個和弦', () => {
    FakeAudioContext.initialState = 'suspended';
    FakeAudioContext.resumeAllowed = false;
    const sim = new PassportSimulatorClient();
    sim.handleAudioMessage({ type: 'bgmStart', notes: [[523, 1], [659, 1]], tempoMs: 100, loop: true });
    vi.advanceTimersByTime(500);
    expect(created).toHaveLength(0);
    expect(sim.getBgmDebugState()?.idx).toBe(0);
  });

  it('遊戲 mute(True) 與 bgm_stop 會取消尚未發聲的音符並保留位置；resume 後接續', () => {
    const sim = new PassportSimulatorClient();
    sim.handleAudioMessage({
      type: 'bgmStart',
      notes: [[440, 1], [494, 1], [523, 1], [587, 1], [659, 1], [698, 1]],
      tempoMs: 300,
      loop: true,
    });
    // currentTime = 0 → 前瞻 200ms 只排了第一個音（起點 0.03s）
    expect(sim.getBgmDebugState()?.idx).toBe(1);
    sim.handleAudioMessage({ type: 'gameMute', muted: true });
    expect(created[0].stopped).toBe(true);
    expect(sim.getBgmDebugState()?.idx).toBe(0);
    sim.handleAudioMessage({ type: 'gameMute', muted: false });
    expect(sim.getBgmDebugState()?.idx).toBe(1);
    sim.handleAudioMessage({ type: 'bgmPause' });
    expect(sim.getBgmDebugState()?.active).toBe(false);
    sim.handleAudioMessage({ type: 'bgmResume' });
    expect(sim.getBgmDebugState()?.active).toBe(true);
  });

  it('介面靜音 setMuted(true) 會暫停背景音樂；bgmStop 才會清除', () => {
    const sim = new PassportSimulatorClient();
    sim.handleAudioMessage({ type: 'bgmStart', notes: [[440, 1]], tempoMs: 300, loop: true });
    sim.setMuted(true);
    expect(created[0].stopped).toBe(true);
    expect(sim.getBgmDebugState()).not.toBeNull();
    sim.handleAudioMessage({ type: 'bgmStop' });
    expect(sim.getBgmDebugState()).toBeNull();
  });

  it('錄音片段以 16 kHz AudioBuffer 播放，音樂讓位；麥克風使用中音樂暫停', () => {
    const sim = new PassportSimulatorClient();
    sim.setClips({ snd_1: new Uint8Array(16000) }); // 0.5 秒
    sim.handleAudioMessage({ type: 'bgmStart', notes: [[440, 1], [494, 1]], tempoMs: 100, loop: true });
    const before = created.length;
    sim.handleAudioMessage({ type: 'clip', id: 'snd_1', durMs: 500 });
    expect(buffers).toHaveLength(1);
    expect(buffers[0].duration).toBeCloseTo(0.5, 5);
    expect(buffers[0].started).toBe(true);
    // 片段播放期間不排新的背景音樂音符
    expect(created.length).toBe(before);
    sim.handleAudioMessage({ type: 'clip', id: 'snd_9' });
    expect(buffers).toHaveLength(1);
    sim.handleAudioMessage({ type: 'micUsed' });
    vi.advanceTimersByTime(100);
    expect(created.length).toBe(before);
  });
});
