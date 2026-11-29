import type { LucideIcon } from 'lucide-react';
import { cx, hueClass, type NxHue } from '../tokens';

// 彩色圖示：雙色處理（線條為飽和色、填色為同色 22% 透明），可放進淡色圓角底塊
export function Glyph({
  icon: Icon,
  hue,
  size = 22,
  tile,
  tileSize,
  filled = true,
  className,
}: {
  icon: LucideIcon;
  hue: NxHue;
  size?: number;
  /** 放進圓角底塊 */
  tile?: boolean;
  tileSize?: number;
  filled?: boolean;
  className?: string;
}) {
  const h = hueClass[hue];
  const icon = (
    <Icon
      size={size}
      strokeWidth={2.4}
      aria-hidden="true"
      className={cx(h.fg, !tile && className)}
      {...(filled ? { fill: 'currentColor', fillOpacity: 0.22 } : {})}
    />
  );
  if (!tile) return icon;
  const t = tileSize ?? size + 20;
  return (
    <span
      aria-hidden="true"
      style={{ width: t, height: t }}
      className={cx('flex shrink-0 items-center justify-center rounded-[14px]', h.soft, className)}
    >
      {icon}
    </span>
  );
}
