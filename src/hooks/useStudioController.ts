// 工作室控制器：把原本寫在 App.tsx 的「真實狀態與流程」抽出來，新舊介面共用同一份行為。
// 涵蓋：作品與版本（db）、LLM 設定與每日額度、模擬器、AI 生成（快速／精品 Agent／修 Bug／iterate／Spec）、
// 範本、掃描畫作、作品媒體（背景音樂與錄音）、素材使用報告、匯出（.bin／.py／.json）、時光機、PWA 安裝。
// 介面相關的事情（導覽、提示文字的語言）都透過 options 交給呼叫端決定。
import React from 'react';
import { BUILTIN_TEMPLATES } from '../data/templates';
import { usePwaInstall } from './usePwaInstall';
import { bundleToClipPromptInfos, loadProjectMediaBundle, useProjectMedia } from './useProjectMedia';
import {
  isPipelineCancelled,
  QuotaExhaustedError,
  runClientAgentPipeline,
  runFastGeneration,
  runFixBugGeneration,
  type RunAgentPipelineParams,
} from '../services/agentPipeline';
import { buildAssetUsageReport } from '../services/assetPipeline';
import {
  packageAppBin,
  packageStandalonePyWithAssets,
  sanitizeFileName,
  triggerBrowserDownload,
} from '../services/binPackager';
import { compileBitmapsForApp } from '../services/bitmapCompiler';
import { lintPassportCode } from '../services/codeLinter';
import {
  canMakeAiCall,
  getDailyUsage,
  getTeacherQrStatus,
  incrementDailyUsage,
  loadLlmConfig,
  redeemTeacherQr,
  saveLlmConfig,
  type TeacherQrRedeemResult,
  type TeacherQrStatus,
} from '../services/cryptoStorage';
import {
  addVersionToProject,
  createProjectWithInitialVersion,
  deleteProject,
  getLatestVersionForProject,
  getProject,
  getRawSetting,
  listProjects,
  listVersions,
  loadCustomBgmTracks,
  loadScannedDrawings,
  renameProject,
  requestPersistentStorage,
  saveCustomBgmTracks,
  saveScannedDrawings,
  setDbEventListener,
  setProjectCurrentVersion,
  setRawSetting,
  updateVersionThumbnail,
} from '../services/db';
import { checkKidInput } from '../services/contentGuard';
import { LlmError, type LlmUsage } from '../services/llmClient';
import { auditMediaUsage, buildSimMediaPayload, type PlatformMediaBundle } from '../services/mediaInjector';
import { copyProjectMedia } from '../services/mediaStore';
import { compileGameSpecToPrompt } from '../services/specPromptBuilder';
import { PassportSimulatorClient } from '../services/simulatorClient';
import type {
  AgentProgressEvent,
  AppVersion,
  ArtStylePreset,
  AssetUsageReport,
  CastResultInfo,
  CastTarget,
  CustomBgmTrack,
  ExportedProjectBundle,
  GameSpecDraft,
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
} from '../types/app';

/** AI 產出內容使用的語言（注音模式由呼叫端換成 zh-Hant） */
export type OutputLocale = 'zh-Hant' | 'zh-Hans' | 'en' | 'ja';

/** 控制器發出的提示事件；由各介面翻成自己的語言與樣式 */
export type StudioNotice =
  | { kind: 'needApiKey' }
  | { kind: 'offline' }
  | { kind: 'quotaExhausted'; used: number }
  | { kind: 'autoFast'; remaining: number }
  | { kind: 'generated'; agent: boolean }
  | { kind: 'generatedUnverified' }
  | { kind: 'generationWarning'; message: string }
  | { kind: 'mediaWarning'; message: string }
  | { kind: 'generationError'; message: string; errorKind?: string }
  | { kind: 'contentBlocked'; message: string }
  | { kind: 'cancelled' }
  | { kind: 'templateLoaded'; name: string }
  | { kind: 'binLintBlocked' }
  | { kind: 'binDownloaded'; fileName: string; mb: string }
  | { kind: 'binFailed'; message: string }
  | { kind: 'pyDownloaded'; fileName: string; warnings: string[] }
  | { kind: 'pyFailed'; message: string }
  | { kind: 'jsonExported'; fileName: string }
  | { kind: 'jsonImported'; name: string }
  | { kind: 'restored'; versionNumber: number }
  | { kind: 'settingsSaved' }
  | { kind: 'musicApplied'; name: string }
  | { kind: 'musicOff' }
  | { kind: 'recordingSaved'; name: string; slot: number }
  | { kind: 'screenshotSaved' }
  | { kind: 'dbBlocked' }
  /** 要修改的作品不存在了（例如生成前被刪除） */
  | { kind: 'targetMissing' };

/** 舊介面（繁體中文）沿用的提示文字 */
export function describeNoticeZh(n: StudioNotice): string {
  switch (n.kind) {
    case 'needApiKey':
      return '請先到「設定」填入 API Key！';
    case 'offline':
      return '目前為離線狀態：可正常試玩與匯出 .bin，AI 生成需連線網路';
    case 'quotaExhausted':
      return `今天已經用了 ${n.used} 次 AI 魔法囉，明天再來玩吧！`;
    case 'autoFast':
      return `今天剩餘 ${n.remaining} 次額度，已自動改用「快速模式」`;
    case 'generated':
      return n.agent ? '🎨 精品 Agent 三步驟創作完成！已在掌機啟動！' : '🎉 驗證零錯誤！新版本已在掌機啟動！';
    case 'generatedUnverified':
      return '⚠️ 這個版本可能有小問題，可以按「讓 AI 幫我修好它」或用時光機還原';
    case 'generationWarning':
    case 'mediaWarning':
      return `🎙️ ${n.message}`;
    case 'generationError':
      return n.message;
    case 'contentBlocked':
      return n.message;
    case 'cancelled':
      return '已經取消這次的 AI 魔法';
    case 'templateLoaded':
      return `已載入卡匣「${n.name}」！`;
    case 'binLintBlocked':
      return '程式碼還有小問題未修正，建議先修好再打包 .bin！';
    case 'binDownloaded':
      return `📦 已下載「${n.fileName}」（${n.mb} MB）`;
    case 'binFailed':
      return `打包 .bin 失敗：${n.message}`;
    case 'pyDownloaded':
      return n.warnings.length > 0
        ? `📄 已下載「${n.fileName}」。${n.warnings.join('；')}`
        : `📄 已下載單檔「${n.fileName}」（含自動編譯中文點陣字型與全彩貼圖）`;
    case 'pyFailed':
      return `打包 .py 失敗：${n.message}`;
    case 'jsonExported':
      return `🗂️ 已備份專案「${n.fileName}」`;
    case 'jsonImported':
      return `📥 已成功匯入「${n.name}」`;
    case 'restored':
      return `⏪ 已還原到 v${n.versionNumber}`;
    case 'settingsSaved':
      return '✓ 設定已儲存在這台裝置！';
    case 'musicApplied':
      return `🎵 「${n.name}」已設為這個遊戲的背景音樂！`;
    case 'musicOff':
      return '🔇 這個遊戲已取消背景音樂';
    case 'recordingSaved':
      return `🎙️ 已加入錄音「${n.name}」（snd_${n.slot}）`;
    case 'screenshotSaved':
      return '📸 已儲存目前掌機截圖！';
    case 'dbBlocked':
      return '作品資料庫被另一個分頁占用了，請關閉其他 AI Passport 分頁後再試';
    case 'targetMissing':
      return '找不到要修改的作品，請重新選一個作品';
  }
}

export type GenerationOutcome = 'success' | 'unverified' | 'error' | 'cancelled';

export interface StudioGenerationState {
  isGenerating: boolean;
  progress: AgentProgressEvent | null;
  /** 舊介面顯示的中文階段文字 */
  stage: string;
  /** 本次生成實際使用的模式（agent／fast）；生成中才有值 */
  activeMode: GenerationMode | null;
  errorMessage: string | null;
  errorKind: string | null;
  /** 最近一次生成的結果；與 isGenerating=false 在同一次 render 設定 */
  outcome: GenerationOutcome | null;
  /** 最近一次 AI 結果未通過驗證時的錯誤摘要（給「讓 AI 幫我修好它」用） */
  unverifiedIssue: string | null;
  /** 未通過驗證的那個版本 id（換作品或還原到其他版本後就不再提示） */
  unverifiedVersionId: string | null;
  /** 這次（生成中／最近一次）施展魔法的明確目標 */
  target: CastTarget | null;
  /** edit／copy：發起時那個作品的名稱（生成畫面顯示「正在修改《名稱》」） */
  targetName: string | null;
  /** 最近一次成功（含 unverified）寫入的結果 */
  lastResult: CastResultInfo | null;
}

/** 許願草稿：新作品一份、修改則每個作品各一份（互不殘留） */
export interface WishDrafts {
  new: string;
  edit: Record<string, string>;
}

/** 施展魔法當下凍結的「底稿」：生成途中切換作品也不會改變 */
interface CastBase {
  /** edit／copy 的來源作品；new 為 null */
  project: Project | null;
  code?: string;
  svgAssets?: Record<string, string>;
  controlsGuide?: AppVersion['controlsGuide'];
  summary?: string;
  /** 平台媒體（音樂／錄音）：new 一律是空的 */
  media: PlatformMediaBundle;
}

const EMPTY_MEDIA: PlatformMediaBundle = { clips: [] };

export function sameTarget(a: CastTarget | null | undefined, b: CastTarget | null | undefined): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  return a.kind === 'new' || (a as { projectId: string }).projectId === (b as { projectId: string }).projectId;
}

export interface StudioControllerOptions {
  notify: (n: StudioNotice) => void;
  /** 流程結束後建議切換的畫面（舊介面用來切分頁；新介面自有導覽可忽略） */
  onNavigate?: (to: 'play' | 'create') => void;
  /** 建立新作品後（舊介面把 promptMode 切回 iterate） */
  onProjectCreated?: () => void;
  /** 需要家長設定（例如還沒填 API Key） */
  onRequestSettings?: () => void;
  /** 目前介面語言（決定 AI 產出的文字語言）；沒有就不傳給管線 */
  getOutputLocale?: () => OutputLocale | undefined;
}

export type StudioInitState = 'loading' | 'ready' | 'error';

/** 管線工程師的選用參數（尚未出現在型別上時也能向下相容地傳入） */
type PipelineCompatParams = RunAgentPipelineParams & {
  outputLocale?: OutputLocale;
  signal?: AbortSignal;
  canContinue?: () => Promise<boolean>;
  onUsage?: (u: LlmUsage) => void;
};
type ResultCompat = LlmGenerationResult & { verified?: boolean; warnings?: string[] };

const GENERATION_MODE_KEY = 'ui.generationMode';
const TOKEN_USAGE_KEY = 'usage.tokens';

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

const EMPTY_GENERATION: StudioGenerationState = {
  isGenerating: false,
  progress: null,
  stage: '',
  activeMode: null,
  errorMessage: null,
  errorKind: null,
  outcome: null,
  unverifiedIssue: null,
  unverifiedVersionId: null,
  target: null,
  targetName: null,
  lastResult: null,
};

export interface AiGenerationParams {
  rawPromptText: string;
  /** 明確目標（不再用 create／iterate 與目前作品推斷） */
  target: CastTarget;
  promptLabel: string;
  /** 成功後要清掉的草稿（舊介面的 promptText 或新介面的許願草稿） */
  clearDraft?: 'classic' | 'wish';
  buttonHints?: { up?: string; down?: string; ok?: string };
  forceFast?: boolean;
  /** 一鍵修 Bug：要修的錯誤訊息（有值就走 runFixBugGeneration） */
  fixTraceback?: string;
  /** 是否先經過兒童輸入內容檢查（孩子自己打的字才需要） */
  checkInput?: boolean;
}

export function useStudioController(options: StudioControllerOptions) {
  const optsRef = React.useRef(options);
  optsRef.current = options;
  const notify = React.useCallback((n: StudioNotice) => optsRef.current.notify(n), []);
  const navigate = React.useCallback((to: 'play' | 'create') => optsRef.current.onNavigate?.(to), []);

  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const simRef = React.useRef<PassportSimulatorClient | null>(null);
  const pwa = usePwaInstall();

  const [initState, setInitState] = React.useState<StudioInitState>('loading');
  const [initError, setInitError] = React.useState<string | null>(null);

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
  const [tokensToday, setTokensToday] = React.useState(0);

  const [simStatus, setSimStatus] = React.useState<SimStatus>('idle');
  const [simError, setSimError] = React.useState<SimErrorInfo | null>(null);
  const [muted, setMutedState] = React.useState(false);

  const [generationMode, setGenerationModeState] = React.useState<GenerationMode>('agent');
  const [stylePreset, setStylePreset] = React.useState<ArtStylePreset>('cream-pixel');
  // 舊介面（App.tsx）的單一草稿；新介面改用下方依目標分開的 wishDrafts
  const [promptText, setPromptText] = React.useState('');
  const [wishDrafts, setWishDrafts] = React.useState<WishDrafts>({ new: '', edit: {} });
  const getWishDraft = React.useCallback(
    (target: CastTarget) => (target.kind === 'new' ? wishDrafts.new : (wishDrafts.edit[target.projectId] ?? '')),
    [wishDrafts]
  );
  /** 更新某個目標的草稿（copy 與 edit 共用同一個作品的草稿） */
  const setWishDraft = React.useCallback((target: CastTarget, next: string | ((cur: string) => string)) => {
    setWishDrafts((d) => {
      const cur = target.kind === 'new' ? d.new : (d.edit[target.projectId] ?? '');
      const val = typeof next === 'function' ? next(cur) : next;
      if (target.kind === 'new') return { ...d, new: val };
      return { ...d, edit: { ...d.edit, [target.projectId]: val } };
    });
  }, []);
  const [generation, setGeneration] = React.useState<StudioGenerationState>(EMPTY_GENERATION);
  const [isExportingBin, setIsExportingBin] = React.useState(false);

  const [scannedDrawings, setScannedDrawings] = React.useState<ScannedDrawingAsset[]>([]);
  const [customBgmTracks, setCustomBgmTracks] = React.useState<CustomBgmTrack[]>([]);
  /** 生成當下管線回傳的素材報告（versionId → 報告）；沒有時用 buildAssetUsageReport 重算 */
  const [generatedUsage, setGeneratedUsage] = React.useState<Record<string, AssetUsageReport>>({});

  const handleSaveScannedDrawings = React.useCallback((next: ScannedDrawingAsset[]) => {
    setScannedDrawings(next);
    void saveScannedDrawings(next);
  }, []);

  const handleSaveCustomBgmTracks = React.useCallback((next: CustomBgmTrack[]) => {
    setCustomBgmTracks(next);
    void saveCustomBgmTracks(next);
  }, []);

  // ===== 模擬器 =====
  const simRunSeqRef = React.useRef(0);
  // 音訊：目前作品 id（給 runSimulation 讀取作品音樂／錄音；呼叫端剛切換作品時請直接傳入 projectId）
  const currentProjectIdRef = React.useRef<string | null>(null);

  const runSimulation = React.useCallback(
    async (code: string, versionIdToThumb?: string, svgAssets?: Record<string, string>, projectId?: string | null) => {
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
      // 平台決定性注入作品背景音樂與錄音（不依賴 LLM 是否記得寫 bgm_start）
      const mediaBundle = await loadProjectMediaBundle(projectId === undefined ? currentProjectIdRef.current : projectId);
      if (seq !== simRunSeqRef.current) return;
      const sim = simRef.current;
      if (!sim) return;
      // canvas 可能晚於模擬器建立才掛上（新介面的持久節點、出錯畫面重試後），每次啟動前重新綁定
      sim.attachCanvas(canvasRef.current);
      sim.run(code, compiledBitmaps, buildSimMediaPayload(code, mediaBundle));
      if (versionIdToThumb) {
        setTimeout(() => {
          if (seq !== simRunSeqRef.current) return;
          const thumb = simRef.current?.captureThumbnail();
          if (thumb) {
            void updateVersionThumbnail(versionIdToThumb, thumb).then(() => {
              setVersions((prev) => prev.map((v) => (v.id === versionIdToThumb ? { ...v, thumbnailDataUrl: thumb } : v)));
            });
          }
        }, 950);
      }
    },
    []
  );

  const applyVersion = React.useCallback((v: AppVersion) => {
    setCurrentCode(v.code);
    setCurrentSvgAssets(v.svgAssets);
    setControlsGuide(v.controlsGuide);
    setLastSummary(v.summary);
  }, []);

  // ===== 啟動：載入本機作品與設定（失敗時可重試） =====
  const bootstrap = React.useCallback(async () => {
    setInitState('loading');
    setInitError(null);
    try {
      const [cfg, usage, allProjects, savedDrawings, savedBgms, savedMode, savedTokens] = await Promise.all([
        loadLlmConfig(),
        getDailyUsage(),
        listProjects(),
        loadScannedDrawings(),
        loadCustomBgmTracks(),
        getRawSetting<unknown>(GENERATION_MODE_KEY).catch(() => undefined),
        getRawSetting<{ date: string; total: number }>(TOKEN_USAGE_KEY).catch(() => undefined),
      ]);
      setLlmConfig(cfg);
      setDailyUsed(usage.count);
      setScannedDrawings(savedDrawings);
      setCustomBgmTracks(savedBgms);
      if (savedMode === 'fast' || savedMode === 'agent') setGenerationModeState(savedMode);
      if (savedTokens && savedTokens.date === todayKey()) setTokensToday(savedTokens.total || 0);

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
        applyVersion(version);
        void runSimulation(version.code, version.id, version.svgAssets, project.id);
      } else {
        const active = allProjects[0];
        const vers = await listVersions(active.id);
        const curVer = vers.find((v) => v.id === active.currentVersionId) || vers[vers.length - 1];
        setProjects(allProjects);
        setCurrentProject(active);
        setVersions(vers);
        if (curVer) {
          applyVersion(curVer);
          void runSimulation(curVer.code, curVer.id, curVer.svgAssets, active.id);
        }
      }
      setInitState('ready');
      // 已有作品存在本機：請瀏覽器把儲存標記為持久，降低被自動清除的機會
      void requestPersistentStorage();
    } catch (err) {
      setInitError((err as Error)?.message || String(err));
      setInitState('error');
    }
  }, [applyVersion, runSimulation]);

  const bootedRef = React.useRef(false);
  React.useEffect(() => {
    const sim = new PassportSimulatorClient();
    simRef.current = sim;
    sim.attachCanvas(canvasRef.current);
    sim.onStatusChange = (st) => setSimStatus(st);
    sim.onError = (err) => setSimError(err);
    setDbEventListener((ev) => {
      if (ev === 'blocked') notify({ kind: 'dbBlocked' });
    });
    // StrictMode 會在開發時重跑一次 effect：啟動流程只跑一次，避免空資料庫時重複建立範本作品
    if (!bootedRef.current) {
      bootedRef.current = true;
      void bootstrap();
    }
    return () => {
      setDbEventListener(null);
      sim.stop();
      if (simRef.current === sim) simRef.current = null;
    };
  }, [bootstrap, notify]);

  // 音訊：作品音樂／錄音；變更後立即用目前程式重新啟動模擬器（既有作品不必重新生成）
  currentProjectIdRef.current = currentProject?.id ?? null;
  const currentCodeRef = React.useRef(currentCode);
  currentCodeRef.current = currentCode;
  const currentSvgRef = React.useRef(currentSvgAssets);
  currentSvgRef.current = currentSvgAssets;
  const projectMedia = useProjectMedia(currentProject?.id ?? null, () => {
    void runSimulation(currentCodeRef.current, undefined, currentSvgRef.current);
  });

  const lintResult = React.useMemo(() => lintPassportCode(currentCode), [currentCode]);
  const currentVersion = React.useMemo(
    () => versions.find((v) => v.id === currentProject?.currentVersionId) ?? versions[versions.length - 1] ?? null,
    [versions, currentProject?.currentVersionId]
  );
  // 素材使用報告：生成當下的報告優先，否則依目前程式與貼圖重算（手動改程式時也跟著更新）
  const assetUsage = React.useMemo<AssetUsageReport | null>(() => {
    const fromGen = currentVersion ? generatedUsage[currentVersion.id] : undefined;
    if (fromGen && currentVersion?.code === currentCode) return fromGen;
    try {
      return buildAssetUsageReport(currentCode, currentSvgAssets);
    } catch {
      return null;
    }
  }, [currentVersion, generatedUsage, currentCode, currentSvgAssets]);

  // ===== 作品 =====
  const selectProject = React.useCallback(
    async (projectId: string) => {
      const proj = projects.find((p) => p.id === projectId);
      if (!proj) return;
      const vers = await listVersions(projectId);
      const curVer = vers.find((v) => v.id === proj.currentVersionId) || vers[vers.length - 1];
      setCurrentProject(proj);
      setVersions(vers);
      if (curVer) {
        applyVersion(curVer);
        void runSimulation(curVer.code, curVer.id, curVer.svgAssets, proj.id);
      }
      navigate('play');
    },
    [projects, applyVersion, runSimulation, navigate]
  );

  const createFromTemplate = React.useCallback(
    async (tpl: TemplateItem) => {
      const { project, version } = await createProjectWithInitialVersion({
        name: tpl.name,
        code: tpl.code,
        summary: tpl.shortDesc,
        promptUsed: `從範本「${tpl.name}」建立`,
        controlsGuide: tpl.controlsGuide,
        svgAssets: tpl.svgAssets,
        templateId: tpl.id,
      });
      setProjects(await listProjects());
      setCurrentProject(project);
      setVersions([version]);
      applyVersion(version);
      optsRef.current.onProjectCreated?.();
      void runSimulation(version.code, version.id, version.svgAssets, project.id);
      navigate('play');
      notify({ kind: 'templateLoaded', name: tpl.name });
    },
    [applyVersion, runSimulation, navigate, notify]
  );

  const deleteProjectById = React.useCallback(
    async (projectId: string) => {
      await deleteProject(projectId);
      await projectMedia.removeAllFor(projectId).catch(() => undefined);
      setWishDrafts((d) => {
        if (!(projectId in d.edit)) return d;
        const edit = { ...d.edit };
        delete edit[projectId];
        return { ...d, edit };
      });
      const remaining = await listProjects();
      setProjects(remaining);
      if (currentProject?.id === projectId) {
        if (remaining.length > 0) {
          const proj = remaining[0];
          const vers = await listVersions(proj.id);
          const curVer = vers.find((v) => v.id === proj.currentVersionId) || vers[vers.length - 1];
          setCurrentProject(proj);
          setVersions(vers);
          if (curVer) {
            applyVersion(curVer);
            void runSimulation(curVer.code, curVer.id, curVer.svgAssets, proj.id);
          }
        } else {
          setCurrentProject(null);
          setVersions([]);
        }
      }
    },
    [currentProject?.id, projectMedia, applyVersion, runSimulation]
  );

  const renameCurrentProject = React.useCallback(
    async (newName: string) => {
      if (!currentProject) return;
      const updated = await renameProject(currentProject.id, newName);
      setCurrentProject(updated);
      setProjects(await listProjects());
    },
    [currentProject]
  );

  // ===== 匯出（每一個匯出點都帶作品媒體） =====
  const downloadBinForCode = React.useCallback(
    async (appName: string, code: string, svgAssets?: Record<string, string>, projectId?: string | null) => {
      const lint = lintPassportCode(code);
      if (!lint.ok) {
        notify({ kind: 'binLintBlocked' });
        return;
      }
      setIsExportingBin(true);
      try {
        const mediaBundle = await loadProjectMediaBundle(projectId ?? currentProjectIdRef.current);
        const { fileName, mergedBin } = await packageAppBin(appName, code, svgAssets, mediaBundle);
        triggerBrowserDownload(mergedBin, fileName);
        notify({ kind: 'binDownloaded', fileName, mb: (mergedBin.length / 1024 / 1024).toFixed(2) });
      } catch (err) {
        notify({ kind: 'binFailed', message: (err as Error).message });
      } finally {
        setIsExportingBin(false);
      }
    },
    [notify]
  );

  const downloadPyForCode = React.useCallback(
    async (appName: string, code: string, svgAssets?: Record<string, string>, projectId?: string | null) => {
      try {
        const mediaBundle = await loadProjectMediaBundle(projectId ?? currentProjectIdRef.current);
        const { fileName, content, warnings } = await packageStandalonePyWithAssets(appName, code, svgAssets, mediaBundle);
        triggerBrowserDownload(content, fileName, 'text/x-python');
        notify({ kind: 'pyDownloaded', fileName, warnings });
      } catch (err) {
        notify({ kind: 'pyFailed', message: (err as Error).message });
      }
    },
    [notify]
  );

  const appName = currentProject?.name || 'AI_Passport_作品';
  const downloadCurrentBin = React.useCallback(() => {
    void downloadBinForCode(appName, currentCode, currentSvgAssets, currentProject?.id);
  }, [downloadBinForCode, appName, currentCode, currentSvgAssets, currentProject?.id]);
  const downloadCurrentPy = React.useCallback(() => {
    void downloadPyForCode(appName, currentCode, currentSvgAssets, currentProject?.id);
  }, [downloadPyForCode, appName, currentCode, currentSvgAssets, currentProject?.id]);

  const exportCurrentJson = React.useCallback(() => {
    const bundle: ExportedProjectBundle = {
      format: 'ai-passport-project-v1',
      exportedAt: Date.now(),
      projectName: appName,
      controlsGuide,
      summary: lastSummary,
      code: currentCode,
      svgAssets: currentSvgAssets,
    };
    const fileName = `${sanitizeFileName(bundle.projectName)}.passport.json`;
    triggerBrowserDownload(JSON.stringify(bundle, null, 2), fileName, 'application/json');
    notify({ kind: 'jsonExported', fileName });
  }, [appName, controlsGuide, lastSummary, currentCode, currentSvgAssets, notify]);

  const downloadProjectBin = React.useCallback(
    async (projectId: string) => {
      const proj = projects.find((p) => p.id === projectId);
      const ver = await getLatestVersionForProject(projectId);
      if (!proj || !ver) return;
      await downloadBinForCode(proj.name, ver.code, ver.svgAssets, projectId);
    },
    [projects, downloadBinForCode]
  );

  const downloadProjectPy = React.useCallback(
    async (projectId: string) => {
      const proj = projects.find((p) => p.id === projectId);
      const ver = await getLatestVersionForProject(projectId);
      if (!proj || !ver) return;
      await downloadPyForCode(proj.name, ver.code, ver.svgAssets, projectId);
    },
    [projects, downloadPyForCode]
  );

  const importProjectJson = React.useCallback(
    async (bundle: ExportedProjectBundle) => {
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
      applyVersion(version);
      void runSimulation(version.code, version.id, version.svgAssets, project.id);
      navigate('play');
      notify({ kind: 'jsonImported', name: project.name });
    },
    [applyVersion, runSimulation, navigate, notify]
  );

  // ===== AI 生成 =====
  /**
   * 施展魔法當下凍結底稿。
   * - new：什麼都不帶（不帶既有作品的程式碼、圖片素材、名稱、按鍵說明、摘要、音樂與錄音）
   * - edit／copy 且正是畫面上的作品：用記憶體中正在顯示的程式（含時光機還原、舊介面手動修改）
   * - edit／copy 其他作品：從資料庫讀出該作品目前版本與媒體
   * 回傳 null = 找不到指定作品。
   */
  const resolveCastBase = async (target: CastTarget): Promise<CastBase | null> => {
    if (target.kind === 'new') return { project: null, media: EMPTY_MEDIA };
    const displayed = currentProject && currentProject.id === target.projectId ? currentProject : null;
    if (displayed) {
      const media =
        projectMedia.loadedProjectId === displayed.id ? projectMedia.bundle : await loadProjectMediaBundle(displayed.id);
      return {
        project: displayed,
        code: currentCode,
        svgAssets: currentSvgAssets,
        controlsGuide,
        summary: lastSummary,
        media,
      };
    }
    const proj = await getProject(target.projectId).catch(() => undefined);
    if (!proj) return null;
    const ver = await getLatestVersionForProject(proj.id).catch(() => null);
    if (!ver) return null;
    return {
      project: proj,
      code: ver.code,
      svgAssets: ver.svgAssets,
      controlsGuide: ver.controlsGuide,
      summary: ver.summary,
      media: await loadProjectMediaBundle(proj.id),
    };
  };

  /** 依明確目標寫入：new／copy 建立新作品；edit 一定是對「發起時指定的作品」新增版本 */
  const commitGeneratedResult = async (
    result: LlmGenerationResult,
    target: CastTarget,
    base: CastBase,
    promptLabel: string
  ): Promise<{ version: AppVersion; info: CastResultInfo }> => {
    if (target.kind === 'new' || target.kind === 'copy') {
      const src = target.kind === 'copy' ? base.project : null;
      const merged: Record<string, string> = { ...(src ? base.svgAssets || {} : {}), ...(result.svgAssets || {}) };
      // 複製版和原作品同名時加上「2」，避免在遊戲櫃裡分不出來
      const rawName = result.appName?.trim() || src?.name || '我的作品';
      const name = src && rawName === src.name ? `${rawName} 2` : rawName;
      const created = await createProjectWithInitialVersion({
        name,
        code: result.code,
        summary: result.kidSummary,
        promptUsed: promptLabel,
        controlsGuide: result.controlsGuide,
        svgAssets: Object.keys(merged).length > 0 ? merged : undefined,
      });
      // 複製一份再改：連同原作品的音樂與錄音一起複製（原作品不動）；做新的則什麼都不帶
      if (src) await copyProjectMedia(src.id, created.project.id).catch(() => undefined);
      setProjects(await listProjects());
      setCurrentProject(created.project);
      setVersions([created.version]);
      applyVersion(created.version);
      optsRef.current.onProjectCreated?.();
      void runSimulation(created.version.code, created.version.id, created.version.svgAssets, created.project.id);
      return {
        version: created.version,
        info: {
          kind: target.kind,
          projectId: created.project.id,
          projectName: created.project.name,
          versionNumber: created.version.versionNumber,
          sourceName: src?.name,
        },
      };
    }
    const mergedAssets: Record<string, string> = { ...(base.svgAssets || {}), ...(result.svgAssets || {}) };
    const finalAssets = Object.keys(mergedAssets).length > 0 ? mergedAssets : undefined;
    const added = await addVersionToProject({
      projectId: target.projectId,
      code: result.code,
      summary: result.kidSummary,
      promptUsed: promptLabel,
      controlsGuide: result.controlsGuide,
      svgAssets: finalAssets,
    });
    // 結果一律寫回發起時指定的作品；畫面也切回那個作品，讓孩子看到剛改好的版本
    setProjects(await listProjects());
    setCurrentProject(added.project);
    setVersions(await listVersions(added.project.id));
    applyVersion(added.version);
    void runSimulation(added.version.code, added.version.id, added.version.svgAssets, added.project.id);
    return {
      version: added.version,
      info: {
        kind: 'edit',
        projectId: added.project.id,
        projectName: added.project.name,
        versionNumber: added.version.versionNumber,
      },
    };
  };

  const abortRef = React.useRef<AbortController | null>(null);
  const genSeqRef = React.useRef(0);

  const addTokens = React.useCallback((u: LlmUsage | undefined | null) => {
    const n = u?.totalTokens ?? (u?.promptTokens ?? 0) + (u?.outputTokens ?? 0) + (u?.reasoningTokens ?? 0);
    if (!n) return;
    setTokensToday((prev) => {
      const next = prev + n;
      void setRawSetting(TOKEN_USAGE_KEY, { date: todayKey(), total: next }).catch(() => undefined);
      return next;
    });
  }, []);

  const cancelGeneration = React.useCallback(() => {
    if (!abortRef.current) return;
    abortRef.current.abort();
    abortRef.current = null;
    // 就算底層還沒支援 signal，也讓畫面立即結束並丟棄稍後回來的結果
    genSeqRef.current++;
    setGeneration({ ...EMPTY_GENERATION, outcome: 'cancelled' });
  }, []);

  // 送出 AI 生成／修改請求（支援快速單步模式 & 精品 3 步驟 Agent 模式）
  const runAiGeneration = async (params: AiGenerationParams) => {
    if (abortRef.current) return; // 已在生成中
    if (!llmConfig.apiKey.trim()) {
      optsRef.current.onRequestSettings?.();
      notify({ kind: 'needApiKey' });
      return;
    }
    if (!pwa.isOnline) {
      notify({ kind: 'offline' });
      return;
    }
    const outputLocale = optsRef.current.getOutputLocale?.();
    if (params.checkInput) {
      // 兒童內容護欄（contentGuard）：不通過就用孩子的話提示，不呼叫 AI
      const verdict = checkKidInput(params.rawPromptText, outputLocale ?? 'zh-Hant');
      if (!verdict.ok) {
        notify({ kind: 'contentBlocked', message: verdict.kidMessage || '' });
        return;
      }
    }

    const target = params.target;
    // 底稿在任何 await 之前就從這次 render 的值決定（之後切換作品也不影響）
    const base = await resolveCastBase(target);
    if (!base) {
      notify({ kind: 'targetMissing' });
      return;
    }
    const isNew = target.kind === 'new';

    const quota = await canMakeAiCall(llmConfig.dailyLimit);
    if (!quota.allowed) {
      // 畫面上的剩餘次數可能過時（例如另一個分頁用掉了）：同步一次
      setDailyUsed(quota.used);
      notify({ kind: 'quotaExhausted', used: quota.used });
      return;
    }

    const remaining = Math.max(0, quota.limit - quota.used);
    const useAgent = !params.forceFast && generationMode === 'agent';
    if (useAgent && remaining < 3) notify({ kind: 'autoFast', remaining });
    const effectiveAgent = useAgent && remaining >= 3;

    const controller = new AbortController();
    abortRef.current = controller;
    const signal = controller.signal;
    const seq = ++genSeqRef.current;
    const alive = () => seq === genSeqRef.current;

    setGeneration({
      ...EMPTY_GENERATION,
      isGenerating: true,
      stage: 'AI 魔法師正在構思程式...',
      activeMode: effectiveAgent ? 'agent' : 'fast',
      target,
      targetName: base.project?.name ?? null,
    });

    const onUsageIncrement = async () => {
      const c = await incrementDailyUsage();
      setDailyUsed(c);
      return c;
    };
    const canContinue = async () => (await canMakeAiCall(llmConfig.dailyLimit)).allowed;

    try {
      let result: ResultCompat;
      let verifiedOk = true;
      let issue: string | null = null;
      const selectedDrawings = scannedDrawings.filter((d) => d.selected);
      // 音訊：用凍結的底稿媒體（new 為空）；錄音清單提供給 LLM，離屏驗證也注入同一份媒體
      const media = base.media;
      const activeBgm = media.bgm?.kind === 'track' ? media.bgm.track : null;
      const attachedClips = bundleToClipPromptInfos(media);
      const mediaForCode = (code: string) => buildSimMediaPayload(code, media);
      const mode: 'create' | 'iterate' = isNew ? 'create' : 'iterate';
      const baseName = isNew ? undefined : base.project?.name;

      if (effectiveAgent) {
        const pipelineParams: PipelineCompatParams = {
          config: llmConfig,
          mode,
          userIdea: params.rawPromptText,
          currentCode: isNew ? undefined : base.code,
          currentName: baseName || '我的作品',
          currentSvgAssets: isNew ? undefined : base.svgAssets,
          attachedDrawings: selectedDrawings,
          attachedBgm: activeBgm,
          attachedClips,
          mediaForCode,
          stylePreset,
          buttonHints: params.buttonHints,
          outputLocale,
          signal,
          canContinue,
          onUsage: addTokens,
          onProgress: (ev) => {
            if (!alive()) return;
            setGeneration((g) => ({ ...g, progress: ev, stage: ev.label }));
          },
          onUsageIncrement,
        };
        result = await runClientAgentPipeline(pipelineParams);
        if (result.verified === false) {
          verifiedOk = false;
          issue = result.warnings?.[0] ?? null;
        }
      } else {
        // 快速模式與一鍵修 Bug：改用管線工程師提供的 runFastGeneration／runFixBugGeneration
        // （1 次呼叫＋離屏試跑驗證＋自動修復；修復呼叫同樣帶 signal、額度檢查與 token 回報）
        setGeneration((g) => ({ ...g, progress: { step: 2, totalSteps: 3, label: g.stage } }));
        const onStage = (label: string) => {
          if (!alive()) return;
          setGeneration((g) => ({ ...g, stage: label, progress: { step: 3, totalSteps: 3, label } }));
        };
        const common = {
          config: llmConfig,
          currentName: baseName || '我的作品',
          currentControlsGuide: isNew ? undefined : base.controlsGuide,
          currentSummary: isNew ? undefined : base.summary,
          mediaForCode,
          outputLocale,
          signal,
          canContinue,
          onUsageIncrement,
          onUsage: addTokens,
          onStage,
        };
        result =
          params.fixTraceback !== undefined
            ? await runFixBugGeneration({
                ...common,
                currentCode: base.code ?? '',
                currentSvgAssets: base.svgAssets,
                errorTraceback: params.fixTraceback,
              })
            : await runFastGeneration({
                ...common,
                mode,
                userIdea: params.rawPromptText,
                currentCode: isNew ? undefined : base.code,
                currentSvgAssets: isNew ? undefined : base.svgAssets,
                attachedDrawings: selectedDrawings,
                attachedBgm: activeBgm,
                attachedClips,
                stylePreset,
                buttonHints: params.buttonHints,
              });
        if (result.verified === false) {
          verifiedOk = false;
          issue = result.warnings?.[0] ?? null;
        }
      }
      if (!alive()) return;

      const { version, info } = await commitGeneratedResult(result, target, base, params.promptLabel);
      if (result.assetUsage) {
        const usage = result.assetUsage;
        setGeneratedUsage((m) => ({ ...m, [version.id]: usage }));
      }
      if (params.clearDraft === 'classic') setPromptText('');
      if (params.clearDraft === 'wish') setWishDraft(target, '');
      navigate('play');
      // 音訊：生成後檢查錄音是否被程式用到（得分／結束靠 sfx 對應，自訂錄音需 LLM 呼叫 play_clip）
      const mediaWarnings = auditMediaUsage(result.code, media).warnings;
      if (mediaWarnings.length > 0) {
        setTimeout(() => notify({ kind: 'mediaWarning', message: mediaWarnings[0] }), 3800);
      }
      if (result.warnings && result.warnings.length > 0 && verifiedOk) {
        const w = result.warnings[0];
        setTimeout(() => notify({ kind: 'generationWarning', message: w }), 1800);
      }
      setGeneration({
        ...EMPTY_GENERATION,
        outcome: verifiedOk ? 'success' : 'unverified',
        unverifiedIssue: verifiedOk ? null : issue || '離屏試玩檢查沒有通過',
        unverifiedVersionId: verifiedOk ? null : version.id,
        target,
        targetName: base.project?.name ?? null,
        lastResult: info,
      });
      notify(verifiedOk ? { kind: 'generated', agent: effectiveAgent } : { kind: 'generatedUnverified' });
    } catch (err) {
      if (!alive()) return;
      if (signal.aborted || isPipelineCancelled(err)) {
        setGeneration({ ...EMPTY_GENERATION, outcome: 'cancelled', target, targetName: base.project?.name ?? null });
        return;
      }
      const message = (err as Error)?.message || String(err);
      const errorKind = err instanceof LlmError || err instanceof QuotaExhaustedError ? err.kind : null;
      setGeneration({
        ...EMPTY_GENERATION,
        outcome: 'error',
        errorMessage: message,
        errorKind,
        target,
        targetName: base.project?.name ?? null,
      });
      notify({ kind: 'generationError', message, errorKind: errorKind ?? undefined });
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  };
  const runAiGenerationRef = React.useRef(runAiGeneration);
  runAiGenerationRef.current = runAiGeneration;

  /**
   * 新介面：對「明確目標」施展魔法（文字預設取該目標自己的草稿）。
   * new 絕不帶既有作品的任何東西；edit 一定新增版本到 target.projectId；copy 以該作品為底另存新作品。
   */
  const castWish = React.useCallback(
    (target: CastTarget, opts?: { text?: string; buttonHints?: { up?: string; down?: string; ok?: string } }) => {
      const finalIdea = (opts?.text ?? getWishDraft(target)).trim();
      if (!finalIdea) return;
      void runAiGenerationRef.current({
        rawPromptText: finalIdea,
        target,
        promptLabel: finalIdea,
        buttonHints: opts?.buttonHints,
        checkInput: true,
        clearDraft: opts?.text === undefined ? 'wish' : undefined,
      });
    },
    [getWishDraft]
  );

  /**
   * 舊介面（App.tsx）的許願：舊介面畫面上有明確的「改這個作品／做新遊戲」切換，
   * 這裡把它換成明確目標（iterate = 修改畫面上正在顯示的作品；舊介面沒有作品時才會是新作品）。
   */
  const submitPrompt = React.useCallback(
    (mode: 'create' | 'iterate', buttonHints?: { up?: string; down?: string; ok?: string }, overridePromptText?: string) => {
      const finalIdea = (overridePromptText ?? promptText).trim();
      if (!finalIdea) return;
      const target: CastTarget =
        mode === 'iterate' && currentProject ? { kind: 'edit', projectId: currentProject.id } : { kind: 'new' };
      void runAiGenerationRef.current({
        rawPromptText: finalIdea,
        target,
        promptLabel: overridePromptText ? '進階結構化 Spec 設計書創作' : finalIdea,
        buttonHints,
        checkInput: true,
        clearDraft: 'classic',
      });
    },
    [promptText, currentProject]
  );

  /** 設計師模式：把 6 張設計卡組成 Spec 提示詞（一律做新遊戲） */
  const submitSpec = React.useCallback((spec: GameSpecDraft) => {
    const compiled = compileGameSpecToPrompt(spec);
    const rawText = [spec.characters, spec.genre, spec.controlsUp, spec.controlsOk, spec.controlsDown, spec.rules, spec.world, spec.specialFx]
      .filter((s) => s.trim())
      .join('\n');
    if (!rawText) return;
    void runAiGenerationRef.current({
      rawPromptText: compiled.promptText,
      target: { kind: 'new' },
      promptLabel: '進階結構化 Spec 設計書創作',
      buttonHints: compiled.buttonHints,
      checkInput: true,
    });
  }, []);

  /** 一鍵修 Bug：修的一定是「按下時畫面上的那個作品」 */
  const fixBug = React.useCallback(
    (tracebackText?: string) => {
      if (!currentProject) {
        notify({ kind: 'targetMissing' });
        return;
      }
      const tb = tracebackText || simError?.rawTraceback || generation.unverifiedIssue || '執行異常';
      void runAiGenerationRef.current({
        rawPromptText: '自動修復錯誤',
        target: { kind: 'edit', projectId: currentProject.id },
        promptLabel: '一鍵 AI 自動修復錯誤',
        forceFast: true,
        fixTraceback: tb,
      });
    },
    [simError, generation.unverifiedIssue, currentProject, notify]
  );

  // ===== 老師的補充次數 QR（學生端免解鎖；只有用班級密碼簽章的 QR 才有效） =====
  const checkTeacherQr = React.useCallback((): Promise<TeacherQrStatus> => getTeacherQrStatus(), []);
  const redeemTeacherQrCode = React.useCallback(async (raw: string): Promise<TeacherQrRedeemResult> => {
    const res = await redeemTeacherQr(raw);
    if (res.ok) {
      // 用量與設定即時反映到介面（剩餘次數膠囊、施展魔法按鈕）
      setDailyUsed(res.used);
      setLlmConfig(res.config);
    }
    return res;
  }, []);

  const clearGenerationOutcome = React.useCallback(() => {
    setGeneration((g) => (g.isGenerating ? g : { ...g, outcome: null, errorMessage: null, errorKind: null }));
  }, []);

  // ===== 時光機 =====
  const restoreVersion = React.useCallback(
    async (versionId: string) => {
      if (!currentProject) return;
      const updatedProj = await setProjectCurrentVersion(currentProject.id, versionId);
      const target = versions.find((v) => v.id === versionId);
      if (!target) return;
      setCurrentProject(updatedProj);
      // 作品清單也要更新（否則從遊戲櫃再選同一個作品會讀到舊的 currentVersionId）
      setProjects(await listProjects());
      applyVersion(target);
      void runSimulation(target.code, undefined, target.svgAssets, currentProject.id);
      navigate('play');
      notify({ kind: 'restored', versionNumber: target.versionNumber });
    },
    [currentProject, versions, applyVersion, runSimulation, navigate, notify]
  );

  // ===== 模擬器操作 =====
  const sendButton = React.useCallback((btn: SimButton, ev: SimButtonEvent) => {
    simRef.current?.sendButton(btn, ev);
  }, []);

  const setMuted = React.useCallback((next: boolean) => {
    setMutedState(next);
    simRef.current?.setMuted(next);
    if (!next) simRef.current?.unlockAudio();
  }, []);

  const restartSimulation = React.useCallback(() => {
    simRef.current?.unlockAudio();
    void runSimulation(currentCodeRef.current, undefined, currentSvgRef.current);
  }, [runSimulation]);

  const setManualCode = React.useCallback(
    (code: string) => {
      setCurrentCode(code);
      void runSimulation(code, undefined, currentSvgRef.current);
    },
    [runSimulation]
  );

  const captureScreenshot = React.useCallback(() => {
    const url = simRef.current?.captureThumbnail();
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = `${currentProject?.name || 'passport'}.png`;
    a.click();
    notify({ kind: 'screenshotSaved' });
  }, [currentProject?.name, notify]);

  // ===== 設定與素材 =====
  const saveConfig = React.useCallback(
    async (next: LlmConfig) => {
      await saveLlmConfig(next);
      setLlmConfig(next);
      notify({ kind: 'settingsSaved' });
    },
    [notify]
  );

  const setGenerationMode = React.useCallback((mode: GenerationMode) => {
    setGenerationModeState(mode);
    void setRawSetting(GENERATION_MODE_KEY, mode).catch(() => undefined);
  }, []);

  const toggleDrawingSelected = React.useCallback(
    (drawingId: string) => {
      handleSaveScannedDrawings(scannedDrawings.map((d) => (d.id === drawingId ? { ...d, selected: !d.selected } : d)));
    },
    [scannedDrawings, handleSaveScannedDrawings]
  );

  const applyBgmTrack = React.useCallback(
    (track: CustomBgmTrack | null) => {
      void projectMedia.setBgmTrack(track);
      notify(track ? { kind: 'musicApplied', name: track.name } : { kind: 'musicOff' });
    },
    [projectMedia, notify]
  );

  /** 音樂工坊存檔：新曲加入音樂庫、舊曲覆蓋 */
  const saveMusicTrack = React.useCallback(
    (track: CustomBgmTrack, isNew: boolean) => {
      handleSaveCustomBgmTracks(
        isNew ? [...customBgmTracks, track] : customBgmTracks.map((x) => (x.id === track.id ? track : x))
      );
    },
    [customBgmTracks, handleSaveCustomBgmTracks]
  );

  return {
    canvasRef,
    simRef,
    pwa,
    initState,
    initError,
    retryInit: bootstrap,

    projects,
    currentProject,
    currentVersion,
    versions,
    currentCode,
    currentSvgAssets,
    controlsGuide,
    lastSummary,
    lintResult,
    assetUsage,

    llmConfig,
    dailyUsed,
    setDailyUsed,
    tokensToday,
    saveConfig,

    simStatus,
    simError,
    muted,
    setMuted,
    sendButton,
    restartSimulation,
    runSimulation,
    setManualCode,
    captureScreenshot,

    generationMode,
    setGenerationMode,
    stylePreset,
    setStylePreset,
    promptText,
    setPromptText,
    generation,
    wishDrafts,
    getWishDraft,
    setWishDraft,
    castWish,
    submitPrompt,
    submitSpec,
    checkTeacherQr,
    redeemTeacherQr: redeemTeacherQrCode,
    fixBug,
    cancelGeneration,
    clearGenerationOutcome,

    scannedDrawings,
    saveScannedDrawings: handleSaveScannedDrawings,
    toggleDrawingSelected,
    customBgmTracks,
    saveCustomBgmTracks: handleSaveCustomBgmTracks,
    saveMusicTrack,
    applyBgmTrack,
    projectMedia,

    selectProject,
    createFromTemplate,
    deleteProject: deleteProjectById,
    renameCurrentProject,
    restoreVersion,

    isExportingBin,
    downloadCurrentBin,
    downloadCurrentPy,
    exportCurrentJson,
    downloadProjectBin,
    downloadProjectPy,
    importProjectJson,
  };
}

export type StudioController = ReturnType<typeof useStudioController>;
