import { ChevronRight, Sparkles, Wrench } from 'lucide-react';
import { GameButton } from '../ds/GameButton';
import { Glyph } from '../ds/Glyph';
import { ScreenBody } from '../ds/Screen';
import { TopBar } from '../ds/TopBar';
import { t } from '../i18n/locale';
import { QuotaPill } from '../parts/Quota';

export interface CreateScreenProps {
  /** 今天還剩幾次魔法 */
  remaining: number;
  /** 有幾個作品可以改（0 = 「改我的作品」停用並說明） */
  projectCount: number;
  onBack: () => void;
  /** 「做一個新的」→ 之後才選許願／設計師／靈感卡 */
  onPickNew: () => void;
  /** 「改我的作品」→ 選要改哪一個 */
  onPickEdit: () => void;
  /** 點剩餘次數膠囊（打開次數面板）；沒給就只是顯示 */
  onOpenQuota?: () => void;
}

// 創作入口：先明確選「做一個新的」或「改我的作品」（兩個大而不同顏色的選項），不會混在一起
export function CreateScreen({ remaining, projectCount, onBack, onPickNew, onPickEdit, onOpenQuota }: CreateScreenProps) {
  const noProjects = projectCount <= 0;
  return (
    <ScreenBody>
      <TopBar title={t('choose.title')} onBack={onBack} />

      <GameButton
        tone="mint"
        onClick={onPickNew}
        data-choice="new"
        className="!flex-col !items-stretch !justify-start !gap-2 !rounded-3xl !border-nx-green/40 !p-[18px] text-left"
      >
        <span className="flex items-center gap-3">
          <Glyph icon={Sparkles} hue="green" size={32} tile tileSize={60} className="!bg-white" />
          <span className="nx-title flex-1 text-[28px] font-black leading-tight">{t('choose.new')}</span>
          <ChevronRight size={28} strokeWidth={3} aria-hidden="true" />
        </span>
        <span className="text-base font-bold leading-normal">{t('choose.newDesc')}</span>
      </GameButton>

      <GameButton
        tone="orange"
        onClick={onPickEdit}
        disabled={noProjects}
        aria-describedby={noProjects ? 'choose-edit-none' : undefined}
        data-choice="edit"
        className="!flex-col !items-stretch !justify-start !gap-2 !rounded-3xl !border-nx-ember/40 !p-[18px] text-left disabled:opacity-60"
      >
        <span className="flex items-center gap-3">
          <Glyph icon={Wrench} hue="ember" size={32} tile tileSize={60} className="!bg-white" />
          <span className="nx-title flex-1 text-[28px] font-black leading-tight">{t('choose.edit')}</span>
          <ChevronRight size={28} strokeWidth={3} aria-hidden="true" />
        </span>
        <span className="text-base font-bold leading-normal">{noProjects ? t('choose.editNone') : t('choose.editDesc')}</span>
      </GameButton>
      {noProjects && (
        <p id="choose-edit-none" className="sr-only">
          {t('choose.editNone')}
        </p>
      )}

      <div className="flex-1" />
      <QuotaPill remaining={remaining} onClick={onOpenQuota} className="self-center" />
    </ScreenBody>
  );
}
