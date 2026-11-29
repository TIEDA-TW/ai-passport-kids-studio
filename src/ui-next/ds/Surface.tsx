import React from 'react';
import { cx, toneClass, type NxTone } from '../tokens';

interface PanelProps extends React.HTMLAttributes<HTMLElement> {
  as?: 'div' | 'section' | 'aside' | 'nav' | 'article';
  tone?: NxTone;
  /** 粗框；false 為沒有邊框的平面面板 */
  bordered?: boolean;
  shadow?: 'none' | 'sm' | 'md';
  radius?: 'md' | 'lg' | 'xl' | '2xl';
}

const radiusClass = { md: 'rounded-2xl', lg: 'rounded-[20px]', xl: 'rounded-3xl', '2xl': 'rounded-[32px]' };
const shadowClass = { none: '', sm: 'shadow-nx-card', md: 'shadow-nx-card' };

// Panel：深色平面面板（預設 panel 色）
export const Panel = React.forwardRef<HTMLElement, PanelProps>(function Panel(
  { as: Tag = 'div', tone = 'panel', bordered = false, shadow = 'none', radius = 'lg', className, ...rest },
  ref
) {
  return (
    <Tag
      {...rest}
      ref={ref as never}
      className={cx(
        toneClass[tone],
        radiusClass[radius],
        bordered && 'border-2',
        shadowClass[shadow],
        className
      )}
    />
  );
});

// Card：白色（或其他色）粗框 + 硬陰影卡片
export const Card = React.forwardRef<HTMLElement, Omit<PanelProps, 'bordered'>>(function Card(
  { tone = 'white', shadow = 'sm', radius = 'lg', ...rest },
  ref
) {
  return <Panel {...rest} ref={ref} tone={tone} shadow={shadow} radius={radius} bordered />;
});

export function SectionTitle({
  children,
  className,
  id,
}: {
  children: React.ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <h2 id={id} className={cx('text-base font-black text-nx-ink', className)}>
      {children}
    </h2>
  );
}

// 訊息框：成功／錯誤／提醒／說明（淡色底 + 圖示 + 文字，對比 >= 4.5:1）
export function NoticeBox({
  tone = 'info',
  icon,
  children,
  className,
  ...rest
}: {
  tone?: 'info' | 'success' | 'error' | 'warn';
  icon?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
} & Omit<React.HTMLAttributes<HTMLDivElement>, 'className'>) {
  const bg = { info: 'bg-nx-violet', success: 'bg-nx-mint', error: 'bg-nx-coral', warn: 'bg-nx-yellow' }[tone];
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      {...rest}
      className={cx('flex items-start gap-2.5 rounded-2xl border-2 border-nx-edge p-3 text-base font-bold leading-snug text-nx-ink', bg, className)}
    >
      {icon}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
