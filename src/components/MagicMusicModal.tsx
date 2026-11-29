import React from 'react';
import {
  Check,
  Copy,
  Delete,
  MoveRight,
  Music,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Square,
  Trash2,
  VolumeX,
  X,
} from 'lucide-react';
import { triggerHaptic } from '../hooks/usePwaInstall';
import { MELODY_CATEGORY_LABELS, MELODY_LIBRARY, libraryMelodyToTrack, type MelodyCategory } from '../data/melodyLibrary';
import {
  MAX_ORDER_LENGTH,
  MAX_SECTIONS,
  SDK_MAX_NOTES,
  SECTION_IDS,
  STEPS_PER_SECTION,
  bpmToStepMs,
  createEmptySection,
  normalizeBgmTrack,
  trackToNotePairs,
  withLegacySteps,
} from '../services/bgmTrack';
import type { BgmSection, BgmSectionId, CustomBgmTrack } from '../types/app';

interface MagicMusicModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** 學生的音樂盒（全域保存，最多 16 首） */
  savedTracks: CustomBgmTrack[];
  onSaveTracks: (next: CustomBgmTrack[]) => void;
  /** 目前作品使用中的音樂 id；未提供時沿用 savedTracks 的 selected 旗標（舊行為） */
  activeTrackId?: string | null;
  /** 把音樂套用到目前作品；null = 這個作品不要背景音樂 */
  onApplyTrack?: (track: CustomBgmTrack | null) => void;
}

interface PianoKeyDef {
  label: string;
  solfege: string;
  freq: number;
  colorCls: string;
}

type OctaveShift = -1 | 0 | 1;

// 10 鍵彩虹鋼琴（標準 C4~E5），可整組切換低八度（C3~E4）／高八度（C5~E6）
const BASE_KEYS: Array<Omit<PianoKeyDef, 'label' | 'freq'> & { name: string; octave: number; freq: number }> = [
  { name: 'C', octave: 4, solfege: 'Do', freq: 262, colorCls: 'bg-rose-500 hover:bg-rose-400 text-white' },
  { name: 'D', octave: 4, solfege: 'Re', freq: 294, colorCls: 'bg-orange-500 hover:bg-orange-400 text-white' },
  { name: 'E', octave: 4, solfege: 'Mi', freq: 330, colorCls: 'bg-amber-400 hover:bg-amber-300 text-slate-950' },
  { name: 'F', octave: 4, solfege: 'Fa', freq: 349, colorCls: 'bg-lime-500 hover:bg-lime-400 text-slate-950' },
  { name: 'G', octave: 4, solfege: 'Sol', freq: 392, colorCls: 'bg-emerald-500 hover:bg-emerald-400 text-white' },
  { name: 'A', octave: 4, solfege: 'La', freq: 440, colorCls: 'bg-cyan-500 hover:bg-cyan-400 text-white' },
  { name: 'B', octave: 4, solfege: 'Si', freq: 494, colorCls: 'bg-sky-500 hover:bg-sky-400 text-white' },
  { name: 'C', octave: 5, solfege: "Do'", freq: 523, colorCls: 'bg-indigo-500 hover:bg-indigo-400 text-white' },
  { name: 'D', octave: 5, solfege: "Re'", freq: 587, colorCls: 'bg-violet-500 hover:bg-violet-400 text-white' },
  { name: 'E', octave: 5, solfege: "Mi'", freq: 659, colorCls: 'bg-fuchsia-500 hover:bg-fuchsia-400 text-white' },
];

export function getPianoKeys(shift: OctaveShift): PianoKeyDef[] {
  return BASE_KEYS.map((k) => ({
    label: `${k.name}${k.octave + shift}`,
    solfege: shift === -1 ? `${k.solfege}↓` : shift === 1 ? `${k.solfege}↑` : k.solfege,
    freq: Math.round(k.freq * Math.pow(2, shift)),
    colorCls: k.colorCls,
  }));
}

const ALL_KEYS: PianoKeyDef[] = [...getPianoKeys(-1), ...getPianoKeys(0), ...getPianoKeys(1)];

function findKeyByFreq(freq: number | null): PianoKeyDef | undefined {
  if (!freq) return undefined;
  let best: PianoKeyDef | undefined;
  let bestDiff = Infinity;
  for (const k of ALL_KEYS) {
    const diff = Math.abs(Math.log2(k.freq / freq));
    if (diff < bestDiff) {
      bestDiff = diff;
      best = k;
    }
  }
  // 誤差在 ±半音內才視為同一鍵（旋律庫的半音如 F#4 會顯示最接近的鍵色）
  return bestDiff < 1 / 12 ? best : undefined;
}

const SPEEDS = [
  { label: '🐢 慢', bpm: 95 },
  { label: '🚶 中', bpm: 125 },
  { label: '🐇 快', bpm: 155 },
];

interface EditorState {
  editingId: string | null;
  name: string;
  tempoBpm: number;
  sections: BgmSection[];
  order: BgmSectionId[];
}

function stateFromTrack(track: CustomBgmTrack, keepId: boolean): EditorState {
  const { sections, order } = normalizeBgmTrack(track);
  return {
    editingId: keepId ? track.id : null,
    name: track.name,
    tempoBpm: track.tempoBpm,
    sections: sections.map((s) => ({ ...s, steps: [...s.steps], ties: [...(s.ties ?? [])] })),
    order: [...order],
  };
}

function initialState(): EditorState {
  return stateFromTrack(libraryMelodyToTrack(MELODY_LIBRARY[0]), false);
}

function stateToTrack(st: EditorState, id: string, selected: boolean, createdAt: number): CustomBgmTrack {
  return withLegacySteps({
    id,
    name: st.name.trim() || '我的自彈配樂',
    tempoBpm: st.tempoBpm,
    steps: st.sections[0]?.steps ?? [],
    sections: st.sections,
    order: st.order,
    selected,
    createdAt,
  });
}

// 魔法音樂工坊：最多 A~D 四段 × 16 格、可排播放順序、長音、低／高八度與內建原創旋律庫
export const MagicMusicModal: React.FC<MagicMusicModalProps> = ({
  isOpen,
  onClose,
  savedTracks,
  onSaveTracks,
  activeTrackId,
  onApplyTrack,
}) => {
  const [st, setSt] = React.useState<EditorState>(initialState);
  const [curSection, setCurSection] = React.useState<BgmSectionId>('A');
  const [cursor, setCursor] = React.useState(0);
  const [octave, setOctave] = React.useState<OctaveShift>(0);
  const [category, setCategory] = React.useState<MelodyCategory | 'all'>('all');
  const [isPlaying, setIsPlaying] = React.useState(false);
  const [playPos, setPlayPos] = React.useState<{ orderIdx: number; cell: number } | null>(null);

  const audioCtxRef = React.useRef<AudioContext | null>(null);
  const playTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const usingProjectApi = typeof onApplyTrack === 'function';
  const activeId = usingProjectApi ? activeTrackId ?? null : savedTracks.find((t) => t.selected)?.id ?? null;

  const section = st.sections.find((s) => s.id === curSection) ?? st.sections[0];
  const draftTrack = React.useMemo(() => stateToTrack(st, 'draft', false, 0), [st]);
  const notePairs = React.useMemo(() => trackToNotePairs(draftTrack), [draftTrack]);
  const hasNotes = notePairs.some(([f]) => f > 0);
  const pianoKeys = React.useMemo(() => getPianoKeys(octave), [octave]);

  const stopPlayback = React.useCallback(() => {
    if (playTimerRef.current !== null) {
      clearTimeout(playTimerRef.current);
      playTimerRef.current = null;
    }
    setIsPlaying(false);
    setPlayPos(null);
  }, []);

  React.useEffect(() => {
    if (!isOpen) stopPlayback();
  }, [isOpen, stopPlayback]);

  React.useEffect(() => () => stopPlayback(), [stopPlayback]);

  const playNoteOnce = React.useCallback((freq: number, durMs = 170) => {
    try {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      if (!audioCtxRef.current) audioCtxRef.current = new Ctor();
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') void ctx.resume();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t = ctx.currentTime;
      const sec = Math.max(0.06, durMs / 1000);
      osc.frequency.setValueAtTime(freq, t);
      // 與模擬器背景音樂相同的持續音包絡，試聽到的長音就是實際長度
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.14, t + 0.008);
      gain.gain.setValueAtTime(0.14, t + Math.max(0.01, sec - 0.035));
      gain.gain.linearRampToValueAtTime(0, t + sec);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + sec + 0.01);
    } catch {
      // 無音訊裝置環境安全忽略
    }
  }, []);

  const updateSection = (id: BgmSectionId, fn: (s: BgmSection) => BgmSection) => {
    setSt((prev) => ({ ...prev, sections: prev.sections.map((s) => (s.id === id ? fn(s) : s)) }));
  };

  const setCell = (idx: number, freq: number | null, tie: boolean) => {
    updateSection(curSection, (s) => {
      const steps = [...s.steps];
      const ties = [...(s.ties ?? new Array(STEPS_PER_SECTION).fill(false))];
      steps[idx] = freq;
      ties[idx] = tie;
      return { ...s, steps, ties };
    });
  };

  const advance = () => setCursor((c) => (c + 1) % STEPS_PER_SECTION);

  const handleTogglePlay = () => {
    if (isPlaying) {
      stopPlayback();
      return;
    }
    const { sections, order } = normalizeBgmTrack(draftTrack);
    const byId = new Map(sections.map((s) => [s.id, s]));
    const seq: Array<{ orderIdx: number; cell: number; freq: number | null; tie: boolean }> = [];
    order.forEach((sid, orderIdx) => {
      const sec = byId.get(sid);
      if (!sec) return;
      for (let i = 0; i < STEPS_PER_SECTION; i++) {
        seq.push({ orderIdx, cell: i, freq: sec.steps[i], tie: Boolean(sec.ties?.[i]) });
      }
    });
    if (seq.length === 0) return;
    setIsPlaying(true);
    const stepMs = bpmToStepMs(st.tempoBpm);
    let i = 0;
    const tick = () => {
      const item = seq[i];
      setPlayPos({ orderIdx: item.orderIdx, cell: item.cell });
      if (item.freq) {
        let len = 1;
        while (seq[(i + len) % seq.length]?.tie && len < seq.length) len++;
        playNoteOnce(item.freq, stepMs * len * 0.85);
      }
      i = (i + 1) % seq.length;
      playTimerRef.current = setTimeout(tick, stepMs);
    };
    tick();
  };

  const handlePressKey = (keyDef: PianoKeyDef) => {
    triggerHaptic(10);
    playNoteOnce(keyDef.freq, 190);
    setCell(cursor, keyDef.freq, false);
    advance();
  };

  const handleInsertRest = () => {
    triggerHaptic(8);
    setCell(cursor, null, false);
    advance();
  };

  // 長音：把目前格子設為「延續前一格」
  const handleHold = () => {
    triggerHaptic(8);
    setCell(cursor, null, true);
    advance();
  };

  const handleBackspace = () => {
    const prevIdx = (cursor + STEPS_PER_SECTION - 1) % STEPS_PER_SECTION;
    setCell(prevIdx, null, false);
    setCursor(prevIdx);
  };

  const handleClearSection = () => {
    stopPlayback();
    updateSection(curSection, (s) => ({ ...createEmptySection(s.id) }));
    setCursor(0);
  };

  const handleAddSection = (copyFrom?: BgmSection) => {
    const free = SECTION_IDS.find((id) => !st.sections.some((s) => s.id === id));
    if (!free) return;
    const fresh: BgmSection = copyFrom
      ? { id: free, steps: [...copyFrom.steps], ties: [...(copyFrom.ties ?? [])] }
      : createEmptySection(free);
    setSt((prev) => ({
      ...prev,
      sections: [...prev.sections, fresh].sort((a, b) => SECTION_IDS.indexOf(a.id) - SECTION_IDS.indexOf(b.id)),
      order: prev.order.length < MAX_ORDER_LENGTH ? [...prev.order, free] : prev.order,
    }));
    setCurSection(free);
    setCursor(0);
  };

  const handleDeleteSection = () => {
    if (st.sections.length <= 1) return;
    stopPlayback();
    const remaining = st.sections.filter((s) => s.id !== curSection);
    setSt((prev) => {
      const order = prev.order.filter((id) => id !== curSection);
      return { ...prev, sections: remaining, order: order.length > 0 ? order : [remaining[0].id] };
    });
    setCurSection(remaining[0].id);
    setCursor(0);
  };

  const handleAppendOrder = (id: BgmSectionId) => {
    setSt((prev) => (prev.order.length >= MAX_ORDER_LENGTH ? prev : { ...prev, order: [...prev.order, id] }));
  };

  const handleRemoveOrder = (idx: number) => {
    setSt((prev) => {
      if (prev.order.length <= 1) return prev;
      return { ...prev, order: prev.order.filter((_, i) => i !== idx) };
    });
  };

  const loadTrackIntoEditor = (track: CustomBgmTrack, keepId: boolean) => {
    stopPlayback();
    const next = stateFromTrack(track, keepId);
    setSt(next);
    setCurSection(next.sections[0].id);
    setCursor(0);
  };

  const applyToProject = (track: CustomBgmTrack | null, nextSaved: CustomBgmTrack[]) => {
    const flagged = nextSaved.map((t) => ({ ...t, selected: track !== null && t.id === track.id }));
    onSaveTracks(flagged);
    onApplyTrack?.(track ? { ...track, selected: true } : null);
  };

  const handleSaveAndUse = () => {
    if (!hasNotes) return;
    stopPlayback();
    const existing = st.editingId ? savedTracks.find((t) => t.id === st.editingId) : undefined;
    const id = existing?.id ?? `bgm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newTrack = stateToTrack(st, id, true, existing?.createdAt ?? Date.now());
    const others = savedTracks.filter((t) => t.id !== id);
    applyToProject(newTrack, [newTrack, ...others]);
    triggerHaptic(20);
    onClose();
  };

  if (!isOpen) return null;

  const visibleLibrary = MELODY_LIBRARY.filter((m) => category === 'all' || m.category === category);
  const totalCells = st.order.length * STEPS_PER_SECTION;
  const isPlayingSectionAt = (cell: number) =>
    playPos !== null && st.order[playPos.orderIdx] === curSection && playPos.cell === cell;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        data-testid="magic-music-modal"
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
            <p className="text-[11px] text-slate-500">最多 4 段旋律、自由排順序，還能拉長音、換高低音！</p>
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
          {/* 曲名 + 速度 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              data-testid="bgm-track-name-input"
              value={st.name}
              onChange={(e) => setSt((p) => ({ ...p, name: e.target.value }))}
              maxLength={18}
              placeholder="幫這首歌取個名字"
              className="min-w-[160px] flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs font-black text-slate-900"
            />
            <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 text-[11px] font-black">
              {SPEEDS.map((sp) => (
                <button
                  key={sp.bpm}
                  type="button"
                  data-testid={`bgm-speed-${sp.bpm}`}
                  onClick={() => setSt((p) => ({ ...p, tempoBpm: sp.bpm }))}
                  className={`rounded-lg px-2.5 py-1 transition ${
                    Math.abs(st.tempoBpm - sp.bpm) <= 10 ? 'bg-indigo-600 text-white' : 'text-slate-600'
                  }`}
                >
                  {sp.label}
                </button>
              ))}
            </div>
          </div>

          {/* 原創旋律庫範本 */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[11px] font-black text-slate-500">🎵 靈感範本：</span>
              <button
                type="button"
                data-testid="melody-category-all"
                onClick={() => setCategory('all')}
                className={`rounded-lg px-2 py-0.5 text-[10px] font-black ${category === 'all' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'}`}
              >
                全部
              </button>
              {(Object.keys(MELODY_CATEGORY_LABELS) as MelodyCategory[]).map((c) => (
                <button
                  key={c}
                  type="button"
                  data-testid={`melody-category-${c}`}
                  onClick={() => setCategory(c)}
                  className={`rounded-lg px-2 py-0.5 text-[10px] font-black ${category === c ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'}`}
                >
                  {MELODY_CATEGORY_LABELS[c].emoji} {MELODY_CATEGORY_LABELS[c].label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {visibleLibrary.map((song) => (
                <button
                  key={song.id}
                  type="button"
                  data-testid={`melody-template-${song.id}`}
                  title={song.mood}
                  onClick={() => loadTrackIntoEditor(libraryMelodyToTrack(song), false)}
                  className="rounded-xl border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-black text-indigo-700 hover:bg-indigo-100"
                >
                  {song.emoji} {song.name}
                </button>
              ))}
            </div>
          </div>

          {/* 段落與播放順序 */}
          <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-black text-slate-700">🧩 段落：</span>
              {st.sections.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  data-testid={`bgm-section-tab-${s.id}`}
                  onClick={() => {
                    setCurSection(s.id);
                    setCursor(0);
                  }}
                  className={`h-8 min-w-8 rounded-lg px-2 text-xs font-black ${
                    s.id === curSection ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {s.id}
                </button>
              ))}
              <button
                type="button"
                data-testid="bgm-section-add"
                disabled={st.sections.length >= MAX_SECTIONS}
                onClick={() => handleAddSection()}
                className="flex h-8 items-center gap-1 rounded-lg border border-slate-300 px-2 text-[11px] font-bold text-slate-700 disabled:opacity-40"
              >
                <Plus className="h-3 w-3" />
                新段落
              </button>
              <button
                type="button"
                data-testid="bgm-section-duplicate"
                disabled={st.sections.length >= MAX_SECTIONS}
                onClick={() => handleAddSection(section)}
                className="flex h-8 items-center gap-1 rounded-lg border border-slate-300 px-2 text-[11px] font-bold text-slate-700 disabled:opacity-40"
              >
                <Copy className="h-3 w-3" />
                複製 {curSection}
              </button>
              <button
                type="button"
                data-testid="bgm-section-delete"
                disabled={st.sections.length <= 1}
                onClick={handleDeleteSection}
                className="flex h-8 items-center gap-1 rounded-lg px-2 text-[11px] font-bold text-rose-600 hover:bg-rose-50 disabled:opacity-40"
              >
                <Trash2 className="h-3 w-3" />
                刪除 {curSection}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-xs font-black text-slate-700">▶️ 播放順序：</span>
              {st.order.map((id, i) => (
                <span
                  key={`${id}-${i}`}
                  data-testid={`bgm-order-item-${i}`}
                  className={`flex items-center gap-0.5 rounded-lg px-1.5 py-0.5 text-[11px] font-black ${
                    playPos?.orderIdx === i ? 'bg-emerald-500 text-white' : 'bg-violet-100 text-violet-800'
                  }`}
                >
                  {id}
                  {st.order.length > 1 && (
                    <button
                      type="button"
                      data-testid={`bgm-order-remove-${i}`}
                      onClick={() => handleRemoveOrder(i)}
                      className="rounded-full px-0.5 text-violet-500 hover:text-rose-600"
                    >
                      ×
                    </button>
                  )}
                  {i < st.order.length - 1 && <MoveRight className="h-3 w-3 opacity-50" />}
                </span>
              ))}
              {st.order.length < MAX_ORDER_LENGTH &&
                st.sections.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    data-testid={`bgm-order-add-${s.id}`}
                    onClick={() => handleAppendOrder(s.id)}
                    className="rounded-lg border border-dashed border-violet-300 px-1.5 py-0.5 text-[10px] font-black text-violet-600"
                  >
                    ＋{s.id}
                  </button>
                ))}
            </div>
            <div data-testid="bgm-length-info" className="text-[10px] font-bold text-slate-500">
              共 {totalCells} 格・{notePairs.length}/{SDK_MAX_NOTES} 個音符（掌機上限）
            </div>
          </div>

          {/* 16 格旋律軌道（目前段落） */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-black text-slate-700">🎶 段落 {curSection} 的 16 格旋律（點格子可切換位置）</span>
              <span className="text-[11px] font-bold text-indigo-600">目前在第 {cursor + 1} 格</span>
            </div>
            <div className="grid grid-cols-8 gap-1.5 sm:grid-cols-16">
              {section.steps.map((freq, idx) => {
                const tie = Boolean(section.ties?.[idx]);
                const keyInfo = findKeyByFreq(freq);
                const isCursor = cursor === idx;
                const isActivePlay = isPlayingSectionAt(idx);
                return (
                  <button
                    key={idx}
                    type="button"
                    data-testid={`bgm-step-${idx}`}
                    data-tie={tie ? 'true' : undefined}
                    onClick={() => {
                      setCursor(idx);
                      if (freq) playNoteOnce(freq, 150);
                    }}
                    className={`flex h-12 flex-col items-center justify-center rounded-xl border text-[10px] font-black transition ${
                      keyInfo ? keyInfo.colorCls : tie ? 'bg-violet-200 text-violet-700' : 'bg-white text-slate-400'
                    } ${isCursor ? 'ring-2 ring-slate-900 ring-offset-1' : 'border-slate-200'} ${
                      isActivePlay ? 'scale-110 brightness-110' : ''
                    }`}
                  >
                    <span className="text-[9px] opacity-75">{idx + 1}</span>
                    <span>{keyInfo ? keyInfo.solfege : tie ? '～' : freq ? '♪' : '—'}</span>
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
                <span>{isPlaying ? '停止試聽' : '試聽整首'}</span>
              </button>
              <button
                type="button"
                data-testid="bgm-hold-btn"
                onClick={handleHold}
                className="flex min-h-9 items-center gap-1 rounded-xl border border-violet-300 bg-violet-50 px-2.5 text-xs font-bold text-violet-700"
              >
                <span>～</span>
                <span>拉長音</span>
              </button>
              <button
                type="button"
                data-testid="bgm-rest-btn"
                onClick={handleInsertRest}
                className="flex min-h-9 items-center gap-1 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-700"
              >
                <VolumeX className="h-3.5 w-3.5" />
                <span>空一拍</span>
              </button>
              <button
                type="button"
                data-testid="bgm-backspace-btn"
                onClick={handleBackspace}
                className="flex min-h-9 items-center gap-1 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-700"
              >
                <Delete className="h-3.5 w-3.5" />
                <span>退一格</span>
              </button>
              <button
                type="button"
                data-testid="bgm-clear-section-btn"
                onClick={handleClearSection}
                className="ml-auto flex min-h-9 items-center gap-1 rounded-xl px-2.5 text-xs font-bold text-rose-600 hover:bg-rose-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>清空段落 {curSection}</span>
              </button>
            </div>
          </div>

          {/* 10 鍵彩虹互動鋼琴 + 八度切換 */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-black text-slate-700">🎹 點鋼琴馬上填進軌道</span>
              <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 text-[11px] font-black">
                {(
                  [
                    { v: -1, label: '低音', id: 'low' },
                    { v: 0, label: '標準', id: 'mid' },
                    { v: 1, label: '高音', id: 'high' },
                  ] as Array<{ v: OctaveShift; label: string; id: string }>
                ).map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    data-testid={`bgm-octave-${o.id}`}
                    onClick={() => setOctave(o.v)}
                    className={`rounded-lg px-2.5 py-1 ${octave === o.v ? 'bg-indigo-600 text-white' : 'text-slate-600'}`}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-5 gap-1.5 sm:grid-cols-10">
              {pianoKeys.map((k) => (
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
            disabled={!hasNotes}
            onClick={handleSaveAndUse}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 px-5 py-2.5 text-sm font-black text-white shadow-lg hover:brightness-110 disabled:opacity-45"
          >
            <Check className="h-4 w-4" />
            <span>{st.editingId ? '🎵 更新這首歌並用在我的遊戲！' : '🎵 儲存並加入我的遊戲當背景音樂！'}</span>
          </button>

          {activeId && (
            <button
              type="button"
              data-testid="bgm-clear-project-btn"
              onClick={() => applyToProject(null, savedTracks)}
              className="flex min-h-10 w-full items-center justify-center gap-2 rounded-2xl border border-slate-300 bg-white px-5 py-2 text-xs font-black text-slate-700"
            >
              <VolumeX className="h-4 w-4" />
              <span>這個遊戲不要背景音樂</span>
            </button>
          )}

          {/* 已儲存曲目清單 */}
          {savedTracks.length > 0 && (
            <div className="space-y-1.5 border-t border-slate-100 pt-3">
              <div className="text-xs font-black text-slate-600">🎧 我的音樂盒 ({savedTracks.length})</div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {savedTracks.map((t) => {
                  const isActive = t.id === activeId;
                  return (
                    <div
                      key={t.id}
                      data-testid={`bgm-saved-${t.id}`}
                      className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs ${
                        isActive ? 'border-indigo-400 bg-indigo-50/60' : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <Music className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
                        <span className="truncate font-black text-slate-900">{t.name}</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          data-testid={`bgm-saved-apply-${t.id}`}
                          onClick={() => applyToProject(isActive ? null : t, savedTracks)}
                          className={`rounded-lg px-2 py-0.5 text-[10px] font-black ${
                            isActive ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {isActive ? '✓ 使用中' : '套用'}
                        </button>
                        <button
                          type="button"
                          data-testid={`bgm-saved-edit-${t.id}`}
                          onClick={() => loadTrackIntoEditor(t, true)}
                          className="rounded-lg p-1 text-slate-400 hover:text-indigo-600"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          data-testid={`bgm-saved-delete-${t.id}`}
                          onClick={() => onSaveTracks(savedTracks.filter((x) => x.id !== t.id))}
                          className="rounded-lg p-1 text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
