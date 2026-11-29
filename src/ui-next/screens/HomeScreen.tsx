import React from 'react';
import { Backpack, Gamepad2, Lightbulb, Play, Rocket, Smartphone, Trophy } from 'lucide-react';
import type { AppVersion, Project } from '../../types/app';
import { GameButton } from '../ds/GameButton';
import { Glyph } from '../ds/Glyph';
import { LanguageToggle } from '../ds/LanguageToggle';
import { ParentLockButton } from '../ds/Nav';
import { LevelBar } from '../ds/Progress';
import { Card } from '../ds/Surface';
import { ScreenBody } from '../ds/Screen';
import { t } from '../i18n/locale';
import { levelHint } from '../level';
import { OutOfMagicCard, QuotaPill } from '../parts/Quota';
import type { NxHue } from '../tokens';
import type { LevelInfo } from '../types';

export interface HomeScreenProps {
  level: LevelInfo;
  /** 最近一次作品（沒有則顯示空狀態） */
  lastProject: Project | null;
  lastVersion: AppVersion | null;
  projectCount: number;
  drawingCount: number;
  trackCount: number;
  recordingCount: number;
  templateCount: number;
  /** 手機版才在首頁顯示語言鍵與鎖頭（平板在側邊選單與頂部列） */
  showParentLock?: boolean;
  /** 今天還能施展幾次魔法（膠囊；0 時顯示「今天的魔法用完了」卡片） */
  remaining?: number;
  /** 是否在首頁顯示剩餘次數膠囊（寬版頂部列已有膠囊時不重複；用完卡片仍會顯示） */
  showQuotaPill?: boolean;
  /** 點膠囊：打開次數面板（可掃描老師的 QR 碼） */
  onOpenQuota?: () => void;
  /** 額度用完卡片的「掃描老師的 QR 碼」 */
  onScanTeacherQr?: () => void;
  onStartCreate: () => void;
  onContinue: () => void;
  onOpenLibrary: () => void;
  onOpenBackpack: () => void;
  onFlashToDevice: () => void;
  onOpenTemplates: () => void;
  onOpenParent: () => void;
}

// 基地首頁：等級、今天想做什麼、繼續上次作品、四個入口。一個畫面一個主要動作：「開始創作」。
export function HomeScreen(p: HomeScreenProps) {
  return (
    <ScreenBody>
      <div className="flex items-center gap-2.5">
        <LevelBar {...p.level} hint={levelHint(p.level)} />
        {p.showParentLock !== false && (
          <>
            <LanguageToggle />
            <ParentLockButton onClick={p.onOpenParent} className="rounded-[18px] bg-white text-nx-lilac shadow-nx-soft" />
          </>
        )}
      </div>

      <section aria-labelledby="home-hero" className="flex flex-col gap-3 rounded-3xl border-2 border-nx-edge bg-nx-violet p-[18px] shadow-nx-card">
        <h1 id="home-hero" className="nx-title text-[26px] font-black leading-tight text-nx-ink">
          {t('home.hero')}
        </h1>
        {p.remaining !== undefined && p.showQuotaPill !== false && <QuotaPill remaining={p.remaining} onClick={p.onOpenQuota} className="self-start" />}
        <GameButton tone="grad" size="xl" fullWidth onClick={p.onStartCreate} className="!text-[22px]">
          <Rocket size={26} strokeWidth={2.4} fill="#FFC93C" className="text-nx-yellow" aria-hidden="true" />
          {t('home.start')}
        </GameButton>
      </section>

      {p.remaining !== undefined && p.remaining <= 0 && <OutOfMagicCard onScan={p.onScanTeacherQr} />}

      {p.lastProject ? (
        <Card className="flex items-center gap-3 p-3">
          <div aria-hidden="true" className="flex h-20 w-[60px] shrink-0 flex-col items-center justify-end gap-1.5 overflow-hidden rounded-[14px] bg-nx-ink p-2">
            {p.lastVersion?.thumbnailDataUrl ? (
              <img src={p.lastVersion.thumbnailDataUrl} alt="" className="passport-pixelated h-full w-full object-cover" />
            ) : (
              <>
                <div className="h-3 w-3 rounded-full bg-nx-gold" />
                <div className="h-2.5 w-7 rounded-[3px] bg-nx-sky" />
              </>
            )}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <p className="flex items-center gap-1 text-sm font-bold text-nx-muted">
              <Gamepad2 size={16} strokeWidth={2.4} fill="currentColor" fillOpacity={0.22} className="text-nx-purple" aria-hidden="true" />
              {t('home.continue')}
            </p>
            <p className="truncate text-[19px] font-black">{p.lastProject.name}</p>
            <p className="text-sm font-bold text-nx-muted">
              {p.lastVersion ? t('home.versionSaved', { n: p.lastVersion.versionNumber }) : t('home.saved')}
            </p>
          </div>
          <GameButton shape="round" size="md" tone="purple" aria-label={t('home.continuePlay', { name: p.lastProject.name })} onClick={p.onContinue} className="!h-14 !w-14">
            <Play size={24} fill="currentColor" aria-hidden="true" />
          </GameButton>
        </Card>
      ) : (
        <Card className="p-4 text-base font-bold text-nx-muted">{t('home.empty')}</Card>
      )}

      <div className="grid flex-1 grid-cols-2 gap-3">
        <HomeTile hue="gold" icon={Trophy} title={t('home.library')} sub={t('home.libraryCount', { n: p.projectCount })} onClick={p.onOpenLibrary} />
        <HomeTile
          hue="green"
          icon={Backpack}
          title={t('home.backpack')}
          sub={t('home.backpackSub', { d: p.drawingCount, m: p.trackCount, r: p.recordingCount })}
          onClick={p.onOpenBackpack}
        />
        <HomeTile hue="blue" icon={Smartphone} title={t('home.flash')} sub={t('home.flashSub')} onClick={p.onFlashToDevice} />
        <HomeTile hue="ember" icon={Lightbulb} title={t('home.ideas')} sub={t('home.ideasSub', { n: p.templateCount })} onClick={p.onOpenTemplates} />
      </div>
    </ScreenBody>
  );
}

function HomeTile({
  hue,
  icon,
  title,
  sub,
  onClick,
}: {
  hue: NxHue;
  icon: typeof Backpack;
  title: string;
  sub: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <GameButton
      tone="white"
      onClick={onClick}
      className="!min-h-[128px] !flex-col !items-start !justify-between !gap-2 !rounded-[22px] !p-3.5 text-left !text-[19px]"
    >
      <Glyph icon={icon} hue={hue} size={28} tile tileSize={52} />
      <span className="block">
        <span className="nx-title block text-[19px] font-black leading-tight">{title}</span>
        <span className="block break-keep text-sm font-bold leading-snug text-nx-muted">{sub}</span>
      </span>
    </GameButton>
  );
}
