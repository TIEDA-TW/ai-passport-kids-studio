import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCode2,
  FileJson,
  Flame,
  Loader2,
  Package,
  Smartphone,
  Usb,
  Wifi,
  WifiOff,
  Wrench,
  Zap,
} from 'lucide-react';
import { triggerHaptic } from '../hooks/usePwaInstall';
import { flashFullFirmwareOverUsb } from '../services/espFlasher';
import type { PlatformMediaBundle } from '../services/mediaInjector';
import { requestAiPassportPort, syncViaRawRepl } from '../services/mpremoteWeb';
import { detectDeviceCapabilities, isPortSelectionCancelled } from '../services/serialTransport';
import type { FlashProgress } from '../types/app';
import { GameButton } from '../ui-next/ds/GameButton';
import { Glyph } from '../ui-next/ds/Glyph';
import { Card } from '../ui-next/ds/Surface';
import { getLocale, isTraditionalChinese, t, useLocale } from '../ui-next/i18n/locale';
import { hasCjk, localizeFlashMessage } from '../ui-next/i18n/serviceMessages';
import { cx } from '../ui-next/tokens';

interface DeviceHubViewProps {
  appName: string;
  mainPy: string;
  svgAssets?: Record<string, string>;
  /** 作品背景音樂與錄音（音訊工程師：USB 同步與完整燒錄會一併寫入） */
  media?: PlatformMediaBundle;
  isExportingBin?: boolean;
  isStandalone: boolean;
  isOnline: boolean;
  onDownloadBin: () => void;
  onDownloadPy: () => void;
  onExportJson: () => void;
  onDeviceTracebackFix: (traceback: string) => void;
  onOpenInstall: () => void;
  /** 放在新介面的 Sheet 裡：不要自己的整頁捲動與外距 */
  embedded?: boolean;
  /** 是否顯示 .bin／.json 下載（新介面只在家長解鎖後顯示；.py 為無線傳檔必需，一律顯示） */
  showParentDownloads?: boolean;
}

type PassportPort = Awaited<ReturnType<typeof requestAiPassportPort>>;

// 裝進掌機：USB 同步／整機燒錄、Wi-Fi 傳檔說明、下載 .py；家長區另有 .bin／.json 與 App 安裝狀態
export const DeviceHubView: React.FC<DeviceHubViewProps> = ({
  appName,
  mainPy,
  svgAssets,
  media,
  isExportingBin,
  isStandalone,
  isOnline,
  onDownloadBin,
  onDownloadPy,
  onExportJson,
  onDeviceTracebackFix,
  onOpenInstall,
  embedded,
  showParentDownloads = true,
}) => {
  useLocale(); // 語言改變時重新渲染
  const caps = React.useMemo(() => detectDeviceCapabilities(), []);
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState<FlashProgress | null>(null);
  const [rawDetail, setRawDetail] = React.useState<string | null>(null);
  const [deviceTraceback, setDeviceTraceback] = React.useState<string | null>(null);
  const [logs, setLogs] = React.useState<string[]>([]);
  // 本元件自己組的訊息（已是目前語言）：顯示時不要再當成服務層的繁中訊息轉換
  const ownMessages = React.useRef(new Set<string>());
  const own = (m: string) => {
    ownMessages.current.add(m);
    return m;
  };

  const appendLog = (txt: string) => {
    setLogs((prev) => [...prev.slice(-30), txt]);
  };

  // 錯誤訊息：繁中沿用原文；其他語言只顯示一般性說明，原文放進「給大人看的錯誤訊息」
  const failMessage = (err: unknown, hintKey: 'hub.err.syncHint' | 'hub.err.flashHint', alwaysHint: boolean) => {
    const raw = (err as Error).message || '';
    const zh = isTraditionalChinese(getLocale());
    const base = zh || !hasCjk(raw) ? raw : t('hub.err.generic');
    setRawDetail(zh ? null : raw);
    return alwaysHint ? `${base}${t(hintKey)}` : base;
  };

  // 兩段式序列埠：點擊後「第一件事」就跳出裝置選擇（使用者手勢會在長時間打包後過期），選好才開始準備檔案
  const pickPort = async (anyDevice: boolean): Promise<PassportPort | null> => {
    try {
      return await requestAiPassportPort({ anyDevice });
    } catch (err) {
      if (isPortSelectionCancelled(err)) return null; // 使用者取消選擇：不算錯誤
      setProgress({ stage: 'error', percent: 0, message: own(failMessage(err, 'hub.err.syncHint', false)) });
      return null;
    }
  };

  const handleRawReplSync = async (anyDevice = false) => {
    const port = await pickPort(anyDevice);
    if (!port) return;
    triggerHaptic(15);
    setBusy(true);
    setDeviceTraceback(null);
    setRawDetail(null);
    setLogs([]);
    try {
      // 作品媒體（背景音樂與錄音）一併同步
      const res = await syncViaRawRepl(
        mainPy,
        (percent, message) => setProgress({ stage: 'writing', percent, message }),
        appendLog,
        svgAssets,
        media,
        { port }
      );
      const skipped = res.skippedFiles?.length ?? 0;
      if (res.detectedTraceback) {
        setDeviceTraceback(res.detectedTraceback);
        setProgress({
          stage: 'error',
          percent: 100,
          message: own(t('hub.msg.tbErr')),
        });
      } else {
        setProgress({
          stage: 'done',
          percent: 100,
          message: own(skipped > 0 ? t('hub.msg.syncDoneSkip', { n: skipped }) : t('hub.msg.syncDone')),
        });
      }
    } catch (err) {
      if (isPortSelectionCancelled(err)) {
        setProgress(null);
        return;
      }
      setProgress({
        stage: 'error',
        percent: 0,
        message: own(failMessage(err, 'hub.err.syncHint', true)),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleFullFlash = async (anyDevice = false) => {
    const port = await pickPort(anyDevice);
    if (!port) return;
    triggerHaptic(15);
    setBusy(true);
    setDeviceTraceback(null);
    setRawDetail(null);
    setLogs([]);
    try {
      await flashFullFirmwareOverUsb({
        appName,
        mainPy,
        includeBaseFirmware: true,
        customSvgAssets: svgAssets,
        media,
        port,
        onProgress: setProgress,
        onTerminalLog: appendLog,
      });
    } catch (err) {
      if (isPortSelectionCancelled(err)) {
        setProgress(null);
        return;
      }
      setProgress({
        stage: 'error',
        percent: 0,
        message: own(failMessage(err, 'hub.err.flashHint', true)),
      });
    } finally {
      setBusy(false);
    }
  };
  const [showAllDevices, setShowAllDevices] = React.useState(false);

  const envText =
    caps.os === 'ios' ? t('hub.env.ios') : caps.os === 'android' ? t('hub.env.android') : t('hub.env.desktop');
  const locale = getLocale();
  const steps = [t('hub.w1'), t('hub.w2'), t('hub.w3'), t('hub.w4')];

  return (
    <div className={embedded ? 'animate-app-in' : 'nx-root app-scroll animate-app-in h-full px-3 py-4 sm:px-6 sm:py-5'}>
      <div className={embedded ? 'space-y-4' : 'mx-auto max-w-4xl space-y-5 pb-4'}>
        <p className="flex items-center gap-2 text-[15px] font-bold text-nx-muted">
          <Smartphone size={18} className="shrink-0 text-nx-purple" aria-hidden="true" />
          {t('hub.env', { env: envText })}
        </p>

        {/* 進度與結果 */}
        {progress && (
          <div
            role={progress.stage === 'error' ? 'alert' : 'status'}
            className={cx(
              'rounded-2xl border-2 border-nx-edge p-3.5 text-nx-ink',
              progress.stage === 'error' ? 'bg-nx-coral' : progress.stage === 'done' ? 'bg-nx-mint' : 'bg-nx-violet'
            )}
          >
            <div className="flex items-start gap-2 text-base font-black leading-snug">
              {progress.stage === 'error' ? (
                <AlertTriangle size={22} className="mt-0.5 shrink-0 text-nx-rose" aria-hidden="true" />
              ) : progress.stage === 'done' ? (
                <CheckCircle2 size={22} className="mt-0.5 shrink-0 text-nx-green" aria-hidden="true" />
              ) : (
                <Loader2 size={22} className="mt-0.5 shrink-0 animate-spin text-nx-purple" aria-hidden="true" />
              )}
              <span>{ownMessages.current.has(progress.message) ? progress.message : localizeFlashMessage(progress.stage, progress.message, locale)}</span>
            </div>
            {progress.percent > 0 && progress.stage !== 'done' && progress.stage !== 'error' && (
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(progress.percent)}
                className="mt-2.5 h-3 w-full overflow-hidden rounded-full bg-white"
              >
                <div className="nx-grad h-full transition-all duration-300" style={{ width: `${progress.percent}%` }} />
              </div>
            )}
            {busy && (
              <p className="mt-2 flex items-center gap-1.5 text-[15px] font-black text-nx-ember">
                <AlertTriangle size={18} className="shrink-0" aria-hidden="true" />
                {t('hub.keepCable')}
              </p>
            )}
            {deviceTraceback && (
              <GameButton
                tone="yellow"
                size="md"
                fullWidth
                className="mt-3"
                onClick={() => onDeviceTracebackFix(deviceTraceback)}
              >
                <Wrench size={20} strokeWidth={2.5} aria-hidden="true" />
                {t('hub.fixBtn')}
              </GameButton>
            )}
            {rawDetail && (
              <details className="mt-2">
                <summary className="min-h-12 cursor-pointer py-3 text-[15px] font-black text-nx-muted">{t('boot.detail')}</summary>
                <pre className="whitespace-pre-wrap break-words rounded-xl bg-nx-ink p-2.5 font-mono text-sm text-nx-panel">{rawDetail}</pre>
              </details>
            )}
          </div>
        )}

        {/* 區塊 1：USB 直接裝進掌機（電腦／支援 Web Serial 的裝置） */}
        {caps.canUsbFlash && (
          <Card shadow="none" className="space-y-3 p-3.5">
            <h3 className="flex items-center gap-2 text-lg font-black text-nx-ink">
              <Glyph icon={Usb} hue="purple" tile size={22} />
              {t('hub.usbTitle')}
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <GameButton
                tone="purple"
                size="md"
                fullWidth
                disabled={busy}
                onClick={() => void handleRawReplSync(showAllDevices)}
                className="!h-auto !items-start !justify-start !py-3 text-left"
              >
                <Zap size={24} strokeWidth={2.5} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span>{t('hub.usbFast')}</span>
                  <span className="text-[15px] font-bold leading-snug text-white/95">{t('hub.usbFastDesc')}</span>
                </span>
              </GameButton>

              <GameButton
                tone="white"
                size="md"
                fullWidth
                disabled={busy}
                onClick={() => void handleFullFlash(showAllDevices)}
                className="!h-auto !items-start !justify-start !py-3 text-left"
              >
                <Flame size={24} strokeWidth={2.5} className="mt-0.5 shrink-0 text-nx-ember" aria-hidden="true" />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span>{t('hub.usbFull')}</span>
                  <span className="text-[15px] font-bold leading-snug text-nx-muted">{t('hub.usbFullDesc')}</span>
                </span>
              </GameButton>
            </div>
            <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-2xl bg-nx-panel px-3 py-2 text-[15px] font-bold text-nx-ink">
              <input
                type="checkbox"
                checked={showAllDevices}
                onChange={(e) => setShowAllDevices(e.target.checked)}
                className="h-6 w-6 shrink-0 accent-nx-purple"
              />
              {t('hub.allDevices')}
            </label>
          </Card>
        )}

        {/* 區塊 2：Wi-Fi 傳檔（iPad／iPhone／手機）；.py 下載放在第 1 步 */}
        <Card shadow="none" className="space-y-3 p-3.5">
          <h3 className="flex items-center gap-2 text-lg font-black text-nx-ink">
            <Glyph icon={Wifi} hue="blue" tile size={22} />
            {t('hub.wifiTitle')}
          </h3>

          <GameButton
            tone={caps.canUsbFlash ? 'white' : 'purple'}
            size="md"
            fullWidth
            disabled={busy}
            onClick={() => {
              triggerHaptic(12);
              onDownloadPy();
            }}
            data-testid="device-download-py-btn"
            className="!h-auto !justify-start !py-3 text-left"
          >
            <FileCode2 size={24} strokeWidth={2.5} className={cx('shrink-0', caps.canUsbFlash && 'text-nx-purple')} aria-hidden="true" />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span>{t('hub.dlPy')}</span>
              <span className={cx('text-[15px] font-bold leading-snug', caps.canUsbFlash ? 'text-nx-muted' : 'text-white/95')}>
                {t('hub.dlPySub')}
              </span>
            </span>
          </GameButton>

          <ol className="flex flex-col gap-2">
            {steps.map((text, i) => (
              <li key={i} className="flex items-start gap-3 rounded-2xl bg-nx-tint p-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-nx-blue text-base font-black text-white">
                  {i + 1}
                </span>
                <div className="min-w-0 flex-1 text-base font-bold leading-relaxed text-nx-ink">
                  <p>{text}</p>
                  {i === 1 && (
                    <code className="mt-1 inline-block rounded-lg bg-white px-2 py-0.5 text-[15px] font-black text-nx-purple-deep">
                      AI-Passport-XXXX
                    </code>
                  )}
                  {i === 3 && (
                    <code className="mt-1 inline-block rounded-lg bg-white px-2 py-0.5 text-[15px] font-black text-nx-purple-deep">
                      http://192.168.4.1
                    </code>
                  )}
                </div>
              </li>
            ))}
          </ol>
          <p className="text-[15px] font-bold leading-snug text-nx-muted">{t('hub.pairNote')}</p>
        </Card>

        {logs.length > 0 && (
          <pre
            aria-label={t('hub.log')}
            className="max-h-32 overflow-auto rounded-2xl bg-nx-ink p-3 font-mono text-sm text-nx-panel"
          >
            {logs.join('\n')}
          </pre>
        )}

        {/* 區塊 3：家長專用（.bin／.json 下載與單機 App 狀態） */}
        {showParentDownloads && (
          <Card shadow="none" className="space-y-3 p-3.5">
            <h3 className="text-lg font-black text-nx-ink">{t('hub.parentTitle')}</h3>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <GameButton
                tone="white"
                size="md"
                fullWidth
                disabled={busy || isExportingBin}
                onClick={() => {
                  triggerHaptic(12);
                  onDownloadBin();
                }}
                data-testid="device-download-bin-btn"
                className="!h-auto !justify-start !py-3 text-left"
              >
                <Package size={24} strokeWidth={2.5} className="shrink-0 text-nx-green" aria-hidden="true" />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span>{isExportingBin ? t('parent.binBusy') : t('parent.bin')}</span>
                  <span className="text-[15px] font-bold leading-snug text-nx-muted">{t('parent.binSub')}</span>
                </span>
              </GameButton>
              <GameButton
                tone="white"
                size="md"
                fullWidth
                disabled={busy}
                onClick={() => {
                  triggerHaptic(12);
                  onExportJson();
                }}
                className="!h-auto !justify-start !py-3 text-left"
              >
                <FileJson size={24} strokeWidth={2.5} className="shrink-0 text-nx-gold" aria-hidden="true" />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span>{t('parent.json')}</span>
                  <span className="text-[15px] font-bold leading-snug text-nx-muted">{t('parent.jsonSub')}</span>
                </span>
              </GameButton>
            </div>
            <p className="text-[15px] font-bold text-nx-muted">{t('hub.localNote')}</p>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-nx-panel p-3">
              <div className="flex min-w-0 items-center gap-3">
                <img src="./icons/icon-192.png" alt="" className="h-12 w-12 shrink-0 rounded-2xl border-2 border-nx-edge" />
                <div className="min-w-0">
                  <p className="text-base font-black text-nx-ink">{t('hub.pwa.title')}</p>
                  <p className="text-[15px] font-black text-nx-purple-deep">
                    {isStandalone ? t('hub.pwa.running') : t('hub.pwa.canInstall')}
                  </p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-sm font-bold text-nx-muted">
                    {!isOnline && <WifiOff size={16} className="shrink-0 text-nx-ember" aria-hidden="true" />}
                    <span>{isOnline ? t('hub.pwa.online') : t('hub.pwa.offline')}</span>
                  </p>
                </div>
              </div>
              <GameButton tone="white" size="sm" onClick={onOpenInstall}>
                <Download size={18} strokeWidth={2.5} className="text-nx-purple" aria-hidden="true" />
                {isStandalone ? t('hub.pwa.info') : t('hub.pwa.install')}
              </GameButton>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
};
