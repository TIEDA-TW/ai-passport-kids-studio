import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCopy,
  Download,
  FileCode2,
  FileJson,
  Flame,
  Gauge,
  Loader2,
  Package,
  ScrollText,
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
import { parsePerfLines, readDeviceBootLog, requestAiPassportPort, summarizePerf, syncViaRawRepl, type PerfSummary } from '../services/mpremoteWeb';
import {
  detectDeviceCapabilities,
  formatDiagnostics,
  isDeviceTransportError,
  isPortSelectionCancelled,
  type DeviceTransportError,
} from '../services/serialTransport';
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

/** 傳輸失敗卡片的內容：孩子看得懂的說明 + 給大人截圖的診斷資訊 */
interface TransportFailure {
  /** true：掌機不是本平台的系統，下一步是完整安裝 */
  suggestFull: boolean;
  diag: string;
}

/** 依失敗種類換成目前語言的說明；回傳 null 代表沿用服務層原本的訊息 */
function transportFailureText(err: DeviceTransportError): string | null {
  switch (err.kind) {
    case 'no-response':
      return t('hub.fail.noResponse');
    case 'factory-firmware':
      return t('hub.fail.factory');
    case 'not-micropython':
      return t('hub.fail.notMp');
    case 'timeout':
      if (err.diagnostics.step === 'flash-connect') return t('hub.fail.flashConnect');
      if (err.diagnostics.step === 'flash-write') return t('hub.fail.flashWrite');
      return t('hub.fail.timeout');
    default:
      return null;
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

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
  const [failure, setFailure] = React.useState<TransportFailure | null>(null);
  /** 完整安裝前的大人確認（會取代原廠系統與 Recovery） */
  const [confirmFull, setConfirmFull] = React.useState(false);
  const [bootLog, setBootLog] = React.useState<string | null>(null);
  const [bootLogBusy, setBootLogBusy] = React.useState<false | 'boot' | 'perf'>(false);
  // 「量測執行速度」：null = 還沒量；'none' = 錄到的訊息裡沒有 PERF 行
  const [perf, setPerf] = React.useState<PerfSummary | 'none' | null>(null);
  const [copied, setCopied] = React.useState<'diag' | 'boot' | null>(null);
  // 快速同步失敗後「改用完整安裝」沿用同一個已授權的序列埠（open 不需要使用者手勢）
  const lastPort = React.useRef<PassportPort | null>(null);
  const confirmRef = React.useRef<HTMLDivElement | null>(null);
  // 確認面板在 USB 區塊裡；從失敗卡片打開時手機上可能在畫面外，捲過去讓孩子／大人看得到
  React.useEffect(() => {
    if (confirmFull) confirmRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  }, [confirmFull]);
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

  // 傳輸錯誤 → 進度卡訊息；DeviceTransportError 另外記下診斷資訊
  const reportTransportError = (err: unknown, hintKey: 'hub.err.syncHint' | 'hub.err.flashHint') => {
    if (isDeviceTransportError(err)) {
      const friendly = transportFailureText(err);
      setFailure({
        suggestFull: err.kind === 'no-response' || err.kind === 'factory-firmware' || err.kind === 'not-micropython',
        diag: formatDiagnostics(err.diagnostics),
      });
      if (friendly) {
        setRawDetail(null);
        setProgress({ stage: 'error', percent: 0, message: own(friendly) });
        return;
      }
    }
    setProgress({ stage: 'error', percent: 0, message: own(failMessage(err, hintKey, true)) });
  };

  const resetRunState = () => {
    setDeviceTraceback(null);
    setRawDetail(null);
    setFailure(null);
    setConfirmFull(false);
    setLogs([]);
  };

  const handleRawReplSync = async (anyDevice = false) => {
    const port = await pickPort(anyDevice);
    if (!port) return;
    lastPort.current = port;
    triggerHaptic(15);
    setBusy(true);
    resetRunState();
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
      reportTransportError(err, 'hub.err.syncHint');
    } finally {
      setBusy(false);
    }
  };

  /** reusePort：快速同步失敗後直接沿用同一個序列埠；否則點擊後第一件事就跳出裝置選擇 */
  const handleFullFlash = async (anyDevice = false, reusePort?: PassportPort | null) => {
    const port = reusePort ?? (await pickPort(anyDevice));
    if (!port) return;
    lastPort.current = port;
    triggerHaptic(15);
    setBusy(true);
    resetRunState();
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
      reportTransportError(err, 'hub.err.flashHint');
    } finally {
      setBusy(false);
    }
  };

  // 給大人用的診斷：重新啟動掌機並記錄約 8 秒的開機訊息；
  // 「量測執行速度」錄 25 秒，把作品執行時每 2 秒一行的 ===PASSPORT_PERF=== 整理成摘要
  const handleBootLog = async (anyDevice = false, measure = false) => {
    const port = await pickPort(anyDevice);
    if (!port) return;
    lastPort.current = port;
    setBusy(true);
    setBootLogBusy(measure ? 'perf' : 'boot');
    setCopied(null);
    setPerf(null);
    let live = '';
    setBootLog('');
    try {
      const res = await readDeviceBootLog(port, {
        durationMs: measure ? 25000 : 8000,
        onText: (txt) => {
          live += txt;
          setBootLog(live);
        },
      });
      if (measure) setPerf(summarizePerf(parsePerfLines(res.text)) ?? 'none');
      const header = [
        `USB: ${res.usbId}  adapter: ${res.adapter}  platform: ${res.platform}`,
        `reset: ${res.resetMethod}  bytes: ${res.bytes}`,
        ...res.notes,
        '----',
      ].join('\n');
      setBootLog(`${header}\n${res.text || t('hub.bootlog.empty')}`);
    } finally {
      setBootLogBusy(false);
      setBusy(false);
    }
  };

  const perfLines = (p: PerfSummary): string[] => [
    t(p.bottleneck === 'smooth' ? 'hub.perf.smooth' : p.fps >= p.target * 0.6 ? 'hub.perf.abitSlow' : 'hub.perf.slow', { fps: String(p.fps), target: String(p.target) }),
    t('hub.perf.split', { frame: String(p.frameMs), logic: String(p.logicMs), draw: String(p.drawMs), spi: String(p.spiMs), max: String(p.maxMs) }),
    ...(p.worstFps < p.fps * 0.8 ? [t('hub.perf.worst', { fps: String(p.worstFps) })] : []),
    t(`hub.perf.why.${p.bottleneck}`),
    ...(p.rle > 0 ? [t('hub.perf.why.bitmaps')] : []),
    ...(p.lowMemory ? [t('hub.perf.lowMem', { kb: String(Math.round(p.minFree / 1024)) })] : []),
  ];

  const doCopy = async (which: 'diag' | 'boot', text: string) => {
    if (await copyText(text)) setCopied(which);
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
            {progress.stage === 'error' && failure?.suggestFull && !busy && (
              <div className="mt-3 space-y-2">
                <p className="text-[15px] font-bold leading-snug text-nx-ink">{t('hub.fail.next')}</p>
                <GameButton tone="yellow" size="md" fullWidth onClick={() => setConfirmFull(true)}>
                  <Flame size={20} strokeWidth={2.5} aria-hidden="true" />
                  {t('hub.fail.useFull')}
                </GameButton>
              </div>
            )}
            {progress.stage === 'error' && failure && (
              <details className="mt-2">
                <summary className="min-h-12 cursor-pointer py-3 text-[15px] font-black text-nx-muted">{t('hub.diag.title')}</summary>
                <pre className="whitespace-pre-wrap break-all rounded-xl bg-nx-ink p-2.5 font-mono text-sm text-nx-panel">{failure.diag}</pre>
                <GameButton tone="white" size="sm" className="mt-2" onClick={() => void doCopy('diag', failure.diag)}>
                  <ClipboardCopy size={18} strokeWidth={2.5} aria-hidden="true" />
                  {copied === 'diag' ? t('hub.diag.copied') : t('hub.diag.copy')}
                </GameButton>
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
                onClick={() => setConfirmFull(true)}
                className="!h-auto !items-start !justify-start !py-3 text-left"
              >
                <Flame size={24} strokeWidth={2.5} className="mt-0.5 shrink-0 text-nx-ember" aria-hidden="true" />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span>{t('hub.usbFull')}</span>
                  <span className="text-[15px] font-bold leading-snug text-nx-muted">{t('hub.usbFullDesc')}</span>
                </span>
              </GameButton>
            </div>
            {confirmFull && (
              <div ref={confirmRef} role="alertdialog" aria-labelledby="full-warn-title" className="space-y-2.5 rounded-2xl border-2 border-nx-edge bg-nx-coral p-3.5">
                <p id="full-warn-title" className="flex items-center gap-2 text-base font-black text-nx-ink">
                  <AlertTriangle size={20} className="shrink-0 text-nx-rose" aria-hidden="true" />
                  {t('hub.full.warnTitle')}
                </p>
                <p className="text-[15px] font-bold leading-snug text-nx-ink">{t('hub.full.warn')}</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <GameButton
                    tone="purple"
                    size="md"
                    fullWidth
                    disabled={busy}
                    onClick={() => {
                      setConfirmFull(false);
                      // 快速同步剛失敗時沿用同一個序列埠；否則這次點擊就是取得序列埠的使用者手勢
                      void handleFullFlash(showAllDevices, failure?.suggestFull ? lastPort.current : null);
                    }}
                  >
                    {t('hub.full.confirm')}
                  </GameButton>
                  <GameButton tone="white" size="md" fullWidth onClick={() => setConfirmFull(false)}>
                    {t('hub.full.cancel')}
                  </GameButton>
                </div>
              </div>
            )}
            <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-2xl bg-nx-panel px-3 py-2 text-[15px] font-bold text-nx-ink">
              <input
                type="checkbox"
                checked={showAllDevices}
                onChange={(e) => setShowAllDevices(e.target.checked)}
                className="h-6 w-6 shrink-0 accent-nx-purple"
              />
              {t('hub.allDevices')}
            </label>
            <details className="rounded-2xl bg-nx-panel px-3">
              <summary className="flex min-h-12 cursor-pointer items-center gap-2 py-3 text-[15px] font-black text-nx-ink">
                <ScrollText size={18} className="shrink-0 text-nx-purple" aria-hidden="true" />
                {t('hub.bootlog.title')}
              </summary>
              <div className="space-y-2 pb-3">
                <p className="text-[15px] font-bold leading-snug text-nx-muted">{t('hub.bootlog.desc')}</p>
                <GameButton tone="white" size="md" fullWidth disabled={busy} onClick={() => void handleBootLog(showAllDevices)}>
                  {bootLogBusy === 'boot' ? (
                    <Loader2 size={20} className="shrink-0 animate-spin" aria-hidden="true" />
                  ) : (
                    <ScrollText size={20} className="shrink-0" aria-hidden="true" />
                  )}
                  {bootLogBusy === 'boot' ? t('hub.bootlog.busy') : t('hub.bootlog.btn')}
                </GameButton>
                <p className="text-[15px] font-bold leading-snug text-nx-muted">{t('hub.perf.desc')}</p>
                <GameButton tone="white" size="md" fullWidth disabled={busy} onClick={() => void handleBootLog(showAllDevices, true)}>
                  {bootLogBusy === 'perf' ? (
                    <Loader2 size={20} className="shrink-0 animate-spin" aria-hidden="true" />
                  ) : (
                    <Gauge size={20} className="shrink-0" aria-hidden="true" />
                  )}
                  {bootLogBusy === 'perf' ? t('hub.perf.busy') : t('hub.perf.btn')}
                </GameButton>
                {perf !== null && (
                  <div aria-live="polite" className="space-y-1 rounded-xl border-2 border-nx-edge bg-nx-tint p-2.5 text-[15px] font-bold leading-snug text-nx-ink">
                    {perf === 'none' ? <p>{t('hub.perf.none')}</p> : perfLines(perf).map((l) => <p key={l}>{l}</p>)}
                  </div>
                )}
                {bootLog !== null && (
                  <>
                    <pre
                      aria-live="polite"
                      className="max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-nx-ink p-2.5 font-mono text-sm text-nx-panel"
                    >
                      {bootLog}
                    </pre>
                    {!bootLogBusy && (
                      <GameButton
                        tone="white"
                        size="sm"
                        onClick={() => void doCopy('boot', perf && perf !== 'none' ? [...perfLines(perf), '----', bootLog].join('\n') : bootLog)}
                      >
                        <ClipboardCopy size={18} strokeWidth={2.5} aria-hidden="true" />
                        {copied === 'boot' ? t('hub.diag.copied') : t('hub.bootlog.copy')}
                      </GameButton>
                    )}
                  </>
                )}
              </div>
            </details>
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
