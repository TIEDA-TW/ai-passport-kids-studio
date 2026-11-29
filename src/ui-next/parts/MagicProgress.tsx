import { Brain, Check, Code2, Gamepad2, Loader } from 'lucide-react';
import type { AgentProgressEvent } from '../../types/app';
import { t } from '../i18n/locale';
import type { StringKey } from '../i18n/strings';
import { cx } from '../tokens';

const STAGES: Array<{ step: number; title: StringKey; doing: StringKey; Icon: typeof Brain }> = [
  { step: 1, title: 'magic.stage1', doing: 'magic.stage1.doing', Icon: Brain },
  { step: 2, title: 'magic.stage2', doing: 'magic.stage2.doing', Icon: Code2 },
  { step: 3, title: 'magic.stage3', doing: 'magic.stage3.doing', Icon: Gamepad2 },
];

type StageState = 'done' | 'active' | 'todo';

export function stageStates(progress: AgentProgressEvent | null, active: boolean, complete?: boolean): StageState[] {
  return STAGES.map((s) => {
    if (complete) return 'done';
    if (!active || !progress) return 'todo';
    if (progress.step > s.step) return 'done';
    if (progress.step === s.step) return 'active';
    return 'todo';
  });
}

// 三階段魔法進度：對應 AgentProgressEvent.step（1 想企劃／2 寫程式／3 試玩檢查）
export function MagicProgress({
  progress,
  active,
  complete,
  layout = 'row',
}: {
  progress: AgentProgressEvent | null;
  active: boolean;
  complete?: boolean;
  layout?: 'row' | 'stack';
}) {
  const states = stageStates(progress, active, complete);
  return (
    <ol aria-label={t('magic.label')} className={cx('grid gap-2.5', layout === 'row' ? 'grid-cols-3' : 'grid-cols-1')}>
      {STAGES.map((s, i) => {
        const st = states[i];
        const detail = st === 'done' ? t('magic.done') : st === 'active' ? progress?.detail || t(s.doing) : t('magic.wait');
        return (
          <li
            key={s.step}
            aria-current={st === 'active' ? 'step' : undefined}
            className={cx(
              'relative flex min-w-0 items-center gap-3 overflow-hidden rounded-[20px] border-2 p-3',
              layout === 'row' && 'flex-col items-start gap-1 sm:flex-row sm:items-center sm:gap-3',
              st === 'done' && 'border-transparent bg-nx-mint text-nx-ink',
              st === 'active' && 'nx-stripes border-nx-gold bg-nx-yellow text-nx-ink',
              st === 'todo' && 'border-nx-edge bg-white text-nx-lilac'
            )}
          >
            <span
              aria-hidden="true"
              className={cx(
                'flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px]',
                st === 'done' && 'bg-white text-nx-green',
                st === 'active' && 'nx-bob bg-white text-nx-purple',
                st === 'todo' && 'bg-nx-panel text-nx-lilac'
              )}
            >
              {st === 'done' ? <Check size={24} strokeWidth={3.5} /> : <s.Icon size={24} strokeWidth={2.5} />}
            </span>
            <span className="relative min-w-0">
              <span className="block text-base font-black">
                <span className="nx-num mr-1.5">{s.step}</span>
                {t(s.title)}
              </span>
              <span className="block text-sm font-bold leading-snug">
                {st === 'active' && <Loader size={14} className="mr-1 inline animate-spin" aria-hidden="true" />}
                {detail}
              </span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
