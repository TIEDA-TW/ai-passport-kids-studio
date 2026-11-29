import { RotateCcw, TriangleAlert, Wrench } from 'lucide-react';
import type { SimErrorInfo } from '../../types/app';
import { GameButton } from '../ds/GameButton';
import { t } from '../i18n/locale';
import { cx } from '../tokens';

// 模擬器出錯的友善卡片：用孩子的話說、告訴下一步；原始 traceback 收在進階層。主角是「讓 AI 幫我修好它」。
export function ErrorCard({
  error,
  onFix,
  onRestart,
  compact,
  className,
}: {
  error: SimErrorInfo;
  onFix: () => void;
  onRestart?: () => void;
  compact?: boolean;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cx('flex flex-col items-stretch gap-2.5 rounded-[20px] border-2 border-nx-edge bg-white p-3 text-nx-ink', className)}
    >
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden="true"
          className={cx('flex shrink-0 items-center justify-center rounded-[14px] bg-nx-coral text-nx-rose', compact ? 'h-10 w-10' : 'h-11 w-11')}
        >
          <TriangleAlert size={24} strokeWidth={2.5} fill="currentColor" fillOpacity={0.22} />
        </span>
        <div className="min-w-0">
          <p className={cx('nx-title font-black leading-tight', compact ? 'text-[17px]' : 'text-lg')}>
            {compact ? t('error.titleShort') : t('error.title')}
          </p>
          {error.line ? <p className="text-sm font-bold text-nx-muted">{t('error.line', { n: error.line })}</p> : null}
        </div>
      </div>
      <p className={cx('text-base font-bold leading-snug text-nx-ink', compact && 'line-clamp-3')}>{error.friendlyMessage}</p>
      <p className="text-sm font-bold leading-snug text-nx-muted">{t('error.next')}</p>
      <GameButton tone="grad" size="lg" fullWidth onClick={onFix} className={cx('!min-h-[64px]', compact ? '!px-2 !text-base' : '!text-[19px]')}>
        <Wrench size={compact ? 20 : 24} strokeWidth={2.5} aria-hidden="true" />
        {t('error.fix')}
      </GameButton>
      {onRestart && (
        <GameButton tone="white" size="sm" raised={false} onClick={onRestart} className="!border-0 text-nx-muted">
          <RotateCcw size={18} strokeWidth={2.5} aria-hidden="true" />
          {t('error.restart')}
        </GameButton>
      )}
    </div>
  );
}

// AI 自己的試玩檢查沒通過（verified=false）：不慶祝，用孩子的話提示可以請 AI 修好
export function UnverifiedCard({ onFix, className }: { onFix: () => void; className?: string }) {
  return (
    <div role="status" className={cx('flex flex-col gap-2.5 rounded-[20px] border-2 border-nx-edge bg-nx-yellow/40 p-3 text-nx-ink', className)}>
      <p className="flex items-center gap-2 text-base font-black leading-snug">
        <TriangleAlert size={22} strokeWidth={2.5} className="shrink-0 text-nx-ember" aria-hidden="true" />
        {t('gen.unverified')}
      </p>
      <GameButton tone="grad" size="md" fullWidth onClick={onFix}>
        <Wrench size={20} strokeWidth={2.5} aria-hidden="true" />
        {t('error.fix')}
      </GameButton>
    </div>
  );
}
