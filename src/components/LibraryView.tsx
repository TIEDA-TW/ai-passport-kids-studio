import React from 'react';
import { FileCode2, FileUp, Package, Plus, Trash2 } from 'lucide-react';
import { BUILTIN_TEMPLATES } from '../data/templates';
import { triggerHaptic } from '../hooks/usePwaInstall';
import type { ExportedProjectBundle, Project, TemplateItem } from '../types/app';

interface LibraryViewProps {
  projects: Project[];
  currentProjectId: string | null;
  onSelectProject: (projectId: string) => void;
  onCreateFromTemplate: (tpl: TemplateItem) => void;
  onDeleteProject: (projectId: string) => void;
  onDownloadProjectBin: (projectId: string) => void;
  onDownloadProjectPy: (projectId: string) => void;
  onImportProjectJson: (bundle: ExportedProjectBundle) => void;
  onCreateBlankIdea: () => void;
}

// 一級原生 App 作品與卡匣庫頁面（取代原本網頁式彈窗）
export const LibraryView: React.FC<LibraryViewProps> = ({
  projects,
  currentProjectId,
  onSelectProject,
  onCreateFromTemplate,
  onDeleteProject,
  onDownloadProjectBin,
  onDownloadProjectPy,
  onImportProjectJson,
  onCreateBlankIdea,
}) => {
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const [importErr, setImportErr] = React.useState<string | null>(null);

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setImportErr(null);
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<ExportedProjectBundle>;
      if (!parsed.code || !parsed.projectName) {
        throw new Error('檔案不是有效的 AI Passport 作品備份 (.json)');
      }
      onImportProjectJson({
        format: 'ai-passport-project-v1',
        exportedAt: parsed.exportedAt || Date.now(),
        projectName: String(parsed.projectName),
        controlsGuide: parsed.controlsGuide || { up: '向上', down: '向下', ok: '確認' },
        summary: String(parsed.summary || '匯入的作品'),
        code: String(parsed.code),
      });
    } catch (err) {
      setImportErr((err as Error).message);
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="app-scroll animate-app-in h-full px-3 py-4 sm:px-6 sm:py-5">
      <div className="mx-auto max-w-5xl space-y-6 pb-4">
        {/* 頂部快捷動作卡 */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-xs">
          <div>
            <h2 className="text-lg font-black text-slate-900">🎮 遊戲卡匣與我的作品</h2>
            <p className="text-xs font-medium text-slate-500">選一個精選卡匣馬上試玩改編，或直接下載本機保存的作品</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleImportFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-extrabold text-slate-700 hover:bg-slate-100 active:scale-95"
            >
              <FileUp className="h-4 w-4 text-indigo-600" />
              <span>匯入 .json</span>
            </button>
            <button
              type="button"
              onClick={() => {
                triggerHaptic(12);
                onCreateBlankIdea();
              }}
              className="flex min-h-10 items-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-3.5 py-2 text-xs font-extrabold text-white shadow-sm hover:brightness-110 active:scale-95"
            >
              <Plus className="h-4 w-4" />
              <span>空白許願創作</span>
            </button>
          </div>
        </div>

        {importErr && (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-700">
            ⚠ {importErr}
          </div>
        )}

        {/* 精選遊戲卡匣牆 */}
        <section>
          <h3 className="mb-3 px-1 text-sm font-black tracking-wide text-slate-700">
            ✨ 商業級示範卡匣（點一下立即載入掌機）
          </h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {BUILTIN_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => {
                  triggerHaptic(12);
                  onCreateFromTemplate(tpl);
                }}
                className="group flex items-start gap-3.5 rounded-3xl border border-slate-200 bg-white p-4 text-left shadow-xs transition hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-md active:scale-98"
              >
                <div
                  className={`flex h-13 w-13 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br ${tpl.color} text-2xl shadow-sm`}
                >
                  {tpl.emoji}
                </div>
                <div className="min-w-0 flex-1">
                  <h4 className="truncate text-base font-black text-slate-900 group-hover:text-indigo-600">
                    {tpl.name}
                  </h4>
                  <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-600">{tpl.shortDesc}</p>
                  <div className="mt-2 text-[11px] font-extrabold text-indigo-600">▶ 載入卡匣</div>
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* 本機儲存作品列表 */}
        <section>
          <h3 className="mb-3 px-1 text-sm font-black tracking-wide text-slate-700">
            💾 本機裝置作品庫（{projects.length}）
          </h3>
          {projects.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm font-medium text-slate-500">
              目前尚未建立作品，從上方挑一個卡匣開始吧！
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {projects.map((p) => {
                const active = p.id === currentProjectId;
                return (
                  <div
                    key={p.id}
                    className={`flex items-center justify-between gap-2 rounded-2xl border p-3.5 transition ${
                      active
                        ? 'border-indigo-400 bg-indigo-50/70 shadow-xs'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic(10);
                        onSelectProject(p.id);
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="truncate text-sm font-black text-slate-900">
                        {p.name}{' '}
                        {active && (
                          <span className="ml-1 rounded-md bg-indigo-600 px-1.5 py-0.5 text-[10px] text-white">
                            使用中
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] font-medium text-slate-500">
                        更新：{new Date(p.updatedAt).toLocaleString('zh-TW')}
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onDownloadProjectBin(p.id)}
                        title="下載 .bin 刷機檔"
                        className="flex h-9 items-center gap-1 rounded-xl bg-emerald-50 px-2.5 text-xs font-extrabold text-emerald-700 hover:bg-emerald-100 active:scale-95"
                      >
                        <Package className="h-3.5 w-3.5" />
                        <span>.bin</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDownloadProjectPy(p.id)}
                        title="下載 .py 程式碼"
                        className="flex h-9 items-center gap-1 rounded-xl bg-indigo-50 px-2.5 text-xs font-extrabold text-indigo-700 hover:bg-indigo-100 active:scale-95"
                      >
                        <FileCode2 className="h-3.5 w-3.5" />
                        <span>.py</span>
                      </button>
                      {projects.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onDeleteProject(p.id)}
                          className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          title="刪除作品"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
