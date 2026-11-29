import React from 'react';
import { DatabaseZap, RotateCcw } from 'lucide-react';
import { TimeMachinePanel } from '../components/TimeMachinePanel';
import { BUILTIN_TEMPLATES } from '../data/templates';
import { useStudioController, type OutputLocale, type StudioNotice } from '../hooks/useStudioController';
import { getLatestVersionForProject } from '../services/db';
import { EMPTY_GAME_SPEC } from '../services/specPromptBuilder';
import type { AgentProgressEvent, CastTarget, GameSpecDraft } from '../types/app';
import { AppNext } from './AppNext';
import { Sheet } from './ds/Dialog';
import { GameButton } from './ds/GameButton';
import { getLocale, isTraditionalChinese, t, useLocale, type UiLocale } from './i18n/locale';
import { hasCjk, listSeparator, localizeLlmError, localizeSimError, localizeWarning } from './i18n/serviceMessages';
import type { StringKey } from './i18n/strings';
import type { TabId } from './nav/stack';
import type { AppNextActions, AppNextState } from './types';

/** 注音模式也用繁體中文產生遊戲文字 */
export function toOutputLocale(l: UiLocale): OutputLocale {
  return l === 'zh-Hant-bpmf' ? 'zh-Hant' : l;
}

export { localizeLlmError };

/** 控制器提示 → 新介面文字（null = 由外殼自己處理，不重複顯示） */
export function noticeToText(n: StudioNotice, locale: UiLocale): string | null {
  switch (n.kind) {
    case 'generated':
    case 'generatedUnverified':
    case 'cancelled':
    case 'screenshotSaved':
    case 'recordingSaved':
      return null; // AppNext 自己會顯示「魔法完成／可能有小問題／聲音放進遊戲了」
    case 'needApiKey':
      return t('notice.needApiKey');
    case 'offline':
      return t('notice.offline');
    case 'quotaExhausted':
      return t('notice.quota');
    case 'autoFast':
      return t('notice.autoFast', { n: n.remaining });
    case 'generationWarning':
    case 'mediaWarning':
      return localizeWarning(n.message, locale);
    case 'generationError':
      return localizeLlmError(n.message, n.errorKind, locale);
    case 'contentBlocked':
      return n.message || t('notice.contentBlocked');
    case 'templateLoaded':
      return t('notice.template', { name: n.name });
    case 'binLintBlocked':
      return t('notice.binLint');
    case 'binDownloaded':
    case 'jsonExported':
      return t('notice.fileDone', { file: n.fileName });
    case 'pyDownloaded':
      return n.warnings.length > 0
        ? t('notice.fileWarn', {
            file: n.fileName,
            warn: n.warnings.map((w) => localizeWarning(w, locale)).join(listSeparator(locale)),
          })
        : t('notice.fileDone', { file: n.fileName });
    case 'binFailed':
    case 'pyFailed':
      // 原始錯誤多半是繁中；非繁中介面遇到中文就只說「打包失敗」
      return !isTraditionalChinese(locale) && hasCjk(n.message)
        ? t('notice.fileFailShort')
        : t('notice.fileFail', { msg: n.message });
    case 'jsonImported':
      return t('notice.imported', { name: n.name });
    case 'restored':
      return t('notice.restored', { n: n.versionNumber });
    case 'settingsSaved':
      return t('notice.settingsSaved');
    case 'musicApplied':
      return t('toast.music');
    case 'musicOff':
      return t('notice.musicOff');
    case 'dbBlocked':
      return t('notice.dbBlocked');
    case 'targetMissing':
      return t('notice.targetMissing');
  }
}

/** 管線的固定三階段改用介面語言顯示；其他（例如自動修復次數）沿用階段名稱 */
export function localizeProgress(p: AgentProgressEvent | null): AgentProgressEvent | null {
  if (!p) return null;
  const step = Math.min(3, Math.max(1, p.step || 1)) as 1 | 2 | 3;
  const label = t(`magic.stage${step}` as StringKey);
  const detail = t(`magic.stage${step}.doing` as StringKey);
  return { ...p, step, totalSteps: 3, label, detail };
}

// 只在打開時才載入的既有元件（esptool-js、qrcode、掃描影像處理都很大，不放進首屏）
const DeviceHubView = React.lazy(() =>
  import('../components/DeviceHubView').then((m) => ({
    default: m.DeviceHubView,
  })),
);
const LibraryView = React.lazy(() => import('../components/LibraryView').then((m) => ({ default: m.LibraryView })));
const InstallAppSheet = React.lazy(() =>
  import('../components/InstallAppSheet').then((m) => ({
    default: m.InstallAppSheet,
  })),
);
const MagicDrawingModal = React.lazy(() =>
  import('../components/MagicDrawingModal').then((m) => ({
    default: m.MagicDrawingModal,
  })),
);
const ParentSettingsModal = React.lazy(() =>
  import('../components/ParentSettingsModal').then((m) => ({
    default: m.ParentSettingsModal,
  })),
);

type VoiceRec = {
  lang: string;
  interimResults: boolean;
  onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onerror: () => void;
  onend: () => void;
  start: () => void;
  stop: () => void;
};
const SPEECH_LANG: Record<OutputLocale, string> = {
  'zh-Hant': 'zh-TW',
  'zh-Hans': 'zh-CN',
  en: 'en-US',
  ja: 'ja-JP',
};

// 語音輸入（Web Speech）：不支援的瀏覽器回傳 undefined，許願畫面就只顯示「請直接打字」
function useVoiceInput(onText: (text: string) => void) {
  const [listening, setListening] = React.useState(false);
  const recRef = React.useRef<VoiceRec | null>(null);
  const onTextRef = React.useRef(onText);
  onTextRef.current = onText;
  const Ctor =
    typeof window === 'undefined'
      ? undefined
      : (window as unknown as { SpeechRecognition?: new () => VoiceRec }).SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: new () => VoiceRec }).webkitSpeechRecognition;
  React.useEffect(() => () => recRef.current?.stop(), []);
  const toggle = React.useCallback(() => {
    if (!Ctor) return;
    if (recRef.current) {
      recRef.current.stop();
      recRef.current = null;
      setListening(false);
      return;
    }
    const rec = new Ctor();
    rec.lang = SPEECH_LANG[toOutputLocale(getLocale())];
    rec.interimResults = false;
    rec.onresult = (e) => {
      const txt = e.results?.[0]?.[0]?.transcript || '';
      if (txt) onTextRef.current(txt);
    };
    rec.onerror = () => {
      recRef.current = null;
      setListening(false);
    };
    rec.onend = () => {
      recRef.current = null;
      setListening(false);
    };
    recRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      recRef.current = null;
      setListening(false);
    }
  }, [Ctor]);
  return { supported: !!Ctor, listening, toggle };
}

type SheetId = 'timeMachine' | 'flash' | 'library' | null;

// PWA 捷徑 ?tab=create／play／library／device：決定啟動畫面或直接打開對應面板
function readShortcut(): { root?: 'create' | 'play'; sheet: SheetId } {
  if (typeof window === 'undefined') return { sheet: null };
  const tab = new URLSearchParams(window.location.search).get('tab');
  if (tab === 'create') return { root: 'create', sheet: null };
  if (tab === 'play') return { root: 'play', sheet: null };
  if (tab === 'library') return { sheet: 'library' };
  if (tab === 'device') return { sheet: 'flash' };
  return { sheet: null };
}
type SettingsMode = 'closed' | 'gate' | 'settings';

// 新介面的真實容器：把 useStudioController（與舊介面共用的狀態與流程）接到 AppNext 的 state／actions。
export function RealAppNext() {
  const [locale] = useLocale();
  const [notice, setNotice] = React.useState<{
    id: number;
    text: string;
  } | null>(null);
  const [navRequest, setNavRequest] = React.useState<{
    id: number;
    tab: TabId;
  } | null>(null);
  const seq = React.useRef(0);
  const say = React.useCallback((text: string) => setNotice({ id: ++seq.current, text }), []);
  const goTab = React.useCallback((tab: TabId) => setNavRequest({ id: ++seq.current, tab }), []);

  // 整個 App 只有一道鎖：ParentSettingsModal 的驗證通過後 parentUnlocked=true；關掉家長面板或設定就重新上鎖
  const [parentUnlocked, setParentUnlocked] = React.useState(false);
  const parentUnlockedRef = React.useRef(parentUnlocked);
  parentUnlockedRef.current = parentUnlocked;
  const [settingsMode, setSettingsMode] = React.useState<SettingsMode>('closed');
  const shortcut = React.useMemo(readShortcut, []);
  const [sheet, setSheet] = React.useState<SheetId>(shortcut.sheet);
  // 從家長面板進入遊戲櫃：這一次才顯示每個作品的下載（關掉遊戲櫃就恢復）
  const [libraryAsParent, setLibraryAsParent] = React.useState(false);
  const [installOpen, setInstallOpen] = React.useState(false);
  const [drawingOpen, setDrawingOpen] = React.useState(false);
  const [specDraft, setSpecDraft] = React.useState<GameSpecDraft>(EMPTY_GAME_SPEC);

  // 送出時才發現今天的額度已用完：打開「今天的魔法用完了」面板（可直接掃描老師的 QR 碼）
  const [quotaRequest, setQuotaRequest] = React.useState<{ id: number } | null>(null);
  const studio = useStudioController({
    notify: (n) => {
      if (n.kind === 'quotaExhausted') setQuotaRequest({ id: ++seq.current });
      const text = noticeToText(n, getLocale());
      if (text) say(text);
    },
    onRequestSettings: () => setSettingsMode(parentUnlockedRef.current ? 'settings' : 'gate'),
    getOutputLocale: () => toOutputLocale(getLocale()),
  });

  // 最近一次送出的明確目標（開發模式除錯用）
  const lastCastRef = React.useRef<{ style: string; target: CastTarget; at: number } | null>(null);
  // 開發模式除錯用：只開放模擬器與「最近一次送出的目標」，不暴露含金鑰的設定；正式版不會有
  if (import.meta.env.DEV && typeof window !== 'undefined') {
    (window as unknown as { __studio?: unknown }).__studio = {
      sim: () => studio.simRef.current,
      lastCast: () => lastCastRef.current,
      generationTarget: () => ({ target: studio.generation.target, targetName: studio.generation.targetName, lastResult: studio.generation.lastResult }),
    };
  }

  // 語音輸入：說完的字加進「開始說話時那個畫面的目標」的草稿
  const voiceTargetRef = React.useRef<CastTarget>({ kind: 'new' });
  const voice = useVoiceInput((txt) => {
    studio.setWishDraft(voiceTargetRef.current, (cur) => (cur.trim() ? `${cur.trim()} ${txt}` : txt));
  });

  // 「改我的作品」清單的縮圖：每個作品目前版本的截圖
  const [projectThumbs, setProjectThumbs] = React.useState<Record<string, string | undefined>>({});
  const thumbKey = studio.projects.map((p) => `${p.id}:${p.currentVersionId}`).join('|') + `#${studio.currentVersion?.thumbnailDataUrl ? 1 : 0}`;
  React.useEffect(() => {
    let alive = true;
    void Promise.all(
      studio.projects.map(async (p) => [p.id, (await getLatestVersionForProject(p.id).catch(() => null))?.thumbnailDataUrl] as const)
    ).then((pairs) => {
      if (alive) setProjectThumbs(Object.fromEntries(pairs));
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thumbKey]);

  // 「可能有小問題」只跟著那一個版本（控制器在存檔時記下版本 id）；換作品或還原其他版本後就不再顯示
  const { generation, currentVersion } = studio;

  const state: AppNextState = {
    projects: studio.projects,
    currentProject: studio.currentProject,
    currentVersion,
    versions: studio.versions,
    code: studio.currentCode,
    controlsGuide: studio.controlsGuide,
    templates: BUILTIN_TEMPLATES,
    llmConfig: studio.llmConfig,
    dailyUsed: studio.dailyUsed,
    simStatus: studio.simStatus,
    simError: localizeSimError(studio.simError, locale),
    muted: studio.muted,
    wishDrafts: studio.wishDrafts,
    projectThumbs,
    specDraft,
    generation: {
      isGenerating: generation.isGenerating,
      progress: localizeProgress(generation.progress),
      errorMessage: localizeLlmError(generation.errorMessage, generation.errorKind, locale),
      outcome: generation.outcome,
      unverified: !generation.isGenerating && !!currentVersion && generation.unverifiedVersionId === currentVersion.id,
      target: generation.target,
      targetName: generation.targetName,
      lastResult: generation.lastResult,
    },
    scannedDrawings: studio.scannedDrawings,
    customBgmTracks: studio.customBgmTracks,
    activeTrack: studio.projectMedia.activeTrack,
    recordings: studio.projectMedia.recordings,
    assetUsage: studio.assetUsage,
    parentUnlocked,
    isExportingBin: studio.isExportingBin,
    generationMode: studio.generationMode,
    tokensToday: studio.tokensToday,
  };

  const actions: AppNextActions = {
    onDraftChange: (target, text) => studio.setWishDraft(target, text),
    onSpecChange: setSpecDraft,
    // 一律帶明確目標：設計師模式只做新作品；許願則照畫面指定的目標（不再用目前作品猜）
    onCast: (style, target) => {
      lastCastRef.current = { style, target, at: Date.now() };
      if (style === 'spec') studio.submitSpec(specDraft);
      else studio.castWish(target);
    },
    onSelectProject: (id) => studio.selectProject(id),
    onCheckTeacherQr: studio.checkTeacherQr,
    onRedeemTeacherQr: async (raw) => {
      const r = await studio.redeemTeacherQr(raw);
      return r.ok ? { ok: true, remaining: r.remaining, applied: r.applied } : r;
    },
    onCancelGeneration: () => {
      studio.cancelGeneration();
      say(t('toast.cancelled'));
    },
    onPickTemplate: (tpl) => void studio.createFromTemplate(tpl),
    onButton: studio.sendButton,
    onToggleMute: () => studio.setMuted(!studio.muted),
    onRestart: studio.restartSimulation,
    onFixWithAi: () => studio.fixBug(),
    onOpenTimeMachine: () => setSheet('timeMachine'),
    onFlashToDevice: () => setSheet('flash'),
    onToggleDrawing: studio.toggleDrawingSelected,
    onScanDrawing: () => setDrawingOpen(true),
    onSetBgmTrack: studio.applyBgmTrack,
    onSaveMusic: studio.saveMusicTrack,
    onSaveRecording: async (payload) => {
      await studio.projectMedia.saveNewRecording(payload);
    },
    onRemoveRecording: (id) => void studio.projectMedia.removeRecording(id),
    onUpdateRecording: (id, patch) => void studio.projectMedia.updateRecording(id, patch),
    onVoiceInput: voice.supported
      ? (target) => {
          // copy 與 edit 共用同一個作品的草稿
          voiceTargetRef.current = target.kind === 'copy' ? { kind: 'edit', projectId: target.projectId } : target;
          voice.toggle();
        }
      : undefined,
    voiceListening: voice.listening,
    onOpenParentSettings: () => setSettingsMode(parentUnlocked ? 'settings' : 'gate'),
    onDownloadBin: studio.downloadCurrentBin,
    onDownloadPy: studio.downloadCurrentPy,
    onInstallApp: () => setInstallOpen(true),
    onOpenLibrary: () => setSheet('library'),
    onOpenParentLibrary: () => {
      setLibraryAsParent(true);
      setSheet('library');
    },
    onExportJson: studio.exportCurrentJson,
    onParentClosed: () => setParentUnlocked(false),
    onSetGenerationMode: studio.setGenerationMode,
  };

  // 真實模擬器 canvas：放進 AppNext 的持久節點（版面切換、旋轉、出錯時都不卸載）
  const deviceScreen = (
    <canvas
      ref={studio.canvasRef}
      width={240}
      height={320}
      aria-label={t('dock.label')}
      className="passport-pixelated block h-full w-full bg-black"
    />
  );

  const closeSheet = () => {
    setSheet(null);
    setLibraryAsParent(false);
  };

  return (
    <>
      <AppNext
        state={state}
        actions={actions}
        deviceScreen={deviceScreen}
        notice={notice}
        navRequest={navRequest}
        quotaRequest={quotaRequest}
        initialRoot={shortcut.root}
      />

      {/* 既有元件以 ui-next 的 Sheet 承載（nx-root 提供新風格字體與焦點環） */}
      <div className="nx-root" style={{ display: 'contents' }}>
        <Sheet open={sheet === 'timeMachine'} title={t('sheet.timeMachine')} onClose={closeSheet} wide>
          <TimeMachinePanel
            versions={studio.versions}
            currentVersionId={studio.currentProject?.currentVersionId || ''}
            onRestoreVersion={(id) => {
              closeSheet();
              void studio.restoreVersion(id);
            }}
          />
        </Sheet>
        <Sheet open={sheet === 'flash'} title={t('sheet.flash')} onClose={closeSheet} wide>
          <React.Suspense fallback={<p className="text-base font-bold text-nx-muted">{t('boot.loading')}</p>}>
            <DeviceHubView
              embedded
              showParentDownloads={parentUnlocked}
              appName={studio.currentProject?.name || '我的作品'}
              mainPy={studio.currentCode}
              svgAssets={studio.currentSvgAssets}
              media={studio.projectMedia.bundle}
              isExportingBin={studio.isExportingBin}
              isStandalone={studio.pwa.isStandalone}
              isOnline={studio.pwa.isOnline}
              onDownloadBin={studio.downloadCurrentBin}
              onDownloadPy={studio.downloadCurrentPy}
              onExportJson={studio.exportCurrentJson}
              onDeviceTracebackFix={(tb) => {
                closeSheet();
                studio.fixBug(tb);
              }}
              onOpenInstall={() => {
                closeSheet();
                setInstallOpen(true);
              }}
            />
          </React.Suspense>
        </Sheet>
        <Sheet open={sheet === 'library'} title={t('sheet.library')} onClose={closeSheet} wide>
          <React.Suspense fallback={<p className="text-base font-bold text-nx-muted">{t('boot.loading')}</p>}>
            <LibraryView
              embedded
              showDownloads={libraryAsParent}
              projects={studio.projects}
              currentProjectId={studio.currentProject?.id || null}
              onSelectProject={(id) => {
                closeSheet();
                void studio.selectProject(id).then(() => goTab('play'));
              }}
              onCreateFromTemplate={(tpl) => {
                closeSheet();
                void studio.createFromTemplate(tpl).then(() => goTab('play'));
              }}
              onDeleteProject={(id) => void studio.deleteProject(id)}
              onDownloadProjectBin={(id) => void studio.downloadProjectBin(id)}
              onDownloadProjectPy={(id) => void studio.downloadProjectPy(id)}
              onImportProjectJson={(bundle) => {
                closeSheet();
                void studio.importProjectJson(bundle).then(() => goTab('play'));
              }}
              onCreateBlankIdea={() => {
                closeSheet();
                goTab('create');
              }}
            />
          </React.Suspense>
        </Sheet>
      </div>

      <React.Suspense fallback={null}>
        {settingsMode !== 'closed' && (
          <ParentSettingsModal
            isOpen
            preUnlocked={settingsMode === 'settings'}
            onUnlocked={() => {
              // 只當作「鎖」使用：通過後關掉驗證，改由家長面板（ParentSheet）列出家長功能
              if (settingsMode === 'gate') {
                setSettingsMode('closed');
                setParentUnlocked(true);
              }
            }}
            onClose={() => {
              if (settingsMode === 'settings') setParentUnlocked(false);
              setSettingsMode('closed');
            }}
            config={studio.llmConfig}
            dailyUsed={studio.dailyUsed}
            onDailyUsageChange={studio.setDailyUsed}
            onSaveConfig={studio.saveConfig}
          />
        )}

        {installOpen && (
          <InstallAppSheet
            isOpen
            onClose={() => setInstallOpen(false)}
            isStandalone={studio.pwa.isStandalone}
            canNativePrompt={studio.pwa.canNativePrompt}
            isIosSafari={studio.pwa.isIosSafari}
            onPromptInstall={studio.pwa.promptInstall}
          />
        )}

        {drawingOpen && (
          <MagicDrawingModal
            isOpen
            onClose={() => setDrawingOpen(false)}
            llmConfig={studio.llmConfig}
            savedDrawings={studio.scannedDrawings}
            onSaveDrawings={studio.saveScannedDrawings}
          />
        )}
      </React.Suspense>

      {studio.initState !== 'ready' && (
        <BootOverlay state={studio.initState} detail={studio.initError} onRetry={() => void studio.retryInit()} />
      )}
    </>
  );
}

// 啟動畫面：資料庫打不開時給孩子看得懂的說明與「再試一次」
function BootOverlay({ state, detail, onRetry }: { state: 'loading' | 'error'; detail: string | null; onRetry: () => void }) {
  return (
    <div
      className="nx-root fixed inset-0 z-[70] flex items-center justify-center p-4"
      role={state === 'error' ? 'alertdialog' : 'status'}
      aria-live="polite"
    >
      {state === 'loading' ? (
        <p className="nx-title text-xl font-black text-nx-ink">{t('boot.loading')}</p>
      ) : (
        <div className="app-scroll flex max-h-full w-full max-w-[460px] flex-col items-center gap-3 rounded-3xl border-2 border-nx-edge bg-white p-6 text-center shadow-nx-card">
          <span aria-hidden="true" className="flex h-16 w-16 items-center justify-center rounded-full bg-nx-coral text-nx-rose">
            <DatabaseZap size={34} strokeWidth={2.4} />
          </span>
          <h1 className="nx-title text-2xl font-black text-nx-ink">{t('boot.errorTitle')}</h1>
          <p className="text-base font-bold leading-relaxed text-nx-ink">{t('boot.errorBody')}</p>
          <GameButton tone="grad" size="lg" fullWidth onClick={onRetry}>
            <RotateCcw size={22} strokeWidth={2.5} aria-hidden="true" />
            {t('boot.retry')}
          </GameButton>
          {detail && (
            <details className="w-full text-left">
              <summary className="min-h-11 cursor-pointer py-2 text-sm font-black text-nx-muted">{t('boot.detail')}</summary>
              <pre className="whitespace-pre-wrap break-words rounded-xl bg-nx-ink p-2.5 font-mono text-sm text-nx-panel">{detail}</pre>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
