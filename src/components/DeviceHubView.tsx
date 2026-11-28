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
import { syncViaRawRepl } from '../services/mpremoteWeb';
import { detectDeviceCapabilities } from '../services/serialTransport';
import type { FlashProgress } from '../types/app';

interface DeviceHubViewProps {
  appName: string;
  mainPy: string;
  svgAssets?: Record<string, string>;
  isExportingBin?: boolean;
  isStandalone: boolean;
  isOnline: boolean;
  onDownloadBin: () => void;
  onDownloadPy: () => void;
  onExportJson: () => void;
  onDeviceTracebackFix: (traceback: string) => void;
  onOpenInstall: () => void;
}

// 一級原生 App「裝置與下載中心」頁面（整合實體機燒錄、檔案匯出與單機 App 安裝）
export const DeviceHubView: React.FC<DeviceHubViewProps> = ({
  appName,
  mainPy,
  svgAssets,
  isExportingBin,
  isStandalone,
  isOnline,
  onDownloadBin,
  onDownloadPy,
  onExportJson,
  onDeviceTracebackFix,
  onOpenInstall,
}) => {
  const caps = React.useMemo(() => detectDeviceCapabilities(), []);
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState<FlashProgress | null>(null);
  const [deviceTraceback, setDeviceTraceback] = React.useState<string | null>(null);
  const [logs, setLogs] = React.useState<string[]>([]);

  const appendLog = (txt: string) => {
    setLogs((prev) => [...prev.slice(-30), txt]);
  };

  const handleRawReplSync = async () => {
    triggerHaptic(15);
    setBusy(true);
    setDeviceTraceback(null);
    setLogs([]);
    try {
      const res = await syncViaRawRepl(
        mainPy,
        (percent, message) => setProgress({ stage: 'writing', percent, message }),
        appendLog,
        svgAssets
      );
      if (res.detectedTraceback) {
        setDeviceTraceback(res.detectedTraceback);
        setProgress({
          stage: 'error',
          percent: 100,
          message: '檔案已傳入 AI Passport，但實機執行時發生程式錯誤！',
        });
      } else {
        setProgress({
          stage: 'done',
          percent: 100,
          message: '⚡ 1 秒極速同步完成！快看你的 AI Passport 螢幕！',
        });
      }
    } catch (err) {
      setProgress({
        stage: 'error',
        percent: 0,
        message: `${(err as Error).message}（若是第一次使用，請改點下方「首次完整刷機」）`,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleFullFlash = async () => {
    triggerHaptic(15);
    setBusy(true);
    setDeviceTraceback(null);
    setLogs([]);
    try {
      await flashFullFirmwareOverUsb({
        appName,
        mainPy,
        includeBaseFirmware: true,
        customSvgAssets: svgAssets,
        onProgress: setProgress,
        onTerminalLog: appendLog,
      });
    } catch (err) {
      setProgress({
        stage: 'error',
        percent: 0,
        message: `${(err as Error).message}（小提醒：若無法自動連線，請按住裝置 BOOT 鍵再插線）`,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="app-scroll animate-app-in h-full px-3 py-4 sm:px-6 sm:py-5">
      <div className="mx-auto max-w-4xl space-y-5 pb-4">
        {/* 區塊 1：一鍵下載成品（最高能見度原生動作卡） */}
        <section className="rounded-3xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
          <div className="mb-3">
            <h2 className="text-lg font-black text-slate-900">💾 下載「{appName}」作品檔案</h2>
            <p className="text-xs font-medium text-slate-500">所有檔案 100% 由這台裝置本機打包生成，無需上傳任何伺服器</p>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <button
              type="button"
              disabled={busy || isExportingBin}
              onClick={() => {
                triggerHaptic(12);
                onDownloadBin();
              }}
              data-testid="device-download-bin-btn"
              className="flex items-center gap-3 rounded-2xl bg-emerald-600 p-3.5 text-left text-white shadow-sm transition hover:bg-emerald-500 disabled:opacity-60 active:scale-98"
            >
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/15">
                <Package className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-black">{isExportingBin ? '打包中...' : '下載刷機檔 (.bin)'}</div>
                <div className="text-[11px] text-emerald-100">含底座韌體＋多尺寸字庫</div>
              </div>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => {
                triggerHaptic(12);
                onDownloadPy();
              }}
              data-testid="device-download-py-btn"
              className="flex items-center gap-3 rounded-2xl border border-indigo-200 bg-indigo-50 p-3.5 text-left text-indigo-950 transition hover:bg-indigo-100 disabled:opacity-60 active:scale-98"
            >
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white">
                <FileCode2 className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-black">下載單檔 (.py)</div>
                <div className="text-[11px] text-indigo-700">內嵌中文點陣，Wi-Fi 傳檔用</div>
              </div>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => {
                triggerHaptic(12);
                onExportJson();
              }}
              className="flex items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-left text-amber-950 transition hover:bg-amber-100 disabled:opacity-60 active:scale-98"
            >
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-white">
                <FileJson className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-black">備份專案 (.json)</div>
                <div className="text-[11px] text-amber-800">換手機或電腦也能繼續改</div>
              </div>
            </button>
          </div>
        </section>

        {/* 區塊 2：USB 直刷與手機無線熱點燒錄 */}
        <section className="space-y-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-black text-slate-900">🚀 傳送到 AI Passport 實體機</h2>
              <p className="text-xs font-medium text-slate-500">
                偵測環境：
                {caps.os === 'ios'
                  ? 'iPhone / iPad（建議使用無線熱點傳檔）'
                  : caps.os === 'android'
                    ? 'Android 手機／平板'
                    : '桌面型應用程式（支援 USB 有線直刷）'}
              </p>
            </div>
          </div>

          {progress && (
            <div
              className={`rounded-2xl border p-4 ${
                progress.stage === 'error'
                  ? 'border-rose-200 bg-rose-50 text-rose-900'
                  : progress.stage === 'done'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-indigo-200 bg-indigo-50 text-indigo-900'
              }`}
            >
              <div className="flex items-center gap-2 text-sm font-black">
                {progress.stage === 'error' ? (
                  <AlertTriangle className="h-5 w-5 text-rose-600" />
                ) : progress.stage === 'done' ? (
                  <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                ) : (
                  <Loader2 className="h-5 w-5 animate-spin text-indigo-600" />
                )}
                <span>{progress.message}</span>
              </div>
              {progress.percent > 0 && progress.stage !== 'done' && progress.stage !== 'error' && (
                <div className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-white/80">
                  <div
                    className="h-full bg-gradient-to-r from-indigo-500 to-pink-500 transition-all duration-300"
                    style={{ width: `${progress.percent}%` }}
                  />
                </div>
              )}
              {busy && (
                <p className="mt-2 text-xs font-bold text-amber-700">⚠️ 傳輸進行中，請勿拔除 USB 傳輸線或關閉 App！</p>
              )}
              {deviceTraceback && (
                <button
                  type="button"
                  onClick={() => onDeviceTracebackFix(deviceTraceback)}
                  className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 py-2 text-sm font-black text-slate-950 hover:bg-amber-300"
                >
                  <Wrench className="h-4 w-4" />
                  抓到實機錯誤了！一鍵讓 AI 修好它
                </button>
              )}
            </div>
          )}

          {caps.canUsbFlash && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleRawReplSync}
                className="flex flex-col items-start rounded-2xl border-2 border-indigo-300 bg-indigo-50/70 p-4 text-left transition hover:bg-indigo-100 disabled:opacity-50 active:scale-98"
              >
                <div className="mb-1.5 flex items-center gap-2 text-sm font-black text-indigo-800">
                  <Zap className="h-4 w-4 text-amber-500" />
                  ⚡ USB 1 秒極速同步
                </div>
                <p className="text-xs leading-relaxed text-indigo-900/80">
                  適合已安裝過本平台底座的 AI Passport！1 秒把目前作品傳進裝置並立即執行。
                </p>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={handleFullFlash}
                className="flex flex-col items-start rounded-2xl border-2 border-slate-200 bg-slate-50/50 p-4 text-left transition hover:border-violet-300 hover:bg-violet-50/50 disabled:opacity-50 active:scale-98"
              >
                <div className="mb-1.5 flex items-center gap-2 text-sm font-black text-slate-900">
                  <Flame className="h-4 w-4 text-orange-500" />
                  <Usb className="h-4 w-4 text-slate-500" />
                  首次完整刷機 / 救磚
                </div>
                <p className="text-xs leading-relaxed text-slate-600">
                  第一次使用或系統損毀？合併官方 8MB MicroPython 底座與你的作品從 0x0 寫入！
                </p>
              </button>
            </div>
          )}

          <div className="rounded-2xl border border-sky-200 bg-sky-50/70 p-4">
            <div className="mb-2 flex items-center gap-2 text-sm font-black text-sky-900">
              <Wifi className="h-4 w-4 text-sky-600" />
              <Smartphone className="h-4 w-4 text-sky-600" />
              iPad / iPhone / 手機無線熱點傳檔 3 步驟
            </div>
            <ol className="list-inside list-decimal space-y-1.5 text-xs leading-relaxed text-sky-900/90">
              <li>點擊上方「下載單檔 (.py)」將程式碼與內嵌字型保存到手機或平板。</li>
              <li>
                開機時按住 AI Passport 的 <b>OK 鍵 2 秒</b>（或運作中長按 OK 3 秒），裝置會開啟 Wi-Fi 熱點{' '}
                <code className="rounded bg-white px-1.5 py-0.5 font-bold">AI-Passport-XXXX</code>。
              </li>
              <li>
                手機連上熱點後會自動彈出傳檔頁（或開啟{' '}
                <code className="rounded bg-white px-1.5 py-0.5 font-bold">192.168.4.1</code>），選擇剛下載的 <b>.py</b> 檔 3 秒完成！
              </li>
            </ol>
          </div>

          {logs.length > 0 && (
            <pre className="max-h-32 overflow-auto rounded-2xl bg-slate-950 p-3 font-mono text-[11px] text-slate-300">
              {logs.join('\n')}
            </pre>
          )}
        </section>

        {/* 區塊 3：單機獨立 App (PWA) 安裝與離線快取狀態 */}
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-slate-200 bg-slate-900 p-4 text-white shadow-xs sm:p-5">
          <div className="flex items-center gap-3">
            <img src="./icons/icon-192.png" alt="App" className="h-12 w-12 rounded-2xl border border-slate-700" />
            <div>
              <div className="flex items-center gap-2 text-sm font-black">
                <span>單機應用程式 (PWA) 狀態</span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                    isStandalone ? 'bg-emerald-500/20 text-emerald-300' : 'bg-sky-500/20 text-sky-300'
                  }`}
                >
                  {isStandalone ? '✓ 單機運行中' : '可安裝為單機 App'}
                </span>
              </div>
              <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-300">
                {!isOnline && <WifiOff className="h-3.5 w-3.5 text-amber-300" />}
                <span>
                  {isOnline
                    ? '底座韌體、MicroPython 模擬器與字型編譯器皆可離線運作'
                    : '目前無網路，仍可正常遊玩模擬器、編輯程式碼與匯出 .bin'}
                </span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenInstall}
            className="flex min-h-10 items-center gap-1.5 rounded-xl bg-white px-3.5 py-2 text-xs font-black text-slate-900 transition hover:bg-slate-100 active:scale-95"
          >
            <Download className="h-4 w-4 text-indigo-600" />
            <span>{isStandalone ? '查看單機資訊' : '安裝到主畫面'}</span>
          </button>
        </section>
      </div>
    </div>
  );
};
