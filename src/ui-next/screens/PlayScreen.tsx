import React from 'react';
import { ChevronLeft, History, Pencil, Smartphone, Sparkles, Volume2, VolumeX } from 'lucide-react';
import type { AppVersion, AssetUsageReport, Project, SimButton, SimButtonEvent, SimErrorInfo, SimStatus } from '../../types/app';
import { GameButton, IconButton } from '../ds/GameButton';
import { Glyph } from '../ds/Glyph';
import { Card } from '../ds/Surface';
import { BackLabelContext, ScreenBody } from '../ds/Screen';
import { TopBar } from '../ds/TopBar';
import { t } from '../i18n/locale';
import { CodePeek } from '../parts/CodePeek';
import { DeviceKeys, StatusLine } from '../parts/DeviceDock';
import { UnverifiedCard } from '../parts/ErrorCard';

export interface PlayScreenProps {
  project: Project | null;
  version: AppVersion | null;
  simStatus: SimStatus;
  simError: SimErrorInfo | null;
  muted: boolean;
  controlsGuide: { up: string; down: string; ok: string };
  /** 目前使用的背景音樂名稱（顯示在副標） */
  activeMusicName?: string;
  /** 進階層：AI 寫的程式碼與素材報告 */
  code: string;
  assetUsage?: AssetUsageReport | null;
  /** 直式：整台掌機（螢幕插槽由 AppNext 以持久節點畫入） */
  dock: React.ReactNode;
  /** 矮螢幕（手機橫式）：左邊只有螢幕外框，右邊放按鍵 */
  short?: boolean;
  shortFrame?: React.ReactNode;
  onBack: () => void;
  onToggleMute: () => void;
  onButton: (btn: SimButton, ev: SimButtonEvent) => void;
  onIterate: () => void;
  onOpenTimeMachine: () => void;
  onFlashToDevice: () => void;
  onStartCreate: () => void;
  /** 這個版本沒通過 AI 的試玩檢查：顯示「讓 AI 幫我修好它」 */
  unverified?: boolean;
  onFixWithAi?: () => void;
}

// 掌機試玩：直式＝掌機 + 三個動作 + 進階層；手機橫式＝左螢幕、右按鍵，不捲動就能同時看到
export function PlayScreen(p: PlayScreenProps) {
  const label = React.useContext(BackLabelContext) ?? t('nav.back');
  if (!p.project) {
    return (
      <ScreenBody>
        <TopBar title={t('play.title')} onBack={p.onBack} />
        <Card className="flex flex-col items-center gap-3 p-6 text-center">
          <p className="text-lg font-black">{t('play.empty')}</p>
          <GameButton tone="grad" size="lg" onClick={p.onStartCreate}>
            <Sparkles size={22} fill="#FFC93C" className="text-nx-yellow" aria-hidden="true" />
            {t('play.createOne')}
          </GameButton>
        </Card>
      </ScreenBody>
    );
  }
  const subtitle = [p.version ? t('play.version', { n: p.version.versionNumber }) : null, p.activeMusicName ? t('play.music', { name: p.activeMusicName }) : null]
    .filter(Boolean)
    .join(' · ');
  const mute = (
    <IconButton aria-label={p.muted ? t('play.soundOn') : t('play.soundOff')} aria-pressed={p.muted} tone="white" onClick={p.onToggleMute} className="shadow-nx-soft">
      {p.muted ? <VolumeX size={22} strokeWidth={2.5} className="text-nx-rose" aria-hidden="true" /> : <Volume2 size={22} strokeWidth={2.5} className="text-nx-blue" aria-hidden="true" />}
    </IconButton>
  );

  if (p.short) {
    return (
      <div className="flex h-full items-center justify-center gap-4 px-3 py-2">
        {p.shortFrame}
        <div className="flex min-w-0 max-w-[400px] flex-1 flex-col gap-2.5">
          <div className="flex items-center gap-2">
            <IconButton aria-label={label} onClick={p.onBack} className="shadow-nx-soft">
              <ChevronLeft size={24} strokeWidth={3} aria-hidden="true" />
            </IconButton>
            <h1 className="nx-title min-w-0 flex-1 truncate text-lg font-black text-nx-ink">{p.project.name}</h1>
            {mute}
          </div>
          <div className="nx-on-dark flex flex-col items-center gap-2 rounded-[24px] bg-nx-ink p-3 text-white">
            <StatusLine status={p.simStatus} />
            <DeviceKeys controlsGuide={p.controlsGuide} onButton={p.onButton} />
          </div>
          {p.unverified && p.onFixWithAi && <UnverifiedCard onFix={p.onFixWithAi} />}
          <PlayActions onIterate={p.onIterate} onOpenTimeMachine={p.onOpenTimeMachine} onFlashToDevice={p.onFlashToDevice} compact />
        </div>
      </div>
    );
  }

  return (
    <ScreenBody gap="gap-3">
      <TopBar title={p.project.name} subtitle={subtitle || undefined} onBack={p.onBack} right={mute} />
      {p.unverified && p.onFixWithAi && <UnverifiedCard onFix={p.onFixWithAi} />}
      {p.dock}
      <PlayActions onIterate={p.onIterate} onOpenTimeMachine={p.onOpenTimeMachine} onFlashToDevice={p.onFlashToDevice} />
      <CodePeek code={p.code} error={p.simError} assetUsage={p.assetUsage} />
    </ScreenBody>
  );
}

// 再改一下／時光機／裝進掌機
export function PlayActions({
  onIterate,
  onOpenTimeMachine,
  onFlashToDevice,
  hideIterate,
  compact,
}: {
  onIterate: () => void;
  onOpenTimeMachine: () => void;
  onFlashToDevice: () => void;
  hideIterate?: boolean;
  compact?: boolean;
}) {
  const h = compact ? '!min-h-[56px]' : '!min-h-[76px]';
  return (
    <div className={hideIterate ? 'grid grid-cols-2 gap-3' : 'grid grid-cols-3 gap-2.5'}>
      {!hideIterate && (
        <GameButton tone="purple" stacked onClick={onIterate} className={`${h} !rounded-[20px] !px-1 !text-base`}>
          <Pencil size={24} strokeWidth={2.4} fill="currentColor" fillOpacity={0.3} aria-hidden="true" />
          {t('play.iterate')}
        </GameButton>
      )}
      <GameButton tone="white" stacked onClick={onOpenTimeMachine} className={`${h} !rounded-[20px] !px-1 !text-base`}>
        <Glyph icon={History} hue="blue" size={24} />
        {t('play.timeMachine')}
      </GameButton>
      <GameButton tone="white" stacked onClick={onFlashToDevice} className={`${h} !rounded-[20px] !px-1 !text-base`}>
        <Smartphone size={24} strokeWidth={2.4} fill="currentColor" fillOpacity={0.3} className="text-nx-green" aria-hidden="true" />
        {t('play.flash')}
      </GameButton>
    </div>
  );
}
