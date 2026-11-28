import type { LlmConfig } from '../types/app';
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
  };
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
    return { ...DEFAULT_CONFIG, ...(JSON.parse(json) as Partial<LlmConfig>) };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

// 家長 PIN 雜湊儲存與驗證
async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode('ai-passport-pin:' + text);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return 'fallback:' + text;
}

export async function setParentPin(pin: string | null): Promise<void> {
  if (!pin) {
    await setRawSetting(PIN_STORAGE_KEY, null);
    return;
  }
  await setRawSetting(PIN_STORAGE_KEY, await sha256Hex(pin));
}

export async function hasParentPin(): Promise<boolean> {
  const stored = await getRawSetting<string | null>(PIN_STORAGE_KEY);
  return Boolean(stored);
}

export async function verifyParentPin(pin: string): Promise<boolean> {
  const stored = await getRawSetting<string | null>(PIN_STORAGE_KEY);
  if (!stored) return true;
  return stored === (await sha256Hex(pin));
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
  };
  return JSON.stringify(payload);
}

export function decodeConfigFromQr(rawText: string): LlmConfig {
  const parsed = JSON.parse(rawText) as Partial<QrKeySharePayload>;
  if (parsed.app !== 'ai-passport-kids' || !parsed.apiKey || !parsed.provider) {
    throw new Error('這不是有效的 AI Passport 家長設定 QR Code');
  }
  return {
    provider: parsed.provider,
    apiKey: parsed.apiKey,
    model: parsed.model || (parsed.provider === 'deepseek' ? 'deepseek-chat' : 'gemini-3.8-flash'),
    baseUrl: parsed.baseUrl || '',
    dailyLimit: parsed.dailyLimit || 40,
  };
}
