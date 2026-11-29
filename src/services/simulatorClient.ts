import type { SimButton, SimButtonEvent, SimErrorInfo } from '../types/app';
import type { CompiledBitmap } from './bitmapCompiler';
import type { DrawCmd } from './micropythonWorker';
import { pcm16leToFloat32, resampleLinear } from './audioClip';

// MicroPython 模擬器主執行緒控制器：管理 Worker 生命週期、240x320 Canvas 繪圖、看門狗、麥克風音量與 Web Audio 音效

const STORAGE_LOCAL_KEY = 'ai_passport_sim_app_data_v1';

export function rgb565ToCss(color: number): string {
  const c = color & 0xffff;
  const r = ((c >> 11) & 0x1f) * (255 / 31);
  const g = ((c >> 5) & 0x3f) * (255 / 63);
  const b = (c & 0x1f) * (255 / 31);
  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
}

/** 模擬器錯誤的種類代碼（給介面層依語言挑選說明文字；繁中說明仍由 friendlyMessage 提供） */
export type SimErrorKind = 'syntax' | 'name' | 'import' | 'type' | 'timeout' | 'generic';

export function classifySimError(rawTraceback: string): SimErrorKind {
  if (/SyntaxError|IndentationError/i.test(rawTraceback)) return 'syntax';
  if (/NameError|UnboundLocalError/i.test(rawTraceback)) return 'name';
  if (/ImportError|No module named/i.test(rawTraceback)) return 'import';
  if (/TypeError|ValueError/i.test(rawTraceback)) return 'type';
  if (/timeout|卡住|無窮迴圈/i.test(rawTraceback)) return 'timeout';
  return 'generic';
}

const SIM_ERROR_ZH: Record<SimErrorKind, string> = {
  syntax: '程式的縮排或標點符號有點小錯誤，AI 老師一秒就能修好！',
  name: '程式裡有個變數還沒有宣告就先使用或修改了，讓 AI 幫你補齊！',
  import: '用到了 AI Passport 沒內建的套件，讓 AI 換成內建寫法吧！',
  type: '數字或文字的格式不太對勁，點一下讓 AI 幫你調整！',
  timeout: '偵測到程式好像卡在迴圈裡動不了了，讓 AI 幫你改成流暢版！',
  generic: '程式在執行時遇到一點小狀況，點下方按鈕讓 AI 老師幫你修好它！',
};

export function translateErrorToKidFriendly(rawTraceback: string): SimErrorInfo {
  // 優先擷取最深層指向使用者程式 <stdin> 的行號，避免誤抓最外層 line 1
  const stdinMatches = Array.from(rawTraceback.matchAll(/File\s+"<stdin>",\s+line\s+(\d+)/gi));
  const deepStdinLine = stdinMatches.length > 0 ? Number(stdinMatches[stdinMatches.length - 1][1]) : undefined;
  const fallbackMatch = rawTraceback.match(/line\s+(\d+)/i);
  const line = deepStdinLine ?? (fallbackMatch ? Number(fallbackMatch[1]) : undefined);

  // 擷取最後一行實際 Python 例外類型與訊息（例如 TypeError: ...）
  const tbLines = rawTraceback
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const excLine = [...tbLines].reverse().find((l) => /^[A-Za-z_][A-Za-z0-9_]*(?:Error|Exception)\b/.test(l));
  const excType = excLine ? excLine.split(':')[0].trim() : undefined;

  const kind = classifySimError(rawTraceback);
  const baseMsg = SIM_ERROR_ZH[kind];

  const linePrefix = line ? `第 ${line} 行：` : '';
  const excSuffix = excType ? `（${excType}）` : '';

  return {
    friendlyMessage: `${linePrefix}${baseMsg}${excSuffix}`,
    rawTraceback,
    line,
  };
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

// ===== 模擬器音量平衡（音訊工程師負責區塊）=====
// 實機：音效方波振幅 4800（約 0.146 FS）、背景音樂方波振幅 4000×音量/100（預設 60 → 2400，約音效一半）、
//       錄音正規化峰值約 0.6 FS。模擬器以「音效 0.06」為基準等比換算：
// - 音效：方波 0.06
// - 背景音樂：三角波（RMS 約為同峰值方波的 0.58 倍，聽感較柔和），音量 60 時 0.075
//   → RMS ≈ 0.043，約為音效 RMS 的 0.7 倍：聽得清楚但不蓋過音效（舊版 0.035 + 快速衰減幾乎聽不到）
// - 錄音：PCM × 0.41（= 0.06 / 0.146，與實機相對音量一致）
export const SFX_GAIN = 0.06;
export const BGM_GAIN_AT_DEFAULT_VOLUME = 0.075;
export const BGM_DEFAULT_VOLUME = 60;
export const CLIP_GAIN = 0.41;
export const BGM_GATE = 0.85;
const BGM_LOOKAHEAD_S = 0.2;
const BGM_TICK_MS = 50;
const MIC_HOLD_MS = 300;
const CLIP_SAMPLE_RATE = 16000;

export interface SimMediaPayload {
  /** 由 mediaInjector.buildSimMediaPayload 產生的 platform_media.py 內容 */
  mediaPy?: string;
  /** 錄音 id（snd_1…）→ 16 kHz s16le PCM */
  clips?: Record<string, Uint8Array>;
}

interface BgmPlayState {
  notes: Array<[number, number]>;
  tempoMs: number;
  loop: boolean;
  idx: number;
  nextTime: number | null;
  active: boolean;
  finished: boolean;
}

interface BgmVoice {
  osc: OscillatorNode;
  gain: GainNode;
  start: number;
  idx: number;
}

export interface SimWorkerMessage {
  type: string;
  cmds?: DrawCmd[];
  freq?: number;
  hzStart?: number;
  hzEnd?: number;
  ms?: number;
  delay?: number;
  notes?: Array<[number, number]>;
  tempoMs?: number;
  loop?: boolean;
  traceback?: string;
  line?: string;
  data?: Record<string, unknown>;
  muted?: boolean;
  level?: number;
  id?: string;
  durMs?: number;
}

// ===== 模擬器生命週期選項（AI 管線工程師負責區塊）=====
export interface SimulatorClientOptions {
  /**
   * 存檔 localStorage 鍵：預設為正式模擬器的鍵；傳 null 表示「暫存存檔」——不讀也不寫 localStorage
   * （離屏試玩必須用 null，避免讀寫孩子真正的最高分與存檔）。
   */
  storageKey?: string | null;
  /** WASM 載入與初始化階段的逾時（收到 ready 之前），預設 20 秒（慢手機首次載入） */
  bootTimeoutMs?: number;
  /** 收到 ready 之後的心跳逾時（判定死迴圈），預設 3.5 秒 */
  heartbeatTimeoutMs?: number;
  /** 模擬器記憶體軟上限（位元組），預設 DEFAULT_SIM_HEAP_LIMIT_BYTES；0 = 不限制 */
  heapLimitBytes?: number;
}

export const DEFAULT_SIM_BOOT_TIMEOUT_MS = 20_000;
export const DEFAULT_SIM_HEARTBEAT_TIMEOUT_MS = 3_500;
// 與 micropythonWorker.ts 的 DEFAULT_SIM_HEAP_LIMIT_BYTES 相同（不直接 import，避免把 Worker 模組帶進主執行緒）
export const DEFAULT_SIM_HEAP_LIMIT = 112 * 1024;

export interface FastForwardResult {
  frames: number;
  maxFrameMs: number;
  totalMs: number;
  loopActive: boolean;
}

export class PassportSimulatorClient {
  private worker: Worker | null = null;
  private readonly storageKey: string | null;
  private readonly bootTimeoutMs: number;
  private readonly heartbeatTimeoutMs: number;
  private readonly heapLimitBytes: number;
  private isReady = false;
  private ephemeralStorage: Record<string, unknown> = {};
  private tickSeq = 0;
  private pendingTicks = new Map<number, (r: FastForwardResult | null) => void>();
  private readyWaiters: Array<(ok: boolean) => void> = [];
  private frameWaiters: Array<(ok: boolean) => void> = [];
  private framesSeen = 0;
  private hasFailed = false;

  constructor(options: SimulatorClientOptions = {}) {
    this.storageKey = options.storageKey === undefined ? STORAGE_LOCAL_KEY : options.storageKey;
    this.bootTimeoutMs = options.bootTimeoutMs ?? DEFAULT_SIM_BOOT_TIMEOUT_MS;
    this.heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? DEFAULT_SIM_HEARTBEAT_TIMEOUT_MS;
    this.heapLimitBytes = options.heapLimitBytes ?? DEFAULT_SIM_HEAP_LIMIT;
  }
  private canvas: HTMLCanvasElement | null = null;
  private audioCtx: AudioContext | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private bgmTimer: ReturnType<typeof setInterval> | null = null;
  private bgm: BgmPlayState | null = null;
  private bgmVoices: BgmVoice[] = [];
  private bgmVolume = BGM_DEFAULT_VOLUME;
  private gameMuted = false;
  private lastMicUse = -Infinity;
  private clips: Record<string, Uint8Array> = {};
  private clipBuffers = new Map<string, AudioBuffer>();
  private clipSource: AudioBufferSourceNode | null = null;
  private clipUntil = 0;
  private unlockListener: (() => void) | null = null;
  private lastHeartbeat = 0;
  private muted = false;
  private micLevel = 0;
  private bitmaps: Record<string, CompiledBitmap> = {};

  public onStatusChange?: (status: 'booting' | 'running' | 'error' | 'stopped') => void;
  public onError?: (error: SimErrorInfo) => void;
  public onLog?: (line: string) => void;

  public attachCanvas(canvas: HTMLCanvasElement | null): void {
    this.canvas = canvas;
  }

  public setBitmaps(bitmaps: Record<string, CompiledBitmap>): void {
    this.bitmaps = bitmaps;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.worker?.postMessage({ type: 'mute', muted });
    if (muted) {
      this.cancelBgmVoices(0);
      this.stopClipPlayback();
    } else {
      this.pumpBgm();
    }
  }

  public setMicLevel(level: number): void {
    this.micLevel = Math.max(0, Math.min(100, Math.round(level)));
    this.worker?.postMessage({ type: 'micLevel', level: this.micLevel });
  }

  // 設定本次執行可播放的錄音（id → 16 kHz s16le PCM）
  public setClips(clips: Record<string, Uint8Array>): void {
    this.clips = { ...clips };
    this.clipBuffers.clear();
  }

  // 在使用者手勢內呼叫可解除瀏覽器自動播放限制（按鍵、重新執行等）
  public unlockAudio(): void {
    const ctx = this.getOrCreateAudioCtx();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().then(() => this.pumpBgm()).catch(() => undefined);
    }
  }

  private getOrCreateAudioCtx(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return null;
    if (!this.audioCtx) {
      this.audioCtx = new AudioCtor();
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => undefined);
    }
    return this.audioCtx;
  }

  // 只有在 AudioContext 真正運作中才排程；suspended 時 currentTime 凍結，排程會在解鎖瞬間全部疊成一個和弦
  private getRunningCtx(): AudioContext | null {
    const ctx = this.getOrCreateAudioCtx();
    return ctx && ctx.state === 'running' ? ctx : null;
  }

  private ensureBgmTimer(): void {
    if (this.bgmTimer !== null) return;
    this.bgmTimer = setInterval(() => this.pumpBgm(), BGM_TICK_MS);
  }

  private clearBgmTimer(): void {
    if (this.bgmTimer !== null) {
      clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
  }

  // 取消尚未開始發聲的背景音樂音符，並把播放位置倒回第一個被取消的音（與實機「暫停保留位置」一致）
  private cancelBgmVoices(fromTime: number): void {
    const keep: BgmVoice[] = [];
    let rewindIdx: number | null = null;
    let rewindStart = Infinity;
    for (const v of this.bgmVoices) {
      if (v.start >= fromTime) {
        try {
          v.osc.stop();
          v.osc.disconnect();
          v.gain.disconnect();
        } catch {
          // 已結束的節點忽略
        }
        // 以「最早開始」的被取消音符為倒回點（循環換圈時 idx 不一定最小）
        if (v.start < rewindStart) {
          rewindStart = v.start;
          rewindIdx = v.idx;
        }
      } else {
        keep.push(v);
      }
    }
    this.bgmVoices = keep;
    if (this.bgm) {
      if (rewindIdx !== null) {
        this.bgm.idx = rewindIdx;
        this.bgm.finished = false;
      }
      this.bgm.nextTime = null;
    }
  }

  private stopBgm(): void {
    this.cancelBgmVoices(0);
    this.bgm = null;
    this.clearBgmTimer();
  }

  private startBgm(notes: Array<[number, number]>, tempoMs: number, loop: boolean): void {
    this.stopBgm();
    if (!notes || notes.length === 0) return;
    this.bgm = {
      notes,
      tempoMs: Math.max(90, Math.min(600, tempoMs || 220)),
      loop,
      idx: 0,
      nextTime: null,
      active: true,
      finished: false,
    };
    this.ensureBgmTimer();
    this.pumpBgm();
  }

  private pauseBgm(): void {
    if (!this.bgm) return;
    this.cancelBgmVoices(0);
    this.bgm.active = false;
  }

  private resumeBgm(): void {
    if (!this.bgm) return;
    if (this.bgm.finished || this.bgm.idx >= this.bgm.notes.length) {
      this.bgm.idx = 0;
      this.bgm.finished = false;
    }
    this.bgm.active = true;
    this.bgm.nextTime = null;
    this.ensureBgmTimer();
    this.pumpBgm();
  }

  private scheduleBgmVoice(ctx: AudioContext, freq: number, start: number, dur: number, idx: number): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(Math.max(80, Math.min(4000, freq)), start);
    const peak = (BGM_GAIN_AT_DEFAULT_VOLUME * this.bgmVolume) / BGM_DEFAULT_VOLUME;
    const attack = Math.min(0.008, dur / 4);
    const release = Math.min(0.035, dur / 3);
    // 持續音包絡：短起音 → 維持 → 短收尾（舊版指數衰減會讓音聽起來像滴答聲）
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(peak, start + attack);
    gain.gain.setValueAtTime(peak, start + Math.max(attack, dur - release));
    gain.gain.linearRampToValueAtTime(0, start + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + dur + 0.01);
    const voice: BgmVoice = { osc, gain, start, idx };
    this.bgmVoices.push(voice);
    osc.onended = () => {
      this.bgmVoices = this.bgmVoices.filter((v) => v !== voice);
    };
  }

  // Web Audio 前瞻排程：每 50ms 把未來 200ms 內的音符排進 AudioContext 時鐘（不受 setTimeout 抖動影響）
  private pumpBgm(): void {
    const state = this.bgm;
    if (!state || !state.active) return;
    const micHeld = performance.now() - this.lastMicUse < MIC_HOLD_MS;
    if (this.muted || this.gameMuted || micHeld) {
      if (this.bgmVoices.length > 0 || state.nextTime !== null) this.cancelBgmVoices(0);
      return;
    }
    const ctx = this.getRunningCtx();
    if (!ctx) {
      state.nextTime = null;
      return;
    }
    const now = ctx.currentTime;
    if (state.nextTime === null || state.nextTime < now - 0.05) state.nextTime = now + 0.03;
    if (this.clipUntil > state.nextTime) state.nextTime = this.clipUntil; // 錄音優先，音樂順延
    let guard = 0;
    while (state.nextTime < now + BGM_LOOKAHEAD_S && guard++ < 64) {
      if (state.idx >= state.notes.length) {
        if (state.loop) {
          state.idx = 0;
        } else {
          state.finished = true;
          state.active = false;
          return;
        }
      }
      const [freq, beats] = state.notes[state.idx];
      const dur = (state.tempoMs * Math.max(1, beats)) / 1000;
      if (freq > 0) {
        try {
          this.scheduleBgmVoice(ctx, freq, state.nextTime, dur * BGM_GATE, state.idx);
        } catch {
          // 忽略音訊節點建立失敗
        }
      }
      state.nextTime += dur;
      state.idx++;
    }
  }

  private getClipBuffer(ctx: AudioContext, id: string): AudioBuffer | null {
    const cached = this.clipBuffers.get(id);
    if (cached) return cached;
    const pcm = this.clips[id];
    if (!pcm || pcm.length < 4) return null;
    // 轉成 AudioContext 原生取樣率（部分 WebKit 版本不接受 16 kHz AudioBuffer）
    const rate = ctx.sampleRate || CLIP_SAMPLE_RATE;
    const floats = resampleLinear(pcm16leToFloat32(pcm), CLIP_SAMPLE_RATE, rate);
    const buf = ctx.createBuffer(1, floats.length, rate);
    buf.getChannelData(0).set(floats);
    this.clipBuffers.set(id, buf);
    return buf;
  }

  private stopClipPlayback(): void {
    if (this.clipSource) {
      try {
        this.clipSource.stop();
        this.clipSource.disconnect();
      } catch {
        // ignore
      }
      this.clipSource = null;
    }
    this.clipUntil = 0;
  }

  private playClip(id: string): void {
    const ctx = this.getRunningCtx();
    if (!ctx) return;
    try {
      const buf = this.getClipBuffer(ctx, id);
      if (!buf) return;
      this.stopClipPlayback();
      const src = ctx.createBufferSource();
      const gain = ctx.createGain();
      gain.gain.value = CLIP_GAIN;
      src.buffer = buf;
      src.connect(gain);
      gain.connect(ctx.destination);
      const start = ctx.currentTime + 0.01;
      src.start(start);
      this.clipSource = src;
      this.clipUntil = start + buf.duration;
      src.onended = () => {
        if (this.clipSource === src) {
          this.clipSource = null;
          this.clipUntil = 0;
        }
      };
      // 與實機一致：錄音播放時背景音樂暫停、播完從原位置接續
      this.cancelBgmVoices(start);
      this.pumpBgm();
    } catch {
      // ignore
    }
  }

  private playTone(hzStart: number, hzEnd: number, ms: number, delay = 0): void {
    try {
      const ctx = this.getRunningCtx();
      if (!ctx) return;
      const startAt = ctx.currentTime + delay / 1000;
      const dur = Math.max(0.03, ms / 1000);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      const f0 = Math.max(80, Math.min(4000, hzStart));
      const f1 = Math.max(80, Math.min(4000, hzEnd));
      osc.frequency.setValueAtTime(f0, startAt);
      if (f1 !== f0) {
        osc.frequency.linearRampToValueAtTime(f1, startAt + dur);
      }
      gain.gain.setValueAtTime(SFX_GAIN, startAt);
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(startAt);
      osc.stop(startAt + dur);
    } catch {
      // 忽略瀏覽器尚未互動前的音效限制
    }
  }

  // 處理 Worker 音訊訊息；回傳 true 表示已處理（拆出來方便單元測試）
  public handleAudioMessage(msg: SimWorkerMessage): boolean {
    if (msg.type === 'beep' && typeof msg.freq === 'number') {
      this.playTone(msg.freq, msg.freq, msg.ms || 100, msg.delay || 0);
    } else if (msg.type === 'sweep' && typeof msg.hzStart === 'number' && typeof msg.hzEnd === 'number') {
      this.playTone(msg.hzStart, msg.hzEnd, msg.ms || 120, msg.delay || 0);
    } else if (msg.type === 'bgmStart' && Array.isArray(msg.notes)) {
      this.startBgm(msg.notes, msg.tempoMs || 220, msg.loop ?? true);
    } else if (msg.type === 'bgmStop') {
      this.stopBgm();
    } else if (msg.type === 'bgmPause') {
      this.pauseBgm();
    } else if (msg.type === 'bgmResume') {
      this.resumeBgm();
    } else if (msg.type === 'bgmVolume' && typeof msg.level === 'number') {
      this.bgmVolume = Math.max(0, Math.min(100, msg.level));
    } else if (msg.type === 'gameMute') {
      this.gameMuted = Boolean(msg.muted);
      if (this.gameMuted) {
        this.cancelBgmVoices(0);
        this.stopClipPlayback();
      } else {
        this.pumpBgm();
      }
    } else if (msg.type === 'clip' && typeof msg.id === 'string') {
      this.playClip(msg.id);
    } else if (msg.type === 'clipStop') {
      this.stopClipPlayback();
    } else if (msg.type === 'micUsed') {
      this.lastMicUse = performance.now();
      this.cancelBgmVoices(0);
    } else {
      return false;
    }
    return true;
  }

  // 測試與除錯用：目前背景音樂狀態快照
  public getBgmDebugState(): { active: boolean; idx: number; scheduledVoices: number; volume: number } | null {
    if (!this.bgm) return null;
    return {
      active: this.bgm.active,
      idx: this.bgm.idx,
      scheduledVoices: this.bgmVoices.length,
      volume: this.bgmVolume,
    };
  }

  private attachUnlockListener(): void {
    if (typeof window === 'undefined' || this.unlockListener) return;
    const handler = () => this.unlockAudio();
    this.unlockListener = handler;
    window.addEventListener('pointerdown', handler, true);
    window.addEventListener('keydown', handler, true);
  }

  private detachUnlockListener(): void {
    if (typeof window === 'undefined' || !this.unlockListener) return;
    window.removeEventListener('pointerdown', this.unlockListener, true);
    window.removeEventListener('keydown', this.unlockListener, true);
    this.unlockListener = null;
  }

  private renderCommands(cmds: DrawCmd[]): void {
    const ctx = this.canvas?.getContext('2d');
    if (!ctx) return;
    ctx.textBaseline = 'top';

    for (const cmd of cmds) {
      const kind = cmd[0];
      if (kind === 'clear') {
        ctx.fillStyle = rgb565ToCss(cmd[1]);
        ctx.fillRect(0, 0, 240, 320);
      } else if (kind === 'pixel') {
        ctx.fillStyle = rgb565ToCss(cmd[3]);
        ctx.fillRect(cmd[1], cmd[2], 1, 1);
      } else if (kind === 'rect') {
        const [, x, y, w, h, color, fill] = cmd;
        const css = rgb565ToCss(color);
        if (fill) {
          ctx.fillStyle = css;
          ctx.fillRect(x, y, w, h);
        } else {
          ctx.strokeStyle = css;
          ctx.lineWidth = 1;
          ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1));
        }
      } else if (kind === 'round_rect') {
        const [, x, y, w, h, r, color, fill, border] = cmd;
        drawRoundedRectPath(ctx, x, y, w, h, r);
        if (fill) {
          ctx.fillStyle = rgb565ToCss(color);
          ctx.fill();
        }
        if (!fill || (border !== null && border !== undefined)) {
          ctx.strokeStyle = rgb565ToCss(border ?? color);
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      } else if (kind === 'gradient_v') {
        const [, x, y, w, h, cTop, cBot] = cmd;
        const grad = ctx.createLinearGradient(0, y, 0, y + h);
        grad.addColorStop(0, rgb565ToCss(cTop));
        grad.addColorStop(1, rgb565ToCss(cBot));
        ctx.fillStyle = grad;
        ctx.fillRect(x, y, w, h);
      } else if (kind === 'sprite') {
        const [, grid, sx, sy, palette, scale, flipX] = cmd;
        const sc = Math.max(1, scale);
        for (let ri = 0; ri < grid.length; ri++) {
          const row = grid[ri];
          const n = row.length;
          for (let ci = 0; ci < n; ci++) {
            const ch = row[flipX ? n - 1 - ci : ci];
            if (ch === '.' || ch === ' ') continue;
            const col565 = palette[ch];
            if (col565 === undefined) continue;
            ctx.fillStyle = rgb565ToCss(col565);
            ctx.fillRect(sx + ci * sc, sy + ri * sc, sc, sc);
          }
        }
      } else if (kind === 'bitmap') {
        const [, id, bx, by, scale, flipX] = cmd;
        const bmp = this.bitmaps[id];
        const sc = Math.max(1, scale);
        if (!bmp) {
          // 尚未編譯或找無貼圖時顯示柔和星標佔位
          ctx.strokeStyle = rgb565ToCss(0xfea0);
          ctx.strokeRect(bx + 4, by + 4, 24 * sc, 24 * sc);
        } else {
          const palCss = bmp.palette565.map((c) => rgb565ToCss(c));
          for (let ri = 0; ri < bmp.height; ri++) {
            const rowBytes = bmp.rowsRle[ri];
            if (!rowBytes) continue;
            const py = by + ri * sc;
            let col = 0;
            for (let k = 0; k < rowBytes.length; k++) {
              const b = rowBytes[k];
              const run = (b >> 5) + 1;
              const cidx = b & 0x1f;
              if (cidx !== 0) {
                ctx.fillStyle = palCss[cidx];
                const px = flipX ? bx + (bmp.width - col - run) * sc : bx + col * sc;
                ctx.fillRect(px, py, run * sc, sc);
              }
              col += run;
            }
          }
        }
      } else if (kind === 'line') {
        const [, x0, y0, x1, y1, color] = cmd;
        ctx.strokeStyle = rgb565ToCss(color);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x0 + 0.5, y0 + 0.5);
        ctx.lineTo(x1 + 0.5, y1 + 0.5);
        ctx.stroke();
      } else if (kind === 'circle') {
        const [, cx, cy, r, color, fill] = cmd;
        const css = rgb565ToCss(color);
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(0, r), 0, Math.PI * 2);
        if (fill) {
          ctx.fillStyle = css;
          ctx.fill();
        } else {
          ctx.strokeStyle = css;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      } else if (kind === 'text') {
        // pxSize 已由 Python shim 正規化為 12 / 16 / 24 或 16*mul
        const [, str, x, y, color, pxSize, bg] = cmd;
        const fontPx = pxSize === 12 ? 11 : pxSize === 24 ? 22 : Math.round((15 * pxSize) / 16);
        ctx.font = `bold ${fontPx}px "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", monospace`;
        if (bg !== null && bg !== undefined) {
          const width = ctx.measureText(str).width;
          ctx.fillStyle = rgb565ToCss(bg);
          ctx.fillRect(x, y, Math.ceil(width), pxSize);
        }
        ctx.fillStyle = rgb565ToCss(color);
        ctx.fillText(str, x, y + (pxSize === 12 ? 0 : 1));
      }
    }
  }

  private getSavedStorage(): Record<string, unknown> {
    if (this.storageKey === null) return { ...this.ephemeralStorage };
    try {
      const raw = localStorage.getItem(this.storageKey);
      return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }

  private clearWatchdog(): void {
    if (this.watchdogTimer !== null) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  public stop(): void {
    this.clearWatchdog();
    this.stopBgm();
    this.stopClipPlayback();
    this.detachUnlockListener();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.settleWaiters(false);
    this.onStatusChange?.('stopped');
  }

  // 結束所有等待中的 waitForReady／waitForFirstFrame／fastForward
  private settleWaiters(ok: boolean): void {
    const ready = this.readyWaiters;
    const frames = this.frameWaiters;
    this.readyWaiters = [];
    this.frameWaiters = [];
    ready.forEach((r) => r(ok));
    frames.forEach((r) => r(ok));
    const ticks = [...this.pendingTicks.values()];
    this.pendingTicks.clear();
    ticks.forEach((r) => r(null));
  }

  private fail(info: SimErrorInfo): void {
    this.hasFailed = true;
    this.clearWatchdog();
    this.stopBgm();
    this.onStatusChange?.('error');
    this.onError?.(info);
    this.settleWaiters(false);
  }

  private waitFor(list: Array<(ok: boolean) => void>, done: boolean, timeoutMs: number): Promise<boolean> {
    if (done) return Promise.resolve(true);
    if (this.hasFailed || !this.worker) return Promise.resolve(false);
    return new Promise((resolve) => {
      let settled = false;
      const t = setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve(false);
      }, timeoutMs);
      list.push((ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(t);
        resolve(ok);
      });
    });
  }

  /** 等到 WASM 載入完成（收到 ready）；逾時或出錯回傳 false */
  public waitForReady(timeoutMs = this.bootTimeoutMs): Promise<boolean> {
    return this.waitFor(this.readyWaiters, this.isReady, timeoutMs);
  }

  /** 等到收到第一個畫面事件；逾時或出錯回傳 false */
  public waitForFirstFrame(timeoutMs = 3000): Promise<boolean> {
    return this.waitFor(this.frameWaiters, this.framesSeen > 0, timeoutMs);
  }

  /** 快轉 N 幀（可穿插按鍵），回傳實際執行幀數與每幀最長耗時；Worker 不在或出錯回傳 null */
  public fastForward(
    frames: number,
    opts: { dtMs?: number; buttons?: Array<{ frame: number; btn: SimButton; ev: SimButtonEvent }>; timeoutMs?: number } = {}
  ): Promise<FastForwardResult | null> {
    if (!this.worker || this.hasFailed) return Promise.resolve(null);
    const requestId = ++this.tickSeq;
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        this.pendingTicks.delete(requestId);
        // 快轉逾時代表 Worker 卡在某一幀：讓看門狗立即接手終止
        this.lastHeartbeat = 0;
        resolve(null);
      }, opts.timeoutMs ?? 8000);
      this.pendingTicks.set(requestId, (r) => {
        clearTimeout(t);
        resolve(r);
      });
      // 快轉是同步長任務，期間主執行緒收不到心跳：先把心跳時間往後推，避免被看門狗誤判
      this.lastHeartbeat = Date.now() + (opts.timeoutMs ?? 8000);
      this.worker?.postMessage({ type: 'tick', requestId, frames, dtMs: opts.dtMs ?? 50, buttons: opts.buttons ?? [] });
    });
  }

  /** 是否已收到 ready（WASM 載入完成） */
  public get ready(): boolean {
    return this.isReady;
  }

  public run(code: string, bitmaps?: Record<string, CompiledBitmap>, media?: SimMediaPayload): void {
    this.stop();
    if (bitmaps) {
      this.bitmaps = bitmaps;
    }
    this.setClips(media?.clips ?? {});
    this.gameMuted = false;
    this.lastMicUse = -Infinity;
    this.attachUnlockListener();
    this.unlockAudio();
    this.onStatusChange?.('booting');

    const worker = new Worker(new URL('./micropythonWorker.ts', import.meta.url), {
      type: 'module',
    });
    this.worker = worker;
    this.isReady = false;
    this.framesSeen = 0;
    this.hasFailed = false;
    const bootStartedAt = Date.now();
    this.lastHeartbeat = bootStartedAt;

    // 看門狗分兩段：
    // 1) 收到 ready 之前是 WASM 下載與初始化（慢手機冷啟動可能好幾秒），只套用較長的 bootTimeoutMs；
    // 2) 收到 ready 之後才開始 3.5 秒無心跳判定（使用者程式的無窮阻塞迴圈），保護手機與瀏覽器不閃退。
    this.watchdogTimer = setInterval(() => {
      const now = Date.now();
      if (!this.isReady) {
        if (now - bootStartedAt > this.bootTimeoutMs) {
          if (this.worker) {
            this.worker.terminate();
            this.worker = null;
          }
          this.fail(translateErrorToKidFriendly('Simulator boot timeout: 模擬器引擎載入太久，請檢查網路後重新執行'));
        }
        return;
      }
      if (now - this.lastHeartbeat > this.heartbeatTimeoutMs) {
        if (this.worker) {
          this.worker.terminate();
          this.worker = null;
        }
        this.detachUnlockListener();
        this.stopClipPlayback();
        this.fail(translateErrorToKidFriendly('Execution timeout: 程式可能陷入無窮迴圈或阻塞超過 3 秒'));
      }
    }, 600);

    worker.onmessage = (event: MessageEvent) => {
      const msg = event.data as SimWorkerMessage & {
        requestId?: number;
        frames?: number;
        maxFrameMs?: number;
        totalMs?: number;
        loopActive?: boolean;
      };
      if (this.handleAudioMessage(msg)) return;

      if (msg.type === 'ready') {
        this.isReady = true;
        this.lastHeartbeat = Date.now();
        this.onStatusChange?.('running');
        const waiters = this.readyWaiters;
        this.readyWaiters = [];
        waiters.forEach((w) => w(true));
      } else if (msg.type === 'heartbeat') {
        this.lastHeartbeat = Math.max(this.lastHeartbeat, Date.now());
      } else if (msg.type === 'frame' && msg.cmds) {
        this.lastHeartbeat = Math.max(this.lastHeartbeat, Date.now());
        this.renderCommands(msg.cmds);
        this.framesSeen++;
        if (this.framesSeen === 1) {
          const waiters = this.frameWaiters;
          this.frameWaiters = [];
          waiters.forEach((w) => w(true));
        }
      } else if (msg.type === 'tickDone') {
        const cb = typeof msg.requestId === 'number' ? this.pendingTicks.get(msg.requestId) : undefined;
        if (cb && typeof msg.requestId === 'number') {
          this.pendingTicks.delete(msg.requestId);
          this.lastHeartbeat = Date.now();
          cb({
            frames: msg.frames ?? 0,
            maxFrameMs: msg.maxFrameMs ?? 0,
            totalMs: msg.totalMs ?? 0,
            loopActive: Boolean(msg.loopActive),
          });
        }
      } else if (msg.type === 'storageUpdate' && msg.data) {
        if (this.storageKey === null) {
          this.ephemeralStorage = { ...msg.data };
        } else {
          try {
            localStorage.setItem(this.storageKey, JSON.stringify(msg.data));
          } catch {
            // 忽略私密瀏覽限制
          }
        }
      } else if (msg.type === 'stdout' || msg.type === 'stderr') {
        if (msg.line) this.onLog?.(msg.line);
      } else if (msg.type === 'error') {
        this.fail(translateErrorToKidFriendly(msg.traceback || '未知執行錯誤'));
      }
    };

    worker.onerror = (err) => {
      this.fail(translateErrorToKidFriendly(err.message || '模擬器載入失敗'));
    };

    // 計算絕對基底 URL，確保相對路徑託管下 Worker 也能正確抓到 ./wasm/micropython.mjs
    const baseUrl = new URL('./', window.location.href).href;
    worker.postMessage({
      type: 'run',
      baseUrl,
      code,
      storage: this.getSavedStorage(),
      muted: this.muted,
      level: this.micLevel,
      mediaPy: media?.mediaPy,
      heapLimitBytes: this.heapLimitBytes,
    });
  }

  public sendButton(btn: SimButton, ev: SimButtonEvent): void {
    // 按鍵通常來自使用者手勢：順便解除 AudioContext 自動播放限制
    this.unlockAudio();
    this.worker?.postMessage({ type: 'button', btn, ev });
  }

  public captureThumbnail(): string | undefined {
    if (!this.canvas) return undefined;
    try {
      return this.canvas.toDataURL('image/png');
    } catch {
      return undefined;
    }
  }
}
