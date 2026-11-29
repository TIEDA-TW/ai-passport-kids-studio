// 錄音片段數位訊號處理（純函式，可在 jsdom 單元測試）
//
// 格式決策：16 kHz、16-bit 有號小端 (s16le)、單聲道 PCM
// - 與實機 I2S(0) 設定（rate=16000, bits=16, MONO）完全相同，裝置端只要 readinto → I2S.write，
//   零格式轉換。MicroPython 在 ESP32-C3 上逐取樣轉換（8-bit→16-bit 或 8k→16k 升頻）每秒需處理
//   16000 個取樣，純 Python 迴圈會吃掉大量 CPU 並拖慢遊戲，因此不採用 8 kHz / 8-bit。
// - 代價是檔案較大：每秒 32 KB，3 秒上限 = 96 KB；每作品最多 6 段 ≈ 576 KB，
//   遠小於 VFS 分區 5 MiB，且裝置以 1 KB 緩衝分塊讀取，不佔 RAM。

export const CLIP_SAMPLE_RATE = 16000;
export const MAX_CLIP_MS = 3000;
export const MAX_CLIP_SAMPLES = (CLIP_SAMPLE_RATE * MAX_CLIP_MS) / 1000;
export const MAX_CLIPS_PER_PROJECT = 6;
export const CLIP_TARGET_PEAK = 0.6;

export type ClipEffect = 'none' | 'robot' | 'chipmunk' | 'monster' | 'echo';

export const CLIP_EFFECTS: Array<{ id: ClipEffect; label: string; emoji: string }> = [
  { id: 'none', label: '原聲', emoji: '🎤' },
  { id: 'robot', label: '機器人', emoji: '🤖' },
  { id: 'chipmunk', label: '小松鼠', emoji: '🐿️' },
  { id: 'monster', label: '大怪獸', emoji: '👹' },
  { id: 'echo', label: '山谷回音', emoji: '⛰️' },
];

export function mixToMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  if (channels.length === 1) return new Float32Array(channels[0]);
  const n = Math.min(...channels.map((c) => c.length));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (const ch of channels) sum += ch[i];
    out[i] = sum / channels.length;
  }
  return out;
}

// 線性內插重取樣；降頻時先做與比例同寬的盒狀平均（簡易低通）避免混疊
export function resampleLinear(input: Float32Array, inRate: number, outRate: number): Float32Array {
  if (input.length === 0 || inRate <= 0 || outRate <= 0) return new Float32Array(0);
  if (inRate === outRate) return new Float32Array(input);
  let src = input;
  const ratio = inRate / outRate;
  if (ratio > 1.0001) {
    const w = Math.max(1, Math.round(ratio));
    if (w > 1) {
      const filtered = new Float32Array(input.length);
      let acc = 0;
      for (let i = 0; i < input.length; i++) {
        acc += input[i];
        if (i >= w) acc -= input[i - w];
        filtered[i] = acc / Math.min(i + 1, w);
      }
      // 盒狀平均造成 (w-1)/2 取樣延遲，於取樣位置補償
      src = filtered;
    }
  }
  const outLen = Math.max(1, Math.floor((input.length * outRate) / inRate));
  const out = new Float32Array(outLen);
  const delay = ratio > 1.0001 ? (Math.max(1, Math.round(ratio)) - 1) / 2 : 0;
  for (let i = 0; i < outLen; i++) {
    const pos = Math.min(src.length - 1, i * ratio + delay);
    const i0 = Math.floor(pos);
    const i1 = Math.min(src.length - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = src[i0] * (1 - frac) + src[i1] * frac;
  }
  return out;
}

// 以 10ms 視窗 RMS 偵測頭尾靜音；回傳保留範圍 [start, end)（含 padMs 緩衝）
export function detectSilenceBounds(
  samples: Float32Array,
  rate = CLIP_SAMPLE_RATE,
  opts?: { threshold?: number; windowMs?: number; padMs?: number }
): { start: number; end: number } {
  const threshold = opts?.threshold ?? 0.02;
  const win = Math.max(1, Math.round(((opts?.windowMs ?? 10) * rate) / 1000));
  const pad = Math.round(((opts?.padMs ?? 40) * rate) / 1000);
  const n = samples.length;
  if (n === 0) return { start: 0, end: 0 };
  const loud = (from: number): boolean => {
    let sum = 0;
    const to = Math.min(n, from + win);
    for (let i = from; i < to; i++) sum += samples[i] * samples[i];
    return Math.sqrt(sum / Math.max(1, to - from)) >= threshold;
  };
  let first = -1;
  for (let i = 0; i < n; i += win) {
    if (loud(i)) {
      first = i;
      break;
    }
  }
  if (first < 0) return { start: 0, end: 0 };
  let last = first;
  for (let i = Math.floor((n - 1) / win) * win; i >= first; i -= win) {
    if (loud(i)) {
      last = Math.min(n, i + win);
      break;
    }
  }
  return { start: Math.max(0, first - pad), end: Math.min(n, last + pad) };
}

export function sliceMs(samples: Float32Array, startMs: number, endMs: number, rate = CLIP_SAMPLE_RATE): Float32Array {
  const s = Math.max(0, Math.min(samples.length, Math.round((startMs * rate) / 1000)));
  const e = Math.max(s, Math.min(samples.length, Math.round((endMs * rate) / 1000)));
  return samples.slice(s, e);
}

// 峰值正規化（限制最大放大倍率，避免把底噪放大成爆音）
export function normalizePeak(samples: Float32Array, target = CLIP_TARGET_PEAK, maxGain = 8): Float32Array {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  const out = new Float32Array(samples.length);
  if (peak < 1e-6) return out;
  const gain = Math.min(maxGain, target / peak);
  for (let i = 0; i < samples.length; i++) out[i] = samples[i] * gain;
  return out;
}

export function fadeEdges(samples: Float32Array, rate = CLIP_SAMPLE_RATE, ms = 8): Float32Array {
  const out = new Float32Array(samples);
  const n = Math.min(Math.floor(out.length / 2), Math.round((ms * rate) / 1000));
  for (let i = 0; i < n; i++) {
    const g = i / n;
    out[i] *= g;
    out[out.length - 1 - i] *= g;
  }
  return out;
}

// 變聲效果：機器人（環形調變 + 降位元）、小松鼠（加速升調）、大怪獸（減速降調）、回音
export function applyClipEffect(samples: Float32Array, effect: ClipEffect, rate = CLIP_SAMPLE_RATE): Float32Array {
  if (effect === 'robot') {
    const out = new Float32Array(samples.length);
    const w = (2 * Math.PI * 55) / rate;
    for (let i = 0; i < samples.length; i++) {
      const v = samples[i] * (0.35 + 0.65 * Math.sin(w * i));
      out[i] = Math.round(v * 24) / 24;
    }
    return out;
  }
  if (effect === 'chipmunk') return resampleLinear(samples, rate * 1.5, rate);
  if (effect === 'monster') return resampleLinear(samples, rate * 0.72, rate);
  if (effect === 'echo') {
    const d = Math.round(0.14 * rate);
    const out = new Float32Array(samples.length + d * 2);
    for (let i = 0; i < samples.length; i++) {
      out[i] += samples[i];
      out[i + d] += samples[i] * 0.45;
      out[i + d * 2] += samples[i] * 0.2;
    }
    return out;
  }
  return new Float32Array(samples);
}

export function floatToPcm16le(samples: Float32Array): Uint8Array {
  const out = new Uint8Array(samples.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, Math.round(v < 0 ? v * 32768 : v * 32767), true);
  }
  return out;
}

export function pcm16leToFloat32(pcm: Uint8Array): Float32Array {
  const n = Math.floor(pcm.length / 2);
  const out = new Float32Array(n);
  const view = new DataView(pcm.buffer, pcm.byteOffset, n * 2);
  for (let i = 0; i < n; i++) out[i] = view.getInt16(i * 2, true) / 32768;
  return out;
}

export function pcmDurationMs(pcm: Uint8Array, rate = CLIP_SAMPLE_RATE): number {
  return Math.round(((pcm.length / 2) * 1000) / rate);
}

export interface ProcessClipOptions {
  /** 手動剪頭（毫秒，以 16 kHz 重取樣後的時間軸計） */
  trimStartMs?: number;
  /** 手動剪尾（毫秒）；未提供 = 到結尾 */
  trimEndMs?: number;
  autoTrimSilence?: boolean;
  effect?: ClipEffect;
}

// 完整處理流程：重取樣 16 kHz → 手動剪裁 → 自動去頭尾靜音 → 變聲 → 正規化 → 3 秒上限 → 淡入淡出 → s16le
export function processRecording(
  mono: Float32Array,
  inRate: number,
  opts: ProcessClipOptions = {}
): { pcm: Uint8Array; samples: Float32Array; durationMs: number } {
  let s = resampleLinear(mono, inRate, CLIP_SAMPLE_RATE);
  if (opts.trimStartMs !== undefined || opts.trimEndMs !== undefined) {
    const total = (s.length * 1000) / CLIP_SAMPLE_RATE;
    s = sliceMs(s, opts.trimStartMs ?? 0, opts.trimEndMs ?? total);
  }
  if (opts.autoTrimSilence !== false) {
    const b = detectSilenceBounds(s);
    if (b.end > b.start) s = s.slice(b.start, b.end);
  }
  s = applyClipEffect(s, opts.effect ?? 'none');
  s = normalizePeak(s);
  if (s.length > MAX_CLIP_SAMPLES) s = s.slice(0, MAX_CLIP_SAMPLES);
  s = fadeEdges(s);
  const pcm = floatToPcm16le(s);
  return { pcm, samples: s, durationMs: pcmDurationMs(pcm) };
}

// UI 波形：每個桶取絕對值峰值（0~1）
export function computeWaveformPeaks(samples: Float32Array, buckets = 120): number[] {
  const out: number[] = [];
  if (samples.length === 0) return new Array(buckets).fill(0);
  const size = samples.length / buckets;
  for (let b = 0; b < buckets; b++) {
    const from = Math.floor(b * size);
    const to = Math.max(from + 1, Math.floor((b + 1) * size));
    let peak = 0;
    for (let i = from; i < to && i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
    out.push(Math.min(1, peak));
  }
  return out;
}
