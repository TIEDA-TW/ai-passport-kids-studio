import React from 'react';
import { History, RotateCcw } from 'lucide-react';
import { triggerHaptic } from '../hooks/usePwaInstall';
import type { AppVersion } from '../types/app';

interface TimeMachinePanelProps {
  versions: AppVersion[];
  currentVersionId: string;
  onRestoreVersion: (versionId: string) => void;
}

// 作品時光機分頁面板（支援響應式網格呈現，每版含縮圖與一鍵還原）
export const TimeMachinePanel: React.FC<TimeMachinePanelProps> = ({
  versions,
  currentVersionId,
  onRestoreVersion,
}) => {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-2xs">
        <div className="flex items-center gap-2">
          <History className="h-5 w-5 text-indigo-600" />
          <h3 className="text-sm font-black text-slate-900">⏳ 作品版本時光機</h3>
        </div>
        <span className="text-xs font-bold text-slate-500">共 {versions.length} 版（隨時可退回）</span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {[...versions].reverse().map((v) => {
          const isCurrent = v.id === currentVersionId;
          return (
            <div
              key={v.id}
              className={`flex flex-col justify-between rounded-2xl border p-3.5 transition ${
                isCurrent ? 'border-indigo-400 bg-indigo-50/80 shadow-xs' : 'border-slate-200 bg-white'
              }`}
            >
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span
                    className={`rounded-lg px-2 py-0.5 text-xs font-black ${
                      isCurrent ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    v{v.versionNumber}
                  </span>
                  <span className="text-[11px] font-medium text-slate-400">
                    {new Date(v.createdAt).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                {v.thumbnailDataUrl && (
                  <img
                    src={v.thumbnailDataUrl}
                    alt={`v${v.versionNumber} 畫面`}
                    className="passport-pixelated mb-2.5 h-32 w-full rounded-xl border border-slate-200 bg-black object-contain"
                  />
                )}
                <p className="line-clamp-2 text-xs font-semibold leading-relaxed text-slate-700">{v.summary}</p>
              </div>

              {isCurrent ? (
                <div className="mt-3 rounded-xl bg-indigo-100 py-2 text-center text-xs font-black text-indigo-700">
                  ✓ 目前使用這版
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(12);
                    onRestoreVersion(v.id);
                  }}
                  className="mt-3 flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white py-1.5 text-xs font-black text-slate-700 hover:border-indigo-300 hover:text-indigo-700 active:scale-95"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  還原到 v{v.versionNumber}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
