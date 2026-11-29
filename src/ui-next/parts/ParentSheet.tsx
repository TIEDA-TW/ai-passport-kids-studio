import React from 'react';
import { ChevronRight, Download, FileCode2, FileJson, FolderOpen, Gauge, KeyRound, Languages, Smartphone } from 'lucide-react';
import type { GenerationMode, LlmConfig } from '../../types/app';
import { Sheet } from '../ds/Dialog';
import { LanguagePicker } from '../ds/LanguageToggle';
import { LOCALE_META, t, useLocale } from '../i18n/locale';

// 家長層面板：只在「已由外部驗證通過」（parentUnlocked）後才會顯示。
// 本面板不做任何驗證；整個 App 只有一道鎖（既有的家長驗證，由鎖頭按鈕呼叫 onOpenParentSettings 觸發）。
export function ParentSheet({
  open,
  onClose,
  llmConfig,
  dailyUsed,
  tokensToday,
  generationMode,
  onSetGenerationMode,
  isExportingBin,
  onOpenSettings,
  onDownloadBin,
  onDownloadPy,
  onInstallApp,
  onExportJson,
  onOpenParentLibrary,
}: {
  open: boolean;
  onClose: () => void;
  llmConfig: LlmConfig;
  dailyUsed: number;
  tokensToday?: number;
  generationMode?: GenerationMode;
  onSetGenerationMode?: (mode: GenerationMode) => void;
  isExportingBin?: boolean;
  onOpenSettings: () => void;
  onDownloadBin: () => void;
  onDownloadPy: () => void;
  onInstallApp: () => void;
  onExportJson?: () => void;
  onOpenParentLibrary?: () => void;
}) {
  const [langOpen, setLangOpen] = React.useState(false);
  const [locale] = useLocale();
  const pct = Math.min(100, Math.round((dailyUsed / Math.max(1, llmConfig.dailyLimit)) * 100));
  const keyState = llmConfig.apiKey ? t('parent.keySet') : t('parent.keyUnset');

  return (
    <>
      <Sheet open={open && !langOpen} title={t('parent.title')} onClose={onClose}>
        <Row
          icon={<KeyRound size={22} aria-hidden="true" />}
          title={t('parent.settings')}
          sub={`${llmConfig.provider} · ${llmConfig.model} · ${keyState}`}
          onClick={onOpenSettings}
        />
        <div className="flex flex-col gap-2 rounded-2xl border-2 border-nx-edge bg-nx-tint p-3">
          <div className="flex items-center gap-2 text-base font-black">
            <Gauge size={22} aria-hidden="true" />
            {t('parent.quota')}
            <span className="nx-num ml-auto text-lg">
              {dailyUsed} / {llmConfig.dailyLimit}
            </span>
          </div>
          <div
            role="progressbar"
            aria-label={t('parent.quota')}
            aria-valuemin={0}
            aria-valuemax={llmConfig.dailyLimit}
            aria-valuenow={dailyUsed}
            className="h-3 overflow-hidden rounded-full bg-nx-panel"
          >
            <div className="h-full rounded-full bg-nx-green" style={{ width: `${pct}%` }} />
          </div>
          {tokensToday ? <p className="text-sm font-bold text-nx-muted">{t('parent.tokens', { n: tokensToday.toLocaleString() })}</p> : null}
          <p className="text-sm font-bold text-nx-muted">{t('parent.quotaNote')}</p>
        </div>
        {generationMode && onSetGenerationMode && (
          <div role="radiogroup" aria-label={t('parent.mode')} className="flex flex-col gap-2 rounded-2xl border-2 border-nx-edge bg-nx-tint p-3">
            <p className="text-base font-black">{t('parent.mode')}</p>
            {(['agent', 'fast'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={generationMode === m}
                onClick={() => onSetGenerationMode(m)}
                className={`nx-flat flex min-h-12 items-center gap-2 rounded-xl border-2 bg-white px-3 py-2 text-left ${generationMode === m ? 'border-nx-purple' : 'border-nx-edge'}`}
              >
                <span aria-hidden="true" className={`h-4 w-4 shrink-0 rounded-full border-2 ${generationMode === m ? 'border-nx-purple bg-nx-purple' : 'border-nx-muted'}`} />
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-black">{t(m === 'agent' ? 'parent.modeAgent' : 'parent.modeFast')}</span>
                  <span className="block text-sm font-bold text-nx-muted">{t(m === 'agent' ? 'parent.modeAgentSub' : 'parent.modeFastSub')}</span>
                </span>
              </button>
            ))}
          </div>
        )}
        <Row
          icon={<Download size={22} aria-hidden="true" />}
          title={isExportingBin ? t('parent.binBusy') : t('parent.bin')}
          sub={t('parent.binSub')}
          onClick={onDownloadBin}
          disabled={isExportingBin}
        />
        <Row icon={<FileCode2 size={22} aria-hidden="true" />} title={t('parent.py')} sub={t('parent.pySub')} onClick={onDownloadPy} />
        {onExportJson && (
          <Row icon={<FileJson size={22} aria-hidden="true" />} title={t('parent.json')} sub={t('parent.jsonSub')} onClick={onExportJson} />
        )}
        {onOpenParentLibrary && (
          <Row icon={<FolderOpen size={22} aria-hidden="true" />} title={t('parent.library')} sub={t('parent.librarySub')} onClick={onOpenParentLibrary} />
        )}
        <Row icon={<Smartphone size={22} aria-hidden="true" />} title={t('parent.install')} sub={t('parent.installSub')} onClick={onInstallApp} />
        <Row
          icon={<Languages size={22} aria-hidden="true" />}
          title={t('parent.language')}
          sub={LOCALE_META[locale].name}
          onClick={() => setLangOpen(true)}
        />
      </Sheet>
      <LanguagePicker open={langOpen} onClose={() => setLangOpen(false)} />
    </>
  );
}

function Row({
  icon,
  title,
  sub,
  onClick,
  disabled,
}: {
  icon: React.ReactNode;
  title: string;
  sub: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="nx-flat flex min-h-16 items-center gap-3 rounded-2xl border-2 border-nx-edge bg-white px-3 py-2 text-left text-nx-ink disabled:opacity-60"
    >
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-nx-violet text-nx-purple">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-base font-black">{title}</span>
        <span className="block text-sm font-bold text-nx-muted">{sub}</span>
      </span>
      <ChevronRight size={22} aria-hidden="true" className="shrink-0 text-nx-muted" />
    </button>
  );
}
