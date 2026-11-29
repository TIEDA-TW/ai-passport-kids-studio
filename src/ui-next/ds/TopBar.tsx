import React from 'react';
import { ChevronLeft } from 'lucide-react';
import { cx } from '../tokens';
import { t } from '../i18n/locale';
import { IconButton } from './GameButton';
import { BackLabelContext } from './Screen';

// 頂部列：返回鍵 + 標題（+ 副標）+ 右側動作；返回鍵是真正的 <button>
export function TopBar({
  title,
  subtitle,
  onBack,
  backLabel,
  right,
  className,
}: {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  backLabel?: string;
  right?: React.ReactNode;
  className?: string;
}) {
  const ctxLabel = React.useContext(BackLabelContext);
  const label = ctxLabel ?? backLabel ?? t('nav.back');
  return (
    <header className={cx('flex shrink-0 items-center gap-3', className)}>
      {onBack && (
        <IconButton aria-label={label} onClick={onBack} className="shadow-nx-soft">
          <ChevronLeft size={24} strokeWidth={3} aria-hidden="true" />
        </IconButton>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <h1 className={cx('nx-title truncate font-black text-nx-ink', subtitle ? 'text-xl' : 'text-2xl')}>{title}</h1>
        {subtitle && <p className="truncate text-sm font-bold text-nx-muted">{subtitle}</p>}
      </div>
      {right}
    </header>
  );
}
