import React from 'react';
import { cx, haptic } from '../tokens';

interface ChipProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'className'> {
  selected?: boolean;
  icon?: React.ReactNode;
  className?: string;
}

// Chip：可點的貼紙／提示按鈕（>= 48px 觸控高度）
export function Chip({ selected, icon, className, children, onClick, type = 'button', ...rest }: ChipProps) {
  return (
    <button
      {...rest}
      type={type}
      aria-pressed={selected}
      onClick={(e) => {
        haptic(8);
        onClick?.(e);
      }}
      className={cx(
        'nx-flat inline-flex min-h-12 items-center gap-1.5 rounded-full border-2 px-4 text-[15px] font-black',
        selected ? 'border-transparent bg-nx-purple text-white' : 'border-nx-edge bg-white text-nx-ink',
        className
      )}
    >
      {icon}
      {children}
    </button>
  );
}

// 靜態標籤（不可點）
export function Badge({
  children,
  tone = 'ink',
  className,
}: {
  children: React.ReactNode;
  tone?: 'ink' | 'white' | 'mint' | 'coral';
  className?: string;
}) {
  const t = {
    ink: 'bg-nx-violet text-nx-purple-deep',
    white: 'bg-white text-nx-ink',
    mint: 'bg-nx-mint text-nx-green',
    coral: 'bg-nx-coral text-nx-rose',
  }[tone];
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-full px-3 py-1 text-sm font-black', t, className)}>
      {children}
    </span>
  );
}

// 分段切換（慢/中/快、低音/高音…），role=radiogroup
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string; testId?: string; icon?: React.ReactNode }>;
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cx('grid gap-1 rounded-full bg-nx-panel p-1.5', className)}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            data-testid={o.testId}
            onClick={() => onChange(o.value)}
            className={cx(
              'nx-flat inline-flex min-h-12 items-center justify-center gap-1.5 rounded-full text-[15px] font-black',
              on ? 'bg-nx-purple text-white shadow-nx-soft' : 'bg-transparent text-nx-ink'
            )}
          >
            {o.icon}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
