// @vitest-environment node
// 使用 node 環境以取得完整 WebCrypto（PBKDF2）；setup.ts 仍會載入 fake-indexeddb
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  PIN_MAX_FREE_ATTEMPTS,
  decodeConfigFromQr,
  decodeConfigFromQrDetailed,
  encodeConfigForQr,
  hasParentPin,
  setParentPin,
  verifyParentPin,
  verifyParentPinDetailed,
} from '../src/services/cryptoStorage';
import { getRawSetting, resetDbConnectionForTest, setRawSetting } from '../src/services/db';

const PIN_KEY = 'ai_passport_parent_pin_v1';

function deleteDb(): Promise<void> {
  return new Promise((resolve) => {
    const req = indexedDB.deleteDatabase('ai-passport-kids-db');
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

describe('家長 PIN（PBKDF2 + 鎖定）', () => {
  beforeEach(async () => {
    resetDbConnectionForTest();
    await deleteDb();
  });

  it('新 PIN 以 PBKDF2 + 隨機鹽值儲存，可正確驗證', async () => {
    await setParentPin('246813');
    const stored = (await getRawSetting<Record<string, unknown>>(PIN_KEY))!;
    expect(stored.v).toBe(2);
    expect(stored.alg).toBe('PBKDF2-SHA256');
    expect(Number(stored.iter)).toBeGreaterThanOrEqual(100_000);
    expect(typeof stored.salt).toBe('string');
    expect(JSON.stringify(stored)).not.toContain('246813');
    expect(await hasParentPin()).toBe(true);
    expect(await verifyParentPin('246813')).toBe(true);
    expect(await verifyParentPin('1111')).toBe(false);
  });

  it('相同 PIN 兩次設定的鹽值不同', async () => {
    await setParentPin('135792');
    const a = (await getRawSetting<Record<string, unknown>>(PIN_KEY))!;
    await setParentPin('135792');
    const b = (await getRawSetting<Record<string, unknown>>(PIN_KEY))!;
    expect(a.salt).not.toBe(b.salt);
    expect(a.hash).not.toBe(b.hash);
  });

  it('舊版 SHA-256 雜湊仍可驗證，成功後自動升級成 PBKDF2', async () => {
    const legacy = createHash('sha256').update('ai-passport-pin:9999').digest('hex');
    await setRawSetting(PIN_KEY, legacy);
    expect(await verifyParentPin('0000')).toBe(false);
    expect(await getRawSetting(PIN_KEY)).toBe(legacy);
    expect(await verifyParentPin('9999')).toBe(true);
    const upgraded = (await getRawSetting<Record<string, unknown>>(PIN_KEY))!;
    expect(upgraded.v).toBe(2);
    expect(await verifyParentPin('9999')).toBe(true);
  });

  it('舊版 fallback: 明文 PIN 驗證成功後升級，不再保留明文', async () => {
    await setRawSetting(PIN_KEY, 'fallback:5555');
    expect(await verifyParentPin('5555')).toBe(true);
    expect(JSON.stringify(await getRawSetting(PIN_KEY))).not.toContain('5555');
  });

  it('連續失敗達上限後鎖定（即使輸入正確也拒絕），期限過後可再試；狀態持久化', async () => {
    await setParentPin('246813');
    const t0 = 1_000_000;
    for (let i = 1; i < PIN_MAX_FREE_ATTEMPTS; i++) {
      const r = await verifyParentPinDetailed('0000', t0);
      expect(r.ok).toBe(false);
      expect(r.locked).toBe(false);
      expect(r.attemptsLeft).toBe(PIN_MAX_FREE_ATTEMPTS - i);
    }
    const fifth = await verifyParentPinDetailed('0000', t0);
    expect(fifth.locked).toBe(true);
    expect(fifth.retryAfterMs).toBe(30_000);

    // 重新開啟資料庫連線（模擬重新整理頁面）後仍鎖定
    resetDbConnectionForTest();
    const during = await verifyParentPinDetailed('246813', t0 + 10_000);
    expect(during.ok).toBe(false);
    expect(during.locked).toBe(true);

    const after = await verifyParentPinDetailed('246813', t0 + 31_000);
    expect(after.ok).toBe(true);
    // 成功後失敗次數歸零
    const again = await verifyParentPinDetailed('0000', t0 + 32_000);
    expect(again.failures).toBe(1);
  });

  it('鎖定時間遞增', async () => {
    await setParentPin('246813');
    const t0 = 5_000_000;
    for (let i = 0; i < PIN_MAX_FREE_ATTEMPTS; i++) await verifyParentPinDetailed('0000', t0);
    const next = await verifyParentPinDetailed('0000', t0 + 31_000);
    expect(next.locked).toBe(true);
    expect(next.retryAfterMs).toBe(60_000);
  });

  it('未設定 PIN 時 verifyParentPin 回 true；清除 PIN 也清除鎖定', async () => {
    expect(await verifyParentPin('x')).toBe(true);
    await setParentPin('246813');
    await setParentPin(null);
    expect(await hasParentPin()).toBe(false);
  });
});

describe('QR 匯入嚴格驗證', () => {
  const base = { app: 'ai-passport-kids', v: 1, apiKey: 'sk-abc', model: 'gpt-4o-mini', dailyLimit: 30 };

  it('官方網域直接通過', () => {
    const qr = encodeConfigForQr({
      provider: 'openai',
      apiKey: 'sk-abc',
      model: 'gpt-4o-mini',
      baseUrl: 'https://api.openai.com/v1',
      dailyLimit: 30,
    });
    const r = decodeConfigFromQrDetailed(qr);
    expect(r.needsConfirmation).toBe(false);
    expect(decodeConfigFromQr(qr).baseUrl).toBe('https://api.openai.com/v1');
  });

  it('未知網域需要確認；舊 API 拒絕匯入（fail closed）', () => {
    const qr = JSON.stringify({ ...base, provider: 'openai', baseUrl: 'https://evil.example.com/v1' });
    const r = decodeConfigFromQrDetailed(qr);
    expect(r.needsConfirmation).toBe(true);
    expect(r.warnings[0].code).toBe('unknown-endpoint');
    expect(r.warnings[0].message).toContain('evil.example.com');
    expect(() => decodeConfigFromQr(qr)).toThrow(/暫停匯入/);
  });

  it('服務商與網域不一致需要確認', () => {
    const qr = JSON.stringify({ ...base, provider: 'gemini', baseUrl: 'https://api.deepseek.com' });
    expect(decodeConfigFromQrDetailed(qr).warnings[0].code).toBe('endpoint-provider-mismatch');
  });

  it('非 https 網址、不支援的服務商、錯誤格式一律拒絕', () => {
    expect(() => decodeConfigFromQrDetailed(JSON.stringify({ ...base, provider: 'openai', baseUrl: 'http://api.openai.com' }))).toThrow(/https/);
    expect(() => decodeConfigFromQrDetailed(JSON.stringify({ ...base, provider: 'evilcorp' }))).toThrow(/支援清單/);
    expect(() => decodeConfigFromQrDetailed('not json')).toThrow(/有效/);
    expect(() => decodeConfigFromQrDetailed(JSON.stringify({ ...base, provider: 'openai', apiKey: 'a b' }))).toThrow(/API Key/);
    expect(() => decodeConfigFromQrDetailed(JSON.stringify({ ...base, provider: 'openai', model: '<script>' }))).toThrow(/模型/);
    expect(() => decodeConfigFromQrDetailed(JSON.stringify({ ...base, provider: 'custom' }))).toThrow(/網址/);
  });

  it('dailyLimit 超出範圍時夾到 1–500 並提出警告', () => {
    const r = decodeConfigFromQrDetailed(JSON.stringify({ ...base, provider: 'deepseek', dailyLimit: 99999 }));
    expect(r.config.dailyLimit).toBe(500);
    expect(r.warnings.some((w) => w.code === 'daily-limit-adjusted')).toBe(true);
    expect(r.needsConfirmation).toBe(false);
    expect(() => decodeConfigFromQrDetailed(JSON.stringify({ ...base, provider: 'deepseek', dailyLimit: 'abc' }))).toThrow();
  });

  it('custom 端點即使網址為 https 也需要確認', () => {
    const r = decodeConfigFromQrDetailed(JSON.stringify({ ...base, provider: 'custom', baseUrl: 'https://my.server.tw/v1' }));
    expect(r.needsConfirmation).toBe(true);
  });
});
