import React from 'react';
import {
  CLIP_SAMPLE_RATE,
  MAX_CLIP_MS,
  computeWaveformPeaks,
  detectSilenceBounds,
  mixToMono,
  processRecording,
  resampleLinear,
  type ClipEffect,
} from '../../services/audioClip';
import { t } from '../i18n/locale';

// 錄音棚引擎：麥克風擷取 → 重取樣到 16 kHz → 自動剪靜音 → 剪頭尾／變聲 → 產出掌機用 PCM。
// 與 MagicRecorderModal 使用同一組 audioClip 服務函式（行為一致）；之後可讓該元件也改用這個 hook。
export type RecPhase = 'idle' | 'recording' | 'ready';

function getAudioCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  return window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext || null;
}

export interface ClipRecorder {
  phase: RecPhase;
  elapsedMs: number;
  totalMs: number;
  trimStartMs: number;
  trimEndMs: number;
  effect: ClipEffect;
  peaks: number[];
  error: string | null;
  processed: { pcm: Uint8Array; durationMs: number } | null;
  start: () => Promise<void>;
  stop: () => void;
  reset: () => void;
  play: () => void;
  setTrim: (startMs: number, endMs: number) => void;
  setEffect: (e: ClipEffect) => void;
}

export function useClipRecorder(): ClipRecorder {
  const [phase, setPhase] = React.useState<RecPhase>('idle');
  const [elapsedMs, setElapsedMs] = React.useState(0);
  const [raw, setRaw] = React.useState<Float32Array | null>(null);
  const [trimStartMs, setTrimStartMs] = React.useState(0);
  const [trimEndMs, setTrimEndMs] = React.useState(0);
  const [effect, setEffect] = React.useState<ClipEffect>('none');
  const [error, setError] = React.useState<string | null>(null);

  const cap = React.useRef<{
    stream: MediaStream;
    ctx: AudioContext;
    proc: ScriptProcessorNode;
    chunks: Float32Array[];
    timer: ReturnType<typeof setInterval>;
  } | null>(null);
  const playCtx = React.useRef<AudioContext | null>(null);

  const totalMs = raw ? Math.round((raw.length * 1000) / CLIP_SAMPLE_RATE) : 0;
  const processed = React.useMemo(() => {
    if (!raw || raw.length === 0) return null;
    const p = processRecording(raw, CLIP_SAMPLE_RATE, { trimStartMs, trimEndMs, autoTrimSilence: false, effect });
    return { pcm: p.pcm, durationMs: p.durationMs };
  }, [raw, trimStartMs, trimEndMs, effect]);
  const peaks = React.useMemo(() => (raw ? computeWaveformPeaks(raw, 40) : []), [raw]);

  const release = React.useCallback(() => {
    const c = cap.current;
    if (!c) return null;
    clearInterval(c.timer);
    try {
      c.proc.disconnect();
    } catch {
      /* ignore */
    }
    c.stream.getTracks().forEach((tr) => tr.stop());
    const rate = c.ctx.sampleRate;
    void c.ctx.close().catch(() => undefined);
    cap.current = null;
    return { chunks: c.chunks, rate };
  }, []);

  const stop = React.useCallback(() => {
    const res = release();
    if (!res) return;
    const total = res.chunks.reduce((n, c) => n + c.length, 0);
    const merged = new Float32Array(total);
    let off = 0;
    for (const c of res.chunks) {
      merged.set(c, off);
      off += c.length;
    }
    const maxIn = Math.round((res.rate * MAX_CLIP_MS) / 1000);
    const mono = resampleLinear(merged.subarray(0, maxIn), res.rate, CLIP_SAMPLE_RATE);
    setRaw(mono);
    const b = detectSilenceBounds(mono);
    const lenMs = Math.round((mono.length * 1000) / CLIP_SAMPLE_RATE);
    if (b.end > b.start) {
      setTrimStartMs(Math.round((b.start * 1000) / CLIP_SAMPLE_RATE));
      setTrimEndMs(Math.round((b.end * 1000) / CLIP_SAMPLE_RATE));
    } else {
      setTrimStartMs(0);
      setTrimEndMs(lenMs);
    }
    setPhase('ready');
  }, [release]);

  React.useEffect(() => () => void release(), [release]);

  const start = React.useCallback(async () => {
    setError(null);
    const Ctor = getAudioCtor();
    if (!navigator.mediaDevices?.getUserMedia || !Ctor) {
      setError(t('rec.errNoSupport'));
      return;
    }
    // iOS Safari：AudioContext 必須在點擊手勢內同步建立並 resume
    const ctx = new Ctor();
    const resumed = ctx.state === 'suspended' ? ctx.resume().catch(() => undefined) : Promise.resolve();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      await resumed;
      const source = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(4096, source.channelCount > 1 ? 2 : 1, 1);
      const chunks: Float32Array[] = [];
      proc.onaudioprocess = (ev) => {
        const chs: Float32Array[] = [];
        for (let c = 0; c < ev.inputBuffer.numberOfChannels; c++) chs.push(new Float32Array(ev.inputBuffer.getChannelData(c)));
        chunks.push(mixToMono(chs));
      };
      const mute = ctx.createGain();
      mute.gain.value = 0;
      source.connect(proc);
      proc.connect(mute);
      mute.connect(ctx.destination);
      const startedAt = performance.now();
      const timer = setInterval(() => {
        const ms = performance.now() - startedAt;
        setElapsedMs(Math.min(MAX_CLIP_MS, ms));
        if (ms >= MAX_CLIP_MS + 120) stop();
      }, 50);
      cap.current = { stream, ctx, proc, chunks, timer };
      setElapsedMs(0);
      setRaw(null);
      setPhase('recording');
    } catch {
      void ctx.close().catch(() => undefined);
      setError(t('rec.errNoMic'));
    }
  }, [stop]);

  const reset = React.useCallback(() => {
    release();
    setRaw(null);
    setPhase('idle');
    setElapsedMs(0);
    setEffect('none');
  }, [release]);

  const play = React.useCallback(() => {
    const Ctor = getAudioCtor();
    if (!Ctor || !processed) return;
    try {
      if (!playCtx.current) playCtx.current = new Ctor();
      const ctx = playCtx.current;
      if (ctx.state === 'suspended') void ctx.resume();
      const f32 = new Float32Array(processed.pcm.length / 2);
      const dv = new DataView(processed.pcm.buffer, processed.pcm.byteOffset, processed.pcm.byteLength);
      for (let i = 0; i < f32.length; i++) f32[i] = dv.getInt16(i * 2, true) / 32768;
      const native = resampleLinear(f32, CLIP_SAMPLE_RATE, ctx.sampleRate);
      const buf = ctx.createBuffer(1, native.length, ctx.sampleRate);
      buf.getChannelData(0).set(native);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      gain.gain.value = 0.9;
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start();
    } catch {
      /* ignore */
    }
  }, [processed]);

  const setTrim = React.useCallback((s: number, e: number) => {
    setTrimStartMs(Math.round(s));
    setTrimEndMs(Math.round(e));
  }, []);

  return { phase, elapsedMs, totalMs, trimStartMs, trimEndMs, effect, peaks, error, processed, start, stop, reset, play, setTrim, setEffect };
}
