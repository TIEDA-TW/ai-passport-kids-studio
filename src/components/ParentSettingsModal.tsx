import React from 'react';
import QRCode from 'qrcode';
import { Check, Lock, QrCode, RefreshCw, ScanLine, ShieldCheck, Sparkles, X } from 'lucide-react';
import {
  canMakeAiCall,
  decodeConfigFromQr,
  encodeConfigForQr,
  hasParentPin,
  incrementDailyUsage,
  setParentPin,
  verifyParentPin,
} from '../services/cryptoStorage';
import { PROVIDER_PRESETS, fetchAvailableGeminiModels, providerSupportsVision, testLlmConnection } from '../services/llmClient';
import type { LlmConfig, LlmProvider } from '../types/app';

interface ParentSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: LlmConfig;
  dailyUsed: number;
  onDailyUsageChange?: (nextCount: number) => void;
  onSaveConfig: (next: LlmConfig) => Promise<void>;
}

export const ParentSettingsModal: React.FC<ParentSettingsModalProps> = ({
  isOpen,
  onClose,
  config,
  dailyUsed,
  onDailyUsageChange,
  onSaveConfig,
}) => {
  const [unlocked, setUnlocked] = React.useState(false);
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

  React.useEffect(() => {
    if (!isOpen) {
      setUnlocked(false);
      setGateInput('');
      setGateError('');
      setTestMsg('');
      setQrDataUrl('');
      setScanning(false);
      return;
    }
    setDraft(config);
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
  }, [isOpen, config]);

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
              const imported = decodeConfigFromQr(decoded);
              setDraft(imported);
              setTestMsg('✓ 已成功從家長 QR Code 匯入設定，請記得按下方儲存！');
              setScanning(false);
            } catch (err) {
              setTestMsg((err as Error).message);
            }
          },
          () => {}
        );
      } catch {
        setTestMsg('無法開啟相機掃描，請確認瀏覽器相機權限');
        setScanning(false);
      }
    });
    return () => {
      cancelled = true;
      if (scannerRef.current) {
        void scannerRef.current.stop().catch(() => {});
      }
    };
  }, [scanning]);

  if (!isOpen) return null;

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (hasPin) {
      const ok = await verifyParentPin(gateInput.trim());
      if (ok) {
        setUnlocked(true);
        setGateError('');
      } else {
        setGateError('PIN 碼不正確，請再試一次');
      }
    } else {
      if (Number(gateInput.trim()) === mathChallenge.ans) {
        setUnlocked(true);
        setGateError('');
      } else {
        setGateError('算術答案不對喔，請家長協助輸入');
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
      setTestMsg('請先填入 API Key 再產生 QR Code');
      return;
    }
    const payload = encodeConfigForQr(draft);
    const url = await QRCode.toDataURL(payload, { width: 220, margin: 2 });
    setQrDataUrl(url);
  };

  const handleSave = async () => {
    await onSaveConfig(draft);
    if (newPin.trim().length >= 4) {
      await setParentPin(newPin.trim());
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="animate-sheet-up pb-safe flex max-h-[90dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-center pt-2.5 sm:hidden">
          <div className="h-1.5 w-10 rounded-full bg-slate-300" />
        </div>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-6 w-6 text-emerald-600" />
            <h2 className="text-lg font-black text-slate-900">家長管理與 API Key 設定</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-2xl bg-slate-100 text-slate-600 hover:bg-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="app-scroll flex-1 p-5">
          {!unlocked ? (
            <form onSubmit={handleUnlock} className="space-y-4 py-4 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
                <Lock className="h-7 w-7" />
              </div>
              <h3 className="text-base font-extrabold text-slate-900">
                {hasPin ? '請輸入 4 位數家長 PIN 碼' : `家長確認：${mathChallenge.a} × ${mathChallenge.b} = ?`}
              </h3>
              <input
                type={hasPin ? 'password' : 'number'}
                value={gateInput}
                onChange={(e) => setGateInput(e.target.value)}
                autoFocus
                placeholder={hasPin ? '輸入家長 PIN 碼' : '輸入計算結果'}
                className="mx-auto block w-48 rounded-2xl border-2 border-slate-200 px-4 py-3 text-center text-lg font-bold outline-none focus:border-indigo-500"
              />
              {gateError && <p className="text-sm font-bold text-rose-600">{gateError}</p>}
              <button
                type="submit"
                className="min-h-12 w-48 rounded-2xl bg-indigo-600 font-extrabold text-white hover:bg-indigo-700"
              >
                解鎖家長設定
              </button>
            </form>
          ) : (
            <div className="space-y-4">
              {/* 隱私聲明 */}
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs leading-relaxed text-emerald-900">
                🔒 <b>100% 零後端隱私保護</b>：您的 API Key 經過瀏覽器 Web Crypto AES-GCM 加密，僅儲存在此裝置本機中，並直接連線至您選擇的 AI 服務商，絕不經過任何第三方伺服器。
              </div>

              {/* AI 服務商與模型 */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-extrabold text-slate-700">AI 服務商</label>
                  <select
                    value={draft.provider}
                    onChange={(e) => handleProviderChange(e.target.value as LlmProvider)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-bold"
                  >
                    {Object.entries(PROVIDER_PRESETS).map(([key, info]) => (
                      <option key={key} value={key}>
                        {info.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label className="block text-xs font-extrabold text-slate-700">模型名稱</label>
                    {draft.provider === 'gemini' && (
                      <button
                        type="button"
                        disabled={detectingModels || !draft.apiKey.trim()}
                        onClick={async () => {
                          setDetectingModels(true);
                          setTestMsg('正在查詢此 Key 可用的 Gemini 模型...');
                          try {
                            const list = await fetchAvailableGeminiModels(draft.apiKey, draft.baseUrl);
                            setDetectedGeminiModels(list);
                            if (list.length > 0 && !list.includes(draft.model)) {
                              setDraft((prev) => ({ ...prev, model: list[0] }));
                            }
                            setTestMsg(`✓ 已找到 ${list.length} 個可用模型`);
                          } catch (err) {
                            setTestMsg((err as Error).message);
                          } finally {
                            setDetectingModels(false);
                          }
                        }}
                        className="flex items-center gap-1 rounded-lg bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700 hover:bg-indigo-100 disabled:opacity-40"
                      >
                        <RefreshCw className={`h-3 w-3 ${detectingModels ? 'animate-spin' : ''}`} />
                        偵測可用模型
                      </button>
                    )}
                  </div>
                  {(() => {
                    const options =
                      draft.provider === 'gemini' && detectedGeminiModels.length > 0
                        ? detectedGeminiModels
                        : PROVIDER_PRESETS[draft.provider].models;
                    const selectValue = options.includes(draft.model) ? draft.model : '__custom__';
                    return options.length > 0 ? (
                      <div className="space-y-1.5">
                        <select
                          value={selectValue}
                          onChange={(e) => {
                            if (e.target.value !== '__custom__') {
                              setDraft({ ...draft, model: e.target.value });
                            }
                          }}
                          className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-bold"
                        >
                          {options.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                          <option value="__custom__">自訂輸入模型名稱...</option>
                        </select>
                        {selectValue === '__custom__' && (
                          <input
                            value={draft.model}
                            onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                            placeholder="輸入自訂模型名稱"
                            className="w-full rounded-xl border border-indigo-300 px-3 py-2 text-xs font-mono"
                          />
                        )}
                      </div>
                    ) : (
                      <input
                        value={draft.model}
                        onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                        placeholder="例如 gpt-4o-mini"
                        className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
                      />
                    );
                  })()}
                  <p className="mt-1 text-[11px] font-bold text-slate-600">
                    {providerSupportsVision(draft.provider, draft.model)
                      ? '👁️ 此模型支援「多模態看圖」，可使用 AI 臨摹重繪小朋友紙上畫作！'
                      : '📝 此模型為純文字模式（紙上畫作仍可用「100% 真跡直匯」；若要 AI 臨摹請選 Gemini 或 deepseek-flash）'}
                  </p>
                </div>
              </div>

              {/* API Key 輸入與測試（納入每日額度計數） */}
              <div>
                <label className="mb-1 block text-xs font-extrabold text-slate-700">API Key</label>
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={draft.apiKey}
                    onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                    placeholder="貼上 Gemini 或 DeepSeek API Key..."
                    className="flex-1 rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-mono"
                  />
                  <button
                    type="button"
                    disabled={testing}
                    onClick={async () => {
                      const quota = await canMakeAiCall(draft.dailyLimit);
                      if (!quota.allowed) {
                        setTestMsg(`今日呼叫次數已達上限 (${quota.used}/${quota.limit})，無法再測試連線`);
                        return;
                      }
                      setTesting(true);
                      setTestMsg('測試連線中...');
                      try {
                        const msg = await testLlmConnection(draft);
                        const nextCount = await incrementDailyUsage();
                        onDailyUsageChange?.(nextCount);
                        setTestMsg(msg);
                      } catch (err) {
                        const nextCount = await incrementDailyUsage();
                        onDailyUsageChange?.(nextCount);
                        setTestMsg((err as Error).message);
                      } finally {
                        setTesting(false);
                      }
                    }}
                    className="rounded-xl bg-slate-800 px-3.5 text-xs font-extrabold text-white hover:bg-slate-700 disabled:opacity-50"
                  >
                    測試連線
                  </button>
                </div>
                {testMsg && <p className="mt-1.5 text-xs font-bold text-indigo-700">{testMsg}</p>}
              </div>

              {draft.provider === 'custom' && (
                <div>
                  <label className="mb-1 block text-xs font-extrabold text-slate-700">自訂相容端點 Base URL</label>
                  <input
                    value={draft.baseUrl || ''}
                    onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
                    placeholder="https://your-endpoint.example.com/v1"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
                  />
                </div>
              )}

              {/* 每日次數限制與家長 PIN */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-extrabold text-slate-700">
                    每日呼叫上限（今日已用 {dailyUsed} 次）
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={500}
                    value={draft.dailyLimit}
                    onChange={(e) => setDraft({ ...draft, dailyLimit: Number(e.target.value) || 40 })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-extrabold text-slate-700">
                    設定 4 位數家長 PIN 碼（選填）
                  </label>
                  <input
                    type="password"
                    maxLength={8}
                    value={newPin}
                    onChange={(e) => setNewPin(e.target.value)}
                    placeholder={hasPin ? '留空則維持原本 PIN' : '不設則使用乘法題鎖'}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
                  />
                </div>
              </div>

              {/* QR Code 離線傳鑰 */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
                <div className="mb-2 flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-extrabold text-slate-800">
                    <Sparkles className="h-4 w-4 text-indigo-600" />
                    免打字！家長手機 QR Code 離線傳給孩子平板
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleGenerateQr}
                    className="flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                  >
                    <QrCode className="h-4 w-4" />
                    產生設定 QR Code
                  </button>
                  <button
                    type="button"
                    onClick={() => setScanning((v) => !v)}
                    className="flex min-h-10 items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700"
                  >
                    <ScanLine className="h-4 w-4" />
                    {scanning ? '停止掃描' : '掃描家長 QR Code'}
                  </button>
                </div>
                {qrDataUrl && (
                  <div className="mt-3 flex flex-col items-center">
                    <img src={qrDataUrl} alt="設定 QR Code" className="rounded-xl border border-slate-200 bg-white p-2" />
                    <span className="mt-1 text-[11px] text-slate-500">用孩子平板點「掃描家長 QR Code」即可離線匯入</span>
                  </div>
                )}
                {scanning && <div id="parent-qr-reader" className="mt-3 overflow-hidden rounded-xl" />}
              </div>

              <button
                type="button"
                onClick={handleSave}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-base font-black text-white shadow-md hover:bg-emerald-700"
              >
                <Check className="h-5 w-5" />
                儲存設定並回到創作區
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
