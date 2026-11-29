import type {
  AgentProgressEvent,
  ArtStylePreset,
  CustomBgmTrack,
  LlmConfig,
  LlmGenerationResult,
  OutputLocale,
  ScannedDrawingAsset,
} from '../types/app';
import { searchRecommendedAssets, type RecommendedAssetItem } from './assetCatalog';
import { finalizeGenerationAssets, normalizeAssetPolicy, setActiveAssetPolicy } from './assetPipeline';
import { compileBitmapsForApp } from './bitmapCompiler';
import { autoFixPassportCode } from './codeAutoFix';
import { formatLintIssues } from './codeLinter';
import { guardGeneratedText } from './contentGuard';
import {
  callLlmRawTextDetailed,
  extractJsonText,
  generatePassportCode,
  LlmError,
  LlmResponseParseError,
  parseLlmJsonResponse,
  providerSupportsVision,
  type LlmCallOptions,
  type LlmUsage,
} from './llmClient';
import { applyPatchText, parseSearchReplaceBlocks } from './patchApply';
import {
  buildAgentCodeFromPlanPrompt,
  buildAgentCriticPolishPrompt,
  buildAgentPlanPrompt,
  buildCreatePrompt,
  buildFixBugPrompt,
  buildIteratePrompt,
  PASSPORT_SYSTEM_PROMPT,
  PASSPORT_SYSTEM_PROMPT_FENCED,
  type ClipPromptInfo,
} from './promptTemplates';
import { PassportSimulatorClient, type SimMediaPayload } from './simulatorClient';

// 100% 零伺服器、純瀏覽器端 Mini AI Agent 創作管線
//
// 常見情況的 LLM 呼叫次數（舊版固定 3 次起跳、最多 5 次以上）：
// - Agent 全新創作、模型看得懂圖（Gemini／GPT-4o）：2 次 = 企劃＋實作合併 1 次 + 看截圖精修 1 次
// - Agent 全新創作、純文字模型（DeepSeek）：1 次（精修只能看文字統計，幾乎沒有新資訊還可能改壞 → 略過）
// - Agent 修改（iterate）：1 次（孩子已指定要改什麼，不做企劃與精修）
// - 快速模式：1 次
// - 有錯時：先用本地自動修復（codeAutoFix）處理確定性問題，修不了才呼叫 LLM，且修 Bug 走 SEARCH/REPLACE 補丁
// 每一次「實際發出的請求」（含解析失敗）都會呼叫 onUsageIncrement 計次；發出前先問 canContinue（額度）。

export interface HeadlessSimReport {
  titlePngBase64?: string;
  playPngBase64?: string;
  runtimeError?: string;
  canvasStats: string;
  /** false = 模擬器根本沒有跑（非瀏覽器環境或 WASM 載入失敗），不能當作驗證通過，也不是程式的錯 */
  ran?: boolean;
  /** 快轉試玩的總幀數 */
  framesPlayed?: number;
  /** 每幀最長耗時（毫秒，模擬器上；實機約慢數倍） */
  maxFrameMs?: number;
  /** 效能提醒（每幀耗時過長時） */
  perfWarning?: string;
}

export type SimRunner = (code: string, svgAssets?: Record<string, string>) => Promise<HeadlessSimReport>;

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

/** 模擬器上每幀超過這個毫秒數就提醒：實機（ESP32-C3 160 MHz）比桌機 WASM 慢數倍，fps=20 每幀預算 50ms */
export const SIM_FRAME_WARN_MS = 15;

// 離屏試玩的按鍵腳本：先在標題頁按 OK 開始，接著交錯 UP／DOWN／長按，最後一段持續按 OK 嘗試走到結算頁並重玩
function buildPlayScript(frames: number): Array<{ frame: number; btn: 'UP' | 'DOWN' | 'OK'; ev: 'press' | 'long' }> {
  const seq: Array<{ frame: number; btn: 'UP' | 'DOWN' | 'OK'; ev: 'press' | 'long' }> = [];
  const pattern: Array<['UP' | 'DOWN' | 'OK', 'press' | 'long']> = [
    ['UP', 'press'],
    ['UP', 'press'],
    ['DOWN', 'press'],
    ['OK', 'press'],
    ['DOWN', 'long'],
    ['UP', 'long'],
    ['DOWN', 'press'],
    ['OK', 'long'],
  ];
  let k = 0;
  for (let f = 4; f < frames; f += 6) {
    const [btn, ev] = pattern[k++ % pattern.length];
    seq.push({ frame: f, btn, ev });
  }
  return seq;
}

// 在離屏 Canvas 啟動真實 MicroPython 模擬器，先行編譯貼圖並抓取封面與操作後畫面供自審。
// - 等待 ready 與第一個畫面事件，而不是固定 sleep（冷啟動時舊版常截到空白、按鍵沒按到）
// - 以快轉（同步執行數百幀並穿插按鍵腳本）擴大試玩涵蓋範圍，並記錄每幀最長耗時當作效能警告
// - 使用「暫存存檔」（storageKey: null），不會讀寫孩子真正的最高分與存檔
export async function captureHeadlessSimScreenshots(
  code: string,
  customSvgAssets?: Record<string, string>,
  media?: SimMediaPayload
): Promise<HeadlessSimReport> {
  if (typeof document === 'undefined' || typeof Worker === 'undefined') {
    return { canvasStats: '非瀏覽器環境（跳過離屏渲染檢查）', ran: false };
  }

  const canvas = document.createElement('canvas');
  canvas.width = 240;
  canvas.height = 320;
  const sim = new PassportSimulatorClient({ storageKey: null });
  sim.setMuted(true);
  sim.attachCanvas(canvas);

  let capturedErr: string | undefined;
  sim.onError = (err) => {
    capturedErr = err.rawTraceback || err.friendlyMessage;
  };
  const strip = (url?: string) => url?.replace(/^data:image\/png;base64,/, '');

  try {
    const compiledBitmaps = await compileBitmapsForApp(code, customSvgAssets);
    // 音訊：與實際試玩相同的平台媒體注入（離屏模擬器為靜音實例，只驗證程式不會出錯）
    sim.run(code, compiledBitmaps, media);
    const ready = await sim.waitForReady();
    if (!ready) {
      if (capturedErr && !/boot timeout|模擬器載入失敗/i.test(capturedErr)) {
        return { runtimeError: capturedErr, canvasStats: '啟動時錯誤', ran: true };
      }
      return { canvasStats: '模擬器引擎未能啟動（未驗證）', ran: false };
    }
    await sim.waitForFirstFrame(2500);
    let maxFrameMs = 0;
    let framesPlayed = 0;
    const ff = async (n: number, buttons?: NonNullable<Parameters<PassportSimulatorClient['fastForward']>[1]>['buttons']) => {
      if (capturedErr) return;
      const r = await sim.fastForward(n, { buttons });
      if (r) {
        maxFrameMs = Math.max(maxFrameMs, r.maxFrameMs);
        framesPlayed += r.frames;
      }
    };
    await ff(20);
    const titleUrl = sim.captureThumbnail();
    const titleStats = analyzeCanvasStats(canvas);
    if (capturedErr) {
      return { titlePngBase64: strip(titleUrl), runtimeError: capturedErr, canvasStats: `啟動時錯誤；${titleStats}`, ran: true, framesPlayed, maxFrameMs };
    }

    // 標題頁按 OK 開始 → 遊玩 120 幀（約 6 秒遊戲時間）截圖 → 再快轉 480 幀嘗試走到結算頁 → 按 OK 重玩 40 幀
    await ff(120, [{ frame: 0, btn: 'OK', ev: 'press' }, ...buildPlayScript(120)]);
    const playUrl = sim.captureThumbnail();
    const playStats = analyzeCanvasStats(canvas);
    await ff(480, buildPlayScript(480));
    await ff(40, [{ frame: 0, btn: 'OK', ev: 'press' }, { frame: 10, btn: 'OK', ev: 'press' }]);

    const perfWarning =
      maxFrameMs > SIM_FRAME_WARN_MS
        ? `模擬器上最慢的一幀花了 ${Math.round(maxFrameMs)}ms，實機（ESP32-C3）可能明顯卡頓，請減少每幀繪製的物件或迴圈次數`
        : undefined;
    return {
      titlePngBase64: strip(titleUrl),
      playPngBase64: strip(playUrl),
      runtimeError: capturedErr,
      canvasStats: `封面(${titleStats})；按 OK 開始並操作後(${playStats})；共試玩 ${framesPlayed} 幀`,
      ran: true,
      framesPlayed,
      maxFrameMs,
      perfWarning,
    };
  } catch (err) {
    return {
      runtimeError: capturedErr || (err as Error).message,
      canvasStats: '離屏試跑發生例外',
      ran: Boolean(capturedErr),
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

// ---------------------------------------------------------------------------
// 錯誤型別與呼叫守門
// ---------------------------------------------------------------------------

/** 使用者取消（signal.aborted）；若管線已有草稿會改為回傳草稿（cancelled=true），沒有草稿才拋出 */
export class PipelineCancelledError extends Error {
  readonly kind = 'aborted' as const;
  constructor(message = '已經取消這次的 AI 創作。') {
    super(message);
    this.name = 'PipelineCancelledError';
  }
}

/** 額度用完（canContinue 回傳 false 或達到單次管線呼叫上限）且還沒有任何草稿時拋出 */
export class QuotaExhaustedError extends Error {
  readonly kind = 'quota' as const;
  constructor(message = '今天的 AI 魔法次數用完了，明天再來玩吧！') {
    super(message);
    this.name = 'QuotaExhaustedError';
  }
}

class BudgetStop extends Error {
  constructor(readonly reason: 'quota' | 'max-calls') {
    super(reason);
    this.name = 'BudgetStop';
  }
}

export function isPipelineCancelled(err: unknown): boolean {
  return (
    err instanceof PipelineCancelledError ||
    (err instanceof LlmError && err.kind === 'aborted') ||
    (err as { name?: string } | null)?.name === 'AbortError'
  );
}

/** 只有網路型錯誤（network／timeout／http）才算「連線問題」 */
export function isConnectionError(err: unknown): boolean {
  return err instanceof LlmError && (err.kind === 'network' || err.kind === 'timeout' || err.kind === 'http');
}

function describeError(err: unknown): string {
  if (err instanceof BudgetStop) return err.reason === 'quota' ? '今日 AI 額度不足' : '已達這次創作的 AI 呼叫上限';
  if (isPipelineCancelled(err)) return '已取消';
  if (err instanceof LlmError) {
    if (isConnectionError(err)) return `連線問題：${err.message}`;
    return err.message;
  }
  return (err as Error)?.message || String(err);
}

interface LlmCtx {
  config: LlmConfig;
  signal?: AbortSignal;
  canContinue?: () => Promise<boolean>;
  onUsageIncrement?: () => Promise<number>;
  onUsage?: (usage: LlmUsage) => void;
  maxCalls: number;
  calls: number;
  outputLocale: OutputLocale;
  /** 'fenced' = 小 JSON + 獨立 python 區塊（文字模式）；'json' = 舊格式（JSON 模式） */
  outputFormat: 'fenced' | 'json';
}

function throwIfAborted(ctx: { signal?: AbortSignal }): void {
  if (ctx.signal?.aborted) throw new PipelineCancelledError();
}

/** 所有 LLM 請求的唯一入口：取消檢查 → 額度檢查 → 發出請求 → 不論成功失敗都計次（設定錯誤未送出除外） */
async function llmCall<T>(ctx: LlmCtx, run: (opts: LlmCallOptions) => Promise<T>): Promise<T> {
  throwIfAborted(ctx);
  if (ctx.calls >= ctx.maxCalls) throw new BudgetStop('max-calls');
  if (ctx.canContinue && !(await ctx.canContinue())) throw new BudgetStop('quota');
  throwIfAborted(ctx);
  ctx.calls++;
  let counted = true;
  try {
    return await run({
      signal: ctx.signal,
      onUsage: ctx.onUsage,
      systemPrompt: ctx.outputFormat === 'fenced' ? PASSPORT_SYSTEM_PROMPT_FENCED : PASSPORT_SYSTEM_PROMPT,
      responseFormat: ctx.outputFormat === 'fenced' ? 'text' : 'json',
    });
  } catch (err) {
    if (err instanceof LlmError && err.kind === 'config') {
      // 設定錯誤（沒填金鑰、網址不合法）時請求根本沒送出，不計次
      counted = false;
      ctx.calls--;
    }
    if (isPipelineCancelled(err) || ctx.signal?.aborted) throw new PipelineCancelledError();
    throw err;
  } finally {
    if (counted) await ctx.onUsageIncrement?.();
  }
}

/** 解析失敗時的本地容錯：從原始回答中找出 import passport 開頭的程式（含被 JSON 跳脫的情況） */
export function rescueCodeFromRawText(raw: string): string | null {
  let text = raw;
  if (!/\n/.test(text) && /\\n/.test(text)) {
    text = text.replace(/\\r\\n|\\n/g, '\n').replace(/\\t/g, '    ').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  const m = text.match(/(?:^|[\s"'`])((?:import passport|from passport import)\b)/m);
  if (!m || m.index === undefined) return null;
  const start = m.index + m[0].length - m[1].length;
  let code = text.slice(start);
  const fenceEnd = code.search(/^```/m);
  if (fenceEnd >= 0) code = code.slice(0, fenceEnd);
  // JSON 字串結尾（"\n}）的殘渣
  code = code.replace(/"\s*,?\s*}\s*$/, '').replace(/\s+$/, '\n');
  return code.split('\n').length >= 3 ? code : null;
}

const DEFAULT_META = {
  appName: '我的新作品',
  kidSummary: '已經幫你完成這次的作品更新囉！',
  controlsGuide: { up: '向上／切換', down: '向下／切換', ok: '確認／開始' },
};

/** 產生完整程式：解析失敗先本地容錯，仍不行再重問一次；輸出被截斷時請 AI 精簡後重問一次 */
async function generateFull(
  ctx: LlmCtx,
  prompt: string,
  opts: { imagesBase64?: string[]; temperature?: number }
): Promise<LlmGenerationResult> {
  const attempt = (p: string) =>
    llmCall(ctx, (o) =>
      generatePassportCode(ctx.config, p, {
        ...o,
        imagesBase64: opts.imagesBase64 && opts.imagesBase64.length > 0 ? opts.imagesBase64 : undefined,
        temperature: opts.temperature,
      })
    );
  try {
    return await attempt(prompt);
  } catch (err) {
    if (err instanceof LlmResponseParseError && err.rawText) {
      const rescued = rescueCodeFromRawText(err.rawText);
      if (rescued) return { ...DEFAULT_META, controlsGuide: { ...DEFAULT_META.controlsGuide }, code: rescued };
    }
    if (err instanceof LlmError && (err.kind === 'parse' || err.kind === 'empty')) {
      return await attempt(`${prompt}\n\n（上一次的回覆格式無法解析，請嚴格依照系統提示的輸出格式重新回覆完整結果。）`);
    }
    if (err instanceof LlmError && err.kind === 'max_tokens') {
      return await attempt(
        `${prompt}\n\n（上一次的回覆太長被截斷了。請精簡：程式控制在 250 行以內、註解只留必要的、不要輸出 svg_assets，角色一律用內建素材或 characters 配方。）`
      );
    }
    throw err;
  }
}

function parsePatchMetadata(text: string): Partial<LlmGenerationResult> & { characters?: unknown } {
  const fence = text.match(/```json\s*([\s\S]*?)```/i);
  const head = fence ? fence[1] : text.split(/^\s*<{5,9}\s*SEARCH/im)[0];
  if (!head.includes('{')) return {};
  try {
    const obj = JSON.parse(extractJsonText(head)) as Record<string, unknown>;
    const out: Partial<LlmGenerationResult> & { characters?: unknown } = {};
    if (typeof obj.app_name === 'string' && obj.app_name.trim()) out.appName = obj.app_name.slice(0, 24);
    if (typeof obj.kid_summary === 'string' && obj.kid_summary.trim()) out.kidSummary = obj.kid_summary;
    const cg = obj.controls_guide as Record<string, unknown> | undefined;
    if (cg && typeof cg === 'object') {
      out.controlsGuide = {
        up: String(cg.up ?? DEFAULT_META.controlsGuide.up),
        down: String(cg.down ?? DEFAULT_META.controlsGuide.down),
        ok: String(cg.ok ?? DEFAULT_META.controlsGuide.ok),
      };
    }
    if (obj.characters && typeof obj.characters === 'object') out.characters = obj.characters;
    return out;
  } catch {
    return {};
  }
}

/**
 * 以補丁格式請 LLM 修改：成功套用 SEARCH/REPLACE → 只改那幾行；回應是完整程式 → 直接採用；
 * 補丁套用失敗 → 改要求完整檔案（再一次呼叫，受額度與上限約束）。
 */
async function requestPatchedResult(
  ctx: LlmCtx,
  cur: LlmGenerationResult,
  patchPrompt: string,
  fullPrompt: string,
  opts: { temperature?: number; imagesBase64?: string[] } = {}
): Promise<{ result: LlmGenerationResult; via: 'patch' | 'full' }> {
  const raw = await llmCall(ctx, (o) =>
    callLlmRawTextDetailed(ctx.config, patchPrompt, {
      ...o,
      // 補丁一定用文字模式（JSON 模式無法輸出 SEARCH/REPLACE 區塊）
      responseFormat: 'text',
      systemPrompt: PASSPORT_SYSTEM_PROMPT_FENCED,
      temperature: opts.temperature ?? 0.2,
      imagesBase64: opts.imagesBase64,
    })
  );
  const text = raw.text;
  if (parseSearchReplaceBlocks(text).length > 0) {
    const applied = applyPatchText(cur.code, text);
    if (applied.ok) {
      const meta = parsePatchMetadata(text);
      let next: LlmGenerationResult = {
        ...cur,
        appName: meta.appName ?? cur.appName,
        kidSummary: meta.kidSummary ?? cur.kidSummary,
        controlsGuide: meta.controlsGuide ?? cur.controlsGuide,
        code: applied.code,
      };
      if (meta.characters) {
        next = finalizeGenerationAssets(next, meta.characters, { policy: ctx.config.assetSourcePolicy }).result;
        next = mergeRetainedSvgAssets(next, cur.svgAssets);
      }
      return { result: next, via: 'patch' };
    }
  } else {
    // 模型改回完整程式（```python 或 JSON code）也接受
    try {
      const full = parseLlmJsonResponse(text, { policy: ctx.config.assetSourcePolicy });
      if (full.code.trim()) return { result: mergeRetainedSvgAssets(full, cur.svgAssets), via: 'full' };
    } catch {
      // 落到下方完整檔案重問
    }
  }
  const full = await generateFull(ctx, fullPrompt, { temperature: opts.temperature ?? 0.2, imagesBase64: opts.imagesBase64 });
  return { result: mergeRetainedSvgAssets(full, cur.svgAssets), via: 'full' };
}

async function llmFix(ctx: LlmCtx, cur: LlmGenerationResult, errorTraceback: string, lintErrors?: string[]): Promise<LlmGenerationResult> {
  const base = {
    currentCode: cur.code,
    currentName: cur.appName,
    errorTraceback,
    lintErrors,
    existingSvgKeys: cur.svgAssets ? Object.keys(cur.svgAssets) : undefined,
    outputLocale: ctx.outputLocale,
  };
  const { result } = await requestPatchedResult(
    ctx,
    cur,
    buildFixBugPrompt({ ...base, responseMode: 'patch' }),
    buildFixBugPrompt({ ...base, responseMode: 'full' })
  );
  return result;
}

interface RepairOutcome {
  result: LlmGenerationResult;
  verified: boolean;
  lastReport?: HeadlessSimReport;
  warnings: string[];
  /** 本地自動修復做了哪些修改 */
  localFixes: string[];
}

/**
 * 驗證閘門：本地自動修復 → 靜態檢查 → 離屏模擬器試跑；有錯時才呼叫 LLM（補丁）修復，最多 maxLlmRepairs 次。
 * BudgetStop（額度）時以目前版本收尾（verified=false）；取消會往外拋出 PipelineCancelledError（由呼叫端決定保留草稿）。
 */
async function repairUntilHealthy(
  ctx: LlmCtx,
  initial: LlmGenerationResult,
  opts: {
    maxLlmRepairs: number;
    simRunner: SimRunner;
    onStage?: (label: string) => void;
    postProcess?: (r: LlmGenerationResult) => LlmGenerationResult;
    onDraft?: (r: LlmGenerationResult) => void;
  }
): Promise<RepairOutcome> {
  let cur = initial;
  let llmRepairs = 0;
  const localFixes: string[] = [];
  const post = opts.postProcess ?? ((r: LlmGenerationResult) => r);
  for (;;) {
    throwIfAborted(ctx);
    const af = autoFixPassportCode(cur.code);
    if (af.changed) {
      cur = { ...cur, code: af.code };
      localFixes.push(...af.applied);
      opts.onDraft?.(cur);
    }
    if (!af.lint.ok) {
      const errs = formatLintIssues(af.lint.issues);
      if (llmRepairs >= opts.maxLlmRepairs) {
        return { result: cur, verified: false, lastReport: { runtimeError: '靜態檢查未通過', canvasStats: '未啟動模擬器', ran: false }, warnings: [`靜態檢查仍有問題：${errs[0] ?? ''}`], localFixes };
      }
      opts.onStage?.(`自動修正相容性問題（第 ${llmRepairs + 1} 次）...`);
      try {
        cur = post(await llmFix(ctx, cur, '靜態相容性檢查未通過', errs));
      } catch (err) {
        if (isPipelineCancelled(err)) throw err;
        return { result: cur, verified: false, warnings: [`自動修復沒有完成（${describeError(err)}），已保留目前的版本`], localFixes };
      }
      llmRepairs++;
      opts.onDraft?.(cur);
      continue;
    }

    throwIfAborted(ctx);
    const report = await opts.simRunner(cur.code, cur.svgAssets);
    throwIfAborted(ctx);
    const warnings = report.perfWarning ? [report.perfWarning] : [];
    if (report.ran === false) {
      // 模擬器沒跑起來不是程式的錯：不花 API 修，但也不能宣稱已驗證
      return { result: cur, verified: false, lastReport: report, warnings: [...warnings, '這次沒能在模擬器上試玩驗證（模擬器未啟動）'], localFixes };
    }
    if (!report.runtimeError) {
      return { result: cur, verified: true, lastReport: report, warnings, localFixes };
    }
    if (llmRepairs >= opts.maxLlmRepairs) {
      return { result: cur, verified: false, lastReport: report, warnings: [...warnings, '模擬器試玩時仍有錯誤，可以再按「讓 AI 修好它」'], localFixes };
    }
    opts.onStage?.(`偵測到執行期小問題，自動定位錯行修復中（第 ${llmRepairs + 1} 次）...`);
    try {
      cur = post(await llmFix(ctx, cur, report.runtimeError));
    } catch (err) {
      if (isPipelineCancelled(err)) throw err;
      return { result: cur, verified: false, lastReport: report, warnings: [`自動修復沒有完成（${describeError(err)}），已保留目前的版本`], localFixes };
    }
    llmRepairs++;
    opts.onDraft?.(cur);
  }
}

function withStatus(
  result: LlmGenerationResult,
  verified: boolean,
  warnings: string[],
  locale: OutputLocale,
  extra?: { cancelled?: boolean }
): LlmGenerationResult {
  const guarded = guardGeneratedText(result, locale);
  const all = [...(result.warnings ?? []), ...warnings, ...guarded.warnings].filter(Boolean);
  const next: LlmGenerationResult = { ...guarded.result, verified, warnings: Array.from(new Set(all)) };
  if (extra?.cancelled) next.cancelled = true;
  return next;
}

// ---------------------------------------------------------------------------
// 快速模式的驗證修復閘門（App 直接呼叫）
// ---------------------------------------------------------------------------

export interface VerifyAndRepairParams {
  config: LlmConfig;
  initialResult: LlmGenerationResult;
  retainedSvgAssets?: Record<string, string>;
  /** LLM 修復次數上限（本地自動修復不計） */
  maxRetries?: number;
  onStage?: (label: string) => void;
  onUsageIncrement?: () => Promise<number>;
  simRunner?: SimRunner;
  /** 依程式碼產生平台媒體注入（音訊工程師） */
  mediaForCode?: (code: string) => SimMediaPayload;
  /** 選用：每次呼叫 LLM 前檢查額度，回傳 false 就以目前版本收尾 */
  canContinue?: () => Promise<boolean>;
  /** 選用：取消 */
  signal?: AbortSignal;
  /** 選用：遊戲顯示文字語言（修復提示詞用） */
  outputLocale?: OutputLocale;
  /** 選用：token 用量回報 */
  onUsage?: (usage: LlmUsage) => void;
  /** 選用：本次最多實際發出幾次 LLM 請求（預設 maxRetries + 2，含補丁失敗改要完整檔案） */
  maxCalls?: number;
}

export interface VerifyAndRepairOutcome {
  result: LlmGenerationResult;
  verified: boolean;
  lastReport?: HeadlessSimReport;
  warnings?: string[];
  cancelled?: boolean;
}

function defaultSimRunner(mediaForCode?: (code: string) => SimMediaPayload): SimRunner {
  return (code: string, svg?: Record<string, string>) => captureHeadlessSimScreenshots(code, svg, mediaForCode?.(code));
}

// 離屏模擬器執行期驗證與自動定位錯行修復閘門
export async function verifyAndAutoRepairCode(params: VerifyAndRepairParams): Promise<VerifyAndRepairOutcome> {
  const locale = params.outputLocale ?? 'zh-Hant';
  const maxRetries = params.maxRetries ?? 2;
  const ctx: LlmCtx = {
    config: params.config,
    signal: params.signal,
    canContinue: params.canContinue,
    onUsageIncrement: params.onUsageIncrement,
    onUsage: params.onUsage,
    maxCalls: params.maxCalls ?? maxRetries + 2,
    calls: 0,
    outputLocale: locale,
    outputFormat: 'fenced',
  };
  let latest = mergeRetainedSvgAssets(params.initialResult, params.retainedSvgAssets);
  try {
    const rep = await repairUntilHealthy(ctx, latest, {
      maxLlmRepairs: maxRetries,
      simRunner: params.simRunner || defaultSimRunner(params.mediaForCode),
      onStage: params.onStage,
      postProcess: (r) => mergeRetainedSvgAssets(r, latest.svgAssets),
      onDraft: (r) => {
        latest = r;
      },
    });
    const result = withStatus(rep.result, rep.verified, rep.warnings, locale);
    return { result, verified: rep.verified, lastReport: rep.lastReport, warnings: result.warnings };
  } catch (err) {
    if (isPipelineCancelled(err)) {
      const result = withStatus(latest, false, ['已取消，保留目前的版本（尚未驗證）'], locale, { cancelled: true });
      return { result, verified: false, warnings: result.warnings, cancelled: true };
    }
    // 任何其他錯誤都不丟棄已付費的草稿
    const result = withStatus(latest, false, [`驗證途中出錯（${describeError(err)}），已保留目前的版本`], locale);
    return { result, verified: false, warnings: result.warnings };
  }
}

// ---------------------------------------------------------------------------
// Agent 管線
// ---------------------------------------------------------------------------

export interface RunAgentPipelineParams {
  config: LlmConfig;
  mode: 'create' | 'iterate';
  userIdea: string;
  currentCode?: string;
  currentName?: string;
  currentSvgAssets?: Record<string, string>;
  attachedDrawings?: ScannedDrawingAsset[];
  attachedBgm?: CustomBgmTrack | null;
  /** 作品錄音清單（提示詞用） */
  attachedClips?: ClipPromptInfo[];
  /** 依程式碼產生平台媒體注入（讓離屏驗證跑的程式與學生實際試玩的一致） */
  mediaForCode?: (code: string) => SimMediaPayload;
  stylePreset: ArtStylePreset;
  buttonHints?: { up?: string; down?: string; ok?: string };
  onProgress?: (event: AgentProgressEvent) => void;
  /** 每「實際發出」一次 LLM 請求就呼叫一次（含解析失敗的請求） */
  onUsageIncrement?: () => Promise<number>;
  simRunner?: SimRunner;
  /** 選用：每次呼叫 LLM 前檢查額度；回傳 false 時以目前最好的結果收尾（verified=false） */
  canContinue?: () => Promise<boolean>;
  /** 選用：取消；有草稿時回傳草稿（cancelled=true），沒有草稿拋出 PipelineCancelledError */
  signal?: AbortSignal;
  /** 選用：遊戲內顯示文字的語言（預設 zh-Hant） */
  outputLocale?: OutputLocale;
  /** 選用：token 用量回報 */
  onUsage?: (usage: LlmUsage) => void;
  /** 選用：單次管線最多發出的 LLM 請求數（預設 5） */
  maxCalls?: number;
  /** 選用：企劃階段。auto（預設）= 與實作合併成一次呼叫；always = 舊版獨立企劃呼叫 */
  planStage?: 'auto' | 'always';
  /** 選用：精修階段。auto（預設，條件見下方）／always／never */
  polishStage?: 'auto' | 'always' | 'never';
  /** 選用：輸出格式。fenced（預設，小 JSON + python 區塊）／json（舊格式） */
  outputFormat?: 'fenced' | 'json';
}

// 素材：管線對外入口。先同步家長的素材來源政策給提示詞，跑完後再對「最終採用的版本」統一做一次
// 素材政策把關（含沿用自舊版本的貼圖）並重算「用了哪些素材」報告，確保回傳的 assetUsage 與實際內容一致。
export async function runClientAgentPipeline(params: RunAgentPipelineParams): Promise<LlmGenerationResult> {
  setActiveAssetPolicy(params.config.assetSourcePolicy);
  const raw = await runClientAgentPipelineCore(params);
  const finalized = finalizeGenerationAssets(raw, undefined, {
    policy: normalizeAssetPolicy(params.config.assetSourcePolicy),
    ideaText: params.userIdea,
    protectedKeys: (params.attachedDrawings || []).map((d) => d.assetKey),
  }).result;
  // finalize 會展開輸入物件，這裡再明確帶回驗證狀態，避免日後實作改變時遺失
  return { ...finalized, verified: raw.verified, warnings: raw.warnings, ...(raw.cancelled ? { cancelled: true } : {}) };
}

async function runClientAgentPipelineCore(params: RunAgentPipelineParams): Promise<LlmGenerationResult> {
  const { config, mode, userIdea, currentCode, currentName, currentSvgAssets, attachedDrawings, attachedBgm, stylePreset, buttonHints } = params;
  const attachedClips = params.attachedClips;
  const locale: OutputLocale = params.outputLocale ?? 'zh-Hant';
  const simRunner = params.simRunner || defaultSimRunner(params.mediaForCode);
  const supportsVision = providerSupportsVision(config.provider, config.model);
  const drawingOverrides = buildDrawingAssetOverrides(attachedDrawings, supportsVision);
  const ctx: LlmCtx = {
    config,
    signal: params.signal,
    canContinue: params.canContinue,
    onUsageIncrement: params.onUsageIncrement,
    onUsage: params.onUsage,
    maxCalls: params.maxCalls ?? 5,
    calls: 0,
    outputLocale: locale,
    outputFormat: params.outputFormat ?? 'fenced',
  };
  const post = (r: LlmGenerationResult, prev?: Record<string, string>) =>
    applyDrawingAssetOverrides(mergeRetainedSvgAssets(r, prev), drawingOverrides);

  // 目前最好的結果：draft（最新草稿，可能未驗證）與 verifiedBest（最後一個通過驗證的版本）
  let draft: LlmGenerationResult | null = null;
  let verifiedBest: { result: LlmGenerationResult; warnings: string[] } | null = null;

  const finish = (warnings: string[], extra?: { cancelled?: boolean }): LlmGenerationResult | null => {
    if (verifiedBest) return withStatus(verifiedBest.result, true, [...verifiedBest.warnings, ...warnings], locale, extra);
    if (draft) return withStatus(draft, false, warnings, locale, extra);
    return null;
  };

  try {
    // === Stage 1：本機素材檢索（不呼叫 LLM）；只有 planStage=always 才另外呼叫企劃 ===
    params.onProgress?.({ step: 1, totalSteps: 3, label: '1/3 挑選高畫質素材並設計遊戲企劃...' });
    const recommendedAssets: RecommendedAssetItem[] = await searchRecommendedAssets(`${currentName || ''} ${userIdea}`, 30);
    const existingSvgKeys = currentSvgAssets ? Object.keys(currentSvgAssets) : undefined;
    const visionForDrawings = drawingOverrides.visionImagesBase64.length > 0 ? drawingOverrides.visionImagesBase64 : undefined;

    let planJsonText: string | undefined;
    if (params.planStage === 'always') {
      const planPrompt = buildAgentPlanPrompt({
        mode, userIdea, currentCode, currentName, stylePreset, buttonHints, recommendedAssets, existingSvgKeys,
        attachedDrawings, attachedBgm, attachedClips, supportsVision, outputLocale: locale,
      });
      const planRaw = await llmCall(ctx, (o) =>
        callLlmRawTextDetailed(config, planPrompt, { ...o, systemPrompt: PASSPORT_SYSTEM_PROMPT, responseFormat: 'json', imagesBase64: visionForDrawings, temperature: 0.5 })
      );
      planJsonText = extractJsonText(planRaw.text);
    }

    // === Stage 2：（企劃＋）實作 ===
    params.onProgress?.({ step: 2, totalSteps: 3, label: '2/3 合成全彩貼圖與動態場景程式...' });
    const codePrompt = buildAgentCodeFromPlanPrompt({
      mode, userIdea, planJsonText, currentCode, currentName, stylePreset, buttonHints, recommendedAssets,
      existingSvgKeys, attachedDrawings, attachedBgm, attachedClips, supportsVision, outputLocale: locale,
    });
    draft = post(await generateFull(ctx, codePrompt, { imagesBase64: visionForDrawings, temperature: 0.35 }), currentSvgAssets);

    // === Stage 3：本地修復 → 離屏試玩 →（必要時 LLM 補丁修復）→（條件式）看圖精修 ===
    params.onProgress?.({ step: 3, totalSteps: 3, label: '3/3 在模擬器試玩並檢查...' });
    const stage = (label: string) => params.onProgress?.({ step: 3, totalSteps: 3, label: `3/3 ${label}` });
    const draftRep = await repairUntilHealthy(ctx, draft, {
      maxLlmRepairs: 2,
      simRunner,
      onStage: stage,
      postProcess: (r) => post(r, draft?.svgAssets),
      onDraft: (r) => {
        draft = r;
      },
    });
    draft = draftRep.result;
    if (!draftRep.verified) {
      return finish(draftRep.warnings)!;
    }
    verifiedBest = { result: draftRep.result, warnings: draftRep.warnings };

    // 精修條件（依實際資料流判斷）：
    // - 精修提示詞能提供的新資訊只有兩種：截圖（需模型看得懂圖）與 canvasStats 文字統計。
    //   草稿已通過驗證時，純文字模型（例如 DeepSeek）只會拿到「覆蓋率 X%、N 種色調」這種幾乎沒有新資訊的數字，
    //   重寫整份程式反而可能改壞 → 略過。
    // - 截圖必須真的有拍到（titlePng／playPng）才有東西可看。
    // - iterate（修改）是孩子已指定的改動，不另做美術重寫，避免改掉孩子要保留的部分。
    const report = draftRep.lastReport;
    const hasScreens = Boolean(report?.titlePngBase64 || report?.playPngBase64);
    const autoPolish = supportsVision && hasScreens && mode === 'create';
    const shouldPolish = params.polishStage === 'always' || (params.polishStage !== 'never' && autoPolish);
    if (!shouldPolish) {
      return finish([])!;
    }

    stage('依模擬器截圖進行畫質精修...');
    const visionImages: string[] = [];
    if (supportsVision) {
      if (report?.titlePngBase64) visionImages.push(report.titlePngBase64);
      if (report?.playPngBase64) visionImages.push(report.playPngBase64);
      for (const imgB64 of drawingOverrides.visionImagesBase64) visionImages.push(imgB64);
    }
    const base = verifiedBest.result;
    const polishPrompt = buildAgentCriticPolishPrompt({
      currentCode: base.code,
      currentName: base.appName,
      userIdea,
      stylePreset,
      hasVisionImages: visionImages.length > 0,
      runtimeError: undefined,
      canvasStats: report?.canvasStats ?? '',
      perfNote: report?.perfWarning,
      recommendedAssets,
      existingSvgKeys: base.svgAssets ? Object.keys(base.svgAssets) : undefined,
      attachedDrawings,
      attachedBgm,
      attachedClips,
      supportsVision,
      outputLocale: locale,
    });
    let polished: LlmGenerationResult;
    try {
      polished = post(await generateFull(ctx, polishPrompt, { imagesBase64: visionImages, temperature: 0.3 }), base.svgAssets);
    } catch (err) {
      if (isPipelineCancelled(err)) throw err;
      return finish([`精修沒有完成（${describeError(err)}），已採用通過驗證的版本`])!;
    }
    const polishRep = await repairUntilHealthy(ctx, polished, {
      maxLlmRepairs: 1,
      simRunner,
      onStage: stage,
      postProcess: (r) => post(r, polished.svgAssets),
    });
    if (polishRep.verified) {
      verifiedBest = { result: polishRep.result, warnings: polishRep.warnings };
      return finish([])!;
    }
    // 精修版沒過驗證：安全退回已驗證的版本
    return finish(['精修版沒有通過試玩檢查，已保留通過驗證的版本'])!;
  } catch (err) {
    if (isPipelineCancelled(err)) {
      const r = finish(['已取消，保留目前的版本'], { cancelled: true });
      if (r) return r;
      throw err instanceof PipelineCancelledError ? err : new PipelineCancelledError();
    }
    if (err instanceof BudgetStop) {
      const r = finish([`${describeError(err)}，已用目前最好的版本收尾`]);
      if (r) return r;
      throw new QuotaExhaustedError();
    }
    // 其他錯誤（連線、安全過濾、解析）：有草稿就回傳草稿，不丟棄已付費的結果；沒有草稿就拋出原始錯誤（保留 LlmError.kind）
    const r = finish([`AI 這次沒有完成全部步驟（${describeError(err)}），已保留目前的版本`]);
    if (r) return r;
    throw err;
  }
}

// ---------------------------------------------------------------------------
// 快速模式與一鍵修 Bug（整合工程師可改呼叫這兩個函式，取得 1 次呼叫 + 驗證修復 + 補丁）
// ---------------------------------------------------------------------------

export interface FastGenerationParams {
  config: LlmConfig;
  mode: 'create' | 'iterate';
  userIdea: string;
  currentCode?: string;
  currentName?: string;
  currentSvgAssets?: Record<string, string>;
  /** iterate 補丁模式時沿用的舊中繼資料 */
  currentControlsGuide?: LlmGenerationResult['controlsGuide'];
  currentSummary?: string;
  attachedDrawings?: ScannedDrawingAsset[];
  attachedBgm?: CustomBgmTrack | null;
  attachedClips?: ClipPromptInfo[];
  mediaForCode?: (code: string) => SimMediaPayload;
  stylePreset: ArtStylePreset;
  buttonHints?: { up?: string; down?: string; ok?: string };
  outputLocale?: OutputLocale;
  signal?: AbortSignal;
  canContinue?: () => Promise<boolean>;
  onUsageIncrement?: () => Promise<number>;
  onUsage?: (usage: LlmUsage) => void;
  onStage?: (label: string) => void;
  simRunner?: SimRunner;
  /** LLM 修復次數上限（預設 2） */
  maxRepairs?: number;
  /** iterate 的回應格式：auto（預設：沒有新畫作、修改描述短時走補丁）／full／patch */
  iterateResponseMode?: 'auto' | 'full' | 'patch';
  maxCalls?: number;
}

/** 是否用補丁處理 iterate：沒有新附加的畫作（需要新貼圖）且修改描述短，才走補丁 */
export function shouldPatchIterate(p: Pick<FastGenerationParams, 'currentCode' | 'attachedDrawings' | 'userIdea' | 'iterateResponseMode'>): boolean {
  if (!p.currentCode?.trim()) return false;
  if (p.iterateResponseMode === 'full') return false;
  if (p.iterateResponseMode === 'patch') return true;
  return (p.attachedDrawings?.length ?? 0) === 0 && p.userIdea.trim().length <= 60;
}

export async function runFastGeneration(params: FastGenerationParams): Promise<LlmGenerationResult> {
  setActiveAssetPolicy(params.config.assetSourcePolicy);
  const locale: OutputLocale = params.outputLocale ?? 'zh-Hant';
  const supportsVision = providerSupportsVision(params.config.provider, params.config.model);
  const overrides = buildDrawingAssetOverrides(params.attachedDrawings, supportsVision);
  const maxRepairs = params.maxRepairs ?? 2;
  const ctx: LlmCtx = {
    config: params.config,
    signal: params.signal,
    canContinue: params.canContinue,
    onUsageIncrement: params.onUsageIncrement,
    onUsage: params.onUsage,
    maxCalls: params.maxCalls ?? maxRepairs + 3,
    calls: 0,
    outputLocale: locale,
    outputFormat: 'fenced',
  };
  const recommended = await searchRecommendedAssets(`${params.currentName || ''} ${params.userIdea}`, 30);
  const existingSvgKeys = params.currentSvgAssets ? Object.keys(params.currentSvgAssets) : undefined;
  const images = overrides.visionImagesBase64.length > 0 ? overrides.visionImagesBase64 : undefined;
  const iterateBase = {
    currentCode: params.currentCode || '',
    currentName: params.currentName || '我的作品',
    changeRequest: params.userIdea,
    buttonHints: params.buttonHints,
    stylePreset: params.stylePreset,
    recommendedAssets: recommended,
    existingSvgKeys,
    attachedDrawings: params.attachedDrawings,
    supportsVision,
    attachedBgm: params.attachedBgm,
    attachedClips: params.attachedClips,
    outputLocale: locale,
  };

  let initial: LlmGenerationResult;
  try {
    if (params.mode === 'create') {
      const prompt = buildCreatePrompt(params.userIdea, params.buttonHints, params.stylePreset, recommended, {
        attachedDrawings: params.attachedDrawings,
        supportsVision,
        attachedBgm: params.attachedBgm,
        attachedClips: params.attachedClips,
        outputLocale: locale,
      });
      initial = await generateFull(ctx, prompt, { imagesBase64: images });
    } else if (shouldPatchIterate(params)) {
      const cur: LlmGenerationResult = {
        appName: params.currentName || DEFAULT_META.appName,
        kidSummary: params.currentSummary || DEFAULT_META.kidSummary,
        controlsGuide: params.currentControlsGuide || { ...DEFAULT_META.controlsGuide },
        code: params.currentCode || '',
        svgAssets: params.currentSvgAssets,
      };
      initial = (
        await requestPatchedResult(
          ctx,
          cur,
          buildIteratePrompt({ ...iterateBase, responseMode: 'patch' }),
          buildIteratePrompt({ ...iterateBase, responseMode: 'full' }),
          { temperature: 0.3, imagesBase64: images }
        )
      ).result;
    } else {
      initial = await generateFull(ctx, buildIteratePrompt(iterateBase), { imagesBase64: images });
    }
  } catch (err) {
    if (err instanceof BudgetStop) throw new QuotaExhaustedError();
    if (isPipelineCancelled(err)) throw err instanceof PipelineCancelledError ? err : new PipelineCancelledError();
    throw err;
  }
  initial = applyDrawingAssetOverrides(mergeRetainedSvgAssets(initial, params.currentSvgAssets), overrides);
  const outcome = await verifyAndAutoRepairCode({
    config: params.config,
    initialResult: initial,
    retainedSvgAssets: params.mode === 'iterate' ? params.currentSvgAssets : undefined,
    maxRetries: maxRepairs,
    onStage: params.onStage,
    onUsageIncrement: params.onUsageIncrement,
    simRunner: params.simRunner,
    mediaForCode: params.mediaForCode,
    canContinue: ctx.canContinue,
    signal: params.signal,
    outputLocale: locale,
    onUsage: params.onUsage,
    maxCalls: Math.max(0, ctx.maxCalls - ctx.calls),
  });
  const res = applyDrawingAssetOverrides(outcome.result, overrides);
  const finalized = finalizeGenerationAssets(res, undefined, {
    policy: normalizeAssetPolicy(params.config.assetSourcePolicy),
    ideaText: params.userIdea,
    protectedKeys: (params.attachedDrawings || []).map((d) => d.assetKey),
  }).result;
  return { ...finalized, verified: outcome.verified, warnings: outcome.warnings, ...(outcome.cancelled ? { cancelled: true } : {}) };
}

export interface FixBugParams {
  config: LlmConfig;
  currentCode: string;
  currentName: string;
  currentSvgAssets?: Record<string, string>;
  currentControlsGuide?: LlmGenerationResult['controlsGuide'];
  currentSummary?: string;
  errorTraceback: string;
  outputLocale?: OutputLocale;
  signal?: AbortSignal;
  canContinue?: () => Promise<boolean>;
  onUsageIncrement?: () => Promise<number>;
  onUsage?: (usage: LlmUsage) => void;
  onStage?: (label: string) => void;
  mediaForCode?: (code: string) => SimMediaPayload;
  simRunner?: SimRunner;
  maxRepairs?: number;
}

/**
 * 一鍵修 Bug：先試本地自動修復（可能 0 次呼叫），修不了才用補丁請 LLM 修，再驗證。
 * 常見情況 1 次呼叫，且只回傳修改的片段（省輸出 token、不會順手改壞其他地方）。
 */
export async function runFixBugGeneration(params: FixBugParams): Promise<LlmGenerationResult> {
  const locale: OutputLocale = params.outputLocale ?? 'zh-Hant';
  const cur: LlmGenerationResult = {
    appName: params.currentName,
    kidSummary: params.currentSummary || '已經幫你修好囉！',
    controlsGuide: params.currentControlsGuide || { ...DEFAULT_META.controlsGuide },
    code: params.currentCode,
    svgAssets: params.currentSvgAssets,
  };
  const maxRepairs = params.maxRepairs ?? 2;
  const ctx: LlmCtx = {
    config: params.config,
    signal: params.signal,
    canContinue: params.canContinue,
    onUsageIncrement: params.onUsageIncrement,
    onUsage: params.onUsage,
    maxCalls: maxRepairs + 3,
    calls: 0,
    outputLocale: locale,
    outputFormat: 'fenced',
  };
  let first = cur;
  const local = autoFixPassportCode(cur.code);
  // 只有本地修復讓靜態錯誤消失、且原錯誤看起來是靜態問題時才省略 LLM；執行期錯誤仍交給 LLM 補丁
  const runtimeLike = /Error|Traceback|line \d+/i.test(params.errorTraceback) && !/靜態/.test(params.errorTraceback);
  if (local.changed && local.lint.ok && !runtimeLike) {
    first = { ...cur, code: local.code };
  } else {
    try {
      first = mergeRetainedSvgAssets(await llmFix(ctx, local.changed ? { ...cur, code: local.code } : cur, params.errorTraceback), params.currentSvgAssets);
    } catch (err) {
      if (err instanceof BudgetStop) throw new QuotaExhaustedError();
      if (isPipelineCancelled(err)) throw err instanceof PipelineCancelledError ? err : new PipelineCancelledError();
      throw err;
    }
  }
  const outcome = await verifyAndAutoRepairCode({
    config: params.config,
    initialResult: first,
    retainedSvgAssets: params.currentSvgAssets,
    maxRetries: Math.max(0, maxRepairs - 1),
    onStage: params.onStage,
    onUsageIncrement: params.onUsageIncrement,
    simRunner: params.simRunner,
    mediaForCode: params.mediaForCode,
    canContinue: params.canContinue,
    signal: params.signal,
    outputLocale: locale,
    onUsage: params.onUsage,
    maxCalls: Math.max(0, ctx.maxCalls - ctx.calls),
  });
  return { ...outcome.result, verified: outcome.verified, warnings: outcome.warnings, ...(outcome.cancelled ? { cancelled: true } : {}) };
}
