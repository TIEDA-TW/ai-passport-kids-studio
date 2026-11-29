import React from 'react';
import QRCode from 'qrcode';
import { Check, Coins, Lock, QrCode, RefreshCw, ScanLine, ShieldAlert, ShieldCheck, Sparkles } from 'lucide-react';
import {
  canMakeAiCall,
  checkParentPinRules,
  createTeacherTopupQr,
  decodeConfigFromQrDetailed,
  encodeConfigForQr,
  getParentPinStrength,
  hasParentPin,
  incrementDailyUsage,
  PIN_MAX_LENGTH,
  setParentPin,
  verifyParentPinDetailed,
  WeakPinError,
  type PinRuleIssue,
  type QrImportResult,
  type TeacherQrValidity,
} from '../services/cryptoStorage';
import { ASSET_POLICY_OPTIONS, normalizeAssetPolicy } from '../services/assetPipeline';
import { PROVIDER_PRESETS, fetchAvailableGeminiModels, providerSupportsVision, testLlmConnection } from '../services/llmClient';
import type { LlmConfig, LlmProvider } from '../types/app';
import { Sheet } from '../ui-next/ds/Dialog';
import { FieldLabel, SelectInput, TextInput, inputClass } from '../ui-next/ds/Field';
import { GameButton } from '../ui-next/ds/GameButton';
import { Glyph } from '../ui-next/ds/Glyph';
import { isTraditionalChinese, t, useLocale, type UiLocale } from '../ui-next/i18n/locale';
import { localizeQrWarning, localizeThrown } from '../ui-next/i18n/serviceMessages';
import type { StringKey } from '../ui-next/i18n/strings';
import { cx } from '../ui-next/tokens';

interface ParentSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: LlmConfig;
  dailyUsed: number;
  onDailyUsageChange?: (nextCount: number) => void;
  onSaveConfig: (next: LlmConfig) => Promise<void>;
  /** 呼叫端已驗證過家長身分（例如新介面家長面板內再開設定）：直接顯示設定，不再問一次 */
  preUnlocked?: boolean;
  /** 通過家長驗證（含首次未設定金鑰時的免鎖）時呼叫；新介面用來打開家長面板 */
  onUnlocked?: () => void;
}

// QR 匯入確認：顯示 API Key 會被送到哪裡（服務商、網域、金鑰尾四碼）
function describeQrTarget(result: QrImportResult): { provider: string; host: string; keyTail: string } {
  const preset = PROVIDER_PRESETS[result.config.provider];
  const base = result.config.baseUrl || preset?.baseUrl || '';
  let host = base;
  try {
    host = new URL(base).hostname;
  } catch {
    // 保留原字串
  }
  return {
    provider: providerLabel(result.config.provider, preset?.label),
    host: host || t('ps.qrDefaultHost'),
    keyTail: result.config.apiKey.slice(-4),
  };
}

// 服務商名稱：品牌名稱不翻譯；只有「自訂」那一個是中文描述
function providerLabel(provider: string, label?: string): string {
  return provider === 'custom' ? t('ps.providerCustom') : (label ?? provider);
}

const POLICY_KEYS: Record<string, { label: StringKey; desc: StringKey }> = {
  'builtin-first': { label: 'ps.policy.builtin-first', desc: 'ps.policy.builtin-first.desc' },
  'builtin-only': { label: 'ps.policy.builtin-only', desc: 'ps.policy.builtin-only.desc' },
  'ai-free': { label: 'ps.policy.ai-free', desc: 'ps.policy.ai-free.desc' },
};

const PIN_ISSUE_KEY: Record<PinRuleIssue, StringKey> = {
  length: 'ps.pinIssue.length',
  digits: 'ps.pinIssue.digits',
  repeated: 'ps.pinIssue.repeated',
  sequence: 'ps.pinIssue.sequence',
};

/** 密碼規則的即時說明：空白顯示規則、不符合顯示原因、符合顯示「可以用」 */
function PinRuleHint({ value, id }: { value: string; id: string }) {
  const v = value.trim();
  const issue = v ? checkParentPinRules(v) : null;
  return (
    <p id={id} aria-live="polite" className={cx('mt-1.5 text-sm font-bold leading-snug', !v ? 'text-nx-muted' : issue ? 'text-nx-rose' : 'text-nx-green')}>
      {!v ? t('ps.pinRule') : issue ? `${t(PIN_ISSUE_KEY[issue])} · ${t('ps.pinRule')}` : `✓ ${t('ps.pinOk')}`}
    </p>
  );
}

function formatLeft(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}

function pinMessage(res: { locked: boolean; retryAfterMs: number; attemptsLeft: number; message: string }, locale: UiLocale): string {
  if (isTraditionalChinese(locale)) return res.message || t('ps.pinWrong');
  if (res.locked) return t('ps.pinLocked', { n: Math.ceil(res.retryAfterMs / 1000) });
  if (res.attemptsLeft > 0) return t('ps.pinLeft', { n: res.attemptsLeft });
  return t('ps.pinFail');
}

export const ParentSettingsModal: React.FC<ParentSettingsModalProps> = ({
  isOpen,
  onClose,
  config,
  dailyUsed,
  onDailyUsageChange,
  onSaveConfig,
  preUnlocked,
  onUnlocked,
}) => {
  const [locale] = useLocale();
  const trad = isTraditionalChinese(locale);
  const [unlocked, setUnlocked] = React.useState(false);
  const [pendingQr, setPendingQr] = React.useState<QrImportResult | null>(null);
  const [saving, setSaving] = React.useState(false);
  const onUnlockedRef = React.useRef(onUnlocked);
  onUnlockedRef.current = onUnlocked;
  React.useEffect(() => {
    if (isOpen && unlocked) onUnlockedRef.current?.();
  }, [isOpen, unlocked]);
  const [hasPin, setHasPin] = React.useState(false);
  const [mathChallenge, setMathChallenge] = React.useState({ a: 12, b: 4, ans: 48 });
  const [gateInput, setGateInput] = React.useState('');
  const [gateError, setGateError] = React.useState('');

  const [draft, setDraft] = React.useState<LlmConfig>(config);
  const [newPin, setNewPin] = React.useState('');
  const [testMsg, setTestMsg] = React.useState('');
  const [testing, setTesting] = React.useState(false);
  const [detectingModels, setDetectingModels] = React.useState(false);
  const [detectedGeminiModels, setDetectedGeminiModels] = React.useState<string[]>([]);
  const [qrDataUrl, setQrDataUrl] = React.useState('');
  const [scanning, setScanning] = React.useState(false);
  // 這台家長密碼的強度（舊的 4–5 位短密碼要提醒更換；也不能用來產生補充次數 QR）
  const [pinStrength, setPinStrength] = React.useState<'none' | 'weak' | 'ok' | 'unknown'>('none');
  // 老師的「補充次數 QR」
  const [tqReset, setTqReset] = React.useState(true);
  const [tqLimitOn, setTqLimitOn] = React.useState(false);
  const [tqLimit, setTqLimit] = React.useState(40);
  const [tqConfig, setTqConfig] = React.useState(false);
  const [tqPin, setTqPin] = React.useState('');
  const [tqValid, setTqValid] = React.useState<TeacherQrValidity>('10m');
  const [tqQr, setTqQr] = React.useState<{ url: string; exp: number } | null>(null);
  const [tqMsg, setTqMsg] = React.useState('');
  const [tqBusy, setTqBusy] = React.useState(false);
  const [clock, setClock] = React.useState(() => Date.now());

  React.useEffect(() => {
    if (!isOpen) {
      setUnlocked(false);
      setGateInput('');
      setGateError('');
      setTestMsg('');
      setQrDataUrl('');
      setScanning(false);
      setPendingQr(null);
      setTqQr(null);
      setTqPin('');
      setTqMsg('');
      return;
    }
    setDraft(config);
    if (preUnlocked) setUnlocked(true);
    void hasParentPin().then((flag) => {
      setHasPin(flag);
      // 若尚未填過任何 API Key，首次開啟免門鎖方便家長立即設定
      if (!config.apiKey.trim() && !flag) {
        setUnlocked(true);
      }
    });
    const a = 11 + Math.floor(Math.random() * 9);
    const b = 3 + Math.floor(Math.random() * 7);
    setMathChallenge({ a, b, ans: a * b });
  }, [isOpen, config, preUnlocked]);

  // 解鎖後讀取密碼強度（用 PIN 解鎖時 cryptoStorage 已記下強弱）
  React.useEffect(() => {
    if (!isOpen || !unlocked) return;
    void getParentPinStrength().then(setPinStrength).catch(() => setPinStrength('none'));
    setTqLimit(config.dailyLimit || 40);
  }, [isOpen, unlocked, config.dailyLimit]);

  // 補充次數 QR 倒數；過期自動收起
  React.useEffect(() => {
    if (!tqQr) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      setClock(now);
      if (now >= tqQr.exp) {
        setTqQr(null);
        setTqMsg(t('ps.tq.expired'));
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [tqQr]);

  // 關閉掃描器資源
  const scannerRef = React.useRef<{ stop: () => Promise<void>; clear: () => void } | null>(null);
  React.useEffect(() => {
    if (!scanning) {
      if (scannerRef.current) {
        void scannerRef.current.stop().catch(() => {});
        scannerRef.current = null;
      }
      return;
    }
    let cancelled = false;
    void import('html5-qrcode').then(async ({ Html5Qrcode }) => {
      if (cancelled) return;
      const qr = new Html5Qrcode('parent-qr-reader');
      scannerRef.current = qr;
      try {
        await qr.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 220, height: 220 } },
          (decoded) => {
            try {
              const result = decodeConfigFromQrDetailed(decoded);
              setScanning(false);
              if (result.needsConfirmation) {
                // 有可疑項目：先給家長看清楚金鑰會被送去哪裡，按「確認採用」才寫進草稿
                setPendingQr(result);
                setTestMsg('');
              } else {
                setDraft(result.config);
                const host = describeQrTarget(result).host;
                const notes = result.warnings.map((w) => localizeQrWarning(w, host, locale)).join(trad ? '；' : '; ');
                setTestMsg(`✓ ${t('ps.qrImported')}${notes ? `（${notes}）` : ''}`);
              }
            } catch (err) {
              setTestMsg(trad ? (err as Error).message : t('ps.qrErr'));
            }
          },
          () => {}
        );
      } catch {
        setTestMsg(t('ps.camErr'));
        setScanning(false);
      }
    });
    return () => {
      cancelled = true;
      if (scannerRef.current) {
        void scannerRef.current.stop().catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanning]);

  if (!isOpen) return null;

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (hasPin) {
      const res = await verifyParentPinDetailed(gateInput.trim());
      if (res.ok) {
        setUnlocked(true);
        setGateError('');
      } else {
        setGateInput('');
        setGateError(pinMessage(res, locale) || t('ps.pinWrong'));
      }
    } else {
      if (Number(gateInput.trim()) === mathChallenge.ans) {
        setUnlocked(true);
        setGateError('');
      } else {
        setGateError(t('ps.mathWrong'));
      }
    }
  };

  const handleProviderChange = (provider: LlmProvider) => {
    const preset = PROVIDER_PRESETS[provider];
    setDraft((prev) => ({
      ...prev,
      provider,
      model: preset.defaultModel,
      baseUrl: preset.baseUrl,
    }));
  };

  const handleGenerateQr = async () => {
    if (!draft.apiKey.trim()) {
      setTestMsg(t('ps.qrNeedKey'));
      return;
    }
    const payload = encodeConfigForQr(draft);
    const url = await QRCode.toDataURL(payload, { width: 220, margin: 2 });
    setQrDataUrl(url);
  };

  const handleSave = async () => {
    const pin = newPin.trim();
    // 新密碼不符合規則（6–8 位數字、不能全部相同或連號）：不存，留在畫面上說明（setParentPin 本身也會再檢查）
    const issue = pin ? checkParentPinRules(pin) : null;
    if (issue) {
      setTestMsg(`${t(PIN_ISSUE_KEY[issue])} · ${t('ps.pinRule')}`);
      return;
    }
    setSaving(true);
    try {
      await onSaveConfig(draft);
      if (pin) {
        await setParentPin(pin);
      }
      onClose();
    } catch (err) {
      // 例如非安全來源無法加密 PIN：設定已存，但 PIN 沒設成功，留在畫面上說明
      if (err instanceof WeakPinError) setTestMsg(`${t(PIN_ISSUE_KEY[err.issue])} · ${t('ps.pinRule')}`);
      else setTestMsg(trad ? (err as Error).message : t('ps.saveErr'));
    } finally {
      setSaving(false);
    }
  };

  const tqPinIssue = tqPin.trim() ? checkParentPinRules(tqPin.trim()) : 'length';
  const tqNothing = !tqReset && !tqLimitOn && !tqConfig;
  const tqBlocked = pinStrength === 'weak';
  const handleMakeTopupQr = async () => {
    setTqMsg('');
    if (tqNothing) {
      setTqMsg(t('ps.tq.nothing'));
      return;
    }
    if (tqConfig && !draft.apiKey.trim()) {
      setTqMsg(t('ps.qrNeedKey'));
      return;
    }
    setTqBusy(true);
    try {
      const { text, exp } = await createTeacherTopupQr({
        classPin: tqPin.trim(),
        resetUsage: tqReset,
        dailyLimit: tqLimitOn ? Math.max(1, Math.min(500, Math.round(Number(tqLimit) || 40))) : undefined,
        config: tqConfig
          ? { provider: draft.provider, apiKey: draft.apiKey, model: draft.model, baseUrl: draft.baseUrl, assetSourcePolicy: draft.assetSourcePolicy }
          : undefined,
        validity: tqValid,
      });
      const url = await QRCode.toDataURL(text, { width: 260, margin: 2, errorCorrectionLevel: 'M' });
      setClock(Date.now());
      setTqQr({ url, exp });
    } catch (err) {
      if (err instanceof WeakPinError) setTqMsg(`${t(PIN_ISSUE_KEY[err.issue])} · ${t('ps.pinRule')}`);
      else setTqMsg(t('ps.tq.err'));
    } finally {
      setTqBusy(false);
    }
  };

  const modelOptions =
    draft.provider === 'gemini' && detectedGeminiModels.length > 0
      ? detectedGeminiModels
      : PROVIDER_PRESETS[draft.provider].models;
  const selectValue = modelOptions.includes(draft.model) ? draft.model : '__custom__';
  const qrTarget = pendingQr ? describeQrTarget(pendingQr) : null;

  return (
    <div className="nx-root" style={{ display: 'contents' }}>
      <Sheet open={isOpen} title={t('ps.title')} onClose={onClose} wide>
        {!unlocked ? (
          <form onSubmit={handleUnlock} className="flex flex-col items-center gap-4 py-4 text-center">
            <Glyph icon={Lock} hue="purple" tile size={32} tileSize={64} />
            <h3 className="text-xl font-black text-nx-ink">
              {hasPin ? t('ps.gatePin') : t('ps.gateMath', { a: mathChallenge.a, b: mathChallenge.b })}
            </h3>
            <TextInput
              label={hasPin ? t('ps.gatePinPh') : t('ps.gateMathPh')}
              type={hasPin ? 'password' : 'number'}
              inputMode="numeric"
              value={gateInput}
              onChange={(e) => setGateInput(e.target.value)}
              autoFocus
              placeholder={hasPin ? t('ps.gatePinPh') : t('ps.gateMathPh')}
              className="!flex-none w-full max-w-[260px] text-center"
            />
            {gateError && (
              <p role="alert" className="text-base font-black text-nx-rose">
                {gateError}
              </p>
            )}
            <GameButton type="submit" tone="purple" size="lg" className="w-full max-w-[260px]">
              <Lock size={22} strokeWidth={2.5} aria-hidden="true" />
              {t('ps.unlock')}
            </GameButton>
          </form>
        ) : (
          <div className="flex flex-col gap-4">
            {/* 舊的 4–5 位短密碼：仍可解鎖，但醒目提醒更換（補充次數 QR 也需要 6 位數以上） */}
            {pinStrength === 'weak' && (
              <p role="alert" data-pin-weak="" className="flex items-start gap-2 rounded-2xl border-2 border-nx-rose/40 bg-nx-coral p-3 text-base font-black text-nx-ink">
                <ShieldAlert size={22} className="mt-0.5 shrink-0 text-nx-rose" aria-hidden="true" />
                {t('ps.pinWeakWarn')}
              </p>
            )}
            {/* 隱私聲明 */}
            <div className="space-y-2.5 rounded-2xl border-2 border-nx-edge bg-nx-mint p-3.5 text-nx-ink">
              {(
                [
                  [ShieldCheck, 'text-nx-green', 'ps.priv1t', 'ps.priv1'],
                  [ShieldAlert, 'text-nx-ember', 'ps.priv2t', 'ps.priv2'],
                  [Coins, 'text-nx-gold', 'ps.priv3t', 'ps.priv3'],
                ] as const
              ).map(([Icon, color, title, body]) => (
                <div key={title} className="flex items-start gap-2.5">
                  <Icon size={22} strokeWidth={2.4} className={cx('mt-0.5 shrink-0', color)} aria-hidden="true" />
                  <p className="text-[15px] font-bold leading-snug">
                    <span className="block text-base font-black">{t(title)}</span>
                    {t(body)}
                  </p>
                </div>
              ))}
            </div>

            {/* AI 服務商與模型 */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <FieldLabel htmlFor="ps-provider">{t('ps.provider')}</FieldLabel>
                <SelectInput
                  id="ps-provider"
                  value={draft.provider}
                  onChange={(e) => handleProviderChange(e.target.value as LlmProvider)}
                >
                  {Object.entries(PROVIDER_PRESETS).map(([key, info]) => (
                    <option key={key} value={key}>
                      {providerLabel(key, info.label)}
                    </option>
                  ))}
                </SelectInput>
              </div>

              <div>
                <FieldLabel
                  htmlFor="ps-model"
                  hint={
                    draft.provider === 'gemini' ? (
                      <GameButton
                        tone="white"
                        size="sm"
                        raised={false}
                        disabled={detectingModels || !draft.apiKey.trim()}
                        onClick={async () => {
                          setDetectingModels(true);
                          setTestMsg(t('ps.detecting'));
                          try {
                            const list = await fetchAvailableGeminiModels(draft.apiKey, draft.baseUrl);
                            setDetectedGeminiModels(list);
                            if (list.length > 0 && !list.includes(draft.model)) {
                              setDraft((prev) => ({ ...prev, model: list[0] }));
                            }
                            setTestMsg(`✓ ${t('ps.detected', { n: list.length })}`);
                          } catch (err) {
                            setTestMsg(trad ? (err as Error).message : localizeThrown(err, locale));
                          } finally {
                            setDetectingModels(false);
                          }
                        }}
                      >
                        <RefreshCw size={18} strokeWidth={2.5} className={detectingModels ? 'animate-spin' : ''} aria-hidden="true" />
                        {t('ps.detect')}
                      </GameButton>
                    ) : undefined
                  }
                >
                  {t('ps.model')}
                </FieldLabel>
                {modelOptions.length > 0 ? (
                  <div className="space-y-1.5">
                    <SelectInput
                      id="ps-model"
                      value={selectValue}
                      onChange={(e) => {
                        if (e.target.value !== '__custom__') {
                          setDraft({ ...draft, model: e.target.value });
                        }
                      }}
                    >
                      {modelOptions.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                      <option value="__custom__">{t('ps.customModel')}</option>
                    </SelectInput>
                    {selectValue === '__custom__' && (
                      <input
                        aria-label={t('ps.customModelPh')}
                        value={draft.model}
                        onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                        placeholder={t('ps.customModelPh')}
                        className={cx(inputClass, 'font-mono')}
                      />
                    )}
                  </div>
                ) : (
                  <input
                    id="ps-model"
                    value={draft.model}
                    onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                    placeholder={t('ps.modelPh')}
                    className={inputClass}
                  />
                )}
                <p className="mt-1.5 text-sm font-bold leading-snug text-nx-muted">
                  {providerSupportsVision(draft.provider, draft.model) ? t('ps.vision') : t('ps.noVision')}
                </p>
              </div>
            </div>

            {/* API Key 輸入與測試（納入每日額度計數） */}
            <div>
              <FieldLabel htmlFor="ps-apikey">{t('ps.apiKey')}</FieldLabel>
              <div className="flex flex-wrap gap-2 sm:flex-nowrap">
                <input
                  id="ps-apikey"
                  type="password"
                  value={draft.apiKey}
                  onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                  placeholder={t('ps.keyPh')}
                  className={cx(inputClass, 'flex-1 font-mono')}
                />
                <GameButton
                  tone="white"
                  size="md"
                  disabled={testing}
                  className="shrink-0"
                  onClick={async () => {
                    const quota = await canMakeAiCall(draft.dailyLimit);
                    if (!quota.allowed) {
                      setTestMsg(t('ps.testLimit', { used: quota.used, limit: quota.limit }));
                      return;
                    }
                    setTesting(true);
                    setTestMsg(t('ps.testing'));
                    try {
                      const msg = await testLlmConnection(draft);
                      const nextCount = await incrementDailyUsage();
                      onDailyUsageChange?.(nextCount);
                      setTestMsg(
                        trad
                          ? msg
                          : t('ps.testOk', { name: providerLabel(draft.provider, PROVIDER_PRESETS[draft.provider].label) })
                      );
                    } catch (err) {
                      const nextCount = await incrementDailyUsage();
                      onDailyUsageChange?.(nextCount);
                      setTestMsg(trad ? (err as Error).message : localizeThrown(err, locale));
                    } finally {
                      setTesting(false);
                    }
                  }}
                >
                  {t('ps.test')}
                </GameButton>
              </div>
              {testMsg && (
                <p role="status" className="mt-2 text-[15px] font-black leading-snug text-nx-purple-deep">
                  {testMsg}
                </p>
              )}
            </div>

            {draft.provider === 'custom' && (
              <div>
                <FieldLabel htmlFor="ps-baseurl">{t('ps.baseUrl')}</FieldLabel>
                <input
                  id="ps-baseurl"
                  value={draft.baseUrl || ''}
                  onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
                  placeholder="https://your-endpoint.example.com/v1"
                  className={inputClass}
                />
              </div>
            )}

            {/* 每日次數限制與家長 PIN */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <FieldLabel htmlFor="ps-limit">{t('ps.dailyLimit', { n: dailyUsed })}</FieldLabel>
                <input
                  id="ps-limit"
                  type="number"
                  min={5}
                  max={500}
                  value={draft.dailyLimit}
                  onChange={(e) => setDraft({ ...draft, dailyLimit: Number(e.target.value) || 40 })}
                  className={inputClass}
                />
              </div>
              <div>
                <FieldLabel htmlFor="ps-pin">{t('ps.pinLabel')}</FieldLabel>
                <input
                  id="ps-pin"
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  maxLength={PIN_MAX_LENGTH}
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))}
                  placeholder={hasPin ? t('ps.pinKeep') : t('ps.pinNone')}
                  aria-describedby="ps-pin-rule"
                  className={inputClass}
                />
                <PinRuleHint id="ps-pin-rule" value={newPin} />
              </div>
            </div>

            {/* 素材來源：決定作品裡的角色與物件圖片從哪裡來 */}
            <fieldset className="rounded-2xl border-2 border-nx-edge bg-nx-tint p-3.5" data-testid="asset-policy-group">
              <legend className="flex items-center gap-1.5 px-1 text-base font-black text-nx-ink">
                <Sparkles size={20} className="text-nx-gold" aria-hidden="true" />
                {t('ps.policyTitle')}
              </legend>
              <div className="space-y-2">
                {ASSET_POLICY_OPTIONS.map((opt) => {
                  const checked = normalizeAssetPolicy(draft.assetSourcePolicy) === opt.id;
                  const keys = POLICY_KEYS[opt.id];
                  return (
                    <label
                      key={opt.id}
                      className={cx(
                        'flex min-h-14 cursor-pointer items-start gap-3 rounded-2xl border-2 bg-white p-3',
                        checked ? 'border-nx-purple' : 'border-nx-edge'
                      )}
                    >
                      <input
                        type="radio"
                        name="asset-source-policy"
                        value={opt.id}
                        checked={checked}
                        onChange={() => setDraft({ ...draft, assetSourcePolicy: opt.id })}
                        className="mt-0.5 h-6 w-6 shrink-0 accent-nx-purple"
                      />
                      <span>
                        <span className="block text-base font-black text-nx-ink">{keys ? t(keys.label) : opt.label}</span>
                        <span className="block text-sm font-bold leading-snug text-nx-muted">{keys ? t(keys.desc) : opt.desc}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
              <p className="mt-2.5 text-sm font-bold leading-snug text-nx-muted">{t('ps.policyNote')}</p>
            </fieldset>

            {/* QR Code 離線傳鑰 */}
            <div className="rounded-2xl border-2 border-nx-edge bg-nx-tint p-3.5">
              <p className="mb-2.5 flex items-center gap-1.5 text-base font-black text-nx-ink">
                <Sparkles size={20} className="shrink-0 text-nx-purple" aria-hidden="true" />
                {t('ps.qrTitle')}
              </p>
              <div className="flex flex-wrap gap-2">
                <GameButton tone="white" size="sm" onClick={handleGenerateQr}>
                  <QrCode size={20} strokeWidth={2.5} className="text-nx-purple" aria-hidden="true" />
                  {t('ps.qrMake')}
                </GameButton>
                <GameButton tone="purple" size="sm" onClick={() => setScanning((v) => !v)}>
                  <ScanLine size={20} strokeWidth={2.5} aria-hidden="true" />
                  {scanning ? t('ps.qrStop') : t('ps.qrScan')}
                </GameButton>
              </div>
              {qrDataUrl && (
                <div className="mt-3 flex flex-col items-center">
                  <img src={qrDataUrl} alt={t('ps.qrAlt')} className="rounded-xl border-2 border-nx-edge bg-white p-2" />
                  <span className="mt-1 text-sm font-bold text-nx-muted">{t('ps.qrHint')}</span>
                </div>
              )}
              {scanning && <div id="parent-qr-reader" className="mt-3 overflow-hidden rounded-xl" />}
              {pendingQr && qrTarget && (
                <div
                  role="alertdialog"
                  aria-label={t('ps.qrConfirmAria')}
                  className="mt-3 space-y-2 rounded-2xl border-2 border-nx-gold bg-nx-yellow p-3 text-nx-ink"
                >
                  <p className="text-base font-black">{t('ps.qrConfirmTitle')}</p>
                  <ul className="space-y-0.5 text-[15px] font-bold">
                    <li>{t('ps.qrProvider', { v: qrTarget.provider })}</li>
                    <li>{t('ps.qrHost', { v: qrTarget.host })}</li>
                    <li>{t('ps.qrTail', { v: qrTarget.keyTail })}</li>
                  </ul>
                  {pendingQr.warnings.map((w) => (
                    <p key={w.code} className="flex items-start gap-1.5 text-[15px] font-bold leading-snug">
                      <ShieldAlert size={18} className="mt-0.5 shrink-0 text-nx-ember" aria-hidden="true" />
                      {localizeQrWarning(w, qrTarget.host, locale)}
                    </p>
                  ))}
                  <div className="flex gap-2">
                    <GameButton
                      tone="purple"
                      size="sm"
                      className="flex-1"
                      onClick={() => {
                        setDraft(pendingQr.config);
                        setPendingQr(null);
                        setTestMsg(`✓ ${t('ps.qrAdopted')}`);
                      }}
                    >
                      {t('ps.qrUse')}
                    </GameButton>
                    <GameButton
                      tone="white"
                      size="sm"
                      className="flex-1"
                      onClick={() => {
                        setPendingQr(null);
                        setTestMsg(t('ps.qrCancelled'));
                      }}
                    >
                      {t('ps.qrNo')}
                    </GameButton>
                  </div>
                </div>
              )}
            </div>

            {/* 老師的「補充次數 QR」：學生免解鎖掃描；用班級密碼簽章（密碼本身不放進 QR） */}
            <section aria-labelledby="ps-tq-title" data-teacher-qr="" className="rounded-2xl border-2 border-nx-edge bg-nx-yellow/40 p-3.5">
              <h3 id="ps-tq-title" className="mb-1.5 flex items-center gap-1.5 text-base font-black text-nx-ink">
                <QrCode size={20} className="shrink-0 text-nx-ember" aria-hidden="true" />
                {t('ps.tq.title')}
              </h3>
              <p className="mb-1 text-[15px] font-bold leading-snug text-nx-ink">{t('ps.tq.desc')}</p>
              <p className="mb-3 text-sm font-bold leading-snug text-nx-muted">{t('ps.tq.needStudentPin')}</p>
              {tqBlocked ? (
                <p role="status" className="rounded-2xl bg-nx-coral p-3 text-base font-black text-nx-ink">
                  {t('ps.tq.weakHere')}
                </p>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {(
                    [
                      ['tq-reset', tqReset, setTqReset, 'ps.tq.reset'],
                      ['tq-limit', tqLimitOn, setTqLimitOn, 'ps.tq.limit'],
                      ['tq-config', tqConfig, setTqConfig, 'ps.tq.config'],
                    ] as const
                  ).map(([id, on, set, label]) => (
                    <label key={id} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-2xl border-2 border-nx-edge bg-white px-3 py-2">
                      <input type="checkbox" id={id} checked={on} onChange={(e) => set(e.target.checked)} className="h-6 w-6 shrink-0 accent-nx-purple" />
                      <span className="text-base font-black text-nx-ink">{t(label)}</span>
                    </label>
                  ))}
                  {tqLimitOn && (
                    <div>
                      <FieldLabel htmlFor="tq-limit-n">{t('ps.dailyLimit', { n: dailyUsed })}</FieldLabel>
                      <input
                        id="tq-limit-n"
                        type="number"
                        min={1}
                        max={500}
                        value={tqLimit}
                        onChange={(e) => setTqLimit(Number(e.target.value) || 1)}
                        className={inputClass}
                      />
                    </div>
                  )}
                  {tqConfig && <p className="text-sm font-bold leading-snug text-nx-muted">{t('ps.tq.keyNote')}</p>}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <FieldLabel htmlFor="tq-pin">{t('ps.tq.pin')}</FieldLabel>
                      <input
                        id="tq-pin"
                        type="password"
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={PIN_MAX_LENGTH}
                        value={tqPin}
                        onChange={(e) => setTqPin(e.target.value.replace(/\D/g, ''))}
                        aria-describedby="tq-pin-rule"
                        className={inputClass}
                      />
                      <PinRuleHint id="tq-pin-rule" value={tqPin} />
                    </div>
                    <div>
                      <FieldLabel htmlFor="tq-valid">{t('ps.tq.valid')}</FieldLabel>
                      <SelectInput id="tq-valid" value={tqValid} onChange={(e) => setTqValid(e.target.value as TeacherQrValidity)}>
                        <option value="10m">{t('ps.tq.v10')}</option>
                        <option value="30m">{t('ps.tq.v30')}</option>
                        <option value="today">{t('ps.tq.vToday')}</option>
                      </SelectInput>
                    </div>
                  </div>
                  <GameButton tone="purple" size="md" disabled={tqBusy || !!tqPinIssue || tqNothing} onClick={() => void handleMakeTopupQr()}>
                    <QrCode size={20} strokeWidth={2.5} aria-hidden="true" />
                    {t('ps.tq.make')}
                  </GameButton>
                  {tqMsg && (
                    <p role="status" className="text-[15px] font-black leading-snug text-nx-purple-deep">
                      {tqMsg}
                    </p>
                  )}
                  {tqQr && (
                    <div className="flex flex-col items-center gap-1.5 rounded-2xl bg-white p-3">
                      <img src={tqQr.url} alt={t('ps.tq.alt')} data-teacher-qr-img="" className="h-[260px] w-[260px] max-w-full rounded-xl border-2 border-nx-edge" />
                      <p role="timer" aria-live="off" className="text-base font-black text-nx-ink">
                        {t('ps.tq.left', { t: formatLeft(tqQr.exp - clock) })}
                      </p>
                      <p className="text-center text-sm font-bold text-nx-muted">{t('ps.tq.show')}</p>
                      <GameButton tone="white" size="sm" onClick={() => setTqQr(null)}>
                        {t('ps.tq.hide')}
                      </GameButton>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* 儲存列：捲動時也固定在底部，橫向手機也看得到 */}
            <div className="sticky bottom-0 z-10 -mx-4 border-t-2 border-nx-edge bg-white px-4 py-3">
              <GameButton tone="grad" size="lg" fullWidth onClick={handleSave} disabled={saving}>
                <Check size={22} strokeWidth={3} aria-hidden="true" />
                {t('ps.save')}
              </GameButton>
            </div>
          </div>
        )}
      </Sheet>
    </div>
  );
};
