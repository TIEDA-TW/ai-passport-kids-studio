import { ClipboardList, Mic, Sparkles } from 'lucide-react';
import type { TemplateItem } from '../../types/app';
import { GameButton } from '../ds/GameButton';
import { Panel } from '../ds/Surface';
import { ScreenBody } from '../ds/Screen';
import { TopBar } from '../ds/TopBar';
import { Badge } from '../ds/Chip';
import { Glyph } from '../ds/Glyph';
import { t } from '../i18n/locale';
import type { CreateStyle } from '../types';
import { ModeBadge } from '../parts/ModeBadge';

export interface CreateNewScreenProps {
  /** 今天還剩幾次魔法（dailyLimit - dailyUsed） */
  remaining: number;
  /** 靈感卡（只顯示前 3 個） */
  templates: TemplateItem[];
  onBack: () => void;
  onPickStyle: (style: CreateStyle) => void;
  onPickTemplate: (tpl: TemplateItem) => void;
}

// 「做一個新的」之後：選擇做法（許願模式／設計師模式／靈感卡）。這裡做的一律是新作品。
export function CreateNewScreen({ remaining, templates, onBack, onPickStyle, onPickTemplate }: CreateNewScreenProps) {
  return (
    <ScreenBody>
      <TopBar title={t('create.title')} onBack={onBack} />
      <ModeBadge kind="new" />

      <GameButton
        tone="yellow"
        onClick={() => onPickStyle('vibe')}
        className="!flex-col !items-stretch !justify-start !gap-2.5 !rounded-3xl !p-[18px] text-left"
      >
        <span className="flex items-center justify-between gap-2">
          <Badge>{t('create.vibeLevel')}</Badge>
          <Glyph icon={Mic} hue="gold" size={30} tile tileSize={52} className="!bg-white" />
        </span>
        <span className="nx-title text-[28px] font-black leading-tight">{t('create.vibe')}</span>
        <span className="text-base font-bold leading-normal">{t('create.vibeDesc')}</span>
        <span className="text-sm font-bold">{t('create.vibeLearn')}</span>
      </GameButton>

      <GameButton
        tone="sky"
        onClick={() => onPickStyle('spec')}
        className="!flex-col !items-stretch !justify-start !gap-2.5 !rounded-3xl !p-[18px] text-left"
      >
        <span className="flex items-center justify-between gap-2">
          <Badge>{t('create.specLevel')}</Badge>
          <Glyph icon={ClipboardList} hue="blue" size={30} tile tileSize={52} className="!bg-white" />
        </span>
        <span className="nx-title text-[28px] font-black leading-tight">{t('create.spec')}</span>
        <span className="text-base font-bold leading-normal">{t('create.specDesc')}</span>
        <span className="text-sm font-bold">{t('create.specLearn')}</span>
      </GameButton>

      <Panel className="flex flex-col gap-2.5 p-3.5" as="section" aria-labelledby="tpl-title">
        <h2 id="tpl-title" className="text-base font-black text-nx-ink">
          {t('create.ideas')}
        </h2>
        {/* 手機窄寬時一張一列（名稱一行放得下，注音模式也不會多一行）；寬螢幕三欄 */}
        <div className="grid grid-cols-1 gap-2 min-[560px]:grid-cols-3">
          {templates.slice(0, 3).map((tpl) => (
            <GameButton key={tpl.id} tone="white" size="sm" onClick={() => onPickTemplate(tpl)} className="!min-h-12 !rounded-2xl !px-1.5 !text-sm !leading-tight min-[560px]:!min-h-16">
              <span className="line-clamp-2 text-center">{tpl.name}</span>
            </GameButton>
          ))}
        </div>
      </Panel>

      <div className="flex-1" />

      <Panel tone="white" bordered className="flex items-center gap-2.5 !rounded-full px-4 py-3">
        <Sparkles size={22} strokeWidth={2.4} fill="currentColor" fillOpacity={0.3} className="shrink-0 text-nx-gold" aria-hidden="true" />
        <p className="text-base font-bold text-nx-ink">{remaining > 0 ? t('create.remaining', { n: remaining }) : t('create.none')}</p>
      </Panel>
    </ScreenBody>
  );
}
