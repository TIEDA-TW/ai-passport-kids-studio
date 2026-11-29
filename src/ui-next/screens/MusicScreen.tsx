import React from 'react';
import { Copy, Pause, Play, Plus } from 'lucide-react';
import type { BgmSection, BgmSectionId, CustomBgmTrack } from '../../types/app';
import {
  MAX_ORDER_LENGTH,
  MAX_SECTIONS,
  SECTION_IDS,
  STEPS_PER_SECTION,
  bpmToStepMs,
  createEmptySection,
  normalizeBgmTrack,
  withLegacySteps,
} from '../../services/bgmTrack';
import { BASE_NOTES, NOTE_NAMES, noteLabel, playTone } from '../audio';
import { GameButton } from '../ds/GameButton';
import { Card, Panel } from '../ds/Surface';
import { Segmented } from '../ds/Chip';
import { ScreenBody } from '../ds/Screen';
import { TextInput } from '../ds/Field';
import { TopBar } from '../ds/TopBar';
import { t } from '../i18n/locale';
import { cx } from '../tokens';

const KEY_TONES = ['bg-nx-coral', 'bg-nx-orange', 'bg-nx-yellow', 'bg-nx-mint', 'bg-nx-sky', 'bg-nx-violet', 'bg-nx-coral', 'bg-nx-orange'];
const TEMPO = { slow: 80, mid: 120, fast: 160 } as const;
type TempoKey = keyof typeof TEMPO;
type Octave = 'low' | 'mid' | 'high';
const OCT_MULT: Record<Octave, number> = { low: 0.5, mid: 1, high: 2 };
const MAX_CELLS = MAX_SECTIONS * STEPS_PER_SECTION;

function cloneSections(secs: BgmSection[]): BgmSection[] {
  return secs.map((s) => ({ id: s.id, steps: [...s.steps], ties: [...(s.ties ?? new Array(STEPS_PER_SECTION).fill(false))] }));
}

export interface MusicScreenProps {
  /** 要編輯的既有曲目；null = 新增一首空白的新歌 */
  track: CustomBgmTrack | null;
  onBack: () => void;
  /** isNew = true：另存成新曲（新的 id）；false：覆蓋原本那首（同一個 id） */
  onSave: (track: CustomBgmTrack, isNew: boolean) => void;
}

// 音樂工坊：最多 4 個段落 × 16 格（共 64 個音）、8 個琴鍵、3 個音高、可延長音、排隊播放
export function MusicScreen({ track, onBack, onSave }: MusicScreenProps) {
  const init = React.useMemo(() => (track ? normalizeBgmTrack(track) : { sections: [createEmptySection('A')], order: ['A'] as BgmSectionId[] }), [track]);
  const [sections, setSections] = React.useState<BgmSection[]>(() => cloneSections(init.sections));
  const [order, setOrder] = React.useState<BgmSectionId[]>(init.order);
  const [tempo, setTempo] = React.useState<number>(track?.tempoBpm ?? 120);
  const [name, setName] = React.useState(track?.name ?? t('music.defaultName'));
  const [octave, setOctave] = React.useState<Octave>('mid');
  const [sec, setSec] = React.useState(0);
  const [cursor, setCursor] = React.useState(0);
  const [playing, setPlaying] = React.useState(false);
  const [playPos, setPlayPos] = React.useState<{ id: BgmSectionId; step: number } | null>(null);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  const section = sections[sec];
  const used = sections.reduce((n, s) => n + s.steps.filter((x) => x !== null).length, 0);
  const tempoKey: TempoKey = tempo <= 90 ? 'slow' : tempo >= 140 ? 'fast' : 'mid';
  const mult = OCT_MULT[octave];

  const patchCell = (i: number, freq: number | null, tie: boolean) =>
    setSections((all) =>
      all.map((s, si) =>
        si === sec
          ? { ...s, steps: s.steps.map((x, k) => (k === i ? freq : x)), ties: (s.ties ?? []).map((x, k) => (k === i ? tie : x)) }
          : s
      )
    );
  const advance = () => setCursor((c) => Math.min(STEPS_PER_SECTION - 1, c + 1));
  const pressKey = (idx: number) => {
    const f = Math.round(BASE_NOTES[idx] * mult);
    patchCell(cursor, f, false);
    playTone(f);
    advance();
  };
  const rest = () => {
    patchCell(cursor, null, false);
    advance();
  };
  const hold = () => {
    if (cursor === 0) return;
    patchCell(cursor, null, true);
    advance();
  };
  const nextFreeId = (): BgmSectionId | null => SECTION_IDS.find((id) => !sections.some((s) => s.id === id)) ?? null;
  const addSection = (copy: boolean) => {
    const id = nextFreeId();
    if (!id) return;
    const base = copy ? { ...cloneSections([sections[sec]])[0], id } : createEmptySection(id);
    setSections((all) => [...all, base]);
    setSec(sections.length);
    setCursor(0);
  };
  const addToOrder = () => setOrder((o) => (o.length >= MAX_ORDER_LENGTH ? o : [...o, section.id]));
  const removeFromOrder = (i: number) => setOrder((o) => (o.length <= 1 ? o : o.filter((_, k) => k !== i)));

  const buildTrack = (id: string): CustomBgmTrack =>
    withLegacySteps({
      id,
      name: name.trim() || t('music.defaultName'),
      tempoBpm: tempo,
      steps: [],
      selected: track?.selected ?? false,
      createdAt: track?.createdAt ?? Date.now(),
      sections: cloneSections(sections),
      order,
      libraryId: track?.libraryId,
    });

  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    setPlaying(false);
    setPlayPos(null);
  };
  const playAll = () => {
    if (playing) return stop();
    const seq: Array<{ id: BgmSectionId; step: number; f: number | null; tie: boolean }> = [];
    for (const id of order) {
      const s = sections.find((x) => x.id === id);
      s?.steps.forEach((f, step) => seq.push({ id, step, f, tie: Boolean(s.ties?.[step]) }));
    }
    const beat = bpmToStepMs(tempo);
    setPlaying(true);
    const tick = (i: number) => {
      if (i >= seq.length) return stop();
      const n = seq[i];
      setPlayPos({ id: n.id, step: n.step });
      if (n.f) {
        let len = 1;
        while (seq[i + len]?.tie) len++;
        playTone(n.f, beat * len * 0.92);
      }
      timer.current = setTimeout(() => tick(i + 1), beat);
    };
    tick(0);
  };

  const canAdd = sections.length < MAX_SECTIONS;
  return (
    <ScreenBody
      gap="gap-3"
      actions={
        <div className="flex gap-2.5">
          <GameButton tone="white" size="md" onClick={rest} className="!w-24 shrink-0 !px-0 !text-base">
            {t('music.rest')}
          </GameButton>
          <GameButton tone="white" size="md" onClick={hold} disabled={cursor === 0} className="!w-24 shrink-0 !px-0 !text-base">
            {t('music.hold')}
          </GameButton>
          <GameButton
            tone="grad"
            size="md"
            fullWidth
            disabled={used === 0}
            onClick={() => onSave(buildTrack(track?.id ?? `bgm-${Date.now().toString(36)}`), !track)}
            className="flex-1 !text-[17px]"
          >
            {track ? t('music.saveBack') : t('music.save')}
          </GameButton>
        </div>
      }
    >
      <TopBar
        title={t('music.title')}
        onBack={onBack}
        backLabel={t('nav.backBackpack')}
        right={
          <GameButton
            shape="round"
            size="md"
            tone="purple"
            aria-label={playing ? t('music.stop') : t('music.listen')}
            onClick={playAll}
            className="!h-14 !w-14"
          >
            {playing ? <Pause size={24} fill="currentColor" aria-hidden="true" /> : <Play size={24} fill="currentColor" aria-hidden="true" />}
          </GameButton>
        }
      />

      <div className="flex items-center gap-2">
        <TextInput label={t('music.nameLabel')} value={name} onChange={(e) => setName(e.target.value)} maxLength={20} />
        {track && (
          <GameButton
            tone="white"
            size="sm"
            onClick={() => onSave(buildTrack(`bgm-${Date.now().toString(36)}`), true)}
            disabled={used === 0}
            className="shrink-0"
          >
            {t('music.saveCopy')}
          </GameButton>
        )}
      </div>

      <Panel as="section" aria-label={t('music.sections')} className="flex flex-col gap-2 p-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-black text-nx-ink">{t('music.sectionsHint', { max: MAX_CELLS })}</h2>
          <p className="shrink-0 text-sm font-black text-nx-purple-deep">{t('music.used', { n: used })}</p>
        </div>
        <div role="tablist" aria-label={t('music.pickSection')} className="grid grid-cols-4 gap-2">
          {sections.map((s, i) => {
            const on = i === sec;
            return (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => {
                  setSec(i);
                  setCursor(0);
                }}
                className={cx(
                  'nx-num nx-flat h-12 rounded-[14px] border-2 text-lg',
                  on ? 'border-transparent bg-nx-purple text-white shadow-nx-soft' : 'border-nx-edge bg-white text-nx-ink'
                )}
              >
                {s.id}
              </button>
            );
          })}
          {canAdd && (
            <button
              type="button"
              aria-label={t('music.addSection')}
              onClick={() => addSection(false)}
              className="nx-flat flex h-12 items-center justify-center rounded-[14px] border-2 border-dashed border-nx-purple/40 text-nx-purple"
            >
              <Plus size={22} strokeWidth={3} aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => addSection(true)}
            disabled={!canAdd}
            className="nx-flat flex min-h-12 flex-1 items-center justify-center gap-1.5 rounded-full border-2 border-nx-edge bg-white text-sm font-black text-nx-ink disabled:opacity-50"
          >
            <Copy size={16} aria-hidden="true" />
            {t('music.copySection')}
          </button>
          <button
            type="button"
            onClick={addToOrder}
            className="nx-flat min-h-12 flex-1 rounded-full border-2 border-nx-edge bg-white px-2 text-sm font-black text-nx-ink"
          >
            {t('music.addToQueue', { id: section.id })}
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm font-black text-nx-muted">
          <span>{t('music.queue')}</span>
          {order.map((id, i) => (
            <button
              key={`${i}-${id}`}
              type="button"
              aria-label={t('music.removeFromQueue', { n: i + 1, id })}
              onClick={() => removeFromOrder(i)}
              className="nx-num nx-flat min-h-11 min-w-11 rounded-xl bg-nx-purple px-2 text-base text-white"
            >
              {id}
            </button>
          ))}
        </div>
      </Panel>

      <Card as="section" aria-label={t('music.cellsLabel', { id: section.id })} className="flex flex-col gap-2 p-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-black">{t('music.cellsTitle', { id: section.id })}</h2>
          <p className="text-sm font-bold text-nx-muted">{t('music.cellsHint')}</p>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {section.steps.map((f, i) => {
            const sel = i === cursor;
            const tie = Boolean(section.ties?.[i]);
            const live = playPos?.id === section.id && playPos.step === i;
            return (
              <button
                key={i}
                type="button"
                aria-label={t('music.cellAria', { n: i + 1, note: f ? noteLabel(f) : tie ? t('music.holdWord') : t('music.emptyWord'), sel: sel ? t('music.selected') : '' })}
                aria-pressed={sel}
                onClick={() => {
                  setCursor(i);
                  if (f) playTone(f);
                }}
                className={cx(
                  'nx-flat h-12 rounded-xl border-2 p-0 text-base font-black text-nx-ink',
                  sel ? 'border-nx-rose' : 'border-nx-edge',
                  live ? 'bg-nx-sky' : f ? 'bg-nx-violet' : tie ? 'bg-nx-yellow' : 'bg-nx-tint'
                )}
              >
                {f ? noteLabel(f) : tie ? '～' : '·'}
              </button>
            );
          })}
        </div>
      </Card>

      <div className="flex flex-col gap-2">
        <Segmented
          label={t('music.tempo')}
          value={tempoKey}
          options={[
            { value: 'slow', label: t('music.slow') },
            { value: 'mid', label: t('music.mid') },
            { value: 'fast', label: t('music.fast') },
          ]}
          onChange={(k) => setTempo(TEMPO[k])}
        />
        <Segmented
          label={t('music.pitch')}
          value={octave}
          options={[
            { value: 'low', label: t('music.low') },
            { value: 'mid', label: t('music.midPitch') },
            { value: 'high', label: t('music.high') },
          ]}
          onChange={setOctave}
        />
      </div>

      <div className="grid min-h-[112px] flex-1 grid-cols-8 gap-1.5" role="group" aria-label={t('music.keys')}>
        {NOTE_NAMES.map((n, i) => (
          <button
            key={i}
            type="button"
            aria-label={t('music.keyAria', { n })}
            onClick={() => pressKey(i)}
            className={cx('nx-btn flex items-end justify-center rounded-[14px] border-2 border-nx-edge pb-3 text-base font-black text-nx-ink', KEY_TONES[i])}
          >
            {n}
          </button>
        ))}
      </div>
    </ScreenBody>
  );
}
