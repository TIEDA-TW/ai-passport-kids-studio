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
import { ParentSettingsModal } from './components/ParentSettingsModal';
import { VirtualPassport } from './components/VirtualPassport';
import { BUILTIN_TEMPLATES } from './data/templates';
import { usePwaInstall } from './hooks/usePwaInstall';
import {
  applyDrawingAssetOverrides,
  buildDrawingAssetOverrides,
  runClientAgentPipeline,
  verifyAndAutoRepairCode,
} from './services/agentPipeline';
import { searchRecommendedAssets } from './services/assetCatalog';
import {
  packageAppBin,
  packageStandalonePyWithAssets,
  sanitizeFileName,
  triggerBrowserDownload,
} from './services/binPackager';
import { compileBitmapsForApp } from './services/bitmapCompiler';
import { lintPassportCode } from './services/codeLinter';
import {
  canMakeAiCall,
  getDailyUsage,
  incrementDailyUsage,
  loadLlmConfig,
  saveLlmConfig,
} from './services/cryptoStorage';
import {
  addVersionToProject,
  createProjectWithInitialVersion,
  deleteProject,
  getLatestVersionForProject,
  listProjects,
  listVersions,
  loadCustomBgmTracks,
  loadScannedDrawings,
  renameProject,
  saveCustomBgmTracks,
  saveScannedDrawings,
  setProjectCurrentVersion,
  updateVersionThumbnail,
} from './services/db';
import { generatePassportCode, providerSupportsVision } from './services/llmClient';
import { buildCreatePrompt, buildFixBugPrompt, buildIteratePrompt } from './services/promptTemplates';
import { PassportSimulatorClient } from './services/simulatorClient';
import type {
  AgentProgressEvent,
  AppVersion,
  ArtStylePreset,
  CustomBgmTrack,
  ExportedProjectBundle,
  GenerationMode,
  LlmConfig,
  LlmGenerationResult,
  Project,
  ScannedDrawingAsset,
  SimButton,
  SimButtonEvent,
  SimErrorInfo,
  SimStatus,
  TemplateItem,
} from './types/app';

// 解析 PWA 捷徑 ?tab=play / ?tab=create 初始分頁
function getInitialTabFromUrl(): { section: AppSection; mobile: MobileTab } {
  if (typeof window === 'undefined') return { section: 'studio', mobile: 'play' };
  const tab = new URLSearchParams(window.location.search).get('tab');
  if (tab === 'create') return { section: 'studio', mobile: 'create' };
  if (tab === 'library') return { section: 'library', mobile: 'library' };
  if (tab === 'device') return { section: 'device', mobile: 'device' };
  return { section: 'studio', mobile: 'play' };
}

export function App() {
  const initialNav = React.useMemo(() => getInitialTabFromUrl(), []);
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const simRef = React.useRef<PassportSimulatorClient | null>(null);

  // 真實麥克風串流與分析器資源參照（關閉或卸載時統一釋放）
  const liveMicRef = React.useRef<{
    stream: MediaStream;
    audioCtx: AudioContext;
    rafId: number;
  } | null>(null);

  const pwa = usePwaInstall();

  const [projects, setProjects] = React.useState<Project[]>([]);
  const [currentProject, setCurrentProject] = React.useState<Project | null>(null);
  const [versions, setVersions] = React.useState<AppVersion[]>([]);
  const [currentCode, setCurrentCode] = React.useState<string>(BUILTIN_TEMPLATES[0].code);
  const [currentSvgAssets, setCurrentSvgAssets] = React.useState<Record<string, string> | undefined>(
    BUILTIN_TEMPLATES[0].svgAssets
  );
  const [controlsGuide, setControlsGuide] = React.useState(BUILTIN_TEMPLATES[0].controlsGuide);
  const [lastSummary, setLastSummary] = React.useState<string>(BUILTIN_TEMPLATES[0].shortDesc);

  const [llmConfig, setLlmConfig] = React.useState<LlmConfig>({
    provider: 'gemini',
    apiKey: '',
    model: 'gemini-3.8-flash',
    dailyLimit: 40,
  });
  const [dailyUsed, setDailyUsed] = React.useState(0);

  const [simStatus, setSimStatus] = React.useState<SimStatus>('idle');
  const [simError, setSimError] = React.useState<SimErrorInfo | null>(null);
  const [muted, setMuted] = React.useState(false);
  const [micLevel, setMicLevel] = React.useState(0);
  const [micLiveActive, setMicLiveActive] = React.useState(false);

  const [promptMode, setPromptMode] = React.useState<'create' | 'iterate'>('iterate');
  const [generationMode, setGenerationMode] = React.useState<GenerationMode>('agent');
  const [stylePreset, setStylePreset] = React.useState<ArtStylePreset>('cream-pixel');
  const [agentProgress, setAgentProgress] = React.useState<AgentProgressEvent | null>(null);
  const [promptText, setPromptText] = React.useState('');
  const [isGenerating, setIsGenerating] = React.useState(false);
  const [generationStage, setGenerationStage] = React.useState('');
  const [isExportingBin, setIsExportingBin] = React.useState(false);
  const [toastMsg, setToastMsg] = React.useState<string | null>(null);

  // 原生單機 App 導覽狀態：桌機/平板 Rail 與手機 Bottom Tab 同步切換
  const [desktopSection, setDesktopSection] = React.useState<AppSection>(initialNav.section);
  const [mobileTab, setMobileTab] = React.useState<MobileTab>(initialNav.mobile);

  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [installOpen, setInstallOpen] = React.useState(false);
  const [drawingModalOpen, setDrawingModalOpen] = React.useState(false);
  const [scannedDrawings, setScannedDrawings] = React.useState<ScannedDrawingAsset[]>([]);
  const [musicModalOpen, setMusicModalOpen] = React.useState(false);
  const [customBgmTracks, setCustomBgmTracks] = React.useState<CustomBgmTrack[]>([]);

  const handleSaveScannedDrawings = React.useCallback((next: ScannedDrawingAsset[]) => {
    setScannedDrawings(next);
    void saveScannedDrawings(next);
  }, []);

  const handleSaveCustomBgmTracks = React.useCallback((next: CustomBgmTrack[]) => {
    setCustomBgmTracks(next);
    void saveCustomBgmTracks(next);
  }, []);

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

  const stopLiveMic = React.useCallback(() => {
    if (liveMicRef.current) {
      cancelAnimationFrame(liveMicRef.current.rafId);
      liveMicRef.current.stream.getTracks().forEach((t) => t.stop());
      void liveMicRef.current.audioCtx.close().catch(() => { });
      liveMicRef.current = null;
    }
    setMicLiveActive(false);
  }, []);

  const handleMicLevelChange = React.useCallback((lvl: number) => {
    const clean = Math.max(0, Math.min(100, Math.round(lvl)));
    setMicLevel(clean);
    simRef.current?.setMicLevel(clean);
  }, []);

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
  }, [handleMicLevelChange, showToast, stopLiveMic]);

  const simRunSeqRef = React.useRef(0);

  const runSimulation = React.useCallback(
    async (
      code: string,
      versionIdToThumb?: string,
      svgAssets?: Record<string, string>
    ) => {
      const seq = ++simRunSeqRef.current;
      setSimError(null);
      const lint = lintPassportCode(code);
      if (!lint.ok) {
        setSimStatus('error');
        setSimError({
          friendlyMessage: lint.issues.map((i) => i.message).join('；'),
          rawTraceback: lint.issues.map((i) => `Line ${i.line}: ${i.message}`).join('\n'),
        });
        return;
      }
      // 先在瀏覽器離屏編譯實際使用到的 SVG/內建貼圖為 RLE，再啟動模擬器確保首幀即時呈現高畫質貼圖
      let compiledBitmaps = {};
      try {
        compiledBitmaps = await compileBitmapsForApp(code, svgAssets);
      } catch {
        compiledBitmaps = {};
      }
      if (seq !== simRunSeqRef.current) return;
      simRef.current?.run(code, compiledBitmaps);
      if (versionIdToThumb) {
        setTimeout(() => {
          if (seq !== simRunSeqRef.current) return;
          const thumb = simRef.current?.captureThumbnail();
          if (thumb) {
            void updateVersionThumbnail(versionIdToThumb, thumb).then(() => {
              setVersions((prev) =>
                prev.map((v) => (v.id === versionIdToThumb ? { ...v, thumbnailDataUrl: thumb } : v))
              );
            });
          }
        }, 950);
      }
    },
    []
  );

  // 初始化模擬器、載入本機作品與設定
  React.useEffect(() => {
    const sim = new PassportSimulatorClient();
    simRef.current = sim;
    sim.attachCanvas(canvasRef.current);
    sim.onStatusChange = (st) => setSimStatus(st);
    sim.onError = (err) => setSimError(err);

    void (async () => {
      const [cfg, usage, allProjects, savedDrawings, savedBgms] = await Promise.all([
        loadLlmConfig(),
        getDailyUsage(),
        listProjects(),
        loadScannedDrawings(),
        loadCustomBgmTracks(),
      ]);
      setLlmConfig(cfg);
      setDailyUsed(usage.count);
      setScannedDrawings(savedDrawings);
      setCustomBgmTracks(savedBgms);

      if (allProjects.length === 0) {
        const tpl = BUILTIN_TEMPLATES[0];
        const { project, version } = await createProjectWithInitialVersion({
          name: tpl.name,
          code: tpl.code,
          summary: tpl.shortDesc,
          promptUsed: '內建精選範本',
          controlsGuide: tpl.controlsGuide,
          svgAssets: tpl.svgAssets,
          templateId: tpl.id,
        });
        setProjects([project]);
        setCurrentProject(project);
        setVersions([version]);
        setCurrentCode(version.code);
        setCurrentSvgAssets(version.svgAssets);
        setControlsGuide(version.controlsGuide);
        setLastSummary(version.summary);
        void runSimulation(version.code, version.id, version.svgAssets);
      } else {
        const active = allProjects[0];
        const vers = await listVersions(active.id);
        const curVer = vers.find((v) => v.id === active.currentVersionId) || vers[vers.length - 1];
        setProjects(allProjects);
        setCurrentProject(active);
        setVersions(vers);
        if (curVer) {
          setCurrentCode(curVer.code);
          setCurrentSvgAssets(curVer.svgAssets);
          setControlsGuide(curVer.controlsGuide);
          setLastSummary(curVer.summary);
          void runSimulation(curVer.code, curVer.id, curVer.svgAssets);
        }
      }
    })();

    return () => {
      stopLiveMic();
      sim.stop();
    };
  }, [runSimulation, stopLiveMic]);

  const lintResult = React.useMemo(() => lintPassportCode(currentCode), [currentCode]);

  const selectProject = async (projectId: string) => {
    const proj = projects.find((p) => p.id === projectId);
    if (!proj) return;
    const vers = await listVersions(projectId);
    const curVer = vers.find((v) => v.id === proj.currentVersionId) || vers[vers.length - 1];
    setCurrentProject(proj);
    setVersions(vers);
    if (curVer) {
      setCurrentCode(curVer.code);
      setCurrentSvgAssets(curVer.svgAssets);
      setControlsGuide(curVer.controlsGuide);
      setLastSummary(curVer.summary);
      void runSimulation(curVer.code, curVer.id, curVer.svgAssets);
    }
    navigateToPlay();
  };

  const handleCreateFromTemplate = async (tpl: TemplateItem) => {
    const { project, version } = await createProjectWithInitialVersion({
      name: tpl.name,
      code: tpl.code,
      summary: tpl.shortDesc,
      promptUsed: `從範本「${tpl.name}」建立`,
      controlsGuide: tpl.controlsGuide,
      svgAssets: tpl.svgAssets,
      templateId: tpl.id,
    });
    const updated = await listProjects();
    setProjects(updated);
    setCurrentProject(project);
    setVersions([version]);
    setCurrentCode(version.code);
    setCurrentSvgAssets(version.svgAssets);
    setControlsGuide(version.controlsGuide);
    setLastSummary(version.summary);
    setPromptMode('iterate');
    void runSimulation(version.code, version.id, version.svgAssets);
    navigateToPlay();
    showToast(`已載入卡匣「${tpl.name}」！`);
  };

  const handleDeleteProject = async (projectId: string) => {
    await deleteProject(projectId);
    const remaining = await listProjects();
    setProjects(remaining);
    if (currentProject?.id === projectId && remaining.length > 0) {
      await selectProject(remaining[0].id);
    }
  };

  const handleRenameProject = async (newName: string) => {
    if (!currentProject) return;
    const updated = await renameProject(currentProject.id, newName);
    setCurrentProject(updated);
    setProjects(await listProjects());
  };

  // === 下載與專案備份功能 ===
  const downloadBinForCode = async (
    appName: string,
    code: string,
    svgAssets?: Record<string, string>
  ) => {
    const lint = lintPassportCode(code);
    if (!lint.ok) {
      showToast('程式碼還有小問題未修正，建議先修好再打包 .bin！');
      return;
    }
    setIsExportingBin(true);
    try {
      const { fileName, mergedBin } = await packageAppBin(appName, code, svgAssets);
      triggerBrowserDownload(mergedBin, fileName);
      showToast(`📦 已下載「${fileName}」（${(mergedBin.length / 1024 / 1024).toFixed(2)} MB）`);
    } catch (err) {
      showToast(`打包 .bin 失敗：${(err as Error).message}`);
    } finally {
      setIsExportingBin(false);
    }
  };

  const downloadPyForCode = async (
    appName: string,
    code: string,
    svgAssets?: Record<string, string>
  ) => {
    const { fileName, content } = await packageStandalonePyWithAssets(appName, code, svgAssets);
    triggerBrowserDownload(content, fileName, 'text/x-python');
    showToast(`📄 已下載單檔「${fileName}」（含自動編譯中文點陣字型與全彩貼圖）`);
  };

  const handleDownloadCurrentBin = () => {
    void downloadBinForCode(currentProject?.name || 'AI_Passport_作品', currentCode, currentSvgAssets);
  };

  const handleDownloadCurrentPy = () => {
    void downloadPyForCode(currentProject?.name || 'AI_Passport_作品', currentCode, currentSvgAssets);
  };

  const handleExportCurrentJson = () => {
    const bundle: ExportedProjectBundle = {
      format: 'ai-passport-project-v1',
      exportedAt: Date.now(),
      projectName: currentProject?.name || 'AI_Passport_作品',
      controlsGuide,
      summary: lastSummary,
      code: currentCode,
      svgAssets: currentSvgAssets,
    };
    const fileName = `${sanitizeFileName(bundle.projectName)}.passport.json`;
    triggerBrowserDownload(JSON.stringify(bundle, null, 2), fileName, 'application/json');
    showToast(`🗂️ 已備份專案「${fileName}」`);
  };

  const handleDownloadProjectBin = async (projectId: string) => {
    const proj = projects.find((p) => p.id === projectId);
    const ver = await getLatestVersionForProject(projectId);
    if (!proj || !ver) return;
    await downloadBinForCode(proj.name, ver.code, ver.svgAssets);
  };

  const handleDownloadProjectPy = async (projectId: string) => {
    const proj = projects.find((p) => p.id === projectId);
    const ver = await getLatestVersionForProject(projectId);
    if (!proj || !ver) return;
    await downloadPyForCode(proj.name, ver.code, ver.svgAssets);
  };

  const handleImportProjectJson = async (bundle: ExportedProjectBundle) => {
    const { project, version } = await createProjectWithInitialVersion({
      name: bundle.projectName,
      code: bundle.code,
      summary: bundle.summary,
      promptUsed: '從 .json 備份檔匯入',
      controlsGuide: bundle.controlsGuide,
      svgAssets: bundle.svgAssets,
    });
    setProjects(await listProjects());
    setCurrentProject(project);
    setVersions([version]);
    setCurrentCode(version.code);
    setCurrentSvgAssets(version.svgAssets);
    setControlsGuide(version.controlsGuide);
    setLastSummary(version.summary);
    void runSimulation(version.code, version.id, version.svgAssets);
    navigateToPlay();
    showToast(`📥 已成功匯入「${project.name}」`);
  };

  // 儲存 AI 產出的新版本並重啟模擬器
  const commitGeneratedResult = async (
    result: LlmGenerationResult,
    modeOverride: 'create' | 'iterate',
    promptLabel: string
  ) => {
    if (modeOverride === 'create' || !currentProject) {
      const created = await createProjectWithInitialVersion({
        name: result.appName,
        code: result.code,
        summary: result.kidSummary,
        promptUsed: promptLabel,
        controlsGuide: result.controlsGuide,
        svgAssets: result.svgAssets,
      });
      setProjects(await listProjects());
      setCurrentProject(created.project);
      setVersions([created.version]);
      setCurrentCode(created.version.code);
      setCurrentSvgAssets(created.version.svgAssets);
      setControlsGuide(created.version.controlsGuide);
      setLastSummary(created.version.summary);
      setPromptMode('iterate');
      void runSimulation(created.version.code, created.version.id, created.version.svgAssets);
    } else {
      const mergedAssets: Record<string, string> = { ...(currentSvgAssets || {}), ...(result.svgAssets || {}) };
      const finalAssets = Object.keys(mergedAssets).length > 0 ? mergedAssets : undefined;
      const added = await addVersionToProject({
        projectId: currentProject.id,
        code: result.code,
        summary: result.kidSummary,
        promptUsed: promptLabel,
        controlsGuide: result.controlsGuide,
        svgAssets: finalAssets,
      });
      setProjects(await listProjects());
      setCurrentProject(added.project);
      setVersions(await listVersions(added.project.id));
      setCurrentCode(added.version.code);
      setCurrentSvgAssets(added.version.svgAssets);
      setControlsGuide(added.version.controlsGuide);
      setLastSummary(added.version.summary);
      void runSimulation(added.version.code, added.version.id, added.version.svgAssets);
    }
  };

  // 送出 AI 生成／修改請求（支援快速單步模式 & 精品 3 步驟 Agent 模式）
  const runAiGeneration = async (params: {
    rawPromptText: string;
    modeOverride: 'create' | 'iterate';
    promptLabel: string;
    buttonHints?: { up?: string; down?: string; ok?: string };
    forceFast?: boolean;
    directFastPrompt?: string;
  }) => {
    if (!llmConfig.apiKey.trim()) {
      setSettingsOpen(true);
      showToast('請先到「設定」填入 API Key！');
      return;
    }

    if (!pwa.isOnline) {
      showToast('目前為離線狀態：可正常試玩與匯出 .bin，AI 生成需連線網路');
      return;
    }

    const quota = await canMakeAiCall(llmConfig.dailyLimit);
    if (!quota.allowed) {
      showToast(`今天已經用了 ${quota.used} 次 AI 魔法囉，明天再來玩吧！`);
      return;
    }

    const remaining = Math.max(0, quota.limit - quota.used);
    const useAgent = !params.forceFast && generationMode === 'agent';
    if (useAgent && remaining < 3) {
      showToast(`今天剩餘 ${remaining} 次額度，已自動改用「快速模式」`);
    }
    const effectiveAgent = useAgent && remaining >= 3;

    setIsGenerating(true);
    setAgentProgress(null);
    setGenerationStage('AI 魔法師正在構思程式...');

    try {
      let result: LlmGenerationResult;
      let verifiedOk = true;
      const selectedDrawings = scannedDrawings.filter((d) => d.selected);
      const activeBgm = customBgmTracks.find((t) => t.selected) ?? null;

      if (effectiveAgent) {
        result = await runClientAgentPipeline({
          config: llmConfig,
          mode: params.modeOverride,
          userIdea: params.rawPromptText,
          currentCode: params.modeOverride === 'iterate' ? currentCode : undefined,
          currentName: currentProject?.name || '我的作品',
          currentSvgAssets: params.modeOverride === 'iterate' ? currentSvgAssets : undefined,
          attachedDrawings: selectedDrawings,
          attachedBgm: activeBgm,
          stylePreset,
          buttonHints: params.buttonHints,
          onProgress: (ev) => {
            setAgentProgress(ev);
            setGenerationStage(ev.label);
          },
          onUsageIncrement: async () => {
            const c = await incrementDailyUsage();
            setDailyUsed(c);
            return c;
          },
        });
      } else {
        const supportsVision = providerSupportsVision(llmConfig.provider, llmConfig.model);
        const drawingOverrides = buildDrawingAssetOverrides(selectedDrawings, supportsVision);
        const recommended = await searchRecommendedAssets(
          `${currentProject?.name || ''} ${params.rawPromptText}`,
          30
        );
        const existingSvgKeys = currentSvgAssets ? Object.keys(currentSvgAssets) : undefined;
        const singlePrompt =
          params.directFastPrompt ||
          (params.modeOverride === 'create'
            ? buildCreatePrompt(params.rawPromptText, params.buttonHints, stylePreset, recommended, {
              attachedDrawings: selectedDrawings,
              supportsVision,
              attachedBgm: activeBgm,
            })
            : buildIteratePrompt({
              currentCode,
              currentName: currentProject?.name || '我的作品',
              changeRequest: params.rawPromptText,
              buttonHints: params.buttonHints,
              stylePreset,
              recommendedAssets: recommended,
              existingSvgKeys,
              attachedDrawings: selectedDrawings,
              supportsVision,
              attachedBgm: activeBgm,
            }));

        const initialRaw = await generatePassportCode(llmConfig, singlePrompt, {
          imagesBase64:
            !params.directFastPrompt && drawingOverrides.visionImagesBase64.length > 0
              ? drawingOverrides.visionImagesBase64
              : undefined,
        });
        const initialResult = applyDrawingAssetOverrides(initialRaw, drawingOverrides);
        setDailyUsed(await incrementDailyUsage());

        // 快速模式與一鍵修復同樣經過「靜態檢查 + 離屏模擬器試跑」雙重驗證與最多 2 次自動修復
        setGenerationStage('正在模擬器試跑驗證程式穩定性...');
        const outcome = await verifyAndAutoRepairCode({
          config: llmConfig,
          initialResult,
          retainedSvgAssets: params.modeOverride === 'iterate' ? currentSvgAssets : undefined,
          maxRetries: 2,
          onStage: (label) => setGenerationStage(label),
          onUsageIncrement: async () => {
            const c = await incrementDailyUsage();
            setDailyUsed(c);
            return c;
          },
        });
        result = applyDrawingAssetOverrides(outcome.result, drawingOverrides);
        verifiedOk = outcome.verified;
      }

      await commitGeneratedResult(result, params.modeOverride, params.promptLabel);
      setPromptText('');
      navigateToPlay();
      if (!verifiedOk) {
        showToast('⚠️ 已套用自動修復版本，若仍有狀況可再點「讓 AI 修好它」或用時光機還原');
      } else {
        showToast(
          effectiveAgent
            ? '🎨 精品 Agent 三步驟創作完成！已在掌機啟動！'
            : '🎉 驗證零錯誤！新版本已在掌機啟動！'
        );
      }
    } catch (err) {
      showToast((err as Error).message);
    } finally {
      setIsGenerating(false);
      setGenerationStage('');
      setAgentProgress(null);
    }
  };

  const handleSubmitPrompt = (
    buttonHints?: { up?: string; down?: string; ok?: string },
    overridePromptText?: string
  ) => {
    const finalIdea = (overridePromptText ?? promptText).trim();
    if (!finalIdea) return;
    void runAiGeneration({
      rawPromptText: finalIdea,
      modeOverride: promptMode,
      promptLabel: overridePromptText ? '進階結構化 Spec 設計書創作' : finalIdea,
      buttonHints,
    });
  };

  const handleFixBug = (tracebackText?: string) => {
    const tb = tracebackText || simError?.rawTraceback || '執行異常';
    const fixPrompt = buildFixBugPrompt({
      currentCode,
      currentName: currentProject?.name || '我的作品',
      errorTraceback: tb,
      existingSvgKeys: currentSvgAssets ? Object.keys(currentSvgAssets) : undefined,
    });
    void runAiGeneration({
      rawPromptText: '自動修復錯誤',
      modeOverride: 'iterate',
      promptLabel: '一鍵 AI 自動修復錯誤',
      forceFast: true,
      directFastPrompt: fixPrompt,
    });
  };

  const handleRestoreVersion = async (versionId: string) => {
    if (!currentProject) return;
    const updatedProj = await setProjectCurrentVersion(currentProject.id, versionId);
    const target = versions.find((v) => v.id === versionId);
    if (!target) return;
    setCurrentProject(updatedProj);
    setCurrentCode(target.code);
    setCurrentSvgAssets(target.svgAssets);
    setControlsGuide(target.controlsGuide);
    setLastSummary(target.summary);
    void runSimulation(target.code, undefined, target.svgAssets);
    navigateToPlay();
    showToast(`⏪ 已還原到 v${target.versionNumber}`);
  };

  const handleButton = React.useCallback((btn: SimButton, ev: SimButtonEvent) => {
    simRef.current?.sendButton(btn, ev);
  }, []);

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
                onToggleMute={() => {
                  const next = !muted;
                  setMuted(next);
                  simRef.current?.setMuted(next);
                }}
                onRestart={() => void runSimulation(currentCode, undefined, currentSvgAssets)}
                onButton={handleButton}
                onFixWithAi={() => handleFixBug()}
                onScreenshot={() => {
                  const url = simRef.current?.captureThumbnail();
                  if (url) {
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `${currentProject?.name || 'passport'}.png`;
                    a.click();
                    showToast('📸 已儲存目前掌機截圖！');
                  }
                }}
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
                onManualCodeChange={(code) => {
                  setCurrentCode(code);
                  void runSimulation(code, undefined, currentSvgAssets);
                }}
                lintResult={lintResult}
                lastSummary={lastSummary}
                versions={versions}
                currentVersionId={currentProject?.currentVersionId || ''}
                onRestoreVersion={handleRestoreVersion}
                scannedDrawings={scannedDrawings}
                onOpenMagicDrawing={() => setDrawingModalOpen(true)}
                onToggleDrawingSelected={(drawingId) =>
                  handleSaveScannedDrawings(
                    scannedDrawings.map((d) =>
                      d.id === drawingId ? { ...d, selected: !d.selected } : d
                    )
                  )
                }
                activeBgm={customBgmTracks.find((t) => t.selected) ?? null}
                onOpenMagicMusic={() => setMusicModalOpen(true)}
                onClearActiveBgm={() =>
                  handleSaveCustomBgmTracks(
                    customBgmTracks.map((t) => ({ ...t, selected: false }))
                  )
                }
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
        onDailyUsageChange={(nextCount) => setDailyUsed(nextCount)}
        onSaveConfig={async (next) => {
          await saveLlmConfig(next);
          setLlmConfig(next);
          showToast('✓ API Key 與家長設定已加密儲存在這台裝置！');
        }}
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
      />
    </div>
  );
}

export default App;
