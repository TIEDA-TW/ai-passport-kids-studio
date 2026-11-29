import React from 'react';
import { Check, Mic, Play, Square, Trash2, X } from 'lucide-react';
import { triggerHaptic } from '../hooks/usePwaInstall';
import {
  CLIP_EFFECTS,
  CLIP_SAMPLE_RATE,
  MAX_CLIPS_PER_PROJECT,
  MAX_CLIP_MS,
  computeWaveformPeaks,
  detectSilenceBounds,
  mixToMono,
  pcm16leToFloat32,
  processRecording,
  resampleLinear,
  type ClipEffect,
} from '../services/audioClip';
import type { ProjectRecording, RecordingTag } from '../types/app';

export interface RecorderSavePayload {
  name: string;
  tag: RecordingTag;
  pcm: Uint8Array;
  durationMs: number;
  effect: ClipEffect;
}

interface MagicRecorderModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** 目前作品的錄音（最多 6 段） */
  recordings: ProjectRecording[];
  onSaveRecording: (payload: RecorderSavePayload) => Promise<void> | void;
  onDeleteRecording: (id: string) => void;
  onUpdateRecording?: (id: string, patch: { name?: string; tag?: RecordingTag }) => void;
}

export const RECORDING_TAG_LABELS: Record<RecordingTag, { label: string; emoji: string }> = {
  score: { label: '得分時', emoji: '⭐' },
  start: { label: '遊戲開始', emoji: '🚩' },
  gameover: { label: '遊戲結束', emoji: '🏁' },
  custom: { label: '自訂', emoji: '✨' },
};

type RecState = 'idle' | 'recording' | 'ready';

function getAudioCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
    null
  );
}

// 魔法錄音室：最長 3 秒、剪頭尾、變聲、試聽，轉成掌機 16 kHz / 16-bit 單聲道 PCM
export const MagicRecorderModal: React.FC<MagicRecorderModalProps> = ({
  isOpen,
  onClose,
  recordings,
  onSaveRecording,
  onDeleteRecording,
  onUpdateRecording,
}) => {
  const [recState, setRecState] = React.useState<RecState>('idle');
  const [elapsedMs, setElapsedMs] = React.useState(0);
  const [raw16k, setRaw16k] = React.useState<Float32Array | null>(null);
  const [trimStartMs, setTrimStartMs] = React.useState(0);
  const [trimEndMs, setTrimEndMs] = React.useState(0);
  const [effect, setEffect] = React.useState<ClipEffect>('none');
  const [name, setName] = React.useState('我的聲音');
  const [tag, setTag] = React.useState<RecordingTag>('score');
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  const captureRef = React.useRef<{
    stream: MediaStream;
    ctx: AudioContext;
    proc: ScriptProcessorNode;
    chunks: Float32Array[];
    startedAt: number;
    timer: ReturnType<typeof setInterval>;
  } | null>(null);
  const playCtxRef = React.useRef<AudioContext | null>(null);

  const isFull = recordings.length >= MAX_CLIPS_PER_PROJECT;
  const totalMs = raw16k ? Math.round((raw16k.length * 1000) / CLIP_SAMPLE_RATE) : 0;

  const processed = React.useMemo(() => {
    if (!raw16k || raw16k.length === 0) return null;
    return processRecording(raw16k, CLIP_SAMPLE_RATE, {
      trimStartMs,
      trimEndMs,
      autoTrimSilence: false,
      effect,
    });
  }, [raw16k, trimStartMs, trimEndMs, effect]);

  const peaks = React.useMemo(() => (raw16k ? computeWaveformPeaks(raw16k, 90) : []), [raw16k]);

  const releaseCapture = React.useCallback(() => {
    const cap = captureRef.current;
    if (!cap) return null;
    clearInterval(cap.timer);
    try {
      cap.proc.disconnect();
    } catch {
      // ignore
    }
    cap.stream.getTracks().forEach((t) => t.stop());
    const rate = cap.ctx.sampleRate;
    void cap.ctx.close().catch(() => undefined);
    captureRef.current = null;
    return { chunks: cap.chunks, rate };
  }, []);

  const finishRecording = React.useCallback(() => {
    const res = releaseCapture();
    if (!res) return;
    const total = res.chunks.reduce((n, c) => n + c.length, 0);
    const merged = new Float32Array(total);
    let off = 0;
    for (const c of res.chunks) {
      merged.set(c, off);
      off += c.length;
    }
    const maxIn = Math.round((res.rate * MAX_CLIP_MS) / 1000);
    const mono16k = resampleLinear(merged.subarray(0, maxIn), res.rate, CLIP_SAMPLE_RATE);
    setRaw16k(mono16k);
    // 預設用自動靜音偵測幫忙剪頭尾，學生可再用滑桿微調
    const b = detectSilenceBounds(mono16k);
    const lenMs = Math.round((mono16k.length * 1000) / CLIP_SAMPLE_RATE);
    if (b.end > b.start) {
      setTrimStartMs(Math.round((b.start * 1000) / CLIP_SAMPLE_RATE));
      setTrimEndMs(Math.round((b.end * 1000) / CLIP_SAMPLE_RATE));
    } else {
      setTrimStartMs(0);
      setTrimEndMs(lenMs);
    }
    setRecState('ready');
  }, [releaseCapture]);

  React.useEffect(() => {
    if (!isOpen) {
      releaseCapture();
      setRecState((s) => (s === 'recording' ? 'idle' : s));
    }
  }, [isOpen, releaseCapture]);

  React.useEffect(() => () => void releaseCapture(), [releaseCapture]);

  const startRecording = async () => {
    setError(null);
    if (isFull) {
      setError(`每個作品最多 ${MAX_CLIPS_PER_PROJECT} 段錄音，請先刪掉一段`);
      return;
    }
    const Ctor = getAudioCtor();
    if (!navigator.mediaDevices?.getUserMedia || !Ctor) {
      setError('這個瀏覽器不支援錄音，請改用 Chrome、Edge 或 Safari');
      return;
    }
    // iOS Safari：AudioContext 必須在點擊手勢內「同步」建立並 resume，
    // 不能等 getUserMedia 權限視窗回來才建立，否則可能一直 suspended、錄到空白
    const ctx = new Ctor();
    const resumed = ctx.state === 'suspended' ? ctx.resume().catch(() => undefined) : Promise.resolve();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      await resumed;
      const source = ctx.createMediaStreamSource(stream);
      // ScriptProcessor 雖已標示淘汰，但 iOS Safari / Chrome / Firefox 都支援，且不需額外的 Worklet 檔案
      const proc = ctx.createScriptProcessor(4096, source.channelCount > 1 ? 2 : 1, 1);
      const chunks: Float32Array[] = [];
      proc.onaudioprocess = (ev) => {
        const chs: Float32Array[] = [];
        for (let c = 0; c < ev.inputBuffer.numberOfChannels; c++) {
          chs.push(new Float32Array(ev.inputBuffer.getChannelData(c)));
        }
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
        if (ms >= MAX_CLIP_MS + 120) finishRecording();
      }, 50);
      captureRef.current = { stream, ctx, proc, chunks, startedAt, timer };
      setElapsedMs(0);
      setRaw16k(null);
      setRecState('recording');
      triggerHaptic(15);
    } catch {
      void ctx.close().catch(() => undefined);
      setError('沒有拿到麥克風權限，請在瀏覽器網址列旁允許使用麥克風');
    }
  };

  const playSamples = (samples: Float32Array) => {
    const Ctor = getAudioCtor();
    if (!Ctor || samples.length === 0) return;
    try {
      if (!playCtxRef.current) playCtxRef.current = new Ctor();
      const ctx = playCtxRef.current;
      if (ctx.state === 'suspended') void ctx.resume();
      // 轉成裝置原生取樣率再播放（部分 WebKit 版本不接受 16 kHz AudioBuffer）
      const native = resampleLinear(samples, CLIP_SAMPLE_RATE, ctx.sampleRate);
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
      // ignore
    }
  };

  const handleSave = async () => {
    if (!processed || processed.pcm.length < 64 || isFull) return;
    setSaving(true);
    try {
      await onSaveRecording({
        name: name.trim() || '我的聲音',
        tag,
        pcm: processed.pcm,
        durationMs: processed.durationMs,
        effect,
      });
      triggerHaptic(20);
      setRaw16k(null);
      setRecState('idle');
      setName('我的聲音');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  const startPct = totalMs > 0 ? (trimStartMs / totalMs) * 100 : 0;
  const endPct = totalMs > 0 ? (trimEndMs / totalMs) * 100 : 100;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        data-testid="magic-recorder-modal"
        className="animate-sheet-up pb-safe flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-center pt-2.5 sm:hidden">
          <div className="h-1.5 w-10 rounded-full bg-slate-300" />
        </div>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <div>
            <h2 className="text-base font-black text-slate-900 sm:text-lg">🎙️ 魔法錄音室</h2>
            <p className="text-[11px] text-slate-500">錄下你的聲音（最長 3 秒），變成遊戲裡的音效！</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-2xl bg-slate-100 text-slate-600 hover:bg-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="app-scroll flex-1 space-y-4 p-5">
          {/* 錄音按鈕 */}
          <div className="flex flex-col items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50/60 p-4">
            {recState === 'recording' ? (
              <button
                type="button"
                data-testid="recorder-stop-btn"
                onClick={finishRecording}
                className="flex h-20 w-20 items-center justify-center rounded-full bg-rose-600 text-white shadow-lg animate-pulse"
              >
                <Square className="h-8 w-8" />
              </button>
            ) : (
              <button
                type="button"
                data-testid="recorder-start-btn"
                disabled={isFull}
                onClick={() => void startRecording()}
                className="flex h-20 w-20 items-center justify-center rounded-full bg-rose-500 text-white shadow-lg hover:bg-rose-400 disabled:opacity-40"
              >
                <Mic className="h-8 w-8" />
              </button>
            )}
            <div className="h-2 w-full max-w-xs overflow-hidden rounded-full bg-rose-100">
              <div
                className="h-full bg-rose-500 transition-[width]"
                style={{ width: `${(elapsedMs / MAX_CLIP_MS) * 100}%` }}
              />
            </div>
            <div className="text-[11px] font-black text-rose-700">
              {recState === 'recording'
                ? `錄音中… ${(elapsedMs / 1000).toFixed(1)} / 3.0 秒（再按一次停止）`
                : isFull
                  ? `已經有 ${MAX_CLIPS_PER_PROJECT} 段錄音囉`
                  : '按下紅色按鈕開始錄音'}
            </div>
          </div>

          {error && (
            <div data-testid="recorder-error" className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
              {error}
            </div>
          )}

          {/* 剪輯與變聲 */}
          {recState === 'ready' && raw16k && (
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-3">
              <div className="relative flex h-16 items-center gap-px overflow-hidden rounded-xl bg-slate-900 px-1">
                {peaks.map((p, i) => {
                  const pct = ((i + 0.5) / peaks.length) * 100;
                  const inside = pct >= startPct && pct <= endPct;
                  return (
                    <div
                      key={i}
                      className={`flex-1 rounded-full ${inside ? 'bg-emerald-400' : 'bg-slate-600'}`}
                      style={{ height: `${Math.max(4, p * 100)}%` }}
                    />
                  );
                })}
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px] font-bold text-slate-600">
                <label className="space-y-1">
                  <span>✂️ 剪掉開頭：{(trimStartMs / 1000).toFixed(2)} 秒</span>
                  <input
                    type="range"
                    data-testid="recorder-trim-start"
                    min={0}
                    max={totalMs}
                    step={10}
                    value={trimStartMs}
                    onChange={(e) => setTrimStartMs(Math.min(Number(e.target.value), trimEndMs - 50))}
                    className="w-full"
                  />
                </label>
                <label className="space-y-1">
                  <span>✂️ 剪到結尾：{(trimEndMs / 1000).toFixed(2)} 秒</span>
                  <input
                    type="range"
                    data-testid="recorder-trim-end"
                    min={0}
                    max={totalMs}
                    step={10}
                    value={trimEndMs}
                    onChange={(e) => setTrimEndMs(Math.max(Number(e.target.value), trimStartMs + 50))}
                    className="w-full"
                  />
                </label>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {CLIP_EFFECTS.map((fx) => (
                  <button
                    key={fx.id}
                    type="button"
                    data-testid={`recorder-effect-${fx.id}`}
                    onClick={() => setEffect(fx.id)}
                    className={`rounded-xl px-2.5 py-1 text-[11px] font-black ${
                      effect === fx.id ? 'bg-indigo-600 text-white' : 'bg-white text-slate-700 border border-slate-200'
                    }`}
                  >
                    {fx.emoji} {fx.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                data-testid="recorder-preview-btn"
                onClick={() => processed && playSamples(processed.samples)}
                className="flex min-h-9 items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-black text-white"
              >
                <Play className="h-3.5 w-3.5" />
                <span>試聽（{processed ? (processed.durationMs / 1000).toFixed(1) : '0'} 秒）</span>
              </button>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  data-testid="recorder-name-input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={12}
                  placeholder="幫這個聲音取名字"
                  className="min-w-[140px] flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs font-black text-slate-900"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-black text-slate-500">什麼時候播放：</span>
                {(Object.keys(RECORDING_TAG_LABELS) as RecordingTag[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    data-testid={`recorder-tag-${t}`}
                    onClick={() => setTag(t)}
                    className={`rounded-xl px-2.5 py-1 text-[11px] font-black ${
                      tag === t ? 'bg-rose-500 text-white' : 'bg-white text-slate-700 border border-slate-200'
                    }`}
                  >
                    {RECORDING_TAG_LABELS[t].emoji} {RECORDING_TAG_LABELS[t].label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                data-testid="recorder-save-btn"
                disabled={!processed || processed.pcm.length < 64 || saving || isFull}
                onClick={() => void handleSave()}
                className="flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-rose-500 to-orange-500 px-5 py-2 text-sm font-black text-white shadow-lg disabled:opacity-45"
              >
                <Check className="h-4 w-4" />
                <span>放進我的遊戲！</span>
              </button>
            </div>
          )}

          {/* 已錄製清單 */}
          <div className="space-y-1.5 border-t border-slate-100 pt-3">
            <div data-testid="recorder-count" className="text-xs font-black text-slate-600">
              🎧 這個遊戲的錄音 ({recordings.length}/{MAX_CLIPS_PER_PROJECT})
            </div>
            {recordings.length === 0 && (
              <div className="text-[11px] text-slate-400">還沒有錄音，錄一段「耶～」當作得分音效吧！</div>
            )}
            {recordings.map((r) => (
              <div
                key={r.id}
                data-testid={`recording-item-${r.id}`}
                className="flex flex-wrap items-center justify-between gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="rounded-md bg-slate-900 px-1.5 py-0.5 text-[10px] font-black text-white">snd_{r.slot}</span>
                  <span className="truncate font-black text-slate-900">{r.name}</span>
                  <span className="text-[10px] text-slate-400">{(r.durationMs / 1000).toFixed(1)}s</span>
                </div>
                <div className="flex items-center gap-1">
                  <select
                    data-testid={`recording-tag-${r.id}`}
                    value={r.tag}
                    onChange={(e) => onUpdateRecording?.(r.id, { tag: e.target.value as RecordingTag })}
                    disabled={!onUpdateRecording}
                    className="rounded-lg border border-slate-200 px-1 py-0.5 text-[10px] font-bold"
                  >
                    {(Object.keys(RECORDING_TAG_LABELS) as RecordingTag[]).map((t) => (
                      <option key={t} value={t}>
                        {RECORDING_TAG_LABELS[t].emoji} {RECORDING_TAG_LABELS[t].label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    data-testid={`recording-play-${r.id}`}
                    onClick={() => playSamples(pcm16leToFloat32(r.pcm))}
                    className="rounded-lg p-1 text-emerald-600 hover:bg-emerald-50"
                  >
                    <Play className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    data-testid={`recording-delete-${r.id}`}
                    onClick={() => onDeleteRecording(r.id)}
                    className="rounded-lg p-1 text-slate-400 hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
