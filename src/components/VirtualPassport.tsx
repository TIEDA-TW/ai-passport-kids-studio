import React from 'react';
import {
  BatteryCharging,
  Camera,
  FileCode2,
  HelpCircle,
  Mic,
  MicOff,
  Package,
  RotateCcw,
  Volume2,
  VolumeX,
  Wrench,
} from 'lucide-react';
import { triggerHaptic } from '../hooks/usePwaInstall';
import type { SimButton, SimButtonEvent, SimErrorInfo, SimStatus } from '../types/app';

interface VirtualPassportProps {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  status: SimStatus;
  error: SimErrorInfo | null;
  muted: boolean;
  controlsGuide: { up: string; down: string; ok: string };
  micLevel: number;
  micLiveActive: boolean;
  onMicLevelChange: (level: number) => void;
  onToggleLiveMic: () => void;
  onToggleMute: () => void;
  onRestart: () => void;
  onButton: (btn: SimButton, ev: SimButtonEvent) => void;
  onFixWithAi: () => void;
  onScreenshot: () => void;
  onDownloadBin: () => void;
  onDownloadPy: () => void;
  isExportingBin?: boolean;
}

// 原生掌機舞台視圖：貼合手機與平板一屏操作、具震動觸覺回饋與緊湊麥克風／下載捷徑
export const VirtualPassport: React.FC<VirtualPassportProps> = ({
  canvasRef,
  status,
  error,
  muted,
  controlsGuide,
  micLevel,
  micLiveActive,
  onMicLevelChange,
  onToggleLiveMic,
  onToggleMute,
  onRestart,
  onButton,
  onFixWithAi,
  onScreenshot,
  onDownloadBin,
  onDownloadPy,
  isExportingBin,
}) => {
  const [showRawTb, setShowRawTb] = React.useState(false);
  const [showGuide, setShowGuide] = React.useState(false);
  const holdTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedSliderRef = React.useRef(0);
  const tbPreRef = React.useRef<HTMLPreElement | null>(null);

  // 展開錯誤細節時自動捲動至底部，確保最後一行的真正例外原因 (如 TypeError) 立即映入眼簾
  React.useEffect(() => {
    if (showRawTb && tbPreRef.current) {
      tbPreRef.current.scrollTop = tbPreRef.current.scrollHeight;
    }
  }, [showRawTb, error]);

  // 擷取 traceback 最底部的實際例外訊息摘要
  const lastExceptionLine = React.useMemo(() => {
    if (!error?.rawTraceback) return '';
    const lines = error.rawTraceback
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      if (/^[A-Za-z_][A-Za-z0-9_]*(?:Error|Exception)\b/.test(lines[i])) {
        return lines[i];
      }
    }
    return lines[lines.length - 1] || '';
  }, [error]);

  // 電腦鍵盤支援：方向鍵上/下與 Enter/Space
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (e.repeat) return;
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        onButton('UP', 'press');
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        onButton('DOWN', 'press');
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onButton('OK', 'press');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onButton]);

  const startHold = (btn: SimButton) => {
    triggerHaptic(12);
    onButton(btn, 'press');
    holdTimerRef.current = setTimeout(() => {
      triggerHaptic(24);
      onButton(btn, 'long');
    }, 650);
  };

  const endHold = () => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  const statusBadge = {
    idle: { text: '待機中', cls: 'bg-slate-200/80 text-slate-600' },
    booting: { text: '啟動中...', cls: 'bg-amber-100 text-amber-800' },
    running: { text: '運行中', cls: 'bg-emerald-100 text-emerald-800' },
    error: { text: '發生狀況', cls: 'bg-rose-100 text-rose-800' },
    stopped: { text: '已暫停', cls: 'bg-slate-200 text-slate-600' },
  }[status];

  return (
    <div className="app-scroll flex h-full flex-col items-center justify-start gap-2.5 px-3 py-2.5 sm:px-4 sm:py-3">
      {/* 頂部浮動工具膠囊（取代網頁大面板標題） */}
      <div className="flex w-full max-w-[300px] items-center justify-between gap-2">
        <span className={`rounded-full px-2.5 py-1 text-[11px] font-black ${statusBadge.cls}`}>
          ● {statusBadge.text}
        </span>

        <div className="flex items-center gap-1 rounded-2xl border border-slate-200/90 bg-white/90 p-1 shadow-xs">
          <button
            type="button"
            onClick={() => {
              triggerHaptic(10);
              onRestart();
            }}
            title="重新啟動"
            className="flex h-8 w-8 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 active:scale-95"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              triggerHaptic(10);
              onToggleMute();
            }}
            title={muted ? '開啟音效' : '靜音'}
            className="flex h-8 w-8 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 active:scale-95"
          >
            {muted ? <VolumeX className="h-4 w-4 text-rose-500" /> : <Volume2 className="h-4 w-4 text-indigo-600" />}
          </button>
          <button
            type="button"
            onClick={() => {
              triggerHaptic(10);
              onScreenshot();
            }}
            title="截圖目前畫面"
            className="flex h-8 w-8 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 active:scale-95"
          >
            <Camera className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setShowGuide((v) => !v)}
            title="查看按鍵玩法說明"
            className={`flex h-8 w-8 items-center justify-center rounded-xl transition active:scale-95 ${
              showGuide ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <HelpCircle className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 按鍵小抄浮動收合卡（點擊右上角 ? 展開，平常不佔垂直高度） */}
      {showGuide && (
        <div className="animate-app-in w-full max-w-[300px] rounded-2xl border border-indigo-200 bg-indigo-50/95 p-2.5 text-[11px] text-slate-700 shadow-sm">
          <div className="mb-1 font-black text-indigo-800">🕹️ 按鍵提示（支援鍵盤 ↑ ↓ Enter）</div>
          <div className="space-y-0.5">
            <div><span className="font-bold text-slate-900">▲ UP：</span>{controlsGuide.up}</div>
            <div><span className="font-bold text-slate-900">▼ DOWN：</span>{controlsGuide.down}</div>
            <div><span className="font-bold text-slate-900">● OK：</span>{controlsGuide.ok}</div>
          </div>
        </div>
      )}

      {/* 擬真 AI Passport 掌機實體外殼 */}
      <div className="relative w-full max-w-[276px] shrink-0 rounded-[2rem] border-4 border-slate-800 bg-gradient-to-b from-slate-900 via-slate-800 to-slate-900 p-3 shadow-2xl sm:max-w-[296px] sm:p-3.5">
        {/* 機頂指示燈與電量 */}
        <div className="mb-2 flex items-center justify-between px-1.5 text-[10px] font-bold text-slate-400">
          <span className="flex items-center gap-1.5">
            <span
              className={`h-2 w-2 rounded-full ${
                status === 'running' ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-amber-400'
              }`}
            />
            AI PASSPORT
          </span>
          <span className="flex items-center gap-1 text-emerald-400">
            <BatteryCharging className="h-3.5 w-3.5" /> 96%
          </span>
        </div>

        {/* 240x320 ST7789 螢幕 */}
        <div className="relative overflow-hidden rounded-2xl border-2 border-slate-700 bg-black shadow-inner">
          <canvas
            ref={canvasRef}
            width={240}
            height={320}
            className="passport-pixelated block aspect-[3/4] w-full bg-black"
          />

          {/* 兒童友善錯誤覆蓋層 */}
          {error && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/92 p-4 text-center text-white">
              <div className="mb-1.5 text-3xl">🩹</div>
              <h4 className="text-sm font-black text-amber-300">小程式打結了</h4>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-200">{error.friendlyMessage}</p>
              {lastExceptionLine && (
                <div
                  data-testid="sim-error-summary"
                  className="mt-1.5 w-full truncate rounded-lg border border-rose-500/40 bg-rose-950/70 px-2 py-1 font-mono text-[9.5px] text-rose-200"
                  title={lastExceptionLine}
                >
                  {lastExceptionLine}
                </div>
              )}
              <button
                type="button"
                onClick={onFixWithAi}
                className="mt-3 flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-400 to-orange-500 px-3 py-2 text-xs font-black text-slate-950 shadow-lg transition hover:brightness-110 active:scale-95"
              >
                <Wrench className="h-3.5 w-3.5" />
                讓 AI 修好它
              </button>
              <button
                type="button"
                onClick={() => setShowRawTb((v) => !v)}
                className="mt-2 text-[10px] font-semibold text-slate-400 underline"
              >
                {showRawTb ? '收起技術細節' : '查看詳細錯誤'}
              </button>
              {showRawTb && (
                <pre
                  ref={tbPreRef}
                  data-testid="sim-error-traceback"
                  className="mt-1.5 max-h-20 w-full overflow-auto rounded-lg bg-black/70 p-2 text-left text-[9px] text-rose-300"
                >
                  {error.rawTraceback}
                </pre>
              )}
            </div>
          )}
        </div>

        {/* 三顆實體感觸控按鍵 */}
        <div className="mt-3 grid grid-cols-3 gap-2">
          <button
            type="button"
            onPointerDown={() => startHold('UP')}
            onPointerUp={endHold}
            onPointerLeave={endHold}
            onPointerCancel={endHold}
            className="flex min-h-12 flex-col items-center justify-center rounded-2xl bg-slate-700 font-extrabold text-white shadow-[0_3px_0_#1e293b] transition active:translate-y-0.5 active:shadow-none select-none"
          >
            <span className="text-base leading-none">▲</span>
            <span className="mt-0.5 text-[10px] text-slate-300">UP</span>
          </button>
          <button
            type="button"
            onPointerDown={() => startHold('OK')}
            onPointerUp={endHold}
            onPointerLeave={endHold}
            onPointerCancel={endHold}
            className="flex min-h-12 flex-col items-center justify-center rounded-2xl bg-indigo-500 font-extrabold text-white shadow-[0_3px_0_#312e81] transition active:translate-y-0.5 active:shadow-none select-none"
          >
            <span className="text-base leading-none">●</span>
            <span className="mt-0.5 text-[10px] text-indigo-100">OK</span>
          </button>
          <button
            type="button"
            onPointerDown={() => startHold('DOWN')}
            onPointerUp={endHold}
            onPointerLeave={endHold}
            onPointerCancel={endHold}
            className="flex min-h-12 flex-col items-center justify-center rounded-2xl bg-slate-700 font-extrabold text-white shadow-[0_3px_0_#1e293b] transition active:translate-y-0.5 active:shadow-none select-none"
          >
            <span className="text-base leading-none">▼</span>
            <span className="mt-0.5 text-[10px] text-slate-300">DOWN</span>
          </button>
        </div>
      </div>

      {/* 緊湊麥克風互動列 */}
      <div className="w-full max-w-[296px] shrink-0 rounded-2xl border border-orange-200/80 bg-orange-50/90 px-3 py-2 text-xs shadow-2xs">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="font-black text-orange-900">🎤 麥克風：{micLevel}%</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onPointerDown={() => {
                triggerHaptic(15);
                savedSliderRef.current = micLevel;
                onMicLevelChange(88);
              }}
              onPointerUp={() => onMicLevelChange(savedSliderRef.current)}
              onPointerLeave={() => {
                if (!micLiveActive && micLevel === 88) {
                  onMicLevelChange(savedSliderRef.current);
                }
              }}
              data-testid="sim-shout-btn"
              className="rounded-lg bg-orange-500 px-2.5 py-1 text-[11px] font-black text-white shadow-2xs transition hover:bg-orange-400 active:scale-95 select-none"
            >
              📣 按住大喊
            </button>
            <button
              type="button"
              onClick={() => {
                triggerHaptic(10);
                onToggleLiveMic();
              }}
              title={micLiveActive ? '關閉真實麥克風' : '使用真實麥克風'}
              className={`flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-extrabold transition ${
                micLiveActive
                  ? 'animate-pulse bg-rose-500 text-white'
                  : 'border border-orange-200 bg-white text-orange-700 hover:bg-orange-100'
              }`}
            >
              {micLiveActive ? <MicOff className="h-3 w-3" /> : <Mic className="h-3 w-3" />}
              <span>{micLiveActive ? '收音' : '真音'}</span>
            </button>
          </div>
        </div>
        <input
          type="range"
          min={0}
          max={100}
          value={micLevel}
          onChange={(e) => onMicLevelChange(Number(e.target.value))}
          aria-label="虛擬麥克風音量"
          className="h-1.5 w-full cursor-pointer accent-orange-500"
        />
      </div>

      {/* 顯眼雙下載膠囊（掌機外殼下方隨手可點） */}
      <div className="grid w-full max-w-[296px] shrink-0 grid-cols-2 gap-2">
        <button
          type="button"
          disabled={isExportingBin}
          onClick={() => {
            triggerHaptic(12);
            onDownloadBin();
          }}
          data-testid="sim-download-bin-btn"
          className="flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-2.5 py-1.5 text-xs font-black text-white shadow-xs transition hover:bg-emerald-500 disabled:opacity-60 active:scale-95"
        >
          <Package className="h-3.5 w-3.5 shrink-0" />
          <span>{isExportingBin ? '打包中...' : '下載 .bin'}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            triggerHaptic(12);
            onDownloadPy();
          }}
          data-testid="sim-download-py-btn"
          className="flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-white px-2.5 py-1.5 text-xs font-black text-indigo-700 shadow-2xs transition hover:bg-indigo-50 active:scale-95"
        >
          <FileCode2 className="h-3.5 w-3.5 shrink-0" />
          <span>下載 .py</span>
        </button>
      </div>
    </div>
  );
};
