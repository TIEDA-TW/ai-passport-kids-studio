import React from 'react';
import {
  AppBottomTabBar,
  AppSideRail,
  AppTitleBar,
  type AppSection,
  type MobileTab,
} from './components/AppNavigation';
import { DeviceHubView } from './components/DeviceHubView';
import { InstallAppSheet } from './components/InstallAppSheet';
import { KidPromptBuilder } from './components/KidPromptBuilder';
import { LibraryView } from './components/LibraryView';
import { MagicDrawingModal } from './components/MagicDrawingModal';
import { MagicMusicModal } from './components/MagicMusicModal';
import { MagicRecorderModal } from './components/MagicRecorderModal';
import { ParentSettingsModal } from './components/ParentSettingsModal';
import { VirtualPassport } from './components/VirtualPassport';
import { describeNoticeZh, useStudioController } from './hooks/useStudioController';
import type { SimButton, SimButtonEvent } from './types/app';

// 解析 PWA 捷徑 ?tab=play / ?tab=create 初始分頁
function getInitialTabFromUrl(): { section: AppSection; mobile: MobileTab } {
  if (typeof window === 'undefined') return { section: 'studio', mobile: 'play' };
  const tab = new URLSearchParams(window.location.search).get('tab');
  if (tab === 'create') return { section: 'studio', mobile: 'create' };
  if (tab === 'library') return { section: 'library', mobile: 'library' };
  if (tab === 'device') return { section: 'device', mobile: 'device' };
  return { section: 'studio', mobile: 'play' };
}

// 舊介面（?classic=1 過渡退路）：狀態與流程都在 useStudioController，與新介面共用同一份行為
export function App() {
  const initialNav = React.useMemo(() => getInitialTabFromUrl(), []);

  // 真實麥克風串流與分析器資源參照（關閉或卸載時統一釋放）
  const liveMicRef = React.useRef<{
    stream: MediaStream;
    audioCtx: AudioContext;
    rafId: number;
  } | null>(null);

  const [micLevel, setMicLevel] = React.useState(0);
  const [micLiveActive, setMicLiveActive] = React.useState(false);
  const [promptMode, setPromptMode] = React.useState<'create' | 'iterate'>('iterate');
  const [toastMsg, setToastMsg] = React.useState<string | null>(null);

  // 原生單機 App 導覽狀態：桌機/平板 Rail 與手機 Bottom Tab 同步切換
  const [desktopSection, setDesktopSection] = React.useState<AppSection>(initialNav.section);
  const [mobileTab, setMobileTab] = React.useState<MobileTab>(initialNav.mobile);

  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [installOpen, setInstallOpen] = React.useState(false);
  const [drawingModalOpen, setDrawingModalOpen] = React.useState(false);
  const [musicModalOpen, setMusicModalOpen] = React.useState(false);
  const [recorderModalOpen, setRecorderModalOpen] = React.useState(false);

  const showToast = React.useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((cur) => (cur === msg ? null : cur)), 3600);
  }, []);

  const navigateToPlay = React.useCallback(() => {
    setDesktopSection('studio');
    setMobileTab('play');
  }, []);

  const navigateToCreate = React.useCallback(() => {
    setDesktopSection('studio');
    setMobileTab('create');
  }, []);

  const navigateToDevice = React.useCallback(() => {
    setDesktopSection('device');
    setMobileTab('device');
  }, []);

  const studio = useStudioController({
    notify: (n) => showToast(describeNoticeZh(n)),
    onNavigate: (to) => (to === 'play' ? navigateToPlay() : navigateToCreate()),
    onProjectCreated: () => setPromptMode('iterate'),
    onRequestSettings: () => setSettingsOpen(true),
    getOutputLocale: () => 'zh-Hant',
  });
  const {
    canvasRef,
    simRef,
    pwa,
    projects,
    currentProject,
    versions,
    currentCode,
    currentSvgAssets,
    controlsGuide,
    lastSummary,
    lintResult,
    llmConfig,
    dailyUsed,
    simStatus,
    simError,
    muted,
    generationMode,
    setGenerationMode,
    stylePreset,
    setStylePreset,
    promptText,
    setPromptText,
    scannedDrawings,
    customBgmTracks,
    projectMedia,
    isExportingBin,
  } = studio;
  const agentProgress = studio.generation.progress;
  const isGenerating = studio.generation.isGenerating;
  const generationStage = studio.generation.stage;
  const handleSaveScannedDrawings = studio.saveScannedDrawings;
  const handleSaveCustomBgmTracks = studio.saveCustomBgmTracks;
  const handleDownloadCurrentBin = studio.downloadCurrentBin;
  const handleDownloadCurrentPy = studio.downloadCurrentPy;
  const handleExportCurrentJson = studio.exportCurrentJson;
  const handleRenameProject = studio.renameCurrentProject;
  const selectProject = studio.selectProject;
  const handleCreateFromTemplate = studio.createFromTemplate;
  const handleDeleteProject = studio.deleteProject;
  const handleDownloadProjectBin = studio.downloadProjectBin;
  const handleDownloadProjectPy = studio.downloadProjectPy;
  const handleImportProjectJson = studio.importProjectJson;
  const handleRestoreVersion = studio.restoreVersion;
  const handleFixBug = studio.fixBug;

  const stopLiveMic = React.useCallback(() => {
    if (liveMicRef.current) {
      cancelAnimationFrame(liveMicRef.current.rafId);
      liveMicRef.current.stream.getTracks().forEach((t) => t.stop());
      void liveMicRef.current.audioCtx.close().catch(() => { });
      liveMicRef.current = null;
    }
    setMicLiveActive(false);
  }, []);
  React.useEffect(() => stopLiveMic, [stopLiveMic]);

  const handleMicLevelChange = React.useCallback((lvl: number) => {
    const clean = Math.max(0, Math.min(100, Math.round(lvl)));
    setMicLevel(clean);
    simRef.current?.setMicLevel(clean);
  }, [simRef]);

  const toggleLiveMic = React.useCallback(async () => {
    if (liveMicRef.current) {
      stopLiveMic();
      handleMicLevelChange(0);
      showToast('已關閉真實麥克風，改回滑桿模擬');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      showToast('此裝置不支援即時麥克風，請使用滑桿或「按住大喊」');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const audioCtx = new AudioCtor();
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      const data = new Uint8Array(analyser.fftSize);

      setMicLiveActive(true);
      showToast('🎙️ 已啟動真實麥克風！對著麥克風吹氣或喊叫吧！');

      const pump = () => {
        if (!liveMicRef.current) return;
        analyser.getByteTimeDomainData(data);
        let sumAbs = 0;
        for (let i = 0; i < data.length; i++) {
          sumAbs += Math.abs(data[i] - 128);
        }
        const avg = sumAbs / data.length;
        const pct = Math.max(0, Math.min(100, Math.round((avg - 1.5) * 4.2)));
        setMicLevel(pct);
        simRef.current?.setMicLevel(pct);
        liveMicRef.current.rafId = requestAnimationFrame(pump);
      };

      liveMicRef.current = { stream, audioCtx, rafId: requestAnimationFrame(pump) };
    } catch {
      showToast('未取得麥克風權限，可使用「按住大喊」按鈕遊玩！');
    }
  }, [handleMicLevelChange, showToast, stopLiveMic, simRef]);


  const handleSubmitPrompt = (
    buttonHints?: { up?: string; down?: string; ok?: string },
    overridePromptText?: string
  ) => {
    studio.submitPrompt(promptMode, buttonHints, overridePromptText);
  };

  const handleButton = React.useCallback((btn: SimButton, ev: SimButtonEvent) => {
    studio.sendButton(btn, ev);
  }, [studio.sendButton]); // eslint-disable-line react-hooks/exhaustive-deps

  // 控制桌機 Rail 選擇時同步調整手機分頁（當縮放視窗時無縫切換）
  const handleSelectDesktopSection = (sec: AppSection) => {
    setDesktopSection(sec);
    if (sec === 'studio') setMobileTab('play');
    else if (sec === 'library') setMobileTab('library');
    else setMobileTab('device');
  };

  // 控制手機 Tab 選擇時同步更新桌機 Section
  const handleSelectMobileTab = (tab: MobileTab) => {
    setMobileTab(tab);
    if (tab === 'play' || tab === 'create') setDesktopSection('studio');
    else if (tab === 'library') setDesktopSection('library');
    else setDesktopSection('device');
  };

  const showStudioPane = desktopSection === 'studio';
  const showSimOnDesktop = showStudioPane;
  const showSimOnMobile = mobileTab === 'play';

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-slate-100 text-slate-900">
      {/* 桌機與平板：左側原生單機 App Side Rail */}
      <AppSideRail
        activeSection={desktopSection}
        onSelectSection={handleSelectDesktopSection}
        hasApiKey={Boolean(llmConfig.apiKey.trim())}
        isStandalone={pwa.isStandalone}
        isOnline={pwa.isOnline}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenInstall={() => setInstallOpen(true)}
      />

      {/* 右側主應用程式視窗區 */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* 極簡原生 App Title Bar */}
        <AppTitleBar
          projectName={currentProject?.name || '我的 AI Passport 作品'}
          onRenameProject={handleRenameProject}
          simStatus={simStatus}
          isOnline={pwa.isOnline}
          isStandalone={pwa.isStandalone}
          llmConfig={llmConfig}
          dailyUsed={dailyUsed}
          isExportingBin={isExportingBin}
          onDownloadBin={handleDownloadCurrentBin}
          onDownloadPy={handleDownloadCurrentPy}
          onGoDevice={navigateToDevice}
          onOpenSettings={() => setSettingsOpen(true)}
        />

        {/* 主視窗工作舞台（零整頁捲動，每個視圖獨立內部捲動） */}
        <main className="relative flex min-h-0 flex-1 overflow-hidden">
          {/* 1. 工坊模式（桌機：左掌機 + 右分段創作工作台；手機：依 mobileTab 獨立全螢幕切換） */}
          <div
            className={`h-full w-full overflow-hidden ${mobileTab === 'play' || mobileTab === 'create' ? 'flex' : 'hidden'
              } ${showStudioPane ? 'md:flex' : 'md:hidden'}`}
          >
            {/* 掌機舞台容器（永遠保持掛載以維持 WASM Worker 狀態，依裝置分頁顯示／隱藏） */}
            <section
              className={`h-full w-full shrink-0 border-r border-slate-200/80 bg-gradient-to-b from-slate-100 via-indigo-50/35 to-slate-100 md:w-[348px] lg:w-[376px] ${showSimOnMobile ? 'flex flex-col' : 'hidden'
                } ${showSimOnDesktop ? 'md:flex md:flex-col' : 'md:hidden'}`}
            >
              <VirtualPassport
                canvasRef={canvasRef}
                status={simStatus}
                error={simError}
                muted={muted}
                controlsGuide={controlsGuide}
                micLevel={micLevel}
                micLiveActive={micLiveActive}
                onMicLevelChange={handleMicLevelChange}
                onToggleLiveMic={() => void toggleLiveMic()}
                onToggleMute={() => studio.setMuted(!muted)}
                onRestart={studio.restartSimulation}
                onButton={handleButton}
                onFixWithAi={() => handleFixBug()}
                onScreenshot={studio.captureScreenshot}
                onDownloadBin={handleDownloadCurrentBin}
                onDownloadPy={handleDownloadCurrentPy}
                isExportingBin={isExportingBin}
              />
            </section>

            {/* AI 創作／時光機／程式碼分段工作台 */}
            <section
              className={`h-full min-w-0 flex-1 flex-col overflow-hidden ${mobileTab === 'create' ? 'flex' : 'hidden'
                } ${desktopSection === 'studio' ? 'md:flex' : 'md:hidden'}`}
            >
              <KidPromptBuilder
                mode={promptMode}
                onModeChange={setPromptMode}
                generationMode={generationMode}
                onGenerationModeChange={setGenerationMode}
                stylePreset={stylePreset}
                onStylePresetChange={setStylePreset}
                agentProgress={agentProgress}
                promptText={promptText}
                onPromptTextChange={setPromptText}
                onSubmitPrompt={handleSubmitPrompt}
                isGenerating={isGenerating}
                generationStage={generationStage}
                currentCode={currentCode}
                onManualCodeChange={studio.setManualCode}
                lintResult={lintResult}
                lastSummary={lastSummary}
                versions={versions}
                currentVersionId={currentProject?.currentVersionId || ''}
                onRestoreVersion={handleRestoreVersion}
                scannedDrawings={scannedDrawings}
                onOpenMagicDrawing={() => setDrawingModalOpen(true)}
                onToggleDrawingSelected={studio.toggleDrawingSelected}
                activeBgm={projectMedia.activeTrack}
                onOpenMagicMusic={() => setMusicModalOpen(true)}
                onClearActiveBgm={() => {
                  handleSaveCustomBgmTracks(customBgmTracks.map((t) => ({ ...t, selected: false })));
                  void projectMedia.setBgmTrack(null);
                }}
                recordings={projectMedia.recordings}
                onOpenMagicRecorder={() => setRecorderModalOpen(true)}
              />
            </section>
          </div>

          {/* 2. 原生一級頁面：作品與卡匣庫 */}
          {(desktopSection === 'library' || mobileTab === 'library') && (
            <section
              className={`h-full w-full overflow-hidden bg-slate-100 ${mobileTab === 'library' ? 'block' : 'hidden'
                } ${desktopSection === 'library' ? 'md:block' : 'md:hidden'}`}
            >
              <LibraryView
                projects={projects}
                currentProjectId={currentProject?.id || null}
                onSelectProject={selectProject}
                onCreateFromTemplate={handleCreateFromTemplate}
                onDeleteProject={handleDeleteProject}
                onDownloadProjectBin={(pid) => void handleDownloadProjectBin(pid)}
                onDownloadProjectPy={(pid) => void handleDownloadProjectPy(pid)}
                onImportProjectJson={(bundle) => void handleImportProjectJson(bundle)}
                onCreateBlankIdea={() => {
                  setPromptMode('create');
                  navigateToCreate();
                }}
              />
            </section>
          )}

          {/* 3. 原生一級頁面：裝置與下載中心 */}
          {(desktopSection === 'device' || mobileTab === 'device') && (
            <section
              className={`h-full w-full overflow-hidden bg-slate-100 ${mobileTab === 'device' ? 'block' : 'hidden'
                } ${desktopSection === 'device' ? 'md:block' : 'md:hidden'}`}
            >
              <DeviceHubView
                appName={currentProject?.name || '我的作品'}
                mainPy={currentCode}
                svgAssets={currentSvgAssets}
                media={projectMedia.bundle}
                isExportingBin={isExportingBin}
                isStandalone={pwa.isStandalone}
                isOnline={pwa.isOnline}
                onDownloadBin={handleDownloadCurrentBin}
                onDownloadPy={handleDownloadCurrentPy}
                onExportJson={handleExportCurrentJson}
                onDeviceTracebackFix={(tb) => handleFixBug(tb)}
                onOpenInstall={() => setInstallOpen(true)}
              />
            </section>
          )}
        </main>

        {/* 手機端原生底部 Tab Bar */}
        <AppBottomTabBar activeTab={mobileTab} onSelectTab={handleSelectMobileTab} />
      </div>

      {/* 輕量浮動 Toast 提示 */}
      {toastMsg && (
        <div className="pointer-events-none fixed bottom-18 left-1/2 z-50 -translate-x-1/2 rounded-2xl bg-slate-900/95 px-4 py-2 text-xs font-extrabold text-white shadow-xl backdrop-blur sm:bottom-5 sm:text-sm">
          {toastMsg}
        </div>
      )}

      {/* 原生底部抽屜 / 對話框 */}
      <ParentSettingsModal
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        config={llmConfig}
        dailyUsed={dailyUsed}
        onDailyUsageChange={(nextCount) => studio.setDailyUsed(nextCount)}
        onSaveConfig={studio.saveConfig}
      />

      <InstallAppSheet
        isOpen={installOpen}
        onClose={() => setInstallOpen(false)}
        isStandalone={pwa.isStandalone}
        canNativePrompt={pwa.canNativePrompt}
        isIosSafari={pwa.isIosSafari}
        onPromptInstall={pwa.promptInstall}
      />

      <MagicDrawingModal
        isOpen={drawingModalOpen}
        onClose={() => setDrawingModalOpen(false)}
        llmConfig={llmConfig}
        savedDrawings={scannedDrawings}
        onSaveDrawings={handleSaveScannedDrawings}
      />

      <MagicMusicModal
        isOpen={musicModalOpen}
        onClose={() => setMusicModalOpen(false)}
        savedTracks={customBgmTracks}
        onSaveTracks={handleSaveCustomBgmTracks}
        activeTrackId={projectMedia.activeTrack?.id ?? null}
        onApplyTrack={studio.applyBgmTrack}
      />

      <MagicRecorderModal
        isOpen={recorderModalOpen}
        onClose={() => setRecorderModalOpen(false)}
        recordings={projectMedia.recordings}
        onSaveRecording={async (payload) => {
          const saved = await projectMedia.saveNewRecording(payload);
          if (saved) showToast(describeNoticeZh({ kind: 'recordingSaved', name: saved.name, slot: saved.slot }));
        }}
        onDeleteRecording={(id) => void projectMedia.removeRecording(id)}
        onUpdateRecording={(id, patch) => void projectMedia.updateRecording(id, patch)}
      />
    </div>
  );
}

export default App;
