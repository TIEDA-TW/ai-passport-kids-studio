import { describe, expect, it } from 'vitest';
import {
  CLIP_SAMPLE_RATE,
  MAX_CLIP_SAMPLES,
  applyClipEffect,
  computeWaveformPeaks,
  detectSilenceBounds,
  floatToPcm16le,
  mixToMono,
  normalizePeak,
  pcm16leToFloat32,
  pcmDurationMs,
  processRecording,
  resampleLinear,
} from '../src/services/audioClip';

function sine(freq: number, rate: number, ms: number, amp = 0.5): Float32Array {
  const n = Math.round((rate * ms) / 1000);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / rate);
  return out;
}

function zeroCrossFreq(s: Float32Array, rate: number): number {
  let crossings = 0;
  for (let i = 1; i < s.length; i++) if (s[i - 1] < 0 && s[i] >= 0) crossings++;
  return (crossings * rate) / s.length;
}

describe('audioClip 錄音 PCM 處理', () => {
  it('48 kHz → 16 kHz 重取樣：長度 1/3、頻率不變', () => {
    const src = sine(440, 48000, 500);
    const out = resampleLinear(src, 48000, CLIP_SAMPLE_RATE);
    expect(out.length).toBe(8000);
    expect(Math.abs(zeroCrossFreq(out, CLIP_SAMPLE_RATE) - 440)).toBeLessThan(6);
    // 44.1 kHz 也可以
    expect(resampleLinear(sine(440, 44100, 1000), 44100, 16000).length).toBe(16000);
  });

  it('降頻時有簡易低通：超過 8 kHz 奈奎斯特頻率的 12 kHz 雜訊被大幅衰減（避免混疊成 4 kHz 怪聲）', () => {
    const hf = sine(12000, 48000, 200, 0.5);
    const out = resampleLinear(hf, 48000, 16000);
    let peak = 0;
    for (const v of out) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeLessThan(0.3);
  });

  it('立體聲混成單聲道', () => {
    const m = mixToMono([new Float32Array([1, 0.5]), new Float32Array([0, 0.5])]);
    expect(Array.from(m)).toEqual([0.5, 0.5]);
  });

  it('頭尾靜音偵測與正規化', () => {
    const s = new Float32Array(16000);
    s.set(sine(300, 16000, 300, 0.1), 4000); // 0.25s 開始、0.3 秒聲音
    const b = detectSilenceBounds(s);
    expect(b.start).toBeGreaterThan(3000);
    expect(b.start).toBeLessThan(4000);
    expect(b.end).toBeGreaterThan(8800);
    expect(b.end).toBeLessThan(10000);
    expect(detectSilenceBounds(new Float32Array(1000))).toEqual({ start: 0, end: 0 });
    const n = normalizePeak(sine(300, 16000, 100, 0.1));
    let peak = 0;
    for (const v of n) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeCloseTo(0.6, 2);
  });

  it('s16le PCM 往返轉換誤差 < 1/16384，且長度 = 取樣數 × 2', () => {
    const s = new Float32Array([0, 0.5, -0.5, 1, -1, 0.25]);
    const pcm = floatToPcm16le(s);
    expect(pcm.length).toBe(12);
    expect(pcm[6]).toBe(0xff);
    expect(pcm[7]).toBe(0x7f); // 1.0 → 32767 小端
    const back = pcm16leToFloat32(pcm);
    for (let i = 0; i < s.length; i++) expect(Math.abs(back[i] - s[i])).toBeLessThan(1 / 16384);
    expect(pcmDurationMs(new Uint8Array(32000))).toBe(1000);
  });

  it('完整流程：剪裁、去靜音、上限 3 秒（96000 bytes）、正規化', () => {
    const long = sine(500, 48000, 4000, 0.2);
    const r = processRecording(long, 48000, {});
    expect(r.samples.length).toBe(MAX_CLIP_SAMPLES);
    expect(r.pcm.length).toBe(96000);
    expect(r.durationMs).toBe(3000);
    const trimmed = processRecording(long, 48000, { trimStartMs: 500, trimEndMs: 1500, autoTrimSilence: false });
    expect(trimmed.durationMs).toBe(1000);
  });

  it('變聲效果：小松鼠變短變高、大怪獸變長、機器人長度不變', () => {
    const s = sine(300, 16000, 1000);
    expect(applyClipEffect(s, 'chipmunk').length).toBeLessThan(s.length * 0.7);
    expect(applyClipEffect(s, 'monster').length).toBeGreaterThan(s.length * 1.3);
    expect(applyClipEffect(s, 'robot').length).toBe(s.length);
    expect(applyClipEffect(s, 'echo').length).toBeGreaterThan(s.length);
    expect(computeWaveformPeaks(s, 10)).toHaveLength(10);
  });
});
