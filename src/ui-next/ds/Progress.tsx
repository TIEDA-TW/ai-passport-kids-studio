import React from 'react';
import { t } from '../i18n/locale';
import type { StringKey } from '../i18n/strings';
import { cx } from '../tokens';

// 等級條：掛載後從 0 動畫填滿到目前進度
export function LevelBar({
  level,
  title,
  current,
  goal,
  hint,
}: {
  level: number;
  title: string;
  current: number;
  goal: number;
  hint?: string;
}) {
  const pct = Math.max(0, Math.min(100, Math.round((current / Math.max(1, goal)) * 100)));
  const [shown, setShown] = React.useState(0);
  React.useEffect(() => {
    const id = requestAnimationFrame(() => setShown(pct));
    return () => cancelAnimationFrame(id);
  }, [pct]);
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[20px] border-2 border-nx-edge bg-white px-3 py-2 shadow-nx-card">
      <div
        className="nx-num nx-pop flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-nx-yellow text-xl text-nx-ink"
        aria-hidden="true"
      >
        {level}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="break-words text-base font-black leading-snug text-nx-ink">
          {t('level.name', { title: t(title as StringKey), n: level })}
        </div>
        <div
          role="progressbar"
          aria-label={t('level.progress', { cur: current, goal })}
          aria-valuemin={0}
          aria-valuemax={goal}
          aria-valuenow={current}
          className="h-2.5 overflow-hidden rounded-full bg-nx-panel"
        >
          <div className="nx-bar-fill h-full rounded-full bg-nx-green" style={{ width: `${shown}%` }} />
        </div>
        {hint && <div className="break-words text-sm font-bold leading-snug text-nx-muted">{hint}</div>}
      </div>
    </div>
  );
}

// 步驟編號列（設計師模式 6 張卡）：done = 薄荷、current = 黃、todo = 深色
export function ProgressSteps({
  steps,
  current,
  onSelect,
  className,
}: {
  steps: Array<{ label: string; done?: boolean }>;
  current: number;
  onSelect?: (index: number) => void;
  className?: string;
}) {
  return (
    <ol
      aria-label={t('spec.progress')}
      className={cx('grid gap-1.5 rounded-[20px] border-2 border-nx-edge bg-white p-3 shadow-nx-card', className)}
      style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
    >
      {steps.map((s, i) => {
        const isCur = i === current;
        const state = isCur ? 'current' : s.done ? 'done' : 'todo';
        return (
          <li key={s.label} className="flex min-w-0 flex-col items-center gap-1.5">
            <button
              type="button"
              disabled={!onSelect}
              aria-current={isCur ? 'step' : undefined}
              aria-label={t(s.done ? 'spec.stepAriaDone' : 'spec.stepAria', { n: i + 1, label: s.label })}
              onClick={() => onSelect?.(i)}
              className={cx(
                'nx-num nx-flat flex h-12 w-full items-center justify-center rounded-[14px] border-2 text-lg',
                state === 'done' && 'border-transparent bg-nx-mint text-nx-green',
                state === 'current' && 'border-transparent bg-nx-purple text-white shadow-nx-soft',
                state === 'todo' && 'border-nx-edge bg-nx-tint text-nx-lilac'
              )}
            >
              {i + 1}
            </button>
            <span className={cx('text-sm font-black', isCur ? 'text-nx-purple-deep' : 'text-nx-lilac')}>{s.label}</span>
          </li>
        );
      })}
    </ol>
  );
}

// 格子容量條（錄音棚「聲音空間」）
export function SlotMeter({ used, total, label }: { used: number; total: number; label: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex justify-between text-sm font-black text-nx-muted">
        <span>{label}</span>
        <span>
          {t('rec.slotsUsed', { used, total })}
        </span>
      </div>
      <div
        className="grid gap-1.5"
        style={{ gridTemplateColumns: `repeat(${total}, minmax(0, 1fr))` }}
        aria-hidden="true"
      >
        {Array.from({ length: total }, (_, i) => (
          <div key={i} className={cx('h-3.5 rounded-full', i < used ? 'bg-nx-green' : 'bg-nx-panel')} />
        ))}
      </div>
    </div>
  );
}
