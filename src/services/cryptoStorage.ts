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

export async function setParentPin(pin: string | null): Promise<void> {
  if (!pin) {
    await setRawSetting(PIN_STORAGE_KEY, null);
    await setRawSetting(PIN_LOCKOUT_STORAGE_KEY, null);
    return;
  }
  if (!hasSubtle()) {
    // 非安全來源（非 HTTPS／localhost）沒有 WebCrypto：拒絕以明文儲存 PIN
    throw new Error('為保護家長 PIN，請使用 HTTPS 安全網址或 localhost 開啟本平台後再設定');
  }
  await setRawSetting(PIN_STORAGE_KEY, await hashPinV2(pin));
  await setRawSetting(PIN_LOCKOUT_STORAGE_KEY, null);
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
