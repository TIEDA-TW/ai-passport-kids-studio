import React from 'react';
import { FileCode2, FileUp, Package, Plus, Trash2 } from 'lucide-react';
import { BUILTIN_TEMPLATES } from '../data/templates';
import { triggerHaptic } from '../hooks/usePwaInstall';
import { GameButton, IconButton } from '../ui-next/ds/GameButton';
import { NoticeBox } from '../ui-next/ds/Surface';
import { LOCALE_META, t, useLocale } from '../ui-next/i18n/locale';
import { templateText } from '../ui-next/i18n/serviceMessages';
import { cx } from '../ui-next/tokens';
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
  /** 放在新介面的 Sheet 裡：不要自己的整頁捲動與外距 */
  embedded?: boolean;
  /** 是否顯示每個作品的 .bin／.py 下載（新介面只在家長解鎖後顯示） */
  showDownloads?: boolean;
}

// 我的遊戲櫃：我的作品（最常用，放最上面）＋範本卡匣；文字走 ui-next 字串表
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
  embedded,
  showDownloads = true,
}) => {
  const [locale] = useLocale();
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const [importErr, setImportErr] = React.useState<string | null>(null);
  // 刪除作品無法復原：第一下只是「確認」，第二下才真的刪
  const [confirmDeleteId, setConfirmDeleteId] = React.useState<string | null>(null);

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setImportErr(null);
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<ExportedProjectBundle>;
      if (!parsed.code || !parsed.projectName) {
        throw new Error('invalid');
      }
      onImportProjectJson({
        format: 'ai-passport-project-v1',
        exportedAt: parsed.exportedAt || Date.now(),
        projectName: String(parsed.projectName),
        controlsGuide: parsed.controlsGuide || { up: '向上', down: '向下', ok: '確認' },
        summary: String(parsed.summary || '匯入的作品'),
        code: String(parsed.code),
      });
    } catch {
      setImportErr(t('lib.importErr'));
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className={embedded ? 'animate-app-in' : 'nx-root app-scroll animate-app-in h-full px-3 py-4 sm:px-6 sm:py-5'}>
      <div className={embedded ? 'space-y-5' : 'mx-auto max-w-5xl space-y-6 pb-4'}>
        {/* 頂部動作列：主要動作是「空白開始創作」 */}
        <div className="flex flex-wrap items-center gap-2.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportFile}
            className="hidden"
          />
          <GameButton
            tone="purple"
            size="md"
            className="flex-1"
            onClick={() => {
              triggerHaptic(12);
              onCreateBlankIdea();
            }}
          >
            <Plus size={22} strokeWidth={3} aria-hidden="true" />
            {t('lib.blank')}
          </GameButton>
          <GameButton tone="white" size="md" className="flex-1" onClick={() => fileInputRef.current?.click()}>
            <FileUp size={22} strokeWidth={2.5} className="text-nx-blue" aria-hidden="true" />
            {t('lib.import')}
          </GameButton>
        </div>

        {importErr && <NoticeBox tone="error">{importErr}</NoticeBox>}

        {/* 本機儲存的作品 */}
        <section aria-labelledby="lib-mine">
          <h3 id="lib-mine" className="mb-2.5 px-1 text-lg font-black text-nx-ink">
            {t('lib.mine', { n: projects.length })}
          </h3>
          {projects.length === 0 ? (
            <div className="rounded-3xl border-2 border-dashed border-nx-edge bg-nx-tint p-6 text-center text-base font-bold text-nx-muted">
              {t('lib.none')}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {projects.map((p) => {
                const active = p.id === currentProjectId;
                const showActions = showDownloads || projects.length > 1;
                return (
                  <div
                    key={p.id}
                    className={cx(
                      'flex flex-col gap-2 rounded-[20px] border-2 p-2.5',
                      active ? 'border-nx-purple bg-nx-tint' : 'border-nx-edge bg-white'
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic(10);
                        onSelectProject(p.id);
                      }}
                      className="nx-flat flex min-h-14 w-full flex-col justify-center rounded-2xl px-2 py-1 text-left"
                    >
                      <span className="flex items-center gap-2">
                        <span className="min-w-0 truncate text-lg font-black text-nx-ink">{p.name}</span>
                        {active && (
                          <span className="shrink-0 rounded-full bg-nx-purple px-2.5 py-0.5 text-sm font-black text-white">
                            {t('lib.active')}
                          </span>
                        )}
                      </span>
                      <span className="text-sm font-bold text-nx-muted">
                        {t('lib.updated', { time: new Date(p.updatedAt).toLocaleString(LOCALE_META[locale].html) })}
                      </span>
                    </button>

                    {showActions && (
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {showDownloads && (
                          <>
                            <GameButton
                              tone="white"
                              size="sm"
                              raised={false}
                              onClick={() => onDownloadProjectBin(p.id)}
                              title={t('lib.dlBin')}
                              aria-label={t('lib.dlBin')}
                            >
                              <Package size={18} strokeWidth={2.5} className="text-nx-green" aria-hidden="true" />
                              .bin
                            </GameButton>
                            <GameButton
                              tone="white"
                              size="sm"
                              raised={false}
                              onClick={() => onDownloadProjectPy(p.id)}
                              title={t('lib.dlPy')}
                              aria-label={t('lib.dlPy')}
                            >
                              <FileCode2 size={18} strokeWidth={2.5} className="text-nx-purple" aria-hidden="true" />
                              .py
                            </GameButton>
                          </>
                        )}
                        {projects.length > 1 &&
                          (confirmDeleteId === p.id ? (
                            <>
                              <GameButton
                                tone="coral"
                                size="sm"
                                raised={false}
                                onClick={() => {
                                  setConfirmDeleteId(null);
                                  onDeleteProject(p.id);
                                }}
                              >
                                {t('lib.deleteYes')}
                              </GameButton>
                              <GameButton tone="white" size="sm" raised={false} onClick={() => setConfirmDeleteId(null)}>
                                {t('common.no')}
                              </GameButton>
                            </>
                          ) : (
                            <IconButton
                              tone="white"
                              onClick={() => setConfirmDeleteId(p.id)}
                              title={t('lib.delete', { name: p.name })}
                              aria-label={t('lib.delete', { name: p.name })}
                            >
                              <Trash2 size={20} strokeWidth={2.5} className="text-nx-rose" aria-hidden="true" />
                            </IconButton>
                          ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 精選遊戲卡匣牆 */}
        <section aria-labelledby="lib-tpl">
          <h3 id="lib-tpl" className="mb-2.5 px-1 text-lg font-black text-nx-ink">
            {t('lib.templates')}
          </h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {BUILTIN_TEMPLATES.map((tpl) => {
              const text = templateText(tpl);
              return (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => {
                    triggerHaptic(12);
                    onCreateFromTemplate(tpl);
                  }}
                  className="nx-flat flex min-h-24 items-start gap-3 rounded-[20px] border-2 border-nx-edge bg-white p-3 text-left"
                >
                  <span
                    aria-hidden="true"
                    className="flex h-14 w-14 shrink-0 items-center justify-center rounded-[16px] bg-nx-violet text-3xl"
                  >
                    {tpl.emoji}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-lg font-black text-nx-ink">{text.name}</span>
                    <span className="mt-0.5 line-clamp-2 block text-sm font-bold leading-snug text-nx-muted">{text.desc}</span>
                    <span className="mt-1.5 flex items-center gap-1 text-[15px] font-black text-nx-purple-deep">
                      <Plus size={16} strokeWidth={3} aria-hidden="true" />
                      {t('lib.load')}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
};
