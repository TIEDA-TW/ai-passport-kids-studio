import React from 'react';
import { Mic, Play, RotateCcw, Square, Trash2 } from 'lucide-react';
import type { ProjectRecording, RecordingTag } from '../../types/app';
import { MAX_CLIPS_PER_PROJECT, MAX_CLIP_MS, type ClipEffect } from '../../services/audioClip';
import { GameButton } from '../ds/GameButton';
import { Card, Panel } from '../ds/Surface';
import { SlotMeter } from '../ds/Progress';
import { ScreenBody } from '../ds/Screen';
import { TopBar } from '../ds/TopBar';
import { useClipRecorder } from '../hooks/useClipRecorder';
import { t } from '../i18n/locale';
import type { StringKey } from '../i18n/strings';
import { cx } from '../tokens';
import type { RecorderSavePayload } from '../types';

const FX: Array<{ value: ClipEffect; label: StringKey }> = [
  { value: 'none', label: 'rec.fx.none' },
  { value: 'robot', label: 'rec.fx.robot' },
  { value: 'chipmunk', label: 'rec.fx.chipmunk' },
  { value: 'monster', label: 'rec.fx.monster' },
  { value: 'echo', label: 'rec.fx.echo' },
];
const TAGS: Array<{ value: RecordingTag; label: StringKey }> = [
  { value: 'score', label: 'rec.tag.score' },
  { value: 'start', label: 'rec.tag.start' },
  { value: 'gameover', label: 'rec.tag.gameover' },
  { value: 'custom', label: 'rec.tag.custom' },
];

export interface RecorderScreenProps {
  /** 這個作品的錄音（最多 6 段；格數是「這個作品」的） */
  recordings: ProjectRecording[];
  onBack: () => void;
  onSave: (payload: RecorderSavePayload) => Promise<void> | void;
  onRemove: (id: string) => void;
}

// 錄音棚：一顆大紅鈕錄最長 3 秒 → 拉兩邊剪頭尾 → 變聲 → 選播放時機 → 存進這個作品
export function RecorderScreen({ recordings, onBack, onSave, onRemove }: RecorderScreenProps) {
  const rec = useClipRecorder();
  const [tag, setTag] = React.useState<RecordingTag>('score');
  const [confirmReset, setConfirmReset] = React.useState(false);
  const [confirmDel, setConfirmDel] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [saveErr, setSaveErr] = React.useState<string | null>(null);
  const recording = rec.phase === 'recording';
  const ready = rec.phase === 'ready';
  const full = recordings.length >= MAX_CLIPS_PER_PROJECT;
  const keptMs = rec.processed?.durationMs ?? 0;

  const save = async () => {
    if (!rec.processed || rec.processed.pcm.length < 64 || full) return;
    setSaving(true);
    setSaveErr(null);
    try {
      await onSave({
        name: t('rec.defaultName', { n: recordings.length + 1 }),
        tag,
        pcm: rec.processed.pcm,
        durationMs: rec.processed.durationMs,
        effect: rec.effect,
      });
      rec.reset();
    } catch (e) {
      setSaveErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScreenBody
      actions={
        <>
          <GameButton tone="grad" size="lg" fullWidth disabled={!ready || full || saving} onClick={() => void save()}>
            {t('rec.save')}
          </GameButton>
          {(full || saveErr || rec.error) && (
            <p role="status" className="text-center text-sm font-bold text-nx-muted">
              {saveErr ?? rec.error ?? t('rec.full')}
            </p>
          )}
        </>
      }
    >
      <TopBar title={t('rec.title')} onBack={onBack} backLabel={t('nav.backBackpack')} />

      <Card shadow="md" radius="xl" className="flex flex-col items-center gap-3 p-4">
        <h2 className="nx-title text-lg font-black">{t('rec.heading')}</h2>
        <GameButton
          shape="round"
          tone={ready ? 'purple' : 'coral'}
          aria-label={recording ? t('rec.stop') : ready ? t('rec.listen') : t('rec.start')}
          onClick={recording ? rec.stop : ready ? rec.play : () => void rec.start()}
          disabled={full && !ready}
          className={cx('!h-28 !w-28', recording && 'nx-ring')}
        >
          {recording ? (
            <Square size={44} fill="currentColor" className="text-nx-rose" aria-hidden="true" />
          ) : ready ? (
            <Play size={48} fill="currentColor" aria-hidden="true" />
          ) : (
            <Mic size={48} strokeWidth={2.4} fill="currentColor" fillOpacity={0.25} className="text-nx-rose" aria-hidden="true" />
          )}
        </GameButton>
        <p className="text-base font-bold text-nx-muted" role="status">
          {recording
            ? t('rec.recording', { sec: (rec.elapsedMs / 1000).toFixed(1), max: MAX_CLIP_MS / 1000 })
            : ready
              ? t('rec.readyHint')
              : t('rec.idleHint', { max: MAX_CLIP_MS / 1000 })}
        </p>
      </Card>

      <Panel as="section" aria-label={t('rec.trimAndFx')} className={cx('flex flex-col gap-2.5 p-3.5', !ready && 'opacity-60')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-black text-nx-ink">{ready ? t('rec.justRecorded', { sec: (keptMs / 1000).toFixed(1) }) : t('rec.none')}</h2>
          <p className="text-sm font-black text-nx-purple-deep">{t('rec.trimHint')}</p>
        </div>
        <Waveform rec={rec} disabled={!ready} />
        <div className="grid grid-cols-2 gap-2">
          <GameButton tone="purple" size="sm" disabled={!ready} onClick={rec.play}>
            <Play size={18} fill="currentColor" aria-hidden="true" />
            {t('rec.listen')}
          </GameButton>
          {confirmReset ? (
            <div className="flex gap-1.5" role="group" aria-label={t('rec.confirmRedo')}>
              <GameButton
                tone="coral"
                size="sm"
                className="flex-1 !px-1"
                onClick={() => {
                  rec.reset();
                  setConfirmReset(false);
                }}
              >
                {t('rec.redoYes')}
              </GameButton>
              <GameButton tone="white" size="sm" className="flex-1 !px-1" onClick={() => setConfirmReset(false)}>
                {t('common.no')}
              </GameButton>
            </div>
          ) : (
            <GameButton tone="white" size="sm" disabled={!ready} onClick={() => setConfirmReset(true)}>
              <RotateCcw size={18} aria-hidden="true" />
              {t('rec.redo')}
            </GameButton>
          )}
        </div>
        {confirmReset && <p className="text-sm font-bold text-nx-muted">{t('rec.confirmRedo')}</p>}
        <p id="rec-fx" className="text-base font-black text-nx-ink">
          {t('rec.fx')}
        </p>
        <div role="radiogroup" aria-labelledby="rec-fx" className="grid grid-cols-3 gap-2">
          {FX.map((f) => {
            const on = rec.effect === f.value;
            return (
              <button
                key={f.value}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={!ready}
                onClick={() => rec.setEffect(f.value)}
                className={cx(
                  'nx-flat min-h-12 rounded-full border-2 px-2 text-base font-black',
                  on ? 'border-transparent bg-nx-purple text-white' : 'border-nx-edge bg-white text-nx-ink'
                )}
              >
                {t(f.label)}
              </button>
            );
          })}
        </div>
      </Panel>

      <Panel as="section" aria-labelledby="rec-when" className="flex flex-col gap-2.5 p-3.5">
        <h2 id="rec-when" className="text-base font-black text-nx-ink">
          {t('rec.when')}
        </h2>
        <div role="radiogroup" aria-labelledby="rec-when" className="grid grid-cols-2 gap-2">
          {TAGS.map((g) => {
            const on = tag === g.value;
            return (
              <button
                key={g.value}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setTag(g.value)}
                className={cx(
                  'nx-flat min-h-[52px] rounded-full border-2 text-base font-black',
                  on ? 'border-transparent bg-nx-purple text-white' : 'border-nx-edge bg-white text-nx-ink'
                )}
              >
                {t(g.label)}
              </button>
            );
          })}
        </div>
      </Panel>

      {recordings.length > 0 && (
        <Panel as="section" aria-labelledby="rec-saved" className="flex flex-col gap-2 p-3.5">
          <h2 id="rec-saved" className="text-base font-black text-nx-ink">
            {t('rec.saved')}
          </h2>
          <ul className="flex flex-col gap-2">
            {recordings.map((r) => (
              <li key={r.id} className="flex items-center gap-2 rounded-2xl border-2 border-nx-edge bg-white p-2 pl-3">
                <span className="nx-num flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-nx-coral text-sm text-nx-rose" aria-hidden="true">
                  {r.slot}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-black text-nx-ink">{r.name}</span>
                  <span className="block text-sm font-bold text-nx-muted">
                    {t(TAGS.find((g) => g.value === r.tag)?.label ?? 'rec.tag.custom')} · {(r.durationMs / 1000).toFixed(1)}s
                  </span>
                </span>
                {confirmDel === r.id ? (
                  <GameButton
                    tone="coral"
                    size="sm"
                    onClick={() => {
                      onRemove(r.id);
                      setConfirmDel(null);
                    }}
                  >
                    {t('rec.deleteYes')}
                  </GameButton>
                ) : (
                  <GameButton tone="white" size="sm" aria-label={t('rec.delete', { name: r.name })} onClick={() => setConfirmDel(r.id)} className="!w-12 !px-0">
                    <Trash2 size={20} aria-hidden="true" className="text-nx-rose" />
                  </GameButton>
                )}
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <SlotMeter used={recordings.length} total={MAX_CLIPS_PER_PROJECT} label={t('rec.slots')} />
    </ScreenBody>
  );
}

// 波形 + 兩個可拖曳（也可用方向鍵）的剪裁把手（ms 與 0..1 互轉）
function Waveform({ rec, disabled }: { rec: ReturnType<typeof useClipRecorder>; disabled: boolean }) {
  const box = React.useRef<HTMLDivElement>(null);
  const total = Math.max(1, rec.totalMs);
  const s = rec.trimStartMs / total;
  const e = rec.trimEndMs / total;
  const bars = rec.peaks.length ? rec.peaks : Array.from({ length: 40 }, () => 0.08);
  const GAP = 0.04;

  const setS = (v: number) => rec.setTrim(Math.max(0, Math.min(e - GAP, v)) * total, rec.trimEndMs);
  const setE = (v: number) => rec.setTrim(rec.trimStartMs, Math.min(1, Math.max(s + GAP, v)) * total);

  const drag = (which: 'start' | 'end') => (ev: React.PointerEvent<HTMLButtonElement>) => {
    if (disabled) return;
    const el = ev.currentTarget;
    el.setPointerCapture(ev.pointerId);
    const move = (m: PointerEvent) => {
      const r = box.current?.getBoundingClientRect();
      if (!r) return;
      const x = Math.min(1, Math.max(0, (m.clientX - r.left) / r.width));
      if (which === 'start') setS(x);
      else setE(x);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const key = (which: 'start' | 'end') => (ev: React.KeyboardEvent) => {
    const d = ev.key === 'ArrowLeft' ? -0.02 : ev.key === 'ArrowRight' ? 0.02 : 0;
    if (!d) return;
    ev.preventDefault();
    if (which === 'start') setS(s + d);
    else setE(e + d);
  };
  const handle = (which: 'start' | 'end', pos: number) => (
    <button
      type="button"
      role="slider"
      disabled={disabled}
      aria-label={which === 'start' ? t('rec.trimStart') : t('rec.trimEnd')}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pos * 100)}
      aria-valuetext={`${((pos * total) / 1000).toFixed(1)}s`}
      onPointerDown={drag(which)}
      onKeyDown={key(which)}
      style={{ left: `${pos * 100}%`, touchAction: 'none' }}
      className="absolute top-0 z-10 flex h-full w-12 -translate-x-1/2 cursor-ew-resize items-center justify-center bg-transparent"
    >
      <span className="h-full w-1.5 rounded-sm bg-nx-purple" />
    </button>
  );

  return (
    <div ref={box} className="relative h-[84px] select-none rounded-2xl border-2 border-nx-edge bg-white" style={{ touchAction: 'none' }}>
      <div className="absolute inset-0 flex items-center gap-[3px] px-3" aria-hidden="true">
        {bars.map((v, i) => {
          const pos = (i + 0.5) / bars.length;
          const inside = pos >= s && pos <= e;
          return <div key={i} className={cx('flex-1 rounded-sm', inside ? 'bg-nx-purple' : 'bg-nx-edge')} style={{ height: `${Math.max(6, v * 100)}%` }} />;
        })}
      </div>
      {handle('start', s)}
      {handle('end', e)}
    </div>
  );
}
