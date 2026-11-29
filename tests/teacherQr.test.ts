// @vitest-environment node
// 老師核發的補充次數 QR：簽發與驗證、錯誤密碼、過期、重複使用、竄改、沒有 K 的裝置、舊 PIN 補存 K；家長密碼規則
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  QR_CLOCK_SKEW_MS,
  QR_MAX_FREE_FAILURES,
  WeakPinError,
  canonicalJson,
  checkParentPinRules,
  createTeacherTopupQr,
  encodeConfigForQr,
  getDailyUsage,
  getParentPinStrength,
  getTeacherQrStatus,
  hasQrAuthKey,
  incrementDailyUsage,
  loadLlmConfig,
  redeemTeacherQr,
  saveLlmConfig,
  setParentPin,
  verifyParentPinDetailed,
} from '../src/services/cryptoStorage';
import { getRawSetting, resetDbConnectionForTest, setRawSetting } from '../src/services/db';

const PIN_KEY = 'ai_passport_parent_pin_v1';
const CLASS_PIN = '482915';

function deleteDb(): Promise<void> {
  return new Promise((resolve) => {
    const req = indexedDB.deleteDatabase('ai-passport-kids-db');
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

async function useUpQuota(n: number) {
  for (let i = 0; i < n; i++) await incrementDailyUsage();
}

describe('家長密碼規則（6–8 位數字，擋全部相同與連號）', () => {
  it('checkParentPinRules', () => {
    expect(checkParentPinRules('482915')).toBeNull();
    expect(checkParentPinRules('48291573')).toBeNull();
    expect(checkParentPinRules('1234')).toBe('length');
    expect(checkParentPinRules('12345')).toBe('length');
    expect(checkParentPinRules('123456789')).toBe('length');
    expect(checkParentPinRules('12a456')).toBe('digits');
    expect(checkParentPinRules('000000')).toBe('repeated');
    expect(checkParentPinRules('77777777')).toBe('repeated');
    expect(checkParentPinRules('123456')).toBe('sequence');
    expect(checkParentPinRules('654321')).toBe('sequence');
    expect(checkParentPinRules('34567890')).toBeNull(); // 9→0 不是連號
  });

  beforeEach(async () => {
    resetDbConnectionForTest();
    await deleteDb();
  });

  it('setParentPin 本身拒絕弱密碼（不能只靠介面）', async () => {
    await expect(setParentPin('1234')).rejects.toBeInstanceOf(WeakPinError);
    await expect(setParentPin('000000')).rejects.toThrow(/相同/);
    await expect(setParentPin('123456')).rejects.toThrow(/連號/);
    expect(await getRawSetting(PIN_KEY)).toBeFalsy();
  });

  it('舊的 4 位密碼仍可解鎖，但標記為弱密碼、不存核發金鑰', async () => {
    const legacy = createHash('sha256').update('ai-passport-pin:9999').digest('hex');
    await setRawSetting(PIN_KEY, legacy);
    expect(await getParentPinStrength()).toBe('unknown');
    expect((await verifyParentPinDetailed('9999')).ok).toBe(true);
    expect(await getParentPinStrength()).toBe('weak');
    expect(await hasQrAuthKey()).toBe(false);
    expect(await getTeacherQrStatus()).toBe('weak-pin');
  });
});

describe('老師補充次數 QR', () => {
  beforeEach(async () => {
    resetDbConnectionForTest();
    await deleteDb();
  });

  it('簽發 → 學生裝置驗證成功：次數歸零、可調整上限；QR 內沒有密碼明文', async () => {
    await setParentPin(CLASS_PIN);
    expect(await getTeacherQrStatus()).toBe('ready');
    await useUpQuota(5);
    const { text } = await createTeacherTopupQr({ classPin: CLASS_PIN, dailyLimit: 60 });
    expect(text).not.toContain(CLASS_PIN);
    const r = await redeemTeacherQr(text);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.used).toBe(0);
    expect(r.config.dailyLimit).toBe(60);
    expect(r.remaining).toBe(60);
    expect((await getDailyUsage()).count).toBe(0);
    expect((await loadLlmConfig()).dailyLimit).toBe(60);
  });

  it('錯誤的班級密碼 → bad-signature，連續失敗會暫停', async () => {
    await setParentPin(CLASS_PIN);
    const { text } = await createTeacherTopupQr({ classPin: '739164' });
    const r = await redeemTeacherQr(text);
    expect(r).toEqual({ ok: false, reason: 'bad-signature' });
    for (let i = 2; i < QR_MAX_FREE_FAILURES; i++) await redeemTeacherQr(text);
    const locked = await redeemTeacherQr(text);
    expect(locked.ok).toBe(false);
    expect(!locked.ok && locked.reason).toBe('locked');
    // 鎖定期間連正確的 QR 也先不收
    const good = await createTeacherTopupQr({ classPin: CLASS_PIN });
    const during = await redeemTeacherQr(good.text);
    expect(!during.ok && during.reason).toBe('locked');
    // 期限過後可以再用
    const after = await redeemTeacherQr(good.text, Date.now() + 61_000);
    expect(after.ok).toBe(true);
  });

  it('過期（超過容許的時鐘誤差）→ expired；誤差內仍可用', async () => {
    await setParentPin(CLASS_PIN);
    const t0 = Date.now();
    const a = await createTeacherTopupQr({ classPin: CLASS_PIN, validity: '10m' }, t0);
    const late = await redeemTeacherQr(a.text, a.exp + QR_CLOCK_SKEW_MS + 1);
    expect(late).toEqual({ ok: false, reason: 'expired' });
    const b = await createTeacherTopupQr({ classPin: CLASS_PIN, validity: '10m' }, t0);
    expect((await redeemTeacherQr(b.text, b.exp + QR_CLOCK_SKEW_MS - 1000)).ok).toBe(true);
  });

  it('同一張 QR 在同一台只能用一次', async () => {
    await setParentPin(CLASS_PIN);
    const { text } = await createTeacherTopupQr({ classPin: CLASS_PIN });
    expect((await redeemTeacherQr(text)).ok).toBe(true);
    expect(await redeemTeacherQr(text)).toEqual({ ok: false, reason: 'used' });
    // 模擬重新整理後仍記得
    resetDbConnectionForTest();
    expect(await redeemTeacherQr(text)).toEqual({ ok: false, reason: 'used' });
  });

  it('同時掃到兩次（相機連續回呼）也只會成功一次', async () => {
    await setParentPin(CLASS_PIN);
    const { text } = await createTeacherTopupQr({ classPin: CLASS_PIN });
    const [x, y] = await Promise.all([redeemTeacherQr(text), redeemTeacherQr(text)]);
    expect([x.ok, y.ok].filter(Boolean).length).toBe(1);
  });

  it('被竄改（改上限、改期限、改 nonce）→ bad-signature；只是欄位順序不同仍然有效', async () => {
    await setParentPin(CLASS_PIN);
    const { text } = await createTeacherTopupQr({ classPin: CLASS_PIN, dailyLimit: 30 });
    const obj = JSON.parse(text);
    for (const mutate of [
      (o: any) => (o.payload.dailyLimit = 500),
      (o: any) => (o.exp = o.exp + 3600_000),
      (o: any) => (o.nonce = o.nonce.slice(0, -2) + 'AA'),
      (o: any) => (o.payload.reset = false),
    ]) {
      const c = JSON.parse(text);
      mutate(c);
      expect(await redeemTeacherQr(JSON.stringify(c))).toEqual({ ok: false, reason: 'bad-signature' });
      await setRawSetting('ai_passport_qr_fail_lockout_v1', null);
    }
    // 鍵名順序打亂：正規化後簽章相同
    const shuffled = { mac: obj.mac, exp: obj.exp, payload: { dailyLimit: 30, reset: true }, nonce: obj.nonce, kind: obj.kind, v: obj.v, app: obj.app };
    expect(canonicalJson(shuffled).length).toBeGreaterThan(0);
    expect((await redeemTeacherQr(JSON.stringify(shuffled))).ok).toBe(true);
  });

  it('沒有設定家長密碼的裝置 → no-pin（免解鎖掃描不開放）', async () => {
    const { text } = await createTeacherTopupQr({ classPin: CLASS_PIN });
    expect(await redeemTeacherQr(text)).toEqual({ ok: false, reason: 'no-pin' });
    expect(await getTeacherQrStatus()).toBe('no-pin');
  });

  it('舊裝置：已設 PIN 但沒有 K → needs-unlock；用 PIN 解鎖一次後補存 K 就能用', async () => {
    // 模擬舊版：只有 PIN 雜湊，沒有核發金鑰與強弱紀錄
    await setParentPin(CLASS_PIN);
    await setRawSetting('ai_passport_qr_auth_key_v1', null);
    await setRawSetting('ai_passport_parent_pin_meta_v1', null);
    const { text } = await createTeacherTopupQr({ classPin: CLASS_PIN });
    expect(await redeemTeacherQr(text)).toEqual({ ok: false, reason: 'needs-unlock' });
    // 錯的 PIN 不會補存
    expect((await verifyParentPinDetailed('739164')).ok).toBe(false);
    expect(await hasQrAuthKey()).toBe(false);
    expect((await verifyParentPinDetailed(CLASS_PIN)).ok).toBe(true);
    expect(await hasQrAuthKey()).toBe(true);
    expect((await redeemTeacherQr(text)).ok).toBe(true);
  });

  it('清除密碼會一併清掉 K；換密碼後舊密碼核發的 QR 失效', async () => {
    await setParentPin(CLASS_PIN);
    const old = await createTeacherTopupQr({ classPin: CLASS_PIN });
    await setParentPin('739164');
    expect(await redeemTeacherQr(old.text)).toEqual({ ok: false, reason: 'bad-signature' });
    await setParentPin(null);
    expect(await hasQrAuthKey()).toBe(false);
  });

  it('老師端的班級密碼也必須符合規則', async () => {
    await expect(createTeacherTopupQr({ classPin: '1234' })).rejects.toBeInstanceOf(WeakPinError);
    await expect(createTeacherTopupQr({ classPin: '123456' })).rejects.toBeInstanceOf(WeakPinError);
  });

  it('帶入金鑰與模型設定：QR 內是密文；官方網域直接採用，可疑網域拒絕', async () => {
    await setParentPin(CLASS_PIN);
    await saveLlmConfig({ provider: 'gemini', apiKey: 'old-key', model: 'm', dailyLimit: 40 });
    const ok = await createTeacherTopupQr({
      classPin: CLASS_PIN,
      config: { provider: 'openai', apiKey: 'sk-teacher-123456', model: 'gpt-4o-mini', baseUrl: 'https://api.openai.com/v1' },
    });
    expect(ok.text).not.toContain('sk-teacher-123456');
    const r = await redeemTeacherQr(ok.text);
    expect(r.ok).toBe(true);
    const cfg = await loadLlmConfig();
    expect(cfg.apiKey).toBe('sk-teacher-123456');
    expect(cfg.provider).toBe('openai');
    expect(cfg.dailyLimit).toBe(40);

    const evil = await createTeacherTopupQr({
      classPin: CLASS_PIN,
      config: { provider: 'openai', apiKey: 'sk-x', model: 'gpt-4o-mini', baseUrl: 'https://evil.example.com/v1' },
    });
    expect(await redeemTeacherQr(evil.text)).toEqual({ ok: false, reason: 'unsafe-config' });
    expect((await loadLlmConfig()).apiKey).toBe('sk-teacher-123456');
  });

  it('家長設定 QR（未簽章）與其他內容會被辨認出來', async () => {
    await setParentPin(CLASS_PIN);
    const settings = encodeConfigForQr({ provider: 'gemini', apiKey: 'k', model: 'm', dailyLimit: 40 });
    expect(await redeemTeacherQr(settings)).toEqual({ ok: false, reason: 'settings-qr' });
    expect(await redeemTeacherQr('https://example.com')).toEqual({ ok: false, reason: 'not-app-qr' });
    expect(await redeemTeacherQr(JSON.stringify({ app: 'ai-passport-kids', v: 3, kind: 'topup' }))).toEqual({ ok: false, reason: 'version' });
  });
});
