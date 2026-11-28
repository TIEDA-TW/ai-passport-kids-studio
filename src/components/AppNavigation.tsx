import React from 'react';
import {
  Cpu,
  Download,
  FileCode2,
  FolderOpen,
  Gamepad2,
  KeyRound,
  Package,
  Rocket,
  Settings,
  Smartphone,
  Sparkles,
  Wand2,
  WifiOff,
} from 'lucide-react';
import { triggerHaptic } from '../hooks/usePwaInstall';
import type { LlmConfig, SimStatus } from '../types/app';

export type AppSection = 'studio' | 'library' | 'device';
export type MobileTab = 'play' | 'create' | 'library' | 'device';

interface AppSideRailProps {
  activeSection: AppSection;
  onSelectSection: (sec: AppSection) => void;
  hasApiKey: boolean;
  isStandalone: boolean;
  isOnline: boolean;
  onOpenSettings: () => void;
  onOpenInstall: () => void;
}

export const AppSideRail: React.FC<AppSideRailProps> = ({
  activeSection,
  onSelectSection,
  hasApiKey,
  isStandalone,
  isOnline,
  onOpenSettings,
  onOpenInstall,
}) => {
  const navItems: Array<{ id: AppSection; label: string; icon: React.ReactNode }> = [
    { id: 'studio', label: '工坊', icon: <Sparkles className="h-5 w-5" /> },
    { id: 'library', label: '作品', icon: <FolderOpen className="h-5 w-5" /> },
    { id: 'device', label: '裝置', icon: <Rocket className="h-5 w-5" /> },
  ];

  return (
    <aside className="pl-safe pt-safe pb-safe hidden w-[78px] shrink-0 flex-col items-center justify-between border-r border-slate-800 bg-slate-950 py-3 text-slate-300 md:flex">
      {/* 頂部原生 App 圖示與離線狀態指示點 */}
      <div className="flex flex-col items-center gap-4">
        <div className="relative" title={isOnline ? '單機就緒（已連線）' : '全離線單機運行中'}>
          <img
            src="./icons/icon-192.png"
            alt="Passport工坊"
            className="h-11 w-11 rounded-2xl border border-slate-700 shadow-lg"
          />
          <span
            className={`absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full border-2 border-slate-950 ${
              isOnline ? 'bg-emerald-400' : 'bg-amber-400'
            }`}
          />
        </div>

        {/* 主分頁切換鈕 */}
        <nav className="flex flex-col gap-2" aria-label="主工作區導覽">
          {navItems.map((item) => {
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`rail-${item.id}`}
                onClick={() => {
                  triggerHaptic(10);
                  onSelectSection(item.id);
                }}
                className={`group relative flex h-14 w-14 flex-col items-center justify-center gap-1 rounded-2xl text-[11px] font-extrabold transition active:scale-95 ${
                  active
                    ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-950/50'
                    : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* 底部系統鍵：安裝為單機 App 與家長 API 設定 */}
      <div className="flex flex-col items-center gap-2">
        {!isStandalone && (
          <button
            type="button"
            data-testid="rail-install-btn"
            onClick={() => {
              triggerHaptic(10);
              onOpenInstall();
            }}
            title="安裝為單機獨立 App"
            className="flex h-12 w-14 flex-col items-center justify-center gap-0.5 rounded-2xl bg-slate-900 text-[10px] font-bold text-sky-300 transition hover:bg-slate-800 active:scale-95"
          >
            <Smartphone className="h-4 w-4" />
            <span>裝App</span>
          </button>
        )}

        <button
          type="button"
          data-testid="rail-settings-btn"
          onClick={() => {
            triggerHaptic(10);
            onOpenSettings();
          }}
          title="家長設定與 API Key"
          className="relative flex h-12 w-14 flex-col items-center justify-center gap-0.5 rounded-2xl bg-slate-900 text-[10px] font-bold text-slate-300 transition hover:bg-slate-800 hover:text-white active:scale-95"
        >
          <Settings className="h-4 w-4" />
          <span>設定</span>
          {!hasApiKey && (
            <span className="absolute top-1.5 right-2 h-2.5 w-2.5 animate-pulse rounded-full bg-amber-400 ring-2 ring-slate-950" />
          )}
        </button>
      </div>
    </aside>
  );
};

interface AppTitleBarProps {
  projectName: string;
  onRenameProject: (newName: string) => void;
  simStatus: SimStatus;
  isOnline: boolean;
  isStandalone: boolean;
  llmConfig: LlmConfig;
  dailyUsed: number;
  isExportingBin?: boolean;
  onDownloadBin: () => void;
  onDownloadPy: () => void;
  onGoDevice: () => void;
  onOpenSettings: () => void;
}

export const AppTitleBar: React.FC<AppTitleBarProps> = ({
  projectName,
  onRenameProject,
  simStatus,
  isOnline,
  isStandalone,
  llmConfig,
  dailyUsed,
  isExportingBin,
  onDownloadBin,
  onDownloadPy,
  onGoDevice,
  onOpenSettings,
}) => {
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(projectName);

  React.useEffect(() => {
    setDraft(projectName);
  }, [projectName]);

  const commitName = () => {
    setEditing(false);
    if (draft.trim() && draft.trim() !== projectName) {
      onRenameProject(draft.trim());
    } else {
      setDraft(projectName);
    }
  };

  const hasKey = Boolean(llmConfig.apiKey.trim());
  const statusDot =
    simStatus === 'running'
      ? 'bg-emerald-500'
      : simStatus === 'error'
        ? 'bg-rose-500'
        : 'bg-amber-400';

  return (
    <header className="pt-safe shrink-0 border-b border-slate-200/90 bg-white/95 backdrop-blur-xl">
      <div className="flex h-13 items-center justify-between gap-2 px-3 sm:px-5">
        {/* 左側：目前開啟作品名稱（原生視窗標題感） */}
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white md:hidden">
            <Cpu className="h-4 w-4 text-indigo-300" />
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className={`h-2 w-2 shrink-0 rounded-full ${statusDot}`} />
              {editing ? (
                <input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onBlur={commitName}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitName();
                    if (e.key === 'Escape') {
                      setDraft(projectName);
                      setEditing(false);
                    }
                  }}
                  autoFocus
                  maxLength={24}
                  className="w-40 rounded-lg border border-indigo-400 bg-indigo-50 px-2 py-0.5 text-sm font-black text-slate-900 outline-none sm:w-56"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setEditing(true)}
                  title="點擊重新命名作品"
                  className="truncate text-left text-sm font-black text-slate-900 hover:text-indigo-600 sm:text-base"
                >
                  {projectName}
                </button>
              )}
              {!isOnline && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-800">
                  <WifiOff className="h-2.5 w-2.5" />
                  離線
                </span>
              )}
              {isStandalone && (
                <span className="hidden rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700 lg:inline-block">
                  單機 App
                </span>
              )}
            </div>
          </div>
        </div>

        {/* 右側：桌機/平板顯示緊湊動作膠囊；手機顯示下載與設定兩顆精簡圖示 */}
        <div className="flex shrink-0 items-center gap-1.5">
          {/* 桌機/平板快捷下載 .bin / .py / 前往裝置中心 */}
          <button
            type="button"
            disabled={isExportingBin}
            onClick={() => {
              triggerHaptic(10);
              onDownloadBin();
            }}
            data-testid="header-download-bin-btn"
            className="hidden h-9 items-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-extrabold text-white shadow-xs transition hover:bg-emerald-500 disabled:opacity-60 active:scale-95 md:flex"
          >
            <Package className="h-3.5 w-3.5" />
            <span>{isExportingBin ? '打包中...' : '下載 .bin'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic(10);
              onDownloadPy();
            }}
            data-testid="header-download-py-btn"
            className="hidden h-9 items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-extrabold text-slate-700 transition hover:bg-slate-100 active:scale-95 md:flex"
          >
            <FileCode2 className="h-3.5 w-3.5 text-indigo-600" />
            <span>.py</span>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic(10);
              onGoDevice();
            }}
            className="hidden h-9 items-center gap-1.5 rounded-xl bg-indigo-600 px-3 text-xs font-extrabold text-white shadow-xs transition hover:bg-indigo-500 active:scale-95 md:flex"
          >
            <Rocket className="h-3.5 w-3.5" />
            <span>傳送到實機</span>
          </button>

          {/* 桌機端顯示今日額度指示器 */}
          <button
            type="button"
            onClick={onOpenSettings}
            className={`hidden h-9 items-center gap-1 rounded-xl border px-2.5 text-xs font-bold transition active:scale-95 lg:flex ${
              hasKey
                ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                : 'animate-pulse border-amber-300 bg-amber-50 text-amber-800'
            }`}
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span>{hasKey ? `${dailyUsed}/${llmConfig.dailyLimit}` : '設 Key'}</span>
          </button>

          {/* 手機端極簡雙按鍵 */}
          <button
            type="button"
            onClick={() => {
              triggerHaptic(10);
              onGoDevice();
            }}
            title="下載或燒錄到 AI Passport"
            className="flex h-9 items-center gap-1 rounded-xl bg-emerald-600 px-2.5 text-xs font-extrabold text-white active:scale-95 md:hidden"
          >
            <Download className="h-3.5 w-3.5" />
            <span>下載</span>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic(10);
              onOpenSettings();
            }}
            aria-label="家長設定與 API Key"
            className={`relative flex h-9 w-9 items-center justify-center rounded-xl border transition active:scale-95 md:hidden ${
              hasKey
                ? 'border-slate-200 bg-slate-50 text-slate-700'
                : 'border-amber-300 bg-amber-50 text-amber-700'
            }`}
          >
            <KeyRound className="h-4 w-4" />
            {!hasKey && (
              <span className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 animate-pulse rounded-full bg-amber-500" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
};

interface AppBottomTabBarProps {
  activeTab: MobileTab;
  onSelectTab: (tab: MobileTab) => void;
}

export const AppBottomTabBar: React.FC<AppBottomTabBarProps> = ({ activeTab, onSelectTab }) => {
  const tabs: Array<{ id: MobileTab; label: string; icon: React.ReactNode }> = [
    { id: 'play', label: '掌機', icon: <Gamepad2 className="h-5 w-5" /> },
    { id: 'create', label: '創作', icon: <Wand2 className="h-5 w-5" /> },
    { id: 'library', label: '作品', icon: <FolderOpen className="h-5 w-5" /> },
    { id: 'device', label: '裝置', icon: <Rocket className="h-5 w-5" /> },
  ];

  return (
    <nav
      className="pb-safe shrink-0 border-t border-slate-200/90 bg-white/95 backdrop-blur-xl md:hidden"
      aria-label="底部功能列"
    >
      <div className="grid h-14 grid-cols-4">
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              data-testid={`mobile-tab-${tab.id}`}
              onClick={() => {
                triggerHaptic(10);
                onSelectTab(tab.id);
              }}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-extrabold transition active:scale-95 ${
                active ? 'text-indigo-600' : 'text-slate-500'
              }`}
            >
              <span
                className={`flex h-7 w-12 items-center justify-center rounded-full transition ${
                  active ? 'bg-indigo-100 text-indigo-700' : ''
                }`}
              >
                {tab.icon}
              </span>
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
