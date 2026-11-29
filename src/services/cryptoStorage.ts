import type { LlmConfig } from '../types/app';
import { normalizeAssetPolicy, setActiveAssetPolicy } from './assetPipeline';
import { getRawSetting, setRawSetting } from './db';

// 本機加密儲存與每日呼叫次數管理（零後端：金鑰僅存於此裝置 IndexedDB + AES-GCM）

const MASTER_KEY_ID = 'device_aes_master_key_v1';
const CONFIG_STORAGE_KEY = 'ai_passport_llm_config_enc_v1';
const PIN_STORAGE_KEY = 'ai_passport_parent_pin_v1';
const QUOTA_STORAGE_KEY = 'ai_passport_daily_quota_v1';

const DEFAULT_CONFIG: LlmConfig = {
  provider: 'gemini',
  apiKey: '',
  model: 'gemini-3.8-flash',
  baseUrl: '',
  dailyLimit: 40,
};

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function getOrCreateMasterKey(): Promise<CryptoKey | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    return null;
  }
  let raw = await getRawSetting<number[]>(MASTER_KEY_ID);
  if (!raw || raw.length !== 32) {
    const generated = crypto.getRandomValues(new Uint8Array(32));
    raw = Array.from(generated);
    await setRawSetting(MASTER_KEY_ID, raw);
  }
  return crypto.subtle.importKey(
    'raw',
    new Uint8Array(raw),
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptText(plain: string): Promise<string> {
  const key = await getOrCreateMasterKey();
  if (!key) {
    // 僅允許於自動化 jsdom 測試環境略過 WebCrypto；真實瀏覽器非安全來源必須拒絕明文/Base64 降級
    const isJsdom = typeof navigator !== 'undefined' && navigator.userAgent.includes('jsdom');
    if (!isJsdom) {
      throw new Error('為保護您的 API Key，請使用 HTTPS 安全網址或 localhost 開啟本平台後再儲存');
    }
    return 'plain:' + bytesToBase64(new TextEncoder().encode(plain));
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(plain);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data as BufferSource));
  return JSON.stringify({
    v: 1,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(cipher),
  });
}

async function decryptText(payload: string): Promise<string> {
  if (payload.startsWith('plain:')) {
    return new TextDecoder().decode(base64ToBytes(payload.slice(6)));
  }
  const parsed = JSON.parse(payload) as { iv: string; ct: string };
  const key = await getOrCreateMasterKey();
  if (!key) {
    throw new Error('無法讀取裝置解密金鑰');
  }
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(parsed.iv) as BufferSource },
    key,
    base64ToBytes(parsed.ct) as BufferSource
  );
  return new TextDecoder().decode(plain);
}

export async function saveLlmConfig(config: LlmConfig): Promise<void> {
  const normalized: LlmConfig = {
    provider: config.provider,
    apiKey: config.apiKey.trim(),
    model: config.model.trim(),
    baseUrl: config.baseUrl?.trim() || '',
    dailyLimit: Math.max(1, Math.min(500, Number(config.dailyLimit) || 40)),
    assetSourcePolicy: normalizeAssetPolicy(config.assetSourcePolicy),
  };
  // 同步給提示詞與素材管線（快速模式不經過管線參數也能套用家長設定）
  setActiveAssetPolicy(normalized.assetSourcePolicy);
  const encrypted = await encryptText(JSON.stringify(normalized));
  await setRawSetting(CONFIG_STORAGE_KEY, encrypted);
}

export async function loadLlmConfig(): Promise<LlmConfig> {
  const raw = await getRawSetting<string>(CONFIG_STORAGE_KEY);
  if (!raw) {
    return { ...DEFAULT_CONFIG };
  }
  try {
    const json = await decryptText(raw);
    const loaded: LlmConfig = { ...DEFAULT_CONFIG, ...(JSON.parse(json) as Partial<LlmConfig>) };
    loaded.assetSourcePolicy = normalizeAssetPolicy(loaded.assetSourcePolicy);
    setActiveAssetPolicy(loaded.assetSourcePolicy);
    return loaded;
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

// ---------------------------------------------------------------------------
// 家長 PIN：PBKDF2-SHA256（高迭代次數）+ 隨機鹽值，失敗次數限制與遞增鎖定（狀態持久化）
// ---------------------------------------------------------------------------

const PIN_LOCKOUT_STORAGE_KEY = 'ai_passport_parent_pin_lockout_v1';
/** PBKDF2 迭代次數：低階平板約 0.3–1 秒；4 位數 PIN 的實際防護主要靠下方的失敗鎖定 */
export const PIN_PBKDF2_ITERATIONS = 150_000;
/** 連續失敗幾次後開始鎖定 */
export const PIN_MAX_FREE_ATTEMPTS = 5;
const PIN_LOCK_BASE_MS = 30_000;
const PIN_LOCK_MAX_MS = 60 * 60 * 1000;

interface StoredPinV2 {
  v: 2;
  alg: 'PBKDF2-SHA256';
  iter: number;
  salt: string;
  hash: string;
}

interface PinLockoutState {
  failures: number;
  lockedUntil: number;
}

function hasSubtle(): boolean {
  return typeof crypto !== 'undefined' && Boolean(crypto.subtle);
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function constantTimeEqualStr(a: string, b: string): boolean {
  return constantTimeEqual(new TextEncoder().encode(a), new TextEncoder().encode(b));
}

async function pbkdf2(pin: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    keyMaterial,
    256
  );
  return new Uint8Array(bits);
}

async function hashPinV2(pin: string, iterations: number = PIN_PBKDF2_ITERATIONS): Promise<StoredPinV2> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(pin, salt, iterations);
  return { v: 2, alg: 'PBKDF2-SHA256', iter: iterations, salt: bytesToBase64(salt), hash: bytesToBase64(hash) };
}

// 舊版格式：sha256('ai-passport-pin:' + pin) 的十六進位字串
async function legacySha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode('ai-passport-pin:' + text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function isStoredPinV2(v: unknown): v is StoredPinV2 {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return o.v === 2 && typeof o.salt === 'string' && typeof o.hash === 'string' && typeof o.iter === 'number';
}

/** 比對 PIN；回傳是否正確與是否需要升級成新格式 */
async function matchStoredPin(stored: unknown, pin: string): Promise<{ ok: boolean; needsUpgrade: boolean }> {
  if (isStoredPinV2(stored)) {
    if (!hasSubtle()) return { ok: false, needsUpgrade: false };
    const iter = Math.max(1, Math.min(10_000_000, Math.floor(stored.iter)));
    const derived = await pbkdf2(pin, base64ToBytes(stored.salt), iter);
    const ok = constantTimeEqual(derived, base64ToBytes(stored.hash));
    return { ok, needsUpgrade: ok && iter < PIN_PBKDF2_ITERATIONS };
  }
  if (typeof stored === 'string') {
    if (stored.startsWith('fallback:')) {
      // 舊版在非安全來源留下的明文 PIN：仍可驗證（避免家長被鎖在外面），成功後若環境允許就升級
      return { ok: constantTimeEqualStr(stored.slice(9), pin), needsUpgrade: true };
    }
    if (/^[0-9a-f]{64}$/.test(stored) && hasSubtle()) {
      return { ok: constantTimeEqualStr(stored, await legacySha256Hex(pin)), needsUpgrade: true };
    }
  }
  return { ok: false, needsUpgrade: false };
}

async function loadLockout(): Promise<PinLockoutState> {
  const raw = await getRawSetting<PinLockoutState>(PIN_LOCKOUT_STORAGE_KEY);
  if (!raw || typeof raw !== 'object') return { failures: 0, lockedUntil: 0 };
  return {
    failures: Math.max(0, Math.floor(Number(raw.failures) || 0)),
    lockedUntil: Math.max(0, Number(raw.lockedUntil) || 0),
  };
}

function lockDurationMs(failures: number): number {
  if (failures < PIN_MAX_FREE_ATTEMPTS) return 0;
  return Math.min(PIN_LOCK_MAX_MS, PIN_LOCK_BASE_MS * 2 ** (failures - PIN_MAX_FREE_ATTEMPTS));
}

// ---------------------------------------------------------------------------
// 家長／班級密碼規則：新設定或變更時必須是 6–8 位純數字，且不能全部相同或連號。
// 既有的 4–5 位舊密碼仍可解鎖（不把家長鎖在外面），但無法使用「老師補充次數 QR」。
// ---------------------------------------------------------------------------

export const PIN_MIN_LENGTH = 6;
export const PIN_MAX_LENGTH = 8;

/** 密碼不符合規則的原因：length = 位數不對、digits = 不是純數字、repeated = 全部相同、sequence = 連號 */
export type PinRuleIssue = 'length' | 'digits' | 'repeated' | 'sequence';

export function checkParentPinRules(pin: string): PinRuleIssue | null {
  const p = String(pin ?? '');
  if (!/^\d*$/.test(p)) return 'digits';
  if (p.length < PIN_MIN_LENGTH || p.length > PIN_MAX_LENGTH) return 'length';
  if (/^(\d)\1+$/.test(p)) return 'repeated';
  const d = p.split('').map(Number);
  const step = d[1] - d[0];
  if ((step === 1 || step === -1) && d.every((v, i) => i === 0 || v - d[i - 1] === step)) return 'sequence';
  return null;
}

export function isStrongParentPin(pin: string): boolean {
  return checkParentPinRules(pin) === null;
}

const PIN_RULE_MESSAGE: Record<PinRuleIssue, string> = {
  length: `家長密碼需要 ${PIN_MIN_LENGTH} 到 ${PIN_MAX_LENGTH} 位數字`,
  digits: '家長密碼只能是數字',
  repeated: '家長密碼不能每一位都相同（例如 000000）',
  sequence: '家長密碼不能是連號（例如 123456 或 654321）',
};

/** setParentPin 拒絕弱密碼時拋出的錯誤（帶有原因代碼，介面可依此翻譯） */
export class WeakPinError extends Error {
  readonly issue: PinRuleIssue;
  constructor(issue: PinRuleIssue) {
    super(PIN_RULE_MESSAGE[issue]);
    this.name = 'WeakPinError';
    this.issue = issue;
  }
}

/** 記錄「目前這組 PIN 是否為舊的弱密碼」（只能在家長輸入 PIN 時得知；不存 PIN 本身） */
const PIN_META_STORAGE_KEY = 'ai_passport_parent_pin_meta_v1';
interface PinMeta {
  weak: boolean;
}

export async function setParentPin(pin: string | null): Promise<void> {
  if (!pin) {
    await setRawSetting(PIN_STORAGE_KEY, null);
    await setRawSetting(PIN_LOCKOUT_STORAGE_KEY, null);
    await setRawSetting(PIN_META_STORAGE_KEY, null);
    // 拿掉密碼：班級核發金鑰與已用過的 QR 紀錄一併清除（舊密碼核發的 QR 立即失效）
    await clearQrAuthState();
    return;
  }
  const issue = checkParentPinRules(pin);
  if (issue) throw new WeakPinError(issue);
  if (!hasSubtle()) {
    // 非安全來源（非 HTTPS／localhost）沒有 WebCrypto：拒絕以明文儲存 PIN
    throw new Error('為保護家長 PIN，請使用 HTTPS 安全網址或 localhost 開啟本平台後再設定');
  }
  await setRawSetting(PIN_STORAGE_KEY, await hashPinV2(pin));
  await setRawSetting(PIN_LOCKOUT_STORAGE_KEY, null);
  await setRawSetting(PIN_META_STORAGE_KEY, { weak: false } satisfies PinMeta);
  // 換密碼：改存新的核發金鑰（舊密碼核發的 QR 不再有效），已用 nonce 清單也重來
  await clearQrAuthState();
  await storeQrAuthKey(await deriveQrAuthKeyBytes(pin));
}

/** 目前裝置上的家長密碼狀態：none = 沒設定；weak = 舊的 4–5 位密碼；ok = 符合規則；unknown = 舊版設定、尚未解鎖過無法判斷 */
export async function getParentPinStrength(): Promise<'none' | 'weak' | 'ok' | 'unknown'> {
  if (!(await hasParentPin())) return 'none';
  if (await hasQrAuthKey()) return 'ok';
  const meta = await getRawSetting<PinMeta>(PIN_META_STORAGE_KEY);
  if (meta && typeof meta === 'object') return meta.weak ? 'weak' : 'ok';
  return 'unknown';
}

export async function hasParentPin(): Promise<boolean> {
  const stored = await getRawSetting<unknown>(PIN_STORAGE_KEY);
  return Boolean(stored);
}

export interface PinVerifyResult {
  ok: boolean;
  /** 目前是否處於鎖定中（鎖定期間不會比對 PIN） */
  locked: boolean;
  /** 鎖定剩餘毫秒數 */
  retryAfterMs: number;
  /** 連續失敗次數 */
  failures: number;
  /** 進入鎖定前還可嘗試幾次（已鎖定時為 0） */
  attemptsLeft: number;
  /** 給家長看的說明文字（成功時為空字串） */
  message: string;
}

/** 詳細版 PIN 驗證：含失敗次數限制與遞增鎖定；不會拋錯 */
export async function verifyParentPinDetailed(pin: string, now: number = Date.now()): Promise<PinVerifyResult> {
  try {
    const stored = await getRawSetting<unknown>(PIN_STORAGE_KEY);
    if (!stored) {
      return { ok: true, locked: false, retryAfterMs: 0, failures: 0, attemptsLeft: PIN_MAX_FREE_ATTEMPTS, message: '' };
    }
    const lock = await loadLockout();
    // 時鐘被往回調時，鎖定期限不得超過一個最長鎖定時間
    const lockedUntil = Math.min(lock.lockedUntil, now + PIN_LOCK_MAX_MS);
    if (lockedUntil > now) {
      const retryAfterMs = lockedUntil - now;
      return {
        ok: false,
        locked: true,
        retryAfterMs,
        failures: lock.failures,
        attemptsLeft: 0,
        message: `PIN 錯誤太多次，請 ${Math.ceil(retryAfterMs / 1000)} 秒後再試`,
      };
    }
    const { ok, needsUpgrade } = await matchStoredPin(stored, pin);
    if (ok) {
      await setRawSetting(PIN_LOCKOUT_STORAGE_KEY, null);
      if (needsUpgrade && hasSubtle()) {
        // 驗證成功後自動升級成 PBKDF2 新格式
        await setRawSetting(PIN_STORAGE_KEY, await hashPinV2(pin));
      }
      // 只有「真的比對到已存的 PIN」才走到這裡：記下強弱，強密碼且還沒有核發金鑰時補存（舊裝置升級路徑）
      const strong = isStrongParentPin(pin);
      await setRawSetting(PIN_META_STORAGE_KEY, { weak: !strong } satisfies PinMeta);
      if (strong && hasSubtle() && !(await hasQrAuthKey())) {
        await storeQrAuthKey(await deriveQrAuthKeyBytes(pin));
      }
      return { ok: true, locked: false, retryAfterMs: 0, failures: 0, attemptsLeft: PIN_MAX_FREE_ATTEMPTS, message: '' };
    }
    const failures = lock.failures + 1;
    const duration = lockDurationMs(failures);
    await setRawSetting(PIN_LOCKOUT_STORAGE_KEY, { failures, lockedUntil: duration > 0 ? now + duration : 0 });
    const attemptsLeft = Math.max(0, PIN_MAX_FREE_ATTEMPTS - failures);
    return {
      ok: false,
      locked: duration > 0,
      retryAfterMs: duration,
      failures,
      attemptsLeft,
      message:
        duration > 0
          ? `PIN 錯誤太多次，請 ${Math.ceil(duration / 1000)} 秒後再試`
          : `PIN 碼不正確，還可以再試 ${attemptsLeft} 次`,
    };
  } catch {
    return { ok: false, locked: false, retryAfterMs: 0, failures: 0, attemptsLeft: 0, message: '無法驗證 PIN，請重新整理後再試' };
  }
}

/** 相容舊 API：回傳 boolean、永不拋錯（鎖定中一律回 false） */
export async function verifyParentPin(pin: string): Promise<boolean> {
  return (await verifyParentPinDetailed(pin)).ok;
}

// 每日 API 呼叫額度控管（避免兒童誤觸無限呼叫消耗家長費用）
function getTodayStr(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export async function getDailyUsage(): Promise<{ date: string; count: number }> {
  const today = getTodayStr();
  const stored = await getRawSetting<{ date: string; count: number }>(QUOTA_STORAGE_KEY);
  if (!stored || stored.date !== today) {
    return { date: today, count: 0 };
  }
  return stored;
}

export async function incrementDailyUsage(): Promise<number> {
  const usage = await getDailyUsage();
  const next = { date: usage.date, count: usage.count + 1 };
  await setRawSetting(QUOTA_STORAGE_KEY, next);
  return next.count;
}

/** 直接設定今天的使用次數（老師補充次數 QR 用來歸零） */
export async function setDailyUsage(count: number): Promise<number> {
  const next = { date: getTodayStr(), count: Math.max(0, Math.floor(Number(count) || 0)) };
  await setRawSetting(QUOTA_STORAGE_KEY, next);
  return next.count;
}

export async function canMakeAiCall(limit: number): Promise<{ allowed: boolean; used: number; limit: number }> {
  const usage = await getDailyUsage();
  return {
    allowed: usage.count < limit,
    used: usage.count,
    limit,
  };
}

// 家長 QR Code 離線傳鑰 Payload 編解碼
export interface QrKeySharePayload {
  app: 'ai-passport-kids';
  v: 1;
  provider: LlmConfig['provider'];
  apiKey: string;
  model: string;
  baseUrl?: string;
  dailyLimit: number;
  assetSourcePolicy?: LlmConfig['assetSourcePolicy'];
}

export function encodeConfigForQr(config: LlmConfig): string {
  const payload: QrKeySharePayload = {
    app: 'ai-passport-kids',
    v: 1,
    provider: config.provider,
    apiKey: config.apiKey.trim(),
    model: config.model.trim(),
    baseUrl: config.baseUrl?.trim() || '',
    dailyLimit: config.dailyLimit,
    assetSourcePolicy: normalizeAssetPolicy(config.assetSourcePolicy),
  };
  return JSON.stringify(payload);
}

// QR 匯入嚴格驗證 ------------------------------------------------------------

const QR_PROVIDERS: ReadonlyArray<LlmConfig['provider']> = ['gemini', 'deepseek', 'openai', 'openrouter', 'custom'];

/** 已知官方服務商網域（與 llmClient 的 PROVIDER_PRESETS.baseUrl 一致） */
const KNOWN_PROVIDER_HOSTS: Record<Exclude<LlmConfig['provider'], 'custom'>, string> = {
  gemini: 'generativelanguage.googleapis.com',
  deepseek: 'api.deepseek.com',
  openai: 'api.openai.com',
  openrouter: 'openrouter.ai',
};

export type QrImportWarningCode =
  | 'unknown-endpoint'
  | 'endpoint-provider-mismatch'
  | 'daily-limit-adjusted'
  | 'custom-provider';

export interface QrImportWarning {
  code: QrImportWarningCode;
  /** 給家長看的說明 */
  message: string;
  /** true：必須由使用者明確確認後才可套用 */
  needsConfirmation: boolean;
}

export interface QrImportResult {
  config: LlmConfig;
  warnings: QrImportWarning[];
  /** 是否有任何需要使用者確認的可疑項目 */
  needsConfirmation: boolean;
}

function hostMatches(host: string, domain: string): boolean {
  return host === domain || host.endsWith('.' + domain);
}

/**
 * 嚴格解碼家長 QR Code：格式錯誤直接拋錯；可疑但可能合法的項目放在 warnings，
 * 呼叫端必須在 needsConfirmation 為 true 時顯示確認畫面（例如列出 API Key 會被送往的網域）。
 */
export function decodeConfigFromQrDetailed(rawText: string): QrImportResult {
  const invalid = () => new Error('這不是有效的 AI Passport 家長設定 QR Code');
  if (typeof rawText !== 'string' || rawText.length > 4096) throw invalid();
  let parsed: Partial<QrKeySharePayload>;
  try {
    parsed = JSON.parse(rawText) as Partial<QrKeySharePayload>;
  } catch {
    throw invalid();
  }
  if (!parsed || typeof parsed !== 'object' || parsed.app !== 'ai-passport-kids') throw invalid();
  if (parsed.v !== undefined && parsed.v !== 1) throw new Error('這個 QR Code 版本太新，請先更新本平台');
  if (typeof parsed.provider !== 'string' || !QR_PROVIDERS.includes(parsed.provider)) {
    throw new Error('QR Code 內的 AI 服務商不在支援清單中');
  }
  const provider = parsed.provider;
  const apiKey = typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '';
  // eslint-disable-next-line no-control-regex
  if (!apiKey || apiKey.length > 512 || /[\s\u0000-\u001f\u007f]/.test(apiKey)) {
    throw new Error('QR Code 內的 API Key 格式不正確');
  }
  const rawModel = typeof parsed.model === 'string' ? parsed.model.trim() : '';
  if (rawModel && (rawModel.length > 120 || !/^[\w.\-/:@]+$/.test(rawModel))) {
    throw new Error('QR Code 內的模型名稱格式不正確');
  }
  const model = rawModel || (provider === 'deepseek' ? 'deepseek-chat' : 'gemini-3.8-flash');

  const warnings: QrImportWarning[] = [];
  let baseUrl = '';
  const rawBase = typeof parsed.baseUrl === 'string' ? parsed.baseUrl.trim() : '';
  if (rawBase) {
    let url: URL;
    try {
      url = new URL(rawBase);
    } catch {
      throw new Error('QR Code 內的 AI 服務網址格式不正確');
    }
    if (url.protocol !== 'https:' || url.username || url.password) {
      throw new Error('QR Code 內的 AI 服務網址不是安全的 https:// 網址，已拒絕匯入');
    }
    baseUrl = rawBase.replace(/\/+$/, '');
    const host = url.hostname.toLowerCase();
    const matchedProvider = (Object.keys(KNOWN_PROVIDER_HOSTS) as Array<keyof typeof KNOWN_PROVIDER_HOSTS>).find((p) =>
      hostMatches(host, KNOWN_PROVIDER_HOSTS[p])
    );
    if (!matchedProvider) {
      warnings.push({
        code: 'unknown-endpoint',
        message: `API Key 將會傳送到「${host}」，這不是已知的官方 AI 服務網址。請家長確認這是你自己設定的服務。`,
        needsConfirmation: true,
      });
    } else if (provider !== 'custom' && matchedProvider !== provider) {
      warnings.push({
        code: 'endpoint-provider-mismatch',
        message: `服務商是 ${provider}，但網址屬於 ${matchedProvider}（${host}），請家長確認。`,
        needsConfirmation: true,
      });
    }
  } else if (provider === 'custom') {
    throw new Error('自訂端點的 QR Code 缺少 AI 服務網址');
  }
  if (provider === 'custom' && !warnings.some((w) => w.needsConfirmation)) {
    warnings.push({
      code: 'custom-provider',
      message: '這是自訂 OpenAI 相容端點設定，請家長確認網址正確。',
      needsConfirmation: true,
    });
  }

  let dailyLimit = 40;
  if (parsed.dailyLimit !== undefined && parsed.dailyLimit !== null) {
    const n = Number(parsed.dailyLimit);
    if (!Number.isFinite(n)) throw new Error('QR Code 內的每日次數上限格式不正確');
    const clamped = Math.max(1, Math.min(500, Math.round(n)));
    if (clamped !== n) {
      warnings.push({
        code: 'daily-limit-adjusted',
        message: `每日次數上限 ${n} 超出允許範圍，已調整為 ${clamped}`,
        needsConfirmation: false,
      });
    }
    dailyLimit = clamped;
  }

  return {
    config: {
      provider,
      apiKey,
      model,
      baseUrl,
      dailyLimit,
      assetSourcePolicy: normalizeAssetPolicy(parsed.assetSourcePolicy),
    },
    warnings,
    needsConfirmation: warnings.some((w) => w.needsConfirmation),
  };
}

/**
 * 相容舊 API：回傳 LlmConfig。舊呼叫端沒有確認畫面，因此遇到需要確認的可疑項目時「拒絕匯入」（fail closed）；
 * 要支援自訂網址請改用 decodeConfigFromQrDetailed 並顯示確認畫面。
 */
export function decodeConfigFromQr(rawText: string): LlmConfig {
  const result = decodeConfigFromQrDetailed(rawText);
  if (result.needsConfirmation) {
    const first = result.warnings.find((w) => w.needsConfirmation);
    throw new Error(`為保護 API Key 已暫停匯入：${first?.message ?? '設定內容需要家長確認'}`);
  }
  return result.config;
}

// ===========================================================================
// 老師核發的「補充次數 QR」（學生端免解鎖掃描，只有知道班級密碼的人核發的才有效）
//
// 協定（v2，kind = 'topup'）：
//   K   = PBKDF2-SHA256(班級密碼, 固定應用層鹽值 'ai-passport-qr-auth-v1', 300,000 次) → 32 bytes
//         老師端用輸入的班級密碼即時導出；學生裝置在「設定 PIN 時」或「下一次用 PIN 成功解鎖時」導出並只存 K（不存 PIN）。
//   QR  = { app, v: 2, kind: 'topup', payload: { reset, dailyLimit?, cfg? }, nonce, exp, mac }
//         cfg（金鑰與模型設定）以 AES-GCM 加密，加密金鑰 = SHA-256('ai-passport-qr-enc-v1' ‖ K)，
//         所以一般掃碼 App 讀到的只是密文，看不到 API Key。
//   mac = HMAC-SHA256(K, 其餘欄位依鍵名遞迴排序後的 JSON) 以 base64url 表示；學生端用 WebCrypto verify（常數時間）。
// 學生端檢查順序：長度 → 格式與版本 → 裝置有 K → 失敗鎖定 → 簽章 → 期限（容許 ±2 分鐘時鐘誤差、最長 24 小時）
//   → nonce 未在這台用過 → 設定內容通過既有 QR 安全規則 → 記下 nonce → 套用。只有「簽章錯誤」計入失敗次數。
// 已知限制：固定鹽值讓不同裝置能導出同一把 K，代價是拿到一張 QR 的人可以離線暴力猜密碼；
//   6–8 位數字（10^6–10^8 種）配 30 萬次 PBKDF2 只能拖慢、不能杜絕，請定期更換班級密碼。
// ===========================================================================

const QR_AUTH_KEY_STORAGE_KEY = 'ai_passport_qr_auth_key_v1';
const QR_NONCE_STORAGE_KEY = 'ai_passport_qr_used_nonces_v1';
const QR_FAIL_STORAGE_KEY = 'ai_passport_qr_fail_lockout_v1';
export const QR_AUTH_SALT = 'ai-passport-qr-auth-v1';
const QR_ENC_LABEL = 'ai-passport-qr-enc-v1';
export const QR_AUTH_ITERATIONS = 300_000;
/** 容許的時鐘誤差（老師與學生裝置時間不一定一致） */
export const QR_CLOCK_SKEW_MS = 2 * 60 * 1000;
/** 一張 QR 最長有效時間 */
export const QR_MAX_VALIDITY_MS = 24 * 60 * 60 * 1000;
/** 用過的 nonce 保留到 exp 之後 7 天（避免把時鐘往回調就讓舊 QR 復活） */
const QR_NONCE_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const QR_NONCE_MAX = 1000;
export const QR_MAX_FREE_FAILURES = 5;
const QR_LOCK_BASE_MS = 60_000;
const QR_LOCK_MAX_MS = 60 * 60 * 1000;
const QR_MAX_TEXT = 2048;

export type TeacherQrValidity = '10m' | '30m' | 'today';

export interface TeacherQrConfigPart {
  provider: LlmConfig['provider'];
  apiKey: string;
  model: string;
  baseUrl?: string;
  assetSourcePolicy?: LlmConfig['assetSourcePolicy'];
}

interface TopupPayload {
  /** 歸零今天的使用次數 */
  reset: boolean;
  /** 同時調整每日上限 */
  dailyLimit?: number;
  /** 同時帶入金鑰與模型設定（AES-GCM 密文） */
  cfg?: { iv: string; ct: string };
}

interface TeacherQrBody {
  app: 'ai-passport-kids';
  v: 2;
  kind: 'topup';
  payload: TopupPayload;
  nonce: string;
  exp: number;
}

function toB64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64Url(s: string): Uint8Array {
  const b = s.replace(/-/g, '+').replace(/_/g, '/');
  return base64ToBytes(b + '='.repeat((4 - (b.length % 4)) % 4));
}

/** 正規化序列：物件鍵名遞迴排序、略過 undefined；陣列保持順序 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

/** 由班級密碼導出核發金鑰 K（老師端與學生端導出結果相同） */
export async function deriveQrAuthKeyBytes(pin: string): Promise<Uint8Array> {
  return pbkdf2(pin, new TextEncoder().encode(QR_AUTH_SALT), QR_AUTH_ITERATIONS);
}

async function storeQrAuthKey(k: Uint8Array): Promise<void> {
  await setRawSetting(QR_AUTH_KEY_STORAGE_KEY, bytesToBase64(k));
}

async function loadQrAuthKey(): Promise<Uint8Array | null> {
  const raw = await getRawSetting<string>(QR_AUTH_KEY_STORAGE_KEY);
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const k = base64ToBytes(raw);
    return k.length === 32 ? k : null;
  } catch {
    return null;
  }
}

export async function hasQrAuthKey(): Promise<boolean> {
  return (await loadQrAuthKey()) !== null;
}

async function clearQrAuthState(): Promise<void> {
  await setRawSetting(QR_AUTH_KEY_STORAGE_KEY, null);
  await setRawSetting(QR_NONCE_STORAGE_KEY, null);
  await setRawSetting(QR_FAIL_STORAGE_KEY, null);
}

async function hmacKey(k: Uint8Array, usage: 'sign' | 'verify'): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', k as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);
}

async function encKey(k: Uint8Array, usage: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
  const label = new TextEncoder().encode(QR_ENC_LABEL);
  const material = new Uint8Array(label.length + k.length);
  material.set(label, 0);
  material.set(k, label.length);
  const digest = await crypto.subtle.digest('SHA-256', material as BufferSource);
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, [usage]);
}

/** 計算有效期限（毫秒時間戳）：10 分鐘、30 分鐘或「今天之內」（到老師裝置當地時間 23:59:59） */
export function teacherQrExpiry(validity: TeacherQrValidity, now: number = Date.now()): number {
  if (validity === '30m') return now + 30 * 60 * 1000;
  if (validity === 'today') {
    const d = new Date(now);
    d.setHours(23, 59, 59, 999);
    return Math.min(d.getTime(), now + QR_MAX_VALIDITY_MS);
  }
  return now + 10 * 60 * 1000;
}

export interface CreateTeacherQrOptions {
  /** 班級密碼（= 學生裝置上設定的家長 PIN；必須符合 6–8 位數字規則） */
  classPin: string;
  /** 歸零今天的使用次數（預設 true） */
  resetUsage?: boolean;
  /** 同時調整每日上限（1–500） */
  dailyLimit?: number;
  /** 同時帶入金鑰與模型設定 */
  config?: TeacherQrConfigPart;
  validity?: TeacherQrValidity;
}

/** 老師端：產生簽章過的補充次數 QR 內容 */
export async function createTeacherTopupQr(
  opts: CreateTeacherQrOptions,
  now: number = Date.now()
): Promise<{ text: string; exp: number }> {
  const issue = checkParentPinRules(opts.classPin);
  if (issue) throw new WeakPinError(issue);
  if (!hasSubtle()) throw new Error('這個瀏覽器不支援安全簽章，請使用 HTTPS 安全網址開啟');
  const reset = opts.resetUsage !== false;
  const payload: TopupPayload = { reset };
  if (opts.dailyLimit !== undefined) {
    const n = Math.round(Number(opts.dailyLimit));
    if (!Number.isFinite(n) || n < 1 || n > 500) throw new Error('每日上限需要在 1 到 500 之間');
    payload.dailyLimit = n;
  }
  const k = await deriveQrAuthKeyBytes(opts.classPin);
  if (opts.config) {
    const plain: TeacherQrConfigPart = {
      provider: opts.config.provider,
      apiKey: opts.config.apiKey.trim(),
      model: opts.config.model.trim(),
      baseUrl: opts.config.baseUrl?.trim() || '',
      assetSourcePolicy: normalizeAssetPolicy(opts.config.assetSourcePolicy),
    };
    if (!plain.apiKey) throw new Error('要帶入設定，請先填好 API Key');
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        await encKey(k, 'encrypt'),
        new TextEncoder().encode(JSON.stringify(plain)) as BufferSource
      )
    );
    payload.cfg = { iv: toB64Url(iv), ct: toB64Url(ct) };
  }
  if (!payload.reset && payload.dailyLimit === undefined && !payload.cfg) {
    throw new Error('請至少選一件要做的事');
  }
  const body: TeacherQrBody = {
    app: 'ai-passport-kids',
    v: 2,
    kind: 'topup',
    payload,
    nonce: toB64Url(crypto.getRandomValues(new Uint8Array(16))),
    exp: teacherQrExpiry(opts.validity ?? '10m', now),
  };
  const sig = new Uint8Array(
    await crypto.subtle.sign('HMAC', await hmacKey(k, 'sign'), new TextEncoder().encode(canonicalJson(body)) as BufferSource)
  );
  return { text: JSON.stringify({ ...body, mac: toB64Url(sig) }), exp: body.exp };
}

/** 學生裝置能不能用免解鎖掃描：ready = 可以；no-pin = 沒設家長密碼；needs-unlock = 舊裝置還沒用密碼解鎖過；weak-pin = 舊的短密碼 */
export type TeacherQrStatus = 'ready' | 'no-pin' | 'needs-unlock' | 'weak-pin';

export async function getTeacherQrStatus(): Promise<TeacherQrStatus> {
  if (!(await hasParentPin())) return 'no-pin';
  if (await hasQrAuthKey()) return 'ready';
  const meta = await getRawSetting<PinMeta>(PIN_META_STORAGE_KEY);
  if (meta && typeof meta === 'object' && meta.weak) return 'weak-pin';
  return 'needs-unlock';
}

export type TeacherQrFailReason =
  | 'not-app-qr' // 不是本平台的 QR
  | 'settings-qr' // 家長設定 QR（未簽章），要在家長設定頁匯入
  | 'version' // 版本不支援
  | TeacherQrStatus // no-pin／needs-unlock／weak-pin
  | 'locked' // 失敗太多次，暫停中
  | 'bad-signature' // 不是用這台的班級密碼核發的
  | 'expired'
  | 'used' // 這台已經用過這張
  | 'unsafe-config'; // 帶入的設定有可疑項目

export type TeacherQrRedeemResult =
  | {
      ok: true;
      /** 套用後今天的使用次數與設定 */
      used: number;
      config: LlmConfig;
      remaining: number;
      applied: { reset: boolean; dailyLimit: boolean; config: boolean };
    }
  | { ok: false; reason: Exclude<TeacherQrFailReason, 'ready'>; retryAfterMs?: number };

interface NonceRecord {
  n: string;
  exp: number;
}

async function loadNonces(now: number): Promise<NonceRecord[]> {
  const raw = await getRawSetting<NonceRecord[]>(QR_NONCE_STORAGE_KEY);
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (r) => r && typeof r.n === 'string' && typeof r.exp === 'number' && r.exp + QR_NONCE_KEEP_MS > now
  );
}

function qrLockMs(failures: number): number {
  if (failures < QR_MAX_FREE_FAILURES) return 0;
  return Math.min(QR_LOCK_MAX_MS, QR_LOCK_BASE_MS * 2 ** (failures - QR_MAX_FREE_FAILURES));
}

// 同一時間只處理一張（相機每一格畫面都可能回呼一次；避免兩次同時通過 nonce 檢查）
let redeemQueue: Promise<unknown> = Promise.resolve();

/** 學生端：驗證並套用老師的補充次數 QR（不需要解鎖家長設定；永不拋錯） */
export function redeemTeacherQr(rawText: string, now: number = Date.now()): Promise<TeacherQrRedeemResult> {
  const run = redeemQueue.then(() => redeemTeacherQrNow(rawText, now));
  redeemQueue = run.catch(() => undefined);
  return run;
}

async function redeemTeacherQrNow(rawText: string, now: number): Promise<TeacherQrRedeemResult> {
  try {
    if (typeof rawText !== 'string' || rawText.length > QR_MAX_TEXT) return { ok: false, reason: 'not-app-qr' };
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      return { ok: false, reason: 'not-app-qr' };
    }
    if (!parsed || typeof parsed !== 'object' || parsed.app !== 'ai-passport-kids') return { ok: false, reason: 'not-app-qr' };
    if (parsed.kind === undefined && (parsed.v === undefined || parsed.v === 1)) return { ok: false, reason: 'settings-qr' };
    if (parsed.v !== 2 || parsed.kind !== 'topup') return { ok: false, reason: 'version' };
    const { mac, ...rest } = parsed;
    const p = rest.payload as Record<string, unknown> | undefined;
    if (
      typeof mac !== 'string' ||
      typeof rest.nonce !== 'string' ||
      rest.nonce.length < 8 ||
      rest.nonce.length > 64 ||
      typeof rest.exp !== 'number' ||
      !Number.isFinite(rest.exp) ||
      !p ||
      typeof p !== 'object' ||
      typeof p.reset !== 'boolean'
    ) {
      return { ok: false, reason: 'not-app-qr' };
    }

    const status = await getTeacherQrStatus();
    if (status !== 'ready') return { ok: false, reason: status };
    const k = (await loadQrAuthKey())!;
    if (!hasSubtle()) return { ok: false, reason: 'needs-unlock' };

    // 失敗鎖定（時鐘往回調時，鎖定期限不超過一個最長鎖定時間）
    const failRaw = await getRawSetting<PinLockoutState>(QR_FAIL_STORAGE_KEY);
    const fail = {
      failures: Math.max(0, Math.floor(Number(failRaw?.failures) || 0)),
      lockedUntil: Math.min(Math.max(0, Number(failRaw?.lockedUntil) || 0), now + QR_LOCK_MAX_MS),
    };
    if (fail.lockedUntil > now) return { ok: false, reason: 'locked', retryAfterMs: fail.lockedUntil - now };

    let sigOk = false;
    try {
      sigOk = await crypto.subtle.verify(
        'HMAC',
        await hmacKey(k, 'verify'),
        fromB64Url(mac) as BufferSource,
        new TextEncoder().encode(canonicalJson(rest)) as BufferSource
      );
    } catch {
      sigOk = false;
    }
    if (!sigOk) {
      const failures = fail.failures + 1;
      const lock = qrLockMs(failures);
      await setRawSetting(QR_FAIL_STORAGE_KEY, { failures, lockedUntil: lock > 0 ? now + lock : 0 });
      return lock > 0 ? { ok: false, reason: 'locked', retryAfterMs: lock } : { ok: false, reason: 'bad-signature' };
    }
    await setRawSetting(QR_FAIL_STORAGE_KEY, null);

    const exp = rest.exp as number;
    if (now > exp + QR_CLOCK_SKEW_MS) return { ok: false, reason: 'expired' };
    // 期限比最長有效時間還遠：視為異常（例如老師裝置時鐘錯得離譜），一律不收
    if (exp - now > QR_MAX_VALIDITY_MS + QR_CLOCK_SKEW_MS) return { ok: false, reason: 'expired' };

    const nonces = await loadNonces(now);
    if (nonces.some((r) => r.n === rest.nonce)) return { ok: false, reason: 'used' };

    const current = await loadLlmConfig();
    let nextConfig: LlmConfig = { ...current };
    let dailyLimitApplied = false;
    if (p.dailyLimit !== undefined) {
      const n = Number(p.dailyLimit);
      if (!Number.isInteger(n) || n < 1 || n > 500) return { ok: false, reason: 'not-app-qr' };
      nextConfig.dailyLimit = n;
      dailyLimitApplied = true;
    }
    let configApplied = false;
    if (p.cfg !== undefined) {
      const cfg = p.cfg as { iv?: unknown; ct?: unknown };
      if (!cfg || typeof cfg.iv !== 'string' || typeof cfg.ct !== 'string') return { ok: false, reason: 'not-app-qr' };
      let plain: Partial<TeacherQrConfigPart>;
      try {
        const buf = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: fromB64Url(cfg.iv) as BufferSource },
          await encKey(k, 'decrypt'),
          fromB64Url(cfg.ct) as BufferSource
        );
        plain = JSON.parse(new TextDecoder().decode(buf)) as Partial<TeacherQrConfigPart>;
      } catch {
        return { ok: false, reason: 'unsafe-config' };
      }
      // 沿用家長設定 QR 的全部安全規則（https、已知服務商網域、金鑰與模型格式）；可疑項目一律拒絕
      try {
        const checked = decodeConfigFromQrDetailed(
          JSON.stringify({ ...plain, app: 'ai-passport-kids', v: 1, dailyLimit: nextConfig.dailyLimit })
        );
        if (checked.needsConfirmation) return { ok: false, reason: 'unsafe-config' };
        nextConfig = { ...nextConfig, ...checked.config, dailyLimit: nextConfig.dailyLimit };
        configApplied = true;
      } catch {
        return { ok: false, reason: 'unsafe-config' };
      }
    }

    // 全部通過：先記下 nonce（保證同一張在這台只能用一次），再套用
    const kept = [...nonces, { n: rest.nonce as string, exp }].slice(-QR_NONCE_MAX);
    await setRawSetting(QR_NONCE_STORAGE_KEY, kept);
    if (dailyLimitApplied || configApplied) await saveLlmConfig(nextConfig);
    const saved = dailyLimitApplied || configApplied ? await loadLlmConfig() : current;
    const used = p.reset ? await setDailyUsage(0) : (await getDailyUsage()).count;
    return {
      ok: true,
      used,
      config: saved,
      remaining: Math.max(0, saved.dailyLimit - used),
      applied: { reset: p.reset as boolean, dailyLimit: dailyLimitApplied, config: configApplied },
    };
  } catch {
    return { ok: false, reason: 'not-app-qr' };
  }
}
