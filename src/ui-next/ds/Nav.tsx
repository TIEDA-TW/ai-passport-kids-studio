import { Backpack, Gamepad2, House, Lock, Sparkles } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { t } from '../i18n/locale';
import type { StringKey } from '../i18n/strings';
import { cx, haptic, hueClass, type NxHue } from '../tokens';
import type { TabId } from '../nav/stack';

export const TAB_META: Record<TabId, { label: StringKey; Icon: LucideIcon; hue: NxHue }> = {
  home: { label: 'tab.home', Icon: House, hue: 'gold' },
  create: { label: 'tab.create', Icon: Sparkles, hue: 'purple' },
  play: { label: 'tab.play', Icon: Gamepad2, hue: 'rose' },
  backpack: { label: 'tab.backpack', Icon: Backpack, hue: 'green' },
};

interface NavProps {
  tabs: TabId[];
  active: TabId;
  onSelect: (tab: TabId) => void;
}

// 選單圖示：未選中時是彩色雙色圖示，選中時整顆變成紫底白字
function TabIcon({ tab, on, size }: { tab: TabId; on: boolean; size: number }) {
  const { Icon, hue } = TAB_META[tab];
  return (
    <Icon
      size={size}
      strokeWidth={2.4}
      aria-hidden="true"
      fill="currentColor"
      fillOpacity={on ? 0.3 : 0.22}
      className={on ? 'text-white' : hueClass[hue].fg}
    />
  );
}

// 手機：底部選單（四項）
export function TabBar({ tabs, active, onSelect }: NavProps) {
  return (
    <nav
      aria-label={t('nav.main')}
      className="mx-4 mb-[max(12px,env(safe-area-inset-bottom))] mt-1 flex shrink-0 gap-1.5 rounded-[26px] border-2 border-nx-edge bg-white p-1.5 shadow-nx-card"
    >
      {tabs.map((tab) => {
        const on = tab === active;
        return (
          <button
            key={tab}
            type="button"
            aria-current={on ? 'page' : undefined}
            onClick={() => {
              haptic(8);
              onSelect(tab);
            }}
            className={cx(
              'nx-flat flex min-h-[54px] flex-1 flex-col items-center justify-center gap-0.5 rounded-[20px] text-sm font-black',
              on ? 'bg-nx-purple text-white shadow-nx-soft' : 'bg-transparent text-nx-ink'
            )}
          >
            <TabIcon tab={tab} on={on} size={22} />
            {t(TAB_META[tab].label)}
          </button>
        );
      })}
    </nav>
  );
}

// 平板／桌機：左側淡紫直欄（含家長鎖頭）
export function SideNav({ tabs, active, onSelect, onOpenParent }: NavProps & { onOpenParent: () => void }) {
  return (
    <nav
      aria-label={t('nav.main')}
      className="flex w-[92px] shrink-0 flex-col gap-2 rounded-[26px] border-2 border-nx-edge bg-nx-panel p-2 shadow-nx-card"
    >
      {tabs.map((tab) => {
        const on = tab === active;
        return (
          <button
            key={tab}
            type="button"
            aria-current={on ? 'page' : undefined}
            onClick={() => {
              haptic(8);
              onSelect(tab);
            }}
            className={cx(
              'nx-flat flex min-h-[76px] flex-col items-center justify-center gap-1 rounded-[20px] px-0.5 text-[15px] font-black',
              on ? 'bg-nx-purple text-white shadow-nx-soft' : 'bg-transparent text-nx-ink'
            )}
          >
            <TabIcon tab={tab} on={on} size={28} />
            {t(TAB_META[tab].label)}
          </button>
        );
      })}
      <div className="flex-1" />
      <ParentLockButton onClick={onOpenParent} className="h-16 w-full rounded-[20px] bg-white text-nx-lilac" />
    </nav>
  );
}

// 家長專區入口（鎖頭）：孩子層看不到設定，必須點鎖頭並通過驗證
export function ParentLockButton({ onClick, className }: { onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      aria-label={t('nav.parent')}
      onClick={onClick}
      className={cx('nx-flat flex h-[52px] w-[52px] shrink-0 items-center justify-center border-2 border-nx-edge', className)}
    >
      <Lock size={24} strokeWidth={2.5} aria-hidden="true" />
    </button>
  );
}
