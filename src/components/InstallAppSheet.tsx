import React from 'react';
import { CheckCircle2, Download, PlusSquare, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { triggerHaptic } from '../hooks/usePwaInstall';

interface InstallAppSheetProps {
  isOpen: boolean;
  onClose: () => void;
  isStandalone: boolean;
  canNativePrompt: boolean;
  isIosSafari: boolean;
  onPromptInstall: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
}

export const InstallAppSheet: React.FC<InstallAppSheetProps> = ({
  isOpen,
  onClose,
  isStandalone,
  canNativePrompt,
  isIosSafari,
  onPromptInstall,
}) => {
  const [installing, setInstalling] = React.useState(false);

  if (!isOpen) return null;

  const handleInstall = async () => {
    triggerHaptic(15);
    setInstalling(true);
    try {
      const outcome = await onPromptInstall();
      if (outcome === 'accepted') {
        onClose();
      }
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="animate-sheet-up pb-safe flex w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 手機端底部抽屜拖曳指示條 */}
        <div className="flex justify-center pt-2.5 sm:hidden">
          <div className="h-1.5 w-10 rounded-full bg-slate-300" />
        </div>

        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div className="flex items-center gap-3">
            <img src="./icons/icon-192.png" alt="Passport工坊" className="h-11 w-11 rounded-2xl shadow-sm" />
            <div>
              <h2 className="text-base font-black text-slate-900">安裝為單機獨立 App</h2>
              <p className="text-xs text-slate-500">無網址列全螢幕、離線也能試玩與打包</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-500 hover:bg-slate-200"
            aria-label="關閉安裝引導"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {isStandalone ? (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-900">
              <div className="flex items-center gap-2 text-sm font-black">
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                <span>已經在單機 App 模式執行中！</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-emerald-800">
                MicroPython 模擬器與 8MB ESP32-C3 底座韌體皆已快取於本機，即使沒有網路也能隨時試玩、改程式與輸出 .bin / .py。
              </p>
            </div>
          ) : canNativePrompt ? (
            <div className="space-y-3">
              <div className="rounded-2xl bg-indigo-50 p-3.5 text-xs leading-relaxed text-indigo-900">
                ✨ 安裝後會在手機桌面或電腦應用程式選單建立專屬圖示，點開就是純淨單機視窗，不會顯示瀏覽器分頁與網址列。
              </div>
              <button
                type="button"
                disabled={installing}
                onClick={() => void handleInstall()}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 px-4 py-3 text-sm font-black text-white shadow-lg shadow-indigo-200 transition active:scale-98"
              >
                <Download className="h-4 w-4" />
                <span>{installing ? '正在安裝...' : '立即安裝到這台裝置'}</span>
              </button>
            </div>
          ) : isIosSafari ? (
            <div className="space-y-2.5 rounded-2xl border border-sky-200 bg-sky-50/70 p-4 text-xs text-sky-950">
              <div className="font-black text-sky-900">📱 iPhone / iPad Safari 安裝 3 步驟</div>
              <div className="flex items-center gap-2.5 rounded-xl bg-white p-2.5">
                <Share className="h-4 w-4 shrink-0 text-sky-600" />
                <span>1. 點擊瀏覽器工具列的「分享」按鈕</span>
              </div>
              <div className="flex items-center gap-2.5 rounded-xl bg-white p-2.5">
                <PlusSquare className="h-4 w-4 shrink-0 text-indigo-600" />
                <span>2. 向下滑動選擇「加入主畫面」</span>
              </div>
              <div className="flex items-center gap-2.5 rounded-xl bg-white p-2.5">
                <Smartphone className="h-4 w-4 shrink-0 text-emerald-600" />
                <span>3. 點右上角「新增」，即完成單機 App 安裝！</span>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-700">
              <div className="font-black text-slate-900">💻 瀏覽器單機安裝方式</div>
              <p>
                點擊網址列右側的「安裝圖示（⊕）」或選單中的「將此網站安裝為應用程式」，即可變成獨立桌面／手機 App 執行！
              </p>
            </div>
          )}

          <div className="flex items-center gap-2 rounded-2xl bg-slate-50 px-3.5 py-2.5 text-[11px] font-bold text-slate-600">
            <WifiOff className="h-4 w-4 shrink-0 text-indigo-500" />
            <span>支援全離線運行模擬器與檔案打包（僅 AI 魔法生成需連網）</span>
          </div>
        </div>
      </div>
    </div>
  );
};
