import type { LlmConfig, LlmGenerationResult, LlmProvider } from '../types/app';
import { finalizeGenerationAssets } from './assetPipeline';
import { sanitizeSvg } from './bitmapCompiler';
import { PASSPORT_SYSTEM_PROMPT } from './promptTemplates';

// 本機直連 LLM API 客戶端（支援 Gemini / DeepSeek / OpenAI / OpenRouter / 自訂相容端點與多模態圖片自審）
// 可靠性：所有請求都有逾時與可取消的 AbortSignal、429/5xx/網路錯誤指數退避重試、
// 檢查 finishReason（截斷／安全過濾）並回報 token 用量。

export interface ProviderPreset {
  label: string;
  defaultModel: string;
  models: string[];
  baseUrl: string;
  /** 此服務商「預設」是否支援看圖（未命中下方模型提示時採用） */
  supportsVision: boolean;
  /** 模型名稱含這些字串時視為支援看圖（優先於 supportsVision） */
  visionModelHints?: string[];
  /** 模型名稱含這些字串時視為純文字（visionModelHints 未命中時才檢查） */
  textOnlyModelHints?: string[];
}

export const PROVIDER_PRESETS: Record<LlmProvider, ProviderPreset> = {
  gemini: {
    label: 'Google Gemini',
    defaultModel: 'gemini-3.8-flash',
    models: [
      'gemini-3.8-flash',
      'gemini-flash-latest',
      'gemini-3.5-flash',
      'gemini-pro-latest',
      'gemini-3.1-pro-preview',
      'gemini-2.5-pro',
    ],
    baseUrl: 'https://generativelanguage.googleapis.com',
    supportsVision: true,
  },
  deepseek: {
    label: 'DeepSeek',
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-flash', 'deepseek-reasoner'],
    baseUrl: 'https://api.deepseek.com',
    // 預設模型 deepseek-chat 為純文字；deepseek-flash／VL 類模型才支援看圖
    supportsVision: false,
    visionModelHints: ['flash', 'vl', 'vision'],
  },
  openai: {
    label: 'OpenAI',
    defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o-mini', 'gpt-4o'],
    baseUrl: 'https://api.openai.com/v1',
    supportsVision: true,
  },
  openrouter: {
    label: 'OpenRouter',
    defaultModel: 'google/gemini-2.5-flash',
    models: ['google/gemini-2.5-flash', 'deepseek/deepseek-chat'],
    baseUrl: 'https://openrouter.ai/api/v1',
    supportsVision: true,
    visionModelHints: ['deepseek/deepseek-flash', 'deepseek-vl', 'vision'],
    textOnlyModelHints: ['deepseek'],
  },
  custom: {
    label: '自訂 OpenAI 相容端點',
    defaultModel: 'gpt-4o-mini',
    models: [],
    baseUrl: '',
    supportsVision: false,
    visionModelHints: ['vision', 'vl', '4o', 'flash', 'gemini'],
  },
};

// 看圖能力判斷：唯一資料來源是 PROVIDER_PRESETS（模型提示 > 服務商預設）
export function providerSupportsVision(provider: LlmProvider, model?: string): boolean {
  const preset = PROVIDER_PRESETS[provider];
  if (!preset) return false;
  const m = (model || preset.defaultModel || '').toLowerCase();
  if (preset.visionModelHints?.some((h) => m.includes(h))) return true;
  if (preset.textOnlyModelHints?.some((h) => m.includes(h))) return false;
  return preset.supportsVision;
}

// ---------------------------------------------------------------------------
// 錯誤型別
// ---------------------------------------------------------------------------

export type LlmErrorKind =
  | 'config'
  | 'timeout'
  | 'aborted'
  | 'network'
  | 'http'
  | 'max_tokens'
  | 'safety'
  | 'empty'
  | 'parse';

export class LlmError extends Error {
  kind: LlmErrorKind;
  status?: number;
  /** AI 回傳的原始文字（若有），供上層顯示「AI 的原始回答」或重試修復 */
  rawText?: string;
  finishReason?: string;
  constructor(kind: LlmErrorKind, message: string, extra?: { status?: number; rawText?: string; finishReason?: string }) {
    super(message);
    this.name = 'LlmError';
    this.kind = kind;
    this.status = extra?.status;
    this.rawText = extra?.rawText;
    this.finishReason = extra?.finishReason;
  }
}

/** JSON 解析失敗時拋出，rawText 保留 AI 原始回答 */
export class LlmResponseParseError extends LlmError {
  constructor(message: string, rawText: string) {
    super('parse', message, { rawText });
    this.name = 'LlmResponseParseError';
  }
}

const MSG_MAX_TOKENS =
  'AI 這次想寫的內容太長，還沒寫完就被截斷了。請把想法說得簡單一點，或分成兩次請 AI 幫忙。（家長：可改用輸出上限較大的模型）';
const MSG_SAFETY =
  'AI 覺得這個想法可能不太適合，所以沒有回答。換一個主題或說法試試看吧！（家長：服務商的安全過濾擋下了這次請求）';
const MSG_RECITATION = 'AI 的回答跟網路上已有的內容太像，被自動停止了。請換個說法再試一次！';
const MSG_TIMEOUT = 'AI 想太久了，等了很久都沒有回應。請檢查網路後再試一次！';
const MSG_ABORTED = '已經取消這次的 AI 請求。';
const MSG_NETWORK = '連不上 AI 服務，請檢查網路連線後再試一次！';

// ---------------------------------------------------------------------------
// 端點網址驗證：只允許 https（localhost／127.0.0.1／[::1] 例外，供本機開發）
// ---------------------------------------------------------------------------

function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === 'localhost' || h.endsWith('.localhost') || h === '127.0.0.1' || h === '[::1]' || h === '::1';
}

export function validateLlmBaseUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    return { ok: false, error: '請先填寫自訂端點網址 (Base URL)' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: '端點網址格式不正確，請填寫完整網址（例如 https://api.example.com/v1）' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: '端點網址不可包含帳號密碼' };
  }
  if (parsed.protocol === 'https:') return { ok: true, url: trimmed };
  if (parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)) return { ok: true, url: trimmed };
  return { ok: false, error: '為保護 API Key，端點網址必須是 https:// 開頭（僅本機 localhost 可用 http）' };
}

function resolveBaseUrl(config: LlmConfig): string {
  const preset = PROVIDER_PRESETS[config.provider];
  const raw = (config.baseUrl || '').trim() || preset.baseUrl;
  const v = validateLlmBaseUrl(raw);
  if (!v.ok) throw new LlmError('config', v.error);
  return v.url;
}

// ---------------------------------------------------------------------------
// 逾時、取消與重試
// ---------------------------------------------------------------------------

export const DEFAULT_LLM_TIMEOUT_MS = 90_000;
const DEFAULT_MAX_RETRIES = 2;
const MAX_RETRY_AFTER_MS = 20_000;

export interface LlmRequestOptions {
  /** 外部取消訊號（例如使用者按「取消」） */
  signal?: AbortSignal;
  /** 單次請求逾時，預設 90 秒 */
  timeoutMs?: number;
  /** 429／5xx／網路錯誤的重試次數，預設 2（逾時與使用者取消不重試） */
  maxRetries?: number;
  /** 退避基準毫秒數，預設 1000（第 n 次重試等待約 base × 2^n） */
  retryBaseDelayMs?: number;
}

/** 解析 Retry-After（秒數或 HTTP 日期），回傳毫秒；無法解析回傳 null */
export function parseRetryAfterMs(value: string | null | undefined, now = Date.now()): number | null {
  if (!value) return null;
  const v = value.trim();
  if (/^\d+(\.\d+)?$/.test(v)) return Math.round(Number(v) * 1000);
  const date = Date.parse(v);
  if (!Number.isNaN(date)) return Math.max(0, date - now);
  return null;
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new LlmError('aborted', MSG_ABORTED));
      return;
    }
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, Math.max(0, ms));
    const onAbort = () => {
      clearTimeout(t);
      reject(new LlmError('aborted', MSG_ABORTED));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 408 || (status >= 500 && status <= 599);
}

/**
 * 帶逾時／取消／退避重試的 fetch。
 * 回傳最後一次的 Response（可能是非 2xx，由呼叫端轉成友善錯誤）。
 */
export async function fetchWithRetry(
  url: string,
  init: RequestInit,
  opts: LlmRequestOptions = {}
): Promise<Response> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_LLM_TIMEOUT_MS;
  const maxRetries = Math.max(0, opts.maxRetries ?? DEFAULT_MAX_RETRIES);
  const baseDelay = Math.max(0, opts.retryBaseDelayMs ?? 1000);
  const external = opts.signal;

  for (let attempt = 0; ; attempt++) {
    if (external?.aborted) throw new LlmError('aborted', MSG_ABORTED);

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onExternalAbort = () => controller.abort();
    external?.addEventListener('abort', onExternalAbort, { once: true });

    let res: Response | undefined;
    let networkErr: unknown;
    try {
      res = await fetch(url, { ...init, signal: controller.signal });
    } catch (err) {
      networkErr = err;
    } finally {
      clearTimeout(timer);
      external?.removeEventListener('abort', onExternalAbort);
    }

    if (!res) {
      if (external?.aborted) throw new LlmError('aborted', MSG_ABORTED);
      if (timedOut) throw new LlmError('timeout', MSG_TIMEOUT);
      if (attempt < maxRetries) {
        await abortableSleep(baseDelay * 2 ** attempt + Math.random() * baseDelay * 0.25, external);
        continue;
      }
      const detail = networkErr instanceof Error ? `（${networkErr.message}）` : '';
      throw new LlmError('network', `${MSG_NETWORK}${detail}`);
    }

    if (!res.ok && typeof res.status === 'number' && isRetryableStatus(res.status) && attempt < maxRetries) {
      const retryAfter = parseRetryAfterMs(res.headers?.get?.('retry-after'));
      const wait =
        retryAfter !== null
          ? Math.min(MAX_RETRY_AFTER_MS, retryAfter)
          : baseDelay * 2 ** attempt + Math.random() * baseDelay * 0.25;
      // 釋放未讀取的回應主體
      try {
        await res.body?.cancel?.();
      } catch {
        // ignore
      }
      await abortableSleep(wait, external);
      continue;
    }
    return res;
  }
}

// ---------------------------------------------------------------------------
// Token 用量
// ---------------------------------------------------------------------------

export interface LlmUsage {
  provider: LlmProvider;
  model: string;
  promptTokens?: number;
  outputTokens?: number;
  /** 思考／推理 token（Gemini thoughtsTokenCount、OpenAI reasoning_tokens） */
  reasoningTokens?: number;
  totalTokens?: number;
}

let lastUsage: LlmUsage | null = null;

/** 取得最近一次 LLM 呼叫的 token 用量（無則為 null），供 UI 顯示 */
export function getLastLlmUsage(): LlmUsage | null {
  return lastUsage;
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

// ---------------------------------------------------------------------------
// JSON 抽取與容錯
// ---------------------------------------------------------------------------

/** 從 start（必須是 '{'）開始，考慮字串與跳脫字元找出對應的 '}'，找不到回傳 -1 */
function findBalancedObjectEnd(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** 修補常見的 LLM JSON 瑕疵：字串內未跳脫的換行／Tab 等控制字元 */
export function repairJsonText(text: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
        out += ch;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        out += ch;
        continue;
      }
      if (ch === '"') {
        inString = false;
        out += ch;
        continue;
      }
      if (ch === '\n') out += '\\n';
      else if (ch === '\r') out += '\\r';
      else if (ch === '\t') out += '\\t';
      else if (ch.charCodeAt(0) < 0x20) out += `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`;
      else out += ch;
      continue;
    }
    if (ch === '"') inString = true;
    out += ch;
  }
  return out;
}

function tryParseObject(candidate: string): { text: string; value: Record<string, unknown> } | null {
  for (const text of [candidate, repairJsonText(candidate)]) {
    try {
      const value = JSON.parse(text) as unknown;
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        return { text, value: value as Record<string, unknown> };
      }
    } catch {
      // 試下一種
    }
  }
  return null;
}

/** 找出文字中第一個可成功解析的 JSON 物件（字串感知括號配對 + 控制字元修補） */
function findParseableJsonObject(rawText: string): { text: string; value: Record<string, unknown> } | null {
  const trimmed = rawText.trim();
  let tries = 0;
  // 已配對但解析失敗的外層物件範圍內，不再嘗試其內層子物件（避免誤把 controls_guide 當成整份回答）
  let skipUntil = -1;
  let first: { text: string; value: Record<string, unknown> } | null = null;
  for (let i = trimmed.indexOf('{'); i !== -1 && tries < 40; i = trimmed.indexOf('{', i + 1)) {
    if (i <= skipUntil) continue;
    tries++;
    const end = findBalancedObjectEnd(trimmed, i);
    if (end === -1) continue;
    skipUntil = end;
    const parsed = tryParseObject(trimmed.slice(i, end + 1));
    if (!parsed) continue;
    // 優先採用含字串 code 欄位的物件（說明文字中的小範例物件不應蓋過真正的回答）
    if (typeof parsed.value.code === 'string') return parsed;
    if (!first) first = parsed;
  }
  return first;
}

export function extractJsonText(rawText: string): string {
  const found = findParseableJsonObject(rawText);
  if (found) return found.text;
  // 解析不出完整物件時退回舊行為（code fence → 第一個 { 到最後一個 }），一定回傳字串
  const trimmed = rawText.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*)\s*```/i);
  if (fenceMatch && fenceMatch[1] && fenceMatch[1].trim().startsWith('{')) {
    return fenceMatch[1].trim();
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

/** 從回答中找出獨立的 ```python 程式區塊（JSON 失敗時的容錯） */
function extractPythonFence(rawText: string): string | null {
  const m = rawText.match(/```(?:python|py|micropython)[ \t]*\r?\n([\s\S]*?)\r?\n```/i);
  if (m && m[1] && m[1].trim()) return m[1];
  return null;
}

// 素材：解析回應並套用素材後處理（characters 角色配方 → 組合器、AI 手繪品質把關、來源報告）
export function parseLlmJsonResponse(
  rawText: string,
  assetOptions?: { policy?: LlmConfig['assetSourcePolicy']; ideaText?: string }
): LlmGenerationResult {
  const { result, parsed } = parseLlmJsonResponseRaw(rawText);
  const characters = parsed ? parsed.characters : undefined;
  return finalizeGenerationAssets(result, characters, assetOptions).result;
}

function parseLlmJsonResponseRaw(rawText: string): { result: LlmGenerationResult; parsed: Record<string, unknown> | null } {
  let found = findParseableJsonObject(rawText);
  // 「小 JSON 中繼資料 + 獨立 ```python 區塊」格式（AI 管線工程師新增）：JSON 沒有 code 時改取程式區塊，
  // 並在挖掉程式區塊後的文字中找中繼資料，避免把程式裡的 dict 誤認為中繼資料
  const fencePy = extractPythonFence(rawText);
  if (fencePy && !(found && typeof found.value.code === 'string' && found.value.code.trim())) {
    const meta = findParseableJsonObject(rawText.replace(/```(?:python|py|micropython)[ \t]*\r?\n[\s\S]*?\r?\n```/i, ''));
    found = { text: meta?.text ?? '{}', value: { ...(meta?.value ?? {}), code: fencePy } };
  }
  let parsed: Record<string, unknown>;
  if (found) {
    parsed = found.value;
  } else {
    // 容錯：AI 沒照格式回 JSON，但有獨立的 ```python 區塊
    const py = extractPythonFence(rawText);
    if (py) {
      return {
        result: {
          appName: '我的新作品',
          kidSummary: '已經幫你完成這次的作品更新囉！',
          controlsGuide: { up: '向上／切換', down: '向下／切換', ok: '確認／開始' },
          code: py.replace(/\r\n/g, '\n'),
        },
        parsed: null,
      };
    }
    let reason = '找不到 JSON 物件';
    try {
      JSON.parse(extractJsonText(rawText));
    } catch (err) {
      reason = (err as Error).message;
    }
    throw new LlmResponseParseError(`AI 回傳格式解析失敗：${reason}`, rawText);
  }

  const rawCode = typeof parsed.code === 'string' ? parsed.code : '';
  if (!rawCode.trim()) {
    const err = new LlmResponseParseError('AI 回傳結果中缺少可執行的 code 程式碼', rawText);
    throw err;
  }

  const controls = (parsed.controls_guide as Record<string, unknown> | undefined) ?? {};
  // 解析選填的自訂 SVG 貼圖並進行 XSS/外部網址淨化
  let svgAssets: Record<string, string> | undefined;
  const rawSvgObj = parsed.svg_assets;
  if (rawSvgObj && typeof rawSvgObj === 'object' && !Array.isArray(rawSvgObj)) {
    const cleaned: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawSvgObj as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) {
        cleaned[String(k).trim()] = sanitizeSvg(v);
      }
    }
    if (Object.keys(cleaned).length > 0) {
      svgAssets = cleaned;
    }
  }

  return {
    result: {
      appName: String(parsed.app_name || '我的新作品').slice(0, 24),
      kidSummary: String(parsed.kid_summary || '已經幫你完成這次的作品更新囉！'),
      controlsGuide: {
        up: String(controls.up || '向上／切換'),
        down: String(controls.down || '向下／切換'),
        ok: String(controls.ok || '確認／開始'),
      },
      code: rawCode.replace(/\r\n/g, '\n'),
      svgAssets,
    },
    parsed,
  };
}

// ---------------------------------------------------------------------------
// 服務商呼叫
// ---------------------------------------------------------------------------

export interface LlmCallOptions extends LlmRequestOptions {
  systemPrompt?: string;
  imagesBase64?: string[];
  /**
   * 回應格式（AI 管線工程師新增）：預設 'json' 維持原行為（Gemini responseMimeType=application/json、
   * DeepSeek／OpenAI response_format=json_object）；'text' 不強制 JSON，供「小 JSON 中繼資料 + 獨立 ```python 區塊」
   * 與 SEARCH/REPLACE 補丁格式使用（JSON 模式下模型無法輸出 JSON 以外的區塊）。
   */
  responseFormat?: 'json' | 'text';
  temperature?: number;
  /** 最大輸出 token；未指定時依服務商／模型採寬鬆預設 */
  maxOutputTokens?: number;
  /** 每次呼叫完成後回報 token 用量 */
  onUsage?: (usage: LlmUsage) => void;
}

export interface LlmRawResult {
  text: string;
  /** 正規化後的結束原因：stop／length／safety／other／unknown */
  finishReason: 'stop' | 'length' | 'safety' | 'other' | 'unknown';
  /** 服務商原始 finishReason 字串 */
  rawFinishReason?: string;
  usage?: LlmUsage;
}

/** OpenAI 新一代推理模型（o 系列、gpt-5）：只接受 max_completion_tokens、不接受自訂 temperature */
export function isOpenAiReasoningModel(model: string): boolean {
  const m = model.toLowerCase().replace(/^openai\//, '');
  return /^o\d/.test(m) || m.startsWith('gpt-5');
}

function defaultMaxOutputTokens(provider: LlmProvider, model: string): number | undefined {
  const m = model.toLowerCase();
  switch (provider) {
    case 'gemini':
      // 思考 token 也計入 maxOutputTokens，因此給寬鬆上限
      return 32768;
    case 'deepseek':
      return m.includes('reasoner') ? 32768 : 8192;
    case 'openai':
      return isOpenAiReasoningModel(m) ? 32768 : 16384;
    case 'openrouter':
      return 16384;
    default:
      // 自訂端點的上限未知，避免送出過大的值被拒絕
      return undefined;
  }
}

function httpErrorMessage(label: string, status: number, errText: string): string {
  let hint = '';
  if (status === 401 || status === 403) hint = 'API Key 不正確或沒有權限，請家長到「家長設定」確認。';
  else if (status === 429) hint = 'AI 服務目前太忙或額度已用完，請稍等一下再試。';
  else if (status >= 500) hint = 'AI 服務暫時出問題，請稍後再試。';
  return `${label} API 錯誤 (${status})：${hint}${errText.slice(0, 220)}`;
}

function geminiFinishToError(reason: string | undefined, text: string): LlmError | null {
  if (!reason) return null;
  const r = reason.toUpperCase();
  if (r === 'MAX_TOKENS') return new LlmError('max_tokens', MSG_MAX_TOKENS, { rawText: text, finishReason: reason });
  if (r === 'RECITATION') return new LlmError('safety', MSG_RECITATION, { rawText: text, finishReason: reason });
  if (['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'IMAGE_SAFETY'].includes(r)) {
    return new LlmError('safety', MSG_SAFETY, { rawText: text, finishReason: reason });
  }
  return null;
}

function normalizeFinish(reason: string | undefined): LlmRawResult['finishReason'] {
  if (!reason) return 'unknown';
  const r = reason.toLowerCase();
  if (r === 'stop' || r === 'end_turn') return 'stop';
  if (r === 'length' || r === 'max_tokens') return 'length';
  if (r === 'content_filter' || r === 'safety' || r === 'prohibited_content' || r === 'blocklist' || r === 'spii') {
    return 'safety';
  }
  return 'other';
}

export const GEMINI_SAFETY_SETTINGS = [
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
];

async function callGemini(config: LlmConfig, userPrompt: string, options?: LlmCallOptions): Promise<LlmRawResult> {
  const model = config.model || PROVIDER_PRESETS.gemini.defaultModel;
  const base = resolveBaseUrl(config);
  const url = `${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const userParts: Array<Record<string, unknown>> = [{ text: userPrompt }];
  if (options?.imagesBase64 && options.imagesBase64.length > 0) {
    for (const rawB64 of options.imagesBase64) {
      const cleanB64 = rawB64.replace(/^data:image\/\w+;base64,/, '');
      if (cleanB64) {
        userParts.push({
          inlineData: {
            mimeType: 'image/png',
            data: cleanB64,
          },
        });
      }
    }
  }

  const generationConfig: Record<string, unknown> = {
    temperature: options?.temperature ?? 0.4,
  };
  if (options?.responseFormat !== 'text') generationConfig.responseMimeType = 'application/json';
  const maxOut = options?.maxOutputTokens ?? defaultMaxOutputTokens('gemini', model);
  if (maxOut) generationConfig.maxOutputTokens = maxOut;

  const res = await fetchWithRetry(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': config.apiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: options?.systemPrompt || PASSPORT_SYSTEM_PROMPT }],
        },
        contents: [
          {
            role: 'user',
            parts: userParts,
          },
        ],
        generationConfig,
        // 兒童平台：四個主要危害類別一律以 BLOCK_MEDIUM_AND_ABOVE 過濾（AI 管線工程師新增）
        safetySettings: GEMINI_SAFETY_SETTINGS,
      }),
    },
    options
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    if (res.status === 404) {
      throw new LlmError(
        'http',
        `找不到模型「${model}」或已下線，請到「家長設定」切換為 gemini-3.8-flash 或按「偵測可用模型」`,
        { status: 404 }
      );
    }
    throw new LlmError('http', httpErrorMessage('Gemini', res.status, errText), { status: res.status });
  }

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> }; finishReason?: string }>;
    promptFeedback?: { blockReason?: string };
    usageMetadata?: Record<string, unknown>;
  };

  let usage: LlmUsage | undefined;
  if (data.usageMetadata) {
    const u = data.usageMetadata;
    usage = {
      provider: 'gemini',
      model,
      promptTokens: num(u.promptTokenCount),
      outputTokens: num(u.candidatesTokenCount),
      reasoningTokens: num(u.thoughtsTokenCount),
      totalTokens: num(u.totalTokenCount),
    };
  }
  reportUsage(usage, options);

  if (!data.candidates || data.candidates.length === 0) {
    if (data.promptFeedback?.blockReason) {
      throw new LlmError('safety', MSG_SAFETY, { finishReason: data.promptFeedback.blockReason });
    }
    throw new LlmError('empty', 'Gemini API 沒有回傳內容');
  }

  const cand = data.candidates[0];
  const text = (cand.content?.parts || [])
    .filter((p) => !p.thought)
    .map((p) => p.text || '')
    .join('');
  const finishErr = geminiFinishToError(cand.finishReason, text);
  if (finishErr) throw finishErr;
  if (!text) {
    throw new LlmError('empty', 'Gemini API 沒有回傳內容', { finishReason: cand.finishReason });
  }
  return { text, finishReason: normalizeFinish(cand.finishReason), rawFinishReason: cand.finishReason, usage };
}

function reportUsage(usage: LlmUsage | undefined, options?: LlmCallOptions): void {
  if (!usage) return;
  lastUsage = usage;
  try {
    options?.onUsage?.(usage);
  } catch {
    // 回呼錯誤不影響主流程
  }
}

async function callOpenAiCompatible(
  config: LlmConfig,
  userPrompt: string,
  options?: LlmCallOptions
): Promise<LlmRawResult> {
  const preset = PROVIDER_PRESETS[config.provider];
  const base = resolveBaseUrl(config);
  const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  const model = config.model || preset.defaultModel;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${config.apiKey}`,
  };
  if (config.provider === 'openrouter') {
    headers['X-Title'] = 'AI Passport Kids Studio';
  }

  const canAttachVision =
    providerSupportsVision(config.provider, model) &&
    Boolean(options?.imagesBase64 && options.imagesBase64.length > 0);

  const userContent: unknown = canAttachVision
    ? [
        { type: 'text', text: userPrompt },
        ...(options?.imagesBase64 || []).map((rawB64) => ({
          type: 'image_url',
          image_url: {
            url: rawB64.startsWith('data:') ? rawB64 : `data:image/png;base64,${rawB64}`,
          },
        })),
      ]
    : userPrompt;

  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: 'system', content: options?.systemPrompt || PASSPORT_SYSTEM_PROMPT },
      { role: 'user', content: userContent },
    ],
  };
  const reasoningOpenAi =
    (config.provider === 'openai' || config.provider === 'openrouter' || config.provider === 'custom') &&
    isOpenAiReasoningModel(model);
  // deepseek-reasoner 與 OpenAI 推理模型不支援自訂 temperature；僅對一般對話模型啟用 temperature 與 json format
  if (!model.includes('reasoner') && !reasoningOpenAi) {
    body.temperature = options?.temperature ?? 0.4;
  }
  if (
    options?.responseFormat !== 'text' &&
    !model.includes('reasoner') &&
    (config.provider === 'deepseek' || config.provider === 'openai')
  ) {
    body.response_format = { type: 'json_object' };
  }
  const maxOut = options?.maxOutputTokens ?? defaultMaxOutputTokens(config.provider, model);
  if (maxOut) {
    // OpenAI 官方：max_tokens 已棄用且推理模型不接受，一律改用 max_completion_tokens
    if (config.provider === 'openai' || reasoningOpenAi) body.max_completion_tokens = maxOut;
    else body.max_tokens = maxOut;
  }

  const res = await fetchWithRetry(
    url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    },
    options
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new LlmError('http', httpErrorMessage(preset.label, res.status, errText), { status: res.status });
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | null; refusal?: string | null }; finish_reason?: string }>;
    usage?: Record<string, unknown>;
  };

  let usage: LlmUsage | undefined;
  if (data.usage) {
    const u = data.usage;
    const details = (u.completion_tokens_details as Record<string, unknown> | undefined) ?? {};
    usage = {
      provider: config.provider,
      model,
      promptTokens: num(u.prompt_tokens),
      outputTokens: num(u.completion_tokens),
      reasoningTokens: num(details.reasoning_tokens),
      totalTokens: num(u.total_tokens),
    };
  }
  reportUsage(usage, options);

  const choice = data.choices?.[0];
  const text = choice?.message?.content || '';
  const finish = choice?.finish_reason;
  const nf = normalizeFinish(finish);
  if (nf === 'length') {
    throw new LlmError('max_tokens', MSG_MAX_TOKENS, { rawText: text, finishReason: finish });
  }
  if (nf === 'safety' || (!text && choice?.message?.refusal)) {
    throw new LlmError('safety', MSG_SAFETY, { rawText: text, finishReason: finish });
  }
  if (!text) {
    throw new LlmError('empty', `${preset.label} 沒有回傳內容`, { finishReason: finish });
  }
  return { text, finishReason: nf, rawFinishReason: finish, usage };
}

/** 取得 LLM 原始回應與結束原因、token 用量（新 API） */
export async function callLlmRawTextDetailed(
  config: LlmConfig,
  userPrompt: string,
  options?: LlmCallOptions
): Promise<LlmRawResult> {
  if (!config.apiKey.trim()) {
    throw new LlmError('config', '請先請爸爸媽媽到右上角「家長設定」填入 API Key！');
  }
  return config.provider === 'gemini'
    ? await callGemini(config, userPrompt, options)
    : await callOpenAiCompatible(config, userPrompt, options);
}

// 取得 LLM 原始文字回應（供 Agent 第 1 步企劃階段使用）
export async function callLlmRawText(
  config: LlmConfig,
  userPrompt: string,
  options?: LlmCallOptions
): Promise<string> {
  return (await callLlmRawTextDetailed(config, userPrompt, options)).text;
}

export async function generatePassportCode(
  config: LlmConfig,
  userPrompt: string,
  options?: LlmCallOptions
): Promise<LlmGenerationResult & { usage?: LlmUsage }> {
  const raw = await callLlmRawTextDetailed(config, userPrompt, options);
  // 素材：依家長設定的素材來源政策整理 svg_assets／characters
  const result: LlmGenerationResult & { usage?: LlmUsage } = parseLlmJsonResponse(raw.text, {
    policy: config.assetSourcePolicy,
  });
  if (raw.usage) result.usage = raw.usage;
  return result;
}

export async function fetchAvailableGeminiModels(
  apiKey: string,
  baseUrl?: string,
  requestOptions?: LlmRequestOptions
): Promise<string[]> {
  if (!apiKey.trim()) {
    throw new Error('請先輸入 Gemini API Key');
  }
  const v = validateLlmBaseUrl((baseUrl || '').trim() || PROVIDER_PRESETS.gemini.baseUrl);
  if (!v.ok) throw new LlmError('config', v.error);
  const res = await fetchWithRetry(
    `${v.url}/v1beta/models`,
    {
      method: 'GET',
      headers: {
        'x-goog-api-key': apiKey.trim(),
      },
    },
    { timeoutMs: 20_000, maxRetries: 1, ...requestOptions }
  );
  if (!res.ok) {
    throw new Error(`無法取得模型列表 (${res.status})，請確認 API Key 是否正確`);
  }
  const data = (await res.json()) as {
    models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
  };
  const models = (data.models || [])
    .filter(
      (m) =>
        m.name &&
        m.name.includes('gemini') &&
        !m.name.includes('tts') &&
        !m.name.includes('image') &&
        (m.supportedGenerationMethods || []).includes('generateContent')
    )
    .map((m) => (m.name || '').replace(/^models\//, ''));
  return models;
}

export async function testLlmConnection(config: LlmConfig, requestOptions?: LlmRequestOptions): Promise<string> {
  if (!config.apiKey.trim()) {
    throw new Error('請先輸入 API Key');
  }
  // 與 callOpenAiCompatible 相同的守門：自訂端點未填網址或非 https 時，絕不送出金鑰
  const base = resolveBaseUrl(config);
  const reqOpts: LlmRequestOptions = { timeoutMs: 20_000, maxRetries: 0, ...requestOptions };

  if (config.provider === 'gemini') {
    const model = config.model || PROVIDER_PRESETS.gemini.defaultModel;
    const res = await fetchWithRetry(
      `${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': config.apiKey.trim(),
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: 'Reply with OK only.' }] }],
          // 思考型模型可能用完 token 而回空字串，但只要 HTTP 200 即代表金鑰與模型可用
          generationConfig: { maxOutputTokens: 16 },
        }),
      },
      reqOpts
    );
    if (!res.ok) {
      if (res.status === 404) {
        throw new Error(`模型「${model}」已不可用 (404)，請點「偵測可用模型」或改選 gemini-3.8-flash`);
      }
      throw new Error(`連線失敗 (${res.status})，請確認 API Key 或模型名稱`);
    }
    return `Gemini (${model}) 連線成功！`;
  }

  const preset = PROVIDER_PRESETS[config.provider];
  const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  const model = config.model || preset.defaultModel;
  const reasoning = isOpenAiReasoningModel(model);
  const body: Record<string, unknown> = {
    model,
    messages: [{ role: 'user', content: 'Reply OK' }],
  };
  if (config.provider === 'openai' || reasoning) body.max_completion_tokens = reasoning ? 64 : 10;
  else body.max_tokens = 10;

  const res = await fetchWithRetry(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey.trim()}`,
      },
      body: JSON.stringify(body),
    },
    reqOpts
  );
  if (!res.ok) {
    throw new Error(`連線失敗 (${res.status})，請確認 API Key 與端點設定`);
  }
  return `${preset.label} 連線成功！`;
}
