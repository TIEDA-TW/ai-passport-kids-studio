import React from 'react';
import { Check, Wrench } from 'lucide-react';
import type { Project } from '../../types/app';
import { GameButton } from '../ds/GameButton';
import { ScreenBody } from '../ds/Screen';
import { TopBar } from '../ds/TopBar';
import { t } from '../i18n/locale';
import { cx } from '../tokens';

export interface PickProjectScreenProps {
  projects: Project[];
  /** 預設選目前的作品 */
  currentProjectId: string | null;
  thumbs?: Record<string, string | undefined>;
  onBack: () => void;
  /** 選定後：先切換成那個作品，再進入修改畫面 */
  onPick: (projectId: string) => void;
}

// 「改我的作品」：作品縮圖＋名稱清單（單選），底部一顆「改《名稱》」
export function PickProjectScreen({ projects, currentProjectId, thumbs, onBack, onPick }: PickProjectScreenProps) {
  const [sel, setSel] = React.useState<string | null>(() =>
    currentProjectId && projects.some((p) => p.id === currentProjectId) ? currentProjectId : (projects[0]?.id ?? null)
  );
  const picked = projects.find((p) => p.id === sel) ?? null;
  return (
    <ScreenBody
      actions={
        <GameButton tone="orange" size="xl" fullWidth disabled={!picked} onClick={() => picked && onPick(picked.id)} className="!h-[68px] !border-nx-ember/40 !text-[22px]">
          <Wrench size={26} strokeWidth={2.4} className="text-nx-ember" aria-hidden="true" />
          <span className="min-w-0 truncate">{picked ? t('pick.go', { name: picked.name }) : t('choose.edit')}</span>
        </GameButton>
      }
    >
      <TopBar title={t('pick.title')} onBack={onBack} />
      <ul role="radiogroup" aria-label={t('pick.title')} className="grid grid-cols-1 gap-2.5 min-[560px]:grid-cols-2">
        {projects.map((p) => {
          const on = p.id === sel;
          const thumb = thumbs?.[p.id];
          return (
            <li key={p.id}>
              <button
                type="button"
                role="radio"
                aria-checked={on}
                data-project-id={p.id}
                onClick={() => setSel(p.id)}
                className={cx(
                  'nx-flat flex min-h-[84px] w-full items-center gap-3 rounded-[20px] border-2 p-2.5 text-left text-nx-ink',
                  on ? 'border-nx-ember bg-nx-orange' : 'border-nx-edge bg-white'
                )}
              >
                <span aria-hidden="true" className="flex h-16 w-12 shrink-0 items-end justify-center overflow-hidden rounded-xl bg-nx-ink p-1">
                  {thumb ? (
                    <img src={thumb} alt="" className="passport-pixelated h-full w-full object-cover" />
                  ) : (
                    <span className="mb-2 h-2.5 w-6 rounded-[3px] bg-nx-sky" />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-lg font-black">{p.name}</span>
                  {p.id === currentProjectId && <span className="block text-sm font-bold text-nx-muted">{t('pick.current')}</span>}
                </span>
                <span
                  aria-hidden="true"
                  className={cx('flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2', on ? 'border-nx-ember bg-white text-nx-ember' : 'border-nx-edge bg-white text-transparent')}
                >
                  <Check size={20} strokeWidth={3.5} />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </ScreenBody>
  );
}
