import React from 'react';
import {
  Check,
  Delete,
  Music,
  Play,
  RotateCcw,
  Square,
  Trash2,
  VolumeX,
  X,
} from 'lucide-react';
import { triggerHaptic } from '../hooks/usePwaInstall';
import type { CustomBgmTrack } from '../types/app';

interface MagicMusicModalProps {
  isOpen: boolean;
  onClose: () => void;
  savedTracks: CustomBgmTrack[];
  onSaveTracks: (next: CustomBgmTrack[]) => void;
}

interface PianoKeyDef {
  label: string;
  solfege: string;
  freq: number;
  colorCls: string;
}

// 10 鍵彩虹鋼琴音階（C4 ~ E5）
const PIANO_KEYS: PianoKeyDef[] = [
  { label: 'C4', solfege: 'Do', freq: 262, colorCls: 'bg-rose-500 hover:bg-rose-400 text-white' },
  { label: 'D4', solfege: 'Re', freq: 294, colorCls: 'bg-orange-500 hover:bg-orange-400 text-white' },
  { label: 'E4', solfege: 'Mi', freq: 330, colorCls: 'bg-amber-400 hover:bg-amber-300 text-slate-950' },
  { label: 'F4', solfege: 'Fa', freq: 349, colorCls: 'bg-lime-500 hover:bg-lime-400 text-slate-950' },
  { label: 'G4', solfege: 'Sol', freq: 392, colorCls: 'bg-emerald-500 hover:bg-emerald-400 text-white' },
  { label: 'A4', solfege: 'La', freq: 440, colorCls: 'bg-cyan-500 hover:bg-cyan-400 text-white' },
  { label: 'B4', solfege: 'Si', freq: 494, colorCls: 'bg-sky-500 hover:bg-sky-400 text-white' },
  { label: 'C5', solfege: "Do'", freq: 523, colorCls: 'bg-indigo-500 hover:bg-indigo-400 text-white' },
  { label: 'D5', solfege: "Re'", freq: 587, colorCls: 'bg-violet-500 hover:bg-violet-400 text-white' },
  { label: 'E5', solfege: "Mi'", freq: 659, colorCls: 'bg-fuchsia-500 hover:bg-fuchsia-400 text-white' },
];

const PRESET_SONGS: Array<{ name: string; emoji: string; tempoBpm: number; steps: Array<number | null> }> = [
  {
    name: '勇者冒險曲',
    emoji: '🌟',
    tempoBpm: 130,
    steps: [523, 659, 784, 659, 523, null, 440, 523, 587, 659, 587, 494, 523, null, 392, null],
  },
  {
    name: '太空巡航調',
    emoji: '🚀',
    tempoBpm: 120,
    steps: [262, 330, 392, 523, 392, null, 349, 440, 392, 330, 294, 349, 330, null, 262, null],
  },
  {
    name: '小貓散步曲',
    emoji: '🐱',
    tempoBpm: 110,
    steps: [330, 392, 523, null, 494, 440, 392, null, 349, 440, 392, 330, 294, null, 262, null],
  },
];

function findKeyByFreq(freq: number | null): PianoKeyDef | undefined {
  if (!freq) return undefined;
  return PIANO_KEYS.find((k) => Math.abs(k.freq - freq) <= 4);
}

// 魔法音樂工坊：讓國小學童用彩色鋼琴自己彈出 16 拍背景音樂 (BGM)
export const MagicMusicModal: React.FC<MagicMusicModalProps> = ({
  isOpen,
  onClose,
  savedTracks,
  onSaveTracks,
}) => {
  const [trackName, setTrackName] = React.useState('我的遊戲背景音樂');
  const [tempoBpm, setTempoBpm] = React.useState(125);
  const [steps, setSteps] = React.useState<Array<number | null>>(PRESET_SONGS[0].steps);
  const [cursor, setCursor] = React.useState(0);
  const [isPlaying, setIsPlaying] = React.useState(false);
  const [playIdx, setPlayIdx] = React.useState<number | null>(null);

  const audioCtxRef = React.useRef<AudioContext | null>(null);
  const playTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopPlayback = React.useCallback(() => {
    if (playTimerRef.current !== null) {
      clearTimeout(playTimerRef.current);
      playTimerRef.current = null;
    }
    setIsPlaying(false);
    setPlayIdx(null);
  }, []);

  React.useEffect(() => {
    if (!isOpen) {
      stopPlayback();
    }
  }, [isOpen, stopPlayback]);

  React.useEffect(() => () => stopPlayback(), [stopPlayback]);

  const playNoteOnce = React.useCallback((freq: number, durMs = 170) => {
    try {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new Ctor();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, ctx.currentTime);
      const sec = Math.max(0.06, durMs / 1000);
      gain.gain.setValueAtTime(0.14, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + sec);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + sec);
    } catch {
      // 無音訊裝置環境安全忽略
    }
  }, []);

  const handleTogglePlay = () => {
    if (isPlaying) {
      stopPlayback();
      return;
    }
    setIsPlaying(true);
    let idx = 0;
    const stepMs = Math.max(100, Math.round(60000 / tempoBpm / 2));

    const tick = () => {
      setPlayIdx(idx);
      const f = steps[idx];
      if (f && f > 0) {
        playNoteOnce(f, stepMs * 0.85);
      }
      idx = (idx + 1) % steps.length;
      playTimerRef.current = setTimeout(tick, stepMs);
    };
    tick();
  };

  const handlePressKey = (keyDef: PianoKeyDef) => {
    triggerHaptic(10);
    playNoteOnce(keyDef.freq, 190);
    setSteps((prev) => prev.map((v, i) => (i === cursor ? keyDef.freq : v)));
    setCursor((c) => (c + 1) % 16);
  };

  const handleInsertRest = () => {
    triggerHaptic(8);
    setSteps((prev) => prev.map((v, i) => (i === cursor ? null : v)));
    setCursor((c) => (c + 1) % 16);
  };

  const handleBackspace = () => {
    const prevIdx = (cursor + 15) % 16;
    setSteps((prev) => prev.map((v, i) => (i === prevIdx ? null : v)));
    setCursor(prevIdx);
  };

  const handleClearAll = () => {
    stopPlayback();
    setSteps(new Array(16).fill(null));
    setCursor(0);
  };

  const handleSaveAndUse = () => {
    const hasNotes = steps.some((f) => typeof f === 'number' && f > 0);
    if (!hasNotes) return;
    stopPlayback();
    const newTrack: CustomBgmTrack = {
      id: `bgm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: trackName.trim() || '我的自彈配樂',
      tempoBpm,
      steps: [...steps],
      selected: true,
      createdAt: Date.now(),
    };
    const deactivated = savedTracks.map((t) => ({ ...t, selected: false }));
    onSaveTracks([newTrack, ...deactivated]);
    triggerHaptic(20);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="animate-sheet-up pb-safe flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-center pt-2.5 sm:hidden">
          <div className="h-1.5 w-10 rounded-full bg-slate-300" />
        </div>

        {/* 標題 */}
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <div>
            <h2 className="flex items-center gap-2 text-base font-black text-slate-900 sm:text-lg">
              <span>🎹 魔法音樂工坊</span>
            </h2>
            <p className="text-[11px] text-slate-500">按下面彩色琴鍵，彈出屬於你遊戲的背景音樂！</p>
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
          {/* 曲名 + 速度 + 範例曲 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              value={trackName}
              onChange={(e) => setTrackName(e.target.value)}
              maxLength={18}
              placeholder="幫這首歌取個名字"
              className="min-w-[160px] flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs font-black text-slate-900"
            />
            <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 text-[11px] font-black">
              {[
                { label: '🐢 慢', bpm: 95 },
                { label: '🚶 中', bpm: 125 },
                { label: '🐇 快', bpm: 155 },
              ].map((sp) => (
                <button
                  key={sp.bpm}
                  type="button"
                  onClick={() => setTempoBpm(sp.bpm)}
                  className={`rounded-lg px-2.5 py-1 transition ${
                    Math.abs(tempoBpm - sp.bpm) <= 10 ? 'bg-indigo-600 text-white' : 'text-slate-600'
                  }`}
                >
                  {sp.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-black text-slate-500">🎵 靈感範本：</span>
            {PRESET_SONGS.map((song) => (
              <button
                key={song.name}
                type="button"
                onClick={() => {
                  stopPlayback();
                  setTrackName(song.name);
                  setTempoBpm(song.tempoBpm);
                  setSteps([...song.steps]);
                  setCursor(0);
                }}
                className="rounded-xl border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-black text-indigo-700 hover:bg-indigo-100"
              >
                {song.emoji} {song.name}
              </button>
            ))}
          </div>

          {/* 16 拍音符積木軌道 */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-black text-slate-700">🎶 16 拍旋律軌道（點格子可切換位置）</span>
              <span className="text-[11px] font-bold text-indigo-600">目前在第 {cursor + 1} 拍</span>
            </div>
            <div className="grid grid-cols-8 gap-1.5 sm:grid-cols-16">
              {steps.map((freq, idx) => {
                const keyInfo = findKeyByFreq(freq);
                const isCursor = cursor === idx;
                const isActivePlay = playIdx === idx;
                return (
                  <button
                    key={idx}
                    type="button"
                    data-testid={`bgm-step-${idx}`}
                    onClick={() => {
                      setCursor(idx);
                      if (freq) playNoteOnce(freq, 150);
                    }}
                    className={`flex h-12 flex-col items-center justify-center rounded-xl border text-[10px] font-black transition ${
                      keyInfo ? keyInfo.colorCls : 'bg-white text-slate-400'
                    } ${isCursor ? 'ring-2 ring-slate-900 ring-offset-1' : 'border-slate-200'} ${
                      isActivePlay ? 'scale-110 brightness-110' : ''
                    }`}
                  >
                    <span className="text-[9px] opacity-75">{idx + 1}</span>
                    <span>{keyInfo ? keyInfo.solfege : '—'}</span>
                  </button>
                );
              })}
            </div>

            {/* 控制列 */}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="bgm-play-toggle-btn"
                onClick={handleTogglePlay}
                className={`flex min-h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-black text-white shadow-xs ${
                  isPlaying ? 'bg-rose-500' : 'bg-emerald-600 hover:bg-emerald-500'
                }`}
              >
                {isPlaying ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                <span>{isPlaying ? '停止試聽' : '試聽循環'}</span>
              </button>
              <button
                type="button"
                onClick={handleInsertRest}
                className="flex min-h-9 items-center gap-1 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-700"
              >
                <VolumeX className="h-3.5 w-3.5" />
                <span>空一拍</span>
              </button>
              <button
                type="button"
                onClick={handleBackspace}
                className="flex min-h-9 items-center gap-1 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-700"
              >
                <Delete className="h-3.5 w-3.5" />
                <span>退一格</span>
              </button>
              <button
                type="button"
                onClick={handleClearAll}
                className="ml-auto flex min-h-9 items-center gap-1 rounded-xl px-2.5 text-xs font-bold text-rose-600 hover:bg-rose-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>全部清空</span>
              </button>
            </div>
          </div>

          {/* 10 鍵彩虹互動鋼琴 */}
          <div>
            <div className="mb-1.5 text-xs font-black text-slate-700">🎹 點鋼琴馬上填進軌道</div>
            <div className="grid grid-cols-5 gap-1.5 sm:grid-cols-10">
              {PIANO_KEYS.map((k) => (
                <button
                  key={k.label}
                  type="button"
                  data-testid={`piano-key-${k.label}`}
                  onClick={() => handlePressKey(k)}
                  className={`flex h-20 flex-col items-center justify-end rounded-2xl p-2 font-black shadow-md transition active:translate-y-0.5 active:scale-95 ${k.colorCls}`}
                >
                  <span className="text-sm">{k.solfege}</span>
                  <span className="text-[10px] opacity-80">{k.label}</span>
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            data-testid="confirm-save-bgm-btn"
            disabled={!steps.some((f) => typeof f === 'number' && f > 0)}
            onClick={handleSaveAndUse}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 px-5 py-2.5 text-sm font-black text-white shadow-lg hover:brightness-110 disabled:opacity-45"
          >
            <Check className="h-4 w-4" />
            <span>🎵 儲存並加入我的遊戲當背景音樂！</span>
          </button>

          {/* 已儲存曲目清單 */}
          {savedTracks.length > 0 && (
            <div className="space-y-1.5 border-t border-slate-100 pt-3">
              <div className="text-xs font-black text-slate-600">🎧 我的音樂盒 ({savedTracks.length})</div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {savedTracks.map((t) => (
                  <div
                    key={t.id}
                    className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs ${
                      t.selected ? 'border-indigo-400 bg-indigo-50/60' : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <Music className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
                      <span className="truncate font-black text-slate-900">{t.name}</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          onSaveTracks(
                            savedTracks.map((x) =>
                              x.id === t.id ? { ...x, selected: !x.selected } : { ...x, selected: false }
                            )
                          );
                        }}
                        className={`rounded-lg px-2 py-0.5 text-[10px] font-black ${
                          t.selected ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {t.selected ? '✓ 使用中' : '套用'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onSaveTracks(savedTracks.filter((x) => x.id !== t.id))}
                        className="rounded-lg p-1 text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
