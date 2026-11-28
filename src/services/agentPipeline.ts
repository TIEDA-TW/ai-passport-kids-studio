import type {
  AgentProgressEvent,
  ArtStylePreset,
  CustomBgmTrack,
  LlmConfig,
  LlmGenerationResult,
  ScannedDrawingAsset,
} from '../types/app';
import { searchRecommendedAssets } from './assetCatalog';
import { compileBitmapsForApp } from './bitmapCompiler';
import { lintPassportCode } from './codeLinter';
import { callLlmRawText, extractJsonText, generatePassportCode, providerSupportsVision } from './llmClient';
import {
  buildAgentCodeFromPlanPrompt,
  buildAgentCriticPolishPrompt,
  buildAgentPlanPrompt,
  buildFixBugPrompt,
} from './promptTemplates';
import { PassportSimulatorClient } from './simulatorClient';

// 100% 零伺服器、純瀏覽器端 3 階段 Mini AI Agent 創作管線
// 階段 1：素材檢索＋美術與架構企劃 → 階段 2：全彩貼圖／動態場景實作 → 階段 3：離屏模擬試玩截圖 + 視覺精修

export interface HeadlessSimReport {
  titlePngBase64?: string;
  playPngBase64?: string;
  runtimeError?: string;
  canvasStats: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function analyzeCanvasStats(canvas: HTMLCanvasElement): string {
  const ctx = canvas.getContext('2d');
  if (!ctx) return '無 Canvas 2D 環境';
  const data = ctx.getImageData(0, 0, 240, 320).data;
  const uniqueColors = new Set<string>();
  const bgR = data[0];
  const bgG = data[1];
  const bgB = data[2];
  let nonBg = 0;
  let totalSampled = 0;

  for (let i = 0; i < data.length; i += 16) {
    totalSampled++;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    uniqueColors.add(`${r >> 4},${g >> 4},${b >> 4}`);
    if (Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB) > 24) {
      nonBg++;
    }
  }
  const pct = totalSampled > 0 ? Math.round((nonBg / totalSampled) * 100) : 0;
  return `畫面內容覆蓋率約 ${pct}%、約含 ${uniqueColors.size} 種階層色調`;
}

// 在離屏 Canvas 啟動真實 MicroPython 模擬器，先行編譯貼圖並抓取封面與操作後畫面供自審
export async function captureHeadlessSimScreenshots(
  code: string,
  customSvgAssets?: Record<string, string>
): Promise<HeadlessSimReport> {
  if (typeof document === 'undefined' || typeof Worker === 'undefined') {
    return { canvasStats: '非瀏覽器環境（跳過離屏渲染檢查）' };
  }

  const canvas = document.createElement('canvas');
  canvas.width = 240;
  canvas.height = 320;
  const sim = new PassportSimulatorClient();
  sim.setMuted(true);
  sim.attachCanvas(canvas);

  let capturedErr: string | undefined;
  sim.onError = (err) => {
    capturedErr = err.rawTraceback || err.friendlyMessage;
  };

  try {
    const compiledBitmaps = await compileBitmapsForApp(code, customSvgAssets);
    sim.run(code, compiledBitmaps);
    await sleep(900);
    const titleUrl = sim.captureThumbnail();
    const titleStats = analyzeCanvasStats(canvas);
    if (capturedErr) {
      return {
        titlePngBase64: titleUrl?.replace(/^data:image\/png;base64,/, ''),
        runtimeError: capturedErr,
        canvasStats: `啟動時錯誤；${titleStats}`,
      };
    }

    // 依序模擬 OK -> UP -> DOWN -> OK 互動，涵蓋按鍵回呼與遊玩幀的執行期檢查
    sim.sendButton('OK', 'press');
    await sleep(350);
    if (!capturedErr) {
      sim.sendButton('UP', 'press');
      await sleep(300);
    }
    if (!capturedErr) {
      sim.sendButton('DOWN', 'press');
      await sleep(300);
    }
    if (!capturedErr) {
      sim.sendButton('OK', 'press');
      await sleep(300);
    }
    const playUrl = sim.captureThumbnail();
    const playStats = analyzeCanvasStats(canvas);

    return {
      titlePngBase64: titleUrl?.replace(/^data:image\/png;base64,/, ''),
      playPngBase64: playUrl?.replace(/^data:image\/png;base64,/, ''),
      runtimeError: capturedErr,
      canvasStats: `封面(${titleStats})；按 OK/UP/DOWN 後(${playStats})`,
    };
  } catch (err) {
    return {
      runtimeError: (err as Error).message,
      canvasStats: '離屏試跑發生例外',
    };
  } finally {
    sim.stop();
  }
}

function mergeRetainedSvgAssets(
  polished: LlmGenerationResult,
  prevAssets?: Record<string, string>
): LlmGenerationResult {
  if (!prevAssets) return polished;
  const merged: Record<string, string> = { ...(polished.svgAssets || {}) };
  for (const [k, v] of Object.entries(prevAssets)) {
    if (!merged[k] && polished.code.includes(k)) {
      merged[k] = v;
    }
  }
  return {
    ...polished,
    svgAssets: Object.keys(merged).length > 0 ? merged : undefined,
  };
}

export interface DrawingAssetOverrides {
  lockedTraceSvgMap: Record<string, string>;
  fallbackSvgMap: Record<string, string>;
  visionImagesBase64: string[];
}

// 依據模型是否支援多模態視覺，整理「真跡強制鎖定」、「AI 臨摹保底」與待送原畫 Base64 清單
export function buildDrawingAssetOverrides(
  drawings?: ScannedDrawingAsset[],
  supportsVision = false
): DrawingAssetOverrides {
  const lockedTraceSvgMap: Record<string, string> = {};
  const fallbackSvgMap: Record<string, string> = {};
  const visionImagesBase64: string[] = [];

  if (!drawings || drawings.length === 0) {
    return { lockedTraceSvgMap, fallbackSvgMap, visionImagesBase64 };
  }

  for (const item of drawings) {
    const canImitate = item.useMode === 'ai-imitate' && supportsVision && Boolean(item.previewDataUrl);
    if (canImitate) {
      fallbackSvgMap[item.assetKey] = item.pixelSvg;
      if (visionImagesBase64.length < 4) {
        visionImagesBase64.push(item.previewDataUrl.replace(/^data:image\/\w+;base64,/, ''));
      }
    } else {
      lockedTraceSvgMap[item.assetKey] = item.pixelSvg;
    }
  }

  return { lockedTraceSvgMap, fallbackSvgMap, visionImagesBase64 };
}

// 合併手繪角色貼圖：保留 AI 臨摹重繪版（若無則補上真跡保底），並強制鎖定 100% 真跡直匯不被覆寫
export function applyDrawingAssetOverrides(
  res: LlmGenerationResult,
  overrides?: DrawingAssetOverrides
): LlmGenerationResult {
  if (!overrides) return res;
  const hasLocked = Object.keys(overrides.lockedTraceSvgMap).length > 0;
  const hasFallback = Object.keys(overrides.fallbackSvgMap).length > 0;
  if (!hasLocked && !hasFallback) return res;

  const merged: Record<string, string> = {
    ...overrides.fallbackSvgMap,
    ...(res.svgAssets || {}),
    ...overrides.lockedTraceSvgMap,
  };
  return {
    ...res,
    svgAssets: Object.keys(merged).length > 0 ? merged : undefined,
  };
}

export interface VerifyAndRepairParams {
  config: LlmConfig;
  initialResult: LlmGenerationResult;
  retainedSvgAssets?: Record<string, string>;
  maxRetries?: number;
  onStage?: (label: string) => void;
  onUsageIncrement?: () => Promise<number>;
  simRunner?: (code: string, svgAssets?: Record<string, string>) => Promise<HeadlessSimReport>;
}

export interface VerifyAndRepairOutcome {
  result: LlmGenerationResult;
  verified: boolean;
  lastReport?: HeadlessSimReport;
}

// 離屏模擬器執行期驗證與自動定位錯行修復閘門（最多重試 maxRetries 次）
export async function verifyAndAutoRepairCode(
  params: VerifyAndRepairParams
): Promise<VerifyAndRepairOutcome> {
  const simRunner = params.simRunner || captureHeadlessSimScreenshots;
  const maxRetries = params.maxRetries ?? 2;
  let cur = mergeRetainedSvgAssets(params.initialResult, params.retainedSvgAssets);
  let lastReport: HeadlessSimReport | undefined;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const lint = lintPassportCode(cur.code);
    if (!lint.ok) {
      if (attempt >= maxRetries) {
        return {
          result: cur,
          verified: false,
          lastReport: { runtimeError: '靜態檢查未通過', canvasStats: '未啟動模擬器' },
        };
      }
      params.onStage?.(`自動修正相容性與變數作用域（第 ${attempt + 1} 次）...`);
      const fixPrompt = buildFixBugPrompt({
        currentCode: cur.code,
        currentName: cur.appName,
        errorTraceback: '靜態相容性檢查未通過',
        lintErrors: lint.issues.map((i) => `第 ${i.line} 行：${i.message}`),
        existingSvgKeys: cur.svgAssets ? Object.keys(cur.svgAssets) : undefined,
      });
      const fixed = await generatePassportCode(params.config, fixPrompt, { temperature: 0.2 });
      cur = mergeRetainedSvgAssets(fixed, cur.svgAssets);
      await params.onUsageIncrement?.();
      continue;
    }

    lastReport = await simRunner(cur.code, cur.svgAssets);
    if (!lastReport.runtimeError) {
      return { result: cur, verified: true, lastReport };
    }

    if (attempt >= maxRetries) {
      return { result: cur, verified: false, lastReport };
    }

    params.onStage?.(`偵測到執行期小問題，自動定位錯行修復中（第 ${attempt + 1} 次）...`);
    const fixPrompt = buildFixBugPrompt({
      currentCode: cur.code,
      currentName: cur.appName,
      errorTraceback: lastReport.runtimeError,
      existingSvgKeys: cur.svgAssets ? Object.keys(cur.svgAssets) : undefined,
    });
    const fixed = await generatePassportCode(params.config, fixPrompt, { temperature: 0.2 });
    cur = mergeRetainedSvgAssets(fixed, cur.svgAssets);
    await params.onUsageIncrement?.();
  }

  return { result: cur, verified: false, lastReport };
}

export interface RunAgentPipelineParams {
  config: LlmConfig;
  mode: 'create' | 'iterate';
  userIdea: string;
  currentCode?: string;
  currentName?: string;
  currentSvgAssets?: Record<string, string>;
  attachedDrawings?: ScannedDrawingAsset[];
  attachedBgm?: CustomBgmTrack | null;
  stylePreset: ArtStylePreset;
  buttonHints?: { up?: string; down?: string; ok?: string };
  onProgress?: (event: AgentProgressEvent) => void;
  onUsageIncrement?: () => Promise<number>;
  simRunner?: (code: string, svgAssets?: Record<string, string>) => Promise<HeadlessSimReport>;
}

export async function runClientAgentPipeline(
  params: RunAgentPipelineParams
): Promise<LlmGenerationResult> {
  const { config, mode, userIdea, currentCode, currentName, currentSvgAssets, attachedDrawings, attachedBgm, stylePreset, buttonHints } = params;
  const simRunner = params.simRunner || captureHeadlessSimScreenshots;
  const supportsVision = providerSupportsVision(config.provider, config.model);
  const drawingOverrides = buildDrawingAssetOverrides(attachedDrawings, supportsVision);

  // === Stage 1：搜尋內建 1,472+ 素材庫 + 手繪原畫檢視 + 美術與架構企劃 ===
  params.onProgress?.({
    step: 1,
    totalSteps: 3,
    label: '1/3 挑選高畫質素材並設計遊戲企劃...',
  });

  const recommendedAssets = await searchRecommendedAssets(`${currentName || ''} ${userIdea}`, 30);
  const existingSvgKeys = currentSvgAssets ? Object.keys(currentSvgAssets) : undefined;

  const planPrompt = buildAgentPlanPrompt({
    mode,
    userIdea,
    currentCode,
    currentName,
    stylePreset,
    buttonHints,
    recommendedAssets,
    existingSvgKeys,
    attachedDrawings,
    attachedBgm,
    supportsVision,
  });
  const planRaw = await callLlmRawText(config, planPrompt, {
    imagesBase64:
      drawingOverrides.visionImagesBase64.length > 0
        ? drawingOverrides.visionImagesBase64
        : undefined,
    temperature: 0.5,
  });
  await params.onUsageIncrement?.();
  const cleanPlan = extractJsonText(planRaw);

  // === Stage 2：實作程式碼 + 客製 SVG / 臨摹 + Linter 自動檢驗 ===
  params.onProgress?.({
    step: 2,
    totalSteps: 3,
    label: '2/3 合成全彩貼圖與動態場景程式...',
  });

  const codePrompt = buildAgentCodeFromPlanPrompt({
    mode,
    userIdea,
    planJsonText: cleanPlan,
    currentCode,
    stylePreset,
    buttonHints,
    recommendedAssets,
    attachedDrawings,
    attachedBgm,
    supportsVision,
  });
  let draftResult = applyDrawingAssetOverrides(
    mergeRetainedSvgAssets(
      await generatePassportCode(config, codePrompt, {
        imagesBase64:
          drawingOverrides.visionImagesBase64.length > 0
            ? drawingOverrides.visionImagesBase64
            : undefined,
        temperature: 0.35,
      }),
      currentSvgAssets
    ),
    drawingOverrides
  );
  await params.onUsageIncrement?.();

  let draftLint = lintPassportCode(draftResult.code);
  if (!draftLint.ok) {
    params.onProgress?.({
      step: 2,
      totalSteps: 3,
      label: '2/3 自動修正相容性與變數作用域...',
    });
    const fixPrompt = buildFixBugPrompt({
      currentCode: draftResult.code,
      currentName: draftResult.appName,
      errorTraceback: '靜態檢查未通過',
      lintErrors: draftLint.issues.map((i) => `第 ${i.line} 行：${i.message}`),
      existingSvgKeys: draftResult.svgAssets ? Object.keys(draftResult.svgAssets) : undefined,
    });
    const fixed = await generatePassportCode(config, fixPrompt, { temperature: 0.2 });
    draftResult = applyDrawingAssetOverrides(
      mergeRetainedSvgAssets(fixed, draftResult.svgAssets),
      drawingOverrides
    );
    await params.onUsageIncrement?.();
    draftLint = lintPassportCode(draftResult.code);
  }

  // === Stage 3：離屏模擬器自動試玩截圖 + 視覺/體驗精修 + 執行期驗證閘門 ===
  params.onProgress?.({
    step: 3,
    totalSteps: 3,
    label: '3/3 在模擬器試玩並進行畫質終極精修...',
  });

  const simReport = await simRunner(draftResult.code, draftResult.svgAssets);
  const draftHealthy = draftLint.ok && !simReport.runtimeError;
  const visionImages: string[] = [];
  if (supportsVision) {
    if (simReport.titlePngBase64) visionImages.push(simReport.titlePngBase64);
    if (simReport.playPngBase64) visionImages.push(simReport.playPngBase64);
    for (const imgB64 of drawingOverrides.visionImagesBase64) {
      visionImages.push(imgB64);
    }
  }

  try {
    const polishPrompt = buildAgentCriticPolishPrompt({
      currentCode: draftResult.code,
      currentName: draftResult.appName,
      userIdea,
      stylePreset,
      hasVisionImages: visionImages.length > 0,
      runtimeError: simReport.runtimeError,
      canvasStats: simReport.canvasStats,
      recommendedAssets,
      existingSvgKeys: draftResult.svgAssets ? Object.keys(draftResult.svgAssets) : undefined,
      attachedDrawings,
      attachedBgm,
      supportsVision,
    });
    const polishedRaw = await generatePassportCode(config, polishPrompt, {
      imagesBase64: visionImages.length > 0 ? visionImages : undefined,
      temperature: 0.3,
    });
    const polished = applyDrawingAssetOverrides(
      mergeRetainedSvgAssets(polishedRaw, draftResult.svgAssets),
      drawingOverrides
    );
    await params.onUsageIncrement?.();

    const polishLint = lintPassportCode(polished.code);
    if (!polishLint.ok) {
      if (draftHealthy) {
        return draftResult;
      }
      const repaired = await verifyAndAutoRepairCode({
        config,
        initialResult: polished,
        retainedSvgAssets: draftResult.svgAssets,
        maxRetries: 1,
        onStage: (label) => params.onProgress?.({ step: 3, totalSteps: 3, label: `3/3 ${label}` }),
        onUsageIncrement: params.onUsageIncrement,
        simRunner,
      });
      return applyDrawingAssetOverrides(repaired.result, drawingOverrides);
    }

    // 關鍵保護：精修版通過 lint 後，必須在離屏模擬器實際試跑確認零執行期錯誤！
    const polishReport = await simRunner(polished.code, polished.svgAssets);
    if (!polishReport.runtimeError) {
      return polished;
    }

    // 精修版出現執行期錯誤時，使用帶錯行標記的 traceback 自動搶修 1 次並複驗
    params.onProgress?.({
      step: 3,
      totalSteps: 3,
      label: '3/3 精修版偵測到執行異常，正在自動搶修並複驗...',
    });
    const fixPolishPrompt = buildFixBugPrompt({
      currentCode: polished.code,
      currentName: polished.appName,
      errorTraceback: polishReport.runtimeError,
      existingSvgKeys: polished.svgAssets ? Object.keys(polished.svgAssets) : undefined,
    });
    const repairedRaw = await generatePassportCode(config, fixPolishPrompt, { temperature: 0.2 });
    const repaired = applyDrawingAssetOverrides(
      mergeRetainedSvgAssets(repairedRaw, polished.svgAssets),
      drawingOverrides
    );
    await params.onUsageIncrement?.();

    const repairedLint = lintPassportCode(repaired.code);
    if (repairedLint.ok) {
      const repairedReport = await simRunner(repaired.code, repaired.svgAssets);
      if (!repairedReport.runtimeError) {
        return repaired;
      }
    }

    // 若修復仍未過關，且 Stage 2 初版已知可健康運行，安全退回 Stage 2 初版
    if (draftHealthy) {
      return draftResult;
    }
    return repairedLint.ok ? repaired : polished;
  } catch {
    if (draftHealthy) {
      return draftResult;
    }
    throw new Error('精品精修階段連線失敗，請稍後再試或改用快速模式');
  }
}
