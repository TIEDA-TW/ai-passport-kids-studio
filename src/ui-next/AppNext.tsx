import React from 'react';
import { createPortal } from 'react-dom';
import { Code2, Gamepad2, History, Smartphone, Volume2, VolumeX, WandSparkles } from 'lucide-react';
import type { AppNextProps, CastTarget, CreateStyle } from './types';
import { REMAINING, draftOf, targetFromParam, vibeParam } from './types';
import { computeLevel } from './level';
import { GameButton } from './ds/GameButton';
import { Glyph } from './ds/Glyph';
import { LanguageToggle } from './ds/LanguageToggle';
import { SideNav, TabBar } from './ds/Nav';
import { Toast, type ToastMode } from './ds/Dialog';
import { BackLabelContext, HostSlot, usePersistentHost } from './ds/Screen';
import { fitZhuyin, resetFit } from './i18n/fitZhuyin';
import { t, useLocale } from './i18n/locale';
import type { StringKey } from './i18n/strings';
import { cx } from './tokens';
import { TAB_ORDER, initialStack, tabOf, useScreenStack, type ScreenId } from './nav/stack';
import { WIDE_QUERY, useMediaQuery } from './hooks/useMediaQuery';
import { AssetUsagePanel, CodePanel } from './parts/CodePeek';
import { UnverifiedCard } from './parts/ErrorCard';
import { DeviceDock, DeviceScreenContent, FRAME_H, HOST_STYLE, ScreenFrame } from './parts/DeviceDock';
import { ParentSheet } from './parts/ParentSheet';
import { QuotaPill, QuotaSheet } from './parts/Quota';
import { BackpackScreen } from './screens/BackpackScreen';
import { CreateNewScreen } from './screens/CreateNewScreen';
import { CreateScreen } from './screens/CreateScreen';
import { PickProjectScreen } from './screens/PickProjectScreen';
import { GeneratingScreen } from './screens/GeneratingScreen';
import { HomeScreen } from './screens/HomeScreen';
import { MusicScreen } from './screens/MusicScreen';
import { PlayScreen } from './screens/PlayScreen';
import { RecorderScreen } from './screens/RecorderScreen';
import { SpecScreen } from './screens/SpecScreen';
import { StudioScreen, WidePlayHub } from './screens/StudioScreen';
import { VibeScreen } from './screens/VibeScreen';

const SHORT_QUERY = '(max-height: 520px)';

const BACK_LABEL: Record<ScreenId, StringKey> = {
  home: 'nav.backHome',
  create: 'nav.backCreate',
  createNew: 'nav.backCreate',
  pickProject: 'nav.backCreate',
  vibe: 'nav.backVibe',
  spec: 'nav.backSpec',
  play: 'nav.backPlay',
  backpack: 'nav.backBackpack',
  music: 'nav.back',
  recorder: 'nav.back',
  generating: 'nav.back',
};

// 注音模式：讓每個文字區塊的行數與一般繁體中文相同（字級自動縮小到剛好放得下）
function useZhuyinFit(on: boolean) {
  React.useEffect(() => {
    const root = document.getElementById('root');
    if (!root) return;
    if (!on) {
      resetFit(root);
      return;
    }
    let raf = 0;
    let alive = true;
    const run = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (alive) fitZhuyin(root);
      });
    };
    void document.fonts?.ready.then(run);
    run();
    const mo = new MutationObserver(run);
    mo.observe(root, { childList: true, characterData: true, subtree: true });
    window.addEventListener('resize', run);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      mo.disconnect();
      window.removeEventListener('resize', run);
      resetFit(root);
    };
  }, [on]);
}

function useViewportHeight(): number {
  const [h, setH] = React.useState(() => (typeof window === 'undefined' ? 800 : window.innerHeight));
  React.useEffect(() => {
    const on = () => setH(window.innerHeight);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return h;
}

// 遊戲化新外殼：畫面堆疊導覽 + 手機底部選單／平板左側選單 + 常駐掌機。
// 畫面內容與掌機螢幕都畫進「持久節點」（portal），版面切換（旋轉、斷點、矮螢幕）時只是搬位置、不會卸載，
// 所以畫面內的草稿與模擬器 canvas 都不會因為旋轉而遺失。
export function AppNext({ state, actions, deviceScreen, notice, navRequest, quotaRequest, initialRoot, initialScreens }: AppNextProps) {
  const [locale] = useLocale(); // 語言改變時整棵重新渲染
  useZhuyinFit(locale === 'zh-Hant-bpmf');
  const wide = useMediaQuery(WIDE_QUERY);
  const shortQuery = useMediaQuery(SHORT_QUERY);
  const short = shortQuery && !wide;
  const vh = useViewportHeight();
  const nav = useScreenStack(initialStack(initialRoot ?? 'home', initialScreens ?? []));
  const [parentOpen, setParentOpen] = React.useState(false);
  const [wideView, setWideView] = React.useState<'magic' | 'code'>('magic');
  const [toast, setToast] = React.useState<{ text: string; mode?: ToastMode | null } | null>(null);
  const [justFinished, setJustFinished] = React.useState(false);
  // 「複製一份再改」只屬於當下這個修改畫面（以畫面 key 記住；離開就恢復成直接修改）
  const [copyForKey, setCopyForKey] = React.useState<number | null>(null);
  // 今天的魔法次數面板（startScan = 直接進入掃描老師的 QR 碼）
  const [quota, setQuota] = React.useState<{ open: boolean; scan: boolean }>({ open: false, scan: false });
  const openQuota = (scan = false) => setQuota({ open: true, scan });
  const toastTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    []
  );

  const screenHost = usePersistentHost('display:block;height:100%');
  const deviceHost = usePersistentHost(HOST_STYLE);
  const mainRef = React.useRef<HTMLElement | null>(null);

  const showToast = React.useCallback((msg: string, mode?: ToastMode | null) => {
    setToast({ text: msg, mode });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2600);
  }, []);

  // App 送來的提示：與外殼自己的提示共用同一個 Toast（不會兩個疊在一起）
  React.useEffect(() => {
    if (notice?.text) showToast(notice.text);
  }, [notice?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // App 要求切換畫面（例如從遊戲櫃選了一個作品 → 試玩）
  React.useEffect(() => {
    if (navRequest) nav.selectTab(navRequest.tab);
  }, [navRequest?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // App 要求打開次數面板（例如送出時才發現今天的額度已用完）
  React.useEffect(() => {
    if (quotaRequest) setQuota({ open: true, scan: false });
  }, [quotaRequest?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const { top, entries } = nav;
  const topId = top.id;
  const activeTab = tabOf(topId);
  const remaining = REMAINING(state.llmConfig, state.dailyUsed);
  const level = React.useMemo(() => computeLevel(state.projects.length), [state.projects.length]);
  const { isGenerating } = state.generation;
  const hasError = !!state.generation.errorMessage;
  const selectedProject = state.currentProject;
  // 目前畫面若是許願畫面：它自己帶著明確目標（'new' 或 'edit:<id>'）
  const topTarget: CastTarget | null = topId === 'vibe' ? targetFromParam(top.param) : null;
  const topEditProject =
    topTarget && topTarget.kind !== 'new' ? (state.projects.find((p) => p.id === topTarget.projectId) ?? null) : null;

  // 換畫面：捲動回頂端、焦點移到新畫面標題
  const firstNav = React.useRef(true);
  React.useLayoutEffect(() => {
    if (firstNav.current) {
      firstNav.current = false;
      return;
    }
    mainRef.current?.scrollTo(0, 0);
    const h = screenHost.querySelector<HTMLElement>('h1, h2');
    if (h) {
      h.setAttribute('tabindex', '-1');
      // 程式化移焦：讀屏知道換頁了，但不顯示焦點框（data-nx-autofocus 在 CSS 關掉外框；新版瀏覽器也支援 focusVisible:false）
      h.setAttribute('data-nx-autofocus', '');
      h.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
    }
  }, [top.key, screenHost]);

  // 生成開始 -> 進入魔法進度畫面；結束且沒出錯 -> 整理堆疊後落在試玩（不會越疊越深）
  const wasGenerating = React.useRef(false);
  React.useEffect(() => {
    if (isGenerating && !wasGenerating.current) {
      setJustFinished(false);
      // 寬版修改畫面（StudioScreen）自己有魔法進度；其餘畫面都進入生成畫面
      const studioInline = wide && topTarget?.kind === 'edit';
      if (topId !== 'generating' && !studioInline) nav.push('generating');
    }
    const outcome = state.generation.outcome;
    const ok = outcome ? outcome === 'success' || outcome === 'unverified' : !hasError;
    if (!isGenerating && wasGenerating.current && ok) {
      // 草稿由 App（控制器）只清掉這次施展的那一個目標
      nav.settle('play');
      setJustFinished(outcome !== 'unverified');
      const r = state.generation.lastResult;
      // 完成提示說清楚：新作品放進遊戲櫃，或修改存成第幾版（可用時光機回去）
      const doneText = !r
        ? t('toast.done')
        : r.kind === 'new'
          ? t('toast.doneNew', { name: r.projectName })
          : r.kind === 'copy'
            ? t('toast.doneCopy', { name: r.projectName, src: r.sourceName ?? '' })
            : t('toast.doneEdit', { name: r.projectName, n: r.versionNumber });
      // 沒通過 AI 自己的試玩檢查：不慶祝，改提示可以請 AI 修好
      // 完成提示也依模式換顏色與圖示（做新的／修改／複製再改）
      showToast(outcome === 'unverified' ? (r ? `${t('toast.unverified')}（${doneText}）` : t('toast.unverified')) : doneText, r?.kind ?? null);
    }
    wasGenerating.current = isGenerating;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isGenerating]);

  const goHome = () => nav.selectTab('home');
  const backOrHome = () => (nav.canGoBack ? nav.pop() : goHome());
  const backLabel = t(entries.length > 1 ? BACK_LABEL[entries[entries.length - 2].id] : 'nav.backHome');

  // 每次施展魔法都帶明確目標；「再試一次」沿用同一個目標
  // 一鍵修 Bug 也記成最近一次施展（再試一次時重做修 Bug，而不是重送上一個願望）
  const lastCast = React.useRef<{ style: CreateStyle | 'fix'; target: CastTarget }>({ style: 'vibe', target: { kind: 'new' } });
  const cast = (style: CreateStyle, target: CastTarget) => {
    lastCast.current = { style, target };
    actions.onCast(style, target);
  };
  const fixWithAi = () => {
    if (selectedProject) lastCast.current = { style: 'fix', target: { kind: 'edit', projectId: selectedProject.id } };
    actions.onFixWithAi();
  };
  const retryCast = () =>
    lastCast.current.style === 'fix' ? actions.onFixWithAi() : actions.onCast(lastCast.current.style, lastCast.current.target);
  const editProject = (projectId: string) => nav.push('vibe', vibeParam({ kind: 'edit', projectId }));
  const startNew = () => {
    nav.selectTab('create');
    nav.push('createNew');
  };
  // 鎖頭：已解鎖就直接開家長面板；否則交給 App 的家長驗證。
  // 不論從哪裡觸發驗證（鎖頭、還沒設定金鑰時施展魔法），只要 parentUnlocked 由 false 變 true 就打開家長面板；
  // 家長面板一關上（Esc、背景、安裝 App……）就通知 App 重新上鎖，只有「轉去設定頁」例外（設定頁關掉時由 App 上鎖）。
  const openLock = () => {
    if (state.parentUnlocked) setParentOpen(true);
    else actions.onOpenParentSettings();
  };
  const prevUnlocked = React.useRef(state.parentUnlocked);
  React.useEffect(() => {
    if (state.parentUnlocked && !prevUnlocked.current) setParentOpen(true);
    if (!state.parentUnlocked) setParentOpen(false);
    prevUnlocked.current = state.parentUnlocked;
  }, [state.parentUnlocked]);
  const handoffToSettings = React.useRef(false);
  const prevParentOpen = React.useRef(false);
  React.useEffect(() => {
    if (prevParentOpen.current && !parentOpen) {
      if (handoffToSettings.current) handoffToSettings.current = false;
      else actions.onParentClosed?.();
    }
    prevParentOpen.current = parentOpen;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parentOpen]);

  const renderScreen = (id: ScreenId): React.ReactNode => {
    switch (id) {
      case 'home':
        return (
          <HomeScreen
            level={level}
            lastProject={selectedProject ?? state.projects[0] ?? null}
            lastVersion={state.currentVersion}
            projectCount={state.projects.length}
            drawingCount={state.scannedDrawings.length}
            trackCount={state.customBgmTracks.length}
            recordingCount={state.recordings.length}
            templateCount={state.templates.length}
            showParentLock={!wide}
            remaining={remaining}
            showQuotaPill={!wide}
            onOpenQuota={() => openQuota(false)}
            onScanTeacherQr={actions.onRedeemTeacherQr ? () => openQuota(true) : undefined}
            onStartCreate={() => nav.selectTab('create')}
            onContinue={() => nav.push('play')}
            onOpenLibrary={actions.onOpenLibrary ?? (() => nav.selectTab('play'))}
            onOpenBackpack={() => nav.selectTab('backpack')}
            onFlashToDevice={actions.onFlashToDevice}
            onOpenTemplates={startNew}
            onOpenParent={openLock}
          />
        );
      case 'create':
        // 創作入口：先明確選「做一個新的」或「改我的作品」
        return (
          <CreateScreen
            remaining={remaining}
            projectCount={state.projects.length}
            onBack={backOrHome}
            onPickNew={() => nav.push('createNew')}
            onPickEdit={() => nav.push('pickProject')}
            onOpenQuota={() => openQuota(false)}
          />
        );
      case 'createNew':
        return (
          <CreateNewScreen
            remaining={remaining}
            templates={state.templates}
            onBack={backOrHome}
            onPickStyle={(s) => (s === 'vibe' ? nav.push('vibe', vibeParam({ kind: 'new' })) : nav.push('spec'))}
            onPickTemplate={(tpl) => {
              actions.onPickTemplate(tpl);
              nav.selectTab('play');
            }}
          />
        );
      case 'pickProject':
        return (
          <PickProjectScreen
            projects={state.projects}
            currentProjectId={selectedProject?.id ?? null}
            thumbs={state.projectThumbs}
            onBack={backOrHome}
            onPick={async (id) => {
              // 先切換成那個作品（掌機、時光機、音樂與錄音都對得上），再進入修改畫面
              if (id !== selectedProject?.id) await actions.onSelectProject?.(id);
              editProject(id);
            }}
          />
        );
      case 'vibe': {
        const target = targetFromParam(top.param);
        const scanQr = actions.onRedeemTeacherQr ? () => openQuota(true) : undefined;
        if (target.kind === 'new') {
          return (
            <VibeScreen
              mode="new"
              draft={draftOf(state.wishDrafts, target)}
              onDraftChange={(v) => actions.onDraftChange(target, v)}
              remaining={remaining}
              isGenerating={isGenerating}
              drawings={state.scannedDrawings}
              activeTrack={null}
              recordings={[]}
              onVoiceInput={actions.onVoiceInput ? () => actions.onVoiceInput?.(target) : undefined}
              voiceListening={actions.voiceListening}
              onBack={backOrHome}
              onOpenBackpack={() => nav.push('backpack', 'drawingsOnly')}
              onPickDrawing={actions.onScanDrawing}
              onPickMusic={() => undefined}
              onPickRecording={() => undefined}
              onCast={() => cast('vibe', target)}
              onScanTeacherQr={scanQr}
            />
          );
        }
        // 修改：目標作品由畫面參數決定（不是看目前選到哪一個）
        const proj = topEditProject;
        const isShown = !!proj && proj.id === selectedProject?.id;
        const copyMode = copyForKey === top.key;
        const castTarget: CastTarget = copyMode ? { kind: 'copy', projectId: target.projectId } : target;
        const common = {
          projectMissing: !proj,
          copyMode,
          onToggleCopy: () => setCopyForKey(copyMode ? null : top.key),
          onSwitchNew: startNew,
          onBack: backOrHome,
          draft: draftOf(state.wishDrafts, target),
          onDraftChange: (v: string) => {
            setJustFinished(false);
            actions.onDraftChange(target, v);
          },
          remaining,
          isGenerating,
          drawings: state.scannedDrawings,
          activeTrack: isShown ? state.activeTrack : null,
          recordings: isShown ? state.recordings : [],
          onVoiceInput: actions.onVoiceInput ? () => actions.onVoiceInput?.(target) : undefined,
          voiceListening: actions.voiceListening,
          onOpenBackpack: () => nav.push('backpack'),
          onPickDrawing: actions.onScanDrawing,
          onPickMusic: () => nav.push('music'),
          onPickRecording: () => nav.push('recorder'),
          onCast: () => cast('vibe', castTarget),
          onScanTeacherQr: scanQr,
        };
        if (wide) {
          return (
            <StudioScreen
              {...common}
              projectName={proj?.name ?? ''}
              progress={state.generation.progress}
              justFinished={justFinished}
            />
          );
        }
        return (
          <VibeScreen
            {...common}
            mode="edit"
            projectName={proj?.name}
            lastPrompt={isShown ? state.currentVersion?.promptUsed : undefined}
          />
        );
      }
      case 'spec':
        return (
          <SpecScreen
            spec={state.specDraft}
            onSpecChange={actions.onSpecChange}
            remaining={remaining}
            isGenerating={isGenerating}
            onBack={backOrHome}
            onCast={() => cast('spec', { kind: 'new' })}
          />
        );
      case 'generating':
        return (
          <GeneratingScreen
            progress={state.generation.progress}
            isGenerating={isGenerating}
            errorMessage={state.generation.errorMessage}
            mode={state.generation.target?.kind ?? lastCast.current.target.kind}
            targetName={state.generation.targetName}
            onCancel={
              isGenerating
                ? actions.onCancelGeneration
                  ? () => {
                      actions.onCancelGeneration?.();
                      backOrHome();
                    }
                  : undefined
                : backOrHome
            }
            onRetry={state.generation.errorMessage ? retryCast : undefined}
          />
        );
      case 'play':
        if (wide && selectedProject) {
          // 寬版試玩分頁以玩為主：要改得先按「改這個作品」，才展開修改畫面（避免把新點子打進來改到舊作品）
          return (
            <WidePlayHub
              project={selectedProject}
              version={state.currentVersion}
              activeMusicName={state.activeTrack?.name}
              onEdit={() => editProject(selectedProject.id)}
              onNew={startNew}
            />
          );
        }
        return (
          <PlayScreen
            project={selectedProject}
            version={state.currentVersion}
            simStatus={state.simStatus}
            simError={state.simError}
            muted={state.muted}
            controlsGuide={state.controlsGuide}
            activeMusicName={state.activeTrack?.name}
            code={state.code}
            assetUsage={state.assetUsage}
            dock={dock}
            short={short}
            shortFrame={shortFrame}
            onBack={backOrHome}
            onToggleMute={actions.onToggleMute}
            onButton={actions.onButton}
            onIterate={() => selectedProject && editProject(selectedProject.id)}
            onOpenTimeMachine={actions.onOpenTimeMachine}
            onFlashToDevice={actions.onFlashToDevice}
            onStartCreate={startNew}
            unverified={!!state.generation.unverified && !isGenerating}
            onFixWithAi={fixWithAi}
          />
        );
      case 'backpack':
        return (
          <BackpackScreen
            drawings={state.scannedDrawings}
            tracks={state.customBgmTracks}
            activeTrack={state.activeTrack}
            recordings={state.recordings}
            drawingsOnly={top.param === 'drawingsOnly'}
            onBack={backOrHome}
            onToggleDrawing={actions.onToggleDrawing}
            onSetBgmTrack={actions.onSetBgmTrack}
            onScanDrawing={actions.onScanDrawing}
            onOpenMusic={(trackId) => nav.push('music', trackId)}
            onOpenRecorder={() => nav.push('recorder')}
          />
        );
      case 'music': {
        const editing = top.param ? (state.customBgmTracks.find((x) => x.id === top.param) ?? null) : null;
        return (
          <MusicScreen
            track={editing}
            onBack={nav.pop}
            onSave={(track, isNew) => {
              actions.onSaveMusic(track, isNew);
              actions.onSetBgmTrack(track);
              showToast(t('toast.music'));
              nav.pop();
            }}
          />
        );
      }
      case 'recorder':
        return (
          <RecorderScreen
            recordings={state.recordings}
            onBack={nav.pop}
            onSave={async (payload) => {
              await actions.onSaveRecording(payload);
              showToast(t('toast.recording'));
            }}
            onRemove={actions.onRemoveRecording}
          />
        );
    }
  };

  // 掌機：螢幕內容畫進 deviceHost（永遠掛載）；出錯卡片疊在上面
  const dock = <DeviceDock status={state.simStatus} controlsGuide={state.controlsGuide} host={deviceHost} onButton={actions.onButton} />;
  const frameScale = Math.min(1, Math.max(0.5, (vh - 20) / FRAME_H));
  const shortFrame = <ScreenFrame host={deviceHost} scale={frameScale} />;

  const anim = nav.dir === 'push' ? 'nx-in-push' : nav.dir === 'pop' ? 'nx-in-pop' : 'nx-in-tab';
  const screenPortal = createPortal(
    <BackLabelContext.Provider value={backLabel}>
      <div key={top.key} className={cx('h-full', anim)}>
        {renderScreen(topId)}
      </div>
    </BackLabelContext.Provider>,
    screenHost
  );
  const devicePortal = createPortal(
    <DeviceScreenContent
      status={state.simStatus}
      error={state.simError}
      screenSlot={deviceScreen}
      onFixWithAi={fixWithAi}
      onRestart={actions.onRestart}
    />,
    deviceHost
  );

  const parentSheet = (
    <ParentSheet
      open={parentOpen && state.parentUnlocked}
      onClose={() => setParentOpen(false)}
      llmConfig={state.llmConfig}
      dailyUsed={state.dailyUsed}
      tokensToday={state.tokensToday}
      generationMode={state.generationMode}
      onSetGenerationMode={actions.onSetGenerationMode}
      isExportingBin={state.isExportingBin}
      onOpenSettings={() => {
        // 已通過驗證：App 直接打開設定（不會再問一次）；關掉設定即結束這次家長操作（重新上鎖）
        handoffToSettings.current = true;
        setParentOpen(false);
        actions.onOpenParentSettings();
      }}
      onDownloadBin={actions.onDownloadBin}
      onDownloadPy={actions.onDownloadPy}
      onInstallApp={() => {
        setParentOpen(false);
        actions.onInstallApp();
      }}
      onExportJson={actions.onExportJson}
      onOpenParentLibrary={
        actions.onOpenParentLibrary
          ? () => {
              setParentOpen(false);
              actions.onOpenParentLibrary?.();
            }
          : undefined
      }
    />
  );

  const quotaSheet = (
    <QuotaSheet
      open={quota.open}
      startScan={quota.scan}
      onClose={() => setQuota({ open: false, scan: false })}
      remaining={remaining}
      onCheck={actions.onCheckTeacherQr}
      onRedeem={actions.onRedeemTeacherQr}
    />
  );

  if (wide) {
    const wideTitle =
      topId === 'play' || topId === 'backpack' || topId === 'music' || topId === 'recorder'
        ? (selectedProject?.name ?? t('app.name'))
        : topTarget && topTarget.kind !== 'new'
          ? (topEditProject?.name ?? t('app.name'))
          : topId === 'generating' && state.generation.target && state.generation.target.kind !== 'new'
            ? (state.generation.targetName ?? t('app.name'))
            : t('app.name');
    const tabBtn = (on: boolean) =>
      cx(
        'nx-flat flex min-h-12 flex-1 items-center justify-center gap-2 rounded-full px-3 text-base font-black',
        on ? 'bg-nx-purple text-white shadow-nx-soft' : 'bg-transparent text-nx-ink'
      );
    return (
      <div className="nx-root flex h-full w-full gap-4 p-4 pb-[max(16px,env(safe-area-inset-bottom))] pl-[max(16px,env(safe-area-inset-left))] pr-[max(16px,env(safe-area-inset-right))] pt-[max(16px,env(safe-area-inset-top))]">
        <SideNav
          tabs={TAB_ORDER}
          active={activeTab}
          onSelect={(tab) => {
            setWideView('magic');
            nav.selectTab(tab);
          }}
          onOpenParent={openLock}
        />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
          <header className="flex shrink-0 items-center gap-3 rounded-[22px] border-2 border-nx-edge bg-white px-4 py-2 shadow-nx-card">
            <Glyph icon={Gamepad2} hue="purple" size={26} tile tileSize={44} />
            {/* 標題只在「試玩」或「修改某個作品」時顯示作品名；做新遊戲的流程不顯示舊作品名，避免以為在改它 */}
            <h1 className="nx-title min-w-0 flex-1 truncate text-2xl font-black text-nx-ink">{wideTitle}</h1>
            <QuotaPill remaining={remaining} onClick={() => openQuota(false)} />
            <LanguageToggle className="!h-12 !w-12 !rounded-full" />
          </header>
          <div className="flex min-h-0 flex-1 gap-4">
            <aside aria-label={t('dock.label')} className="app-scroll flex w-[320px] shrink-0 flex-col gap-3">
              <DeviceDock status={state.simStatus} controlsGuide={state.controlsGuide} host={deviceHost} onButton={actions.onButton} className="min-h-[540px] flex-1 justify-between" />
              <GameButton tone="grad" size="md" fullWidth onClick={actions.onFlashToDevice}>
                <Smartphone size={20} strokeWidth={2.4} fill="currentColor" fillOpacity={0.3} aria-hidden="true" />
                {t('play.flash')}
              </GameButton>
              <GameButton tone="white" size="sm" aria-pressed={state.muted} onClick={actions.onToggleMute} className="!min-h-12 shadow-nx-soft">
                {state.muted ? <VolumeX size={20} strokeWidth={2.5} className="text-nx-rose" aria-hidden="true" /> : <Volume2 size={20} strokeWidth={2.5} className="text-nx-blue" aria-hidden="true" />}
                {state.muted ? t('play.soundOn') : t('play.soundOff')}
              </GameButton>
            </aside>
            <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-3" aria-label={t('wide.area')}>
              <div role="tablist" aria-label={t('wide.area')} className="flex shrink-0 gap-1.5 rounded-full border-2 border-nx-edge bg-white p-1.5 shadow-nx-card">
                <button type="button" role="tab" aria-selected={wideView === 'magic'} onClick={() => setWideView('magic')} className={tabBtn(wideView === 'magic')}>
                  <WandSparkles size={20} strokeWidth={2.4} fill="currentColor" fillOpacity={0.25} className={wideView === 'magic' ? 'text-white' : 'text-nx-purple'} aria-hidden="true" />
                  {t('wide.magic')}
                </button>
                <button type="button" role="tab" aria-selected={false} onClick={actions.onOpenTimeMachine} className={tabBtn(false)}>
                  <History size={20} strokeWidth={2.4} className="text-nx-blue" aria-hidden="true" />
                  {t('wide.timeMachine', { n: state.versions.length })}
                </button>
                <button type="button" role="tab" aria-selected={wideView === 'code'} onClick={() => setWideView('code')} className={tabBtn(wideView === 'code')}>
                  <Code2 size={20} strokeWidth={2.4} className={wideView === 'code' ? 'text-white' : 'text-nx-ember'} aria-hidden="true" />
                  {t('wide.code')}
                </button>
              </div>
              <main
                ref={(el) => {
                  mainRef.current = el;
                }}
                className="app-scroll min-h-0 flex-1 rounded-2xl"
                tabIndex={-1}
              >
                {wideView === 'code' ? (
                  <div className="flex flex-col gap-3">
                    {state.assetUsage && <AssetUsagePanel report={state.assetUsage} />}
                    <CodePanel code={state.code} error={state.simError} />
                  </div>
                ) : null}
                {wideView !== 'code' && state.generation.unverified && !isGenerating && topId === 'play' && (
                  <UnverifiedCard onFix={fixWithAi} className="mb-3" />
                )}
                <div className={wideView === 'code' ? 'hidden' : 'h-full'}>
                  <HostSlot host={screenHost} className="h-full" />
                </div>
              </main>
            </section>
          </div>
        </div>
        {screenPortal}
        {devicePortal}
        {parentSheet}
        {quotaSheet}
        <Toast message={toast?.text ?? null} mode={toast?.mode} />
      </div>
    );
  }

  const showTabs = entries.length === 1 && !(short && topId === 'play');
  return (
    <div className="nx-root flex h-full w-full flex-col pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pt-[max(8px,env(safe-area-inset-top))]">
      <main
        ref={(el) => {
          mainRef.current = el;
        }}
        className="app-scroll min-h-0 flex-1"
        tabIndex={-1}
      >
        <HostSlot host={screenHost} className="h-full" />
      </main>
      {showTabs ? <TabBar tabs={TAB_ORDER} active={activeTab} onSelect={nav.selectTab} /> : <div className="h-[env(safe-area-inset-bottom)] shrink-0" />}
      {screenPortal}
      {devicePortal}
      {parentSheet}
      {quotaSheet}
      <Toast message={toast?.text ?? null} mode={toast?.mode} />
    </div>
  );
}
