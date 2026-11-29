import { Copy, Sparkles, Wrench } from 'lucide-react';
import type { CastTarget } from '../../types/app';
import { Glyph } from '../ds/Glyph';
import { t } from '../i18n/locale';
import { cx } from '../tokens';

export type ModeKind = CastTarget['kind'];

// 三種模式各自的顏色與圖示（不只靠文字分辨）：做新的 = 綠色星星、修改 = 橘色扳手、複製再改 = 藍色複製
const LOOK = {
  new: { icon: Sparkles, hue: 'green', box: 'border-nx-green/40 bg-nx-mint' },
  edit: { icon: Wrench, hue: 'ember', box: 'border-nx-ember/40 bg-nx-orange' },
  copy: { icon: Copy, hue: 'blue', box: 'border-nx-blue/40 bg-nx-sky' },
} as const;

export function modeLabel(kind: ModeKind, name?: string | null): string {
  if (kind === 'new') return t('mode.newBadge');
  return t(kind === 'edit' ? 'mode.editBadge' : 'mode.copyBadge', { name: name ?? '' });
}

export function modeHint(kind: ModeKind, name?: string | null): string {
  if (kind === 'new') return t('mode.newHint');
  if (kind === 'edit') return t('mode.editHint');
  return t('mode.copyHint', { name: name ?? '' });
}

/**
 * 醒目的模式標示：放在許願畫面、寬版工作台、生成進度畫面最上方。
 * compact = 只有一行標籤（生成畫面標題下方）；否則多一行說明。
 */
export function ModeBadge({
  kind,
  name,
  compact,
  className,
}: {
  kind: ModeKind;
  /** edit／copy：作品名稱 */
  name?: string | null;
  compact?: boolean;
  className?: string;
}) {
  const look = LOOK[kind];
  return (
    <div
      data-mode={kind}
      className={cx('flex items-center gap-3 rounded-[20px] border-2 px-3 py-2.5 text-nx-ink', look.box, className)}
    >
      <Glyph icon={look.icon} hue={look.hue} size={compact ? 22 : 26} tile tileSize={compact ? 40 : 48} className="!bg-white" />
      <div className="min-w-0 flex-1">
        <p className="nx-title break-words text-lg font-black leading-snug">{modeLabel(kind, name)}</p>
        {!compact && <p className="text-[15px] font-bold leading-snug">{modeHint(kind, name)}</p>}
      </div>
    </div>
  );
}
