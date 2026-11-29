import React from 'react';
import { Camera, Check, Mic, Music, Pencil, Plus } from 'lucide-react';
import type { CustomBgmTrack, ProjectRecording, RecordingTag, ScannedDrawingAsset } from '../../types/app';
import { trackActiveNoteCount } from '../../services/bgmTrack';
import { GameButton } from '../ds/GameButton';
import { Glyph } from '../ds/Glyph';
import { Panel } from '../ds/Surface';
import { ScreenBody } from '../ds/Screen';
import { TopBar } from '../ds/TopBar';
import { t } from '../i18n/locale';
import type { StringKey } from '../i18n/strings';
import { cx } from '../tokens';

type PackTab = 'drawings' | 'music' | 'recordings';

const TAG_KEY: Record<RecordingTag, StringKey> = {
  score: 'rec.tag.score',
  start: 'rec.tag.start',
  gameover: 'rec.tag.gameover',
  custom: 'rec.tag.custom',
};
const ROLE_KEY: Record<ScannedDrawingAsset['category'], StringKey> = {
  hero: 'role.hero',
  enemy: 'role.enemy',
  item: 'role.item',
  effect: 'role.effect',
  background: 'role.background',
};

export interface BackpackScreenProps {
  drawings: ScannedDrawingAsset[];
  /** 音樂庫（全域） */
  tracks: CustomBgmTrack[];
  /** 這個作品使用中的音樂 */
  activeTrack: CustomBgmTrack | null;
  /** 這個作品的錄音 */
  recordings: ProjectRecording[];
  onBack: () => void;
  onToggleDrawing: (id: string) => void;
  /** 這個作品要不要用這首音樂（傳 null = 不要音樂） */
  onSetBgmTrack: (track: CustomBgmTrack | null) => void;
  /** 三個素材工坊；音樂傳曲目 id＝編輯、不傳＝新增 */
  onScanDrawing: () => void;
  onOpenMusic: (trackId?: string) => void;
  onOpenRecorder: () => void;
  /** 從「做新遊戲」打開：只顯示畫作（音樂與錄音屬於目前作品，不能在做新的時候改到舊作品） */
  drawingsOnly?: boolean;
}

// 素材背包：畫作／音樂／錄音三個分頁（tablist），點素材切換「使用中」
export function BackpackScreen(p: BackpackScreenProps) {
  const [tab, setTab] = React.useState<PackTab>('drawings');
  const allTabs: Array<{ id: PackTab; label: string; n: number }> = [
    { id: 'drawings', label: t('pack.drawings'), n: p.drawings.length },
    { id: 'music', label: t('pack.music'), n: p.tracks.length },
    { id: 'recordings', label: t('pack.recordings'), n: p.recordings.length },
  ];
  const tabs = p.drawingsOnly ? allTabs.slice(0, 1) : allTabs;
  const onKey = (e: React.KeyboardEvent) => {
    const i = tabs.findIndex((x) => x.id === tab);
    if (e.key === 'ArrowRight') setTab(tabs[(i + 1) % tabs.length].id);
    if (e.key === 'ArrowLeft') setTab(tabs[(i + tabs.length - 1) % tabs.length].id);
  };
  return (
    <ScreenBody>
      <TopBar title={t('pack.title')} onBack={p.onBack} />

      <div role="tablist" aria-label={t('pack.kinds')} onKeyDown={onKey} className={cx('grid gap-2 rounded-full bg-nx-panel p-1.5', p.drawingsOnly ? 'grid-cols-1' : 'grid-cols-3')}>
        {tabs.map((x) => {
          const on = x.id === tab;
          return (
            <button
              key={x.id}
              role="tab"
              id={`pack-tab-${x.id}`}
              aria-selected={on}
              aria-controls="pack-panel"
              tabIndex={on ? 0 : -1}
              type="button"
              onClick={() => setTab(x.id)}
              className={cx('nx-flat min-h-[52px] rounded-full text-base font-black', on ? 'bg-nx-purple text-white shadow-nx-soft' : 'bg-transparent text-nx-ink')}
            >
              {x.label} <span className="nx-num">{x.n}</span>
            </button>
          );
        })}
      </div>

      <div id="pack-panel" role="tabpanel" aria-labelledby={`pack-tab-${tab}`} className="nx-in-tab" key={tab}>
        {tab === 'drawings' && (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {p.drawings.map((d) => (
              <li key={d.id}>
                <AssetCard
                  selected={d.selected}
                  onToggle={() => p.onToggleDrawing(d.id)}
                  label={t('pack.drawingAria', { name: d.name, role: t(ROLE_KEY[d.category]) })}
                  thumb={<img src={d.previewDataUrl} alt="" className="passport-pixelated h-full w-full object-contain" />}
                  name={d.name}
                  meta={t(ROLE_KEY[d.category])}
                />
              </li>
            ))}
            <li>
              <AddCard icon={<Glyph icon={Plus} hue="purple" size={36} filled={false} />} label={t('pack.scan')} onClick={p.onScanDrawing} />
            </li>
          </ul>
        )}
        {tab === 'music' && (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <li>
              <button
                type="button"
                aria-pressed={!p.activeTrack}
                onClick={() => p.onSetBgmTrack(null)}
                className={cx('nx-flat flex min-h-14 w-full items-center justify-center gap-2 rounded-[20px] border-2 text-base font-black', !p.activeTrack ? 'border-nx-purple bg-nx-violet text-nx-ink' : 'border-nx-edge bg-white text-nx-ink')}
              >
                {!p.activeTrack && <Check size={18} strokeWidth={3.5} className="text-nx-green" aria-hidden="true" />}
                {t('pack.noMusic')}
              </button>
            </li>
            {p.tracks.map((tr) => {
              const on = p.activeTrack?.id === tr.id;
              return (
                <li key={tr.id} className="flex gap-2">
                  <div className="min-w-0 flex-1">
                    <AssetCard
                      wide
                      selected={on}
                      onToggle={() => p.onSetBgmTrack(on ? null : tr)}
                      label={t('pack.trackAria', { name: tr.name })}
                      thumb={<NoteBars steps={tr.steps} />}
                      name={tr.name}
                      meta={t('pack.trackMeta', { n: trackActiveNoteCount(tr), bpm: tr.tempoBpm })}
                    />
                  </div>
                  <GameButton tone="white" size="sm" aria-label={t('pack.editTrack', { name: tr.name })} onClick={() => p.onOpenMusic(tr.id)} className="!h-auto !w-14 shrink-0 !px-0">
                    <Pencil size={22} aria-hidden="true" className="text-nx-ember" />
                  </GameButton>
                </li>
              );
            })}
            <li>
              <AddCard wide icon={<Glyph icon={Plus} hue="purple" size={32} filled={false} />} label={t('pack.newTrack')} onClick={() => p.onOpenMusic()} />
            </li>
          </ul>
        )}
        {tab === 'recordings' && (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {p.recordings.map((r) => (
              <li key={r.id}>
                <div className="flex items-center gap-3 rounded-[20px] border-2 border-nx-edge bg-white p-2.5 shadow-nx-card">
                  <span aria-hidden="true" className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-nx-coral">
                    <Glyph icon={Mic} hue="rose" size={30} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base font-black text-nx-ink">{r.name}</span>
                    <span className="block text-sm font-bold text-nx-muted">
                      {t(TAG_KEY[r.tag])} · {(r.durationMs / 1000).toFixed(1)}s
                    </span>
                  </span>
                </div>
              </li>
            ))}
            <li>
              <AddCard wide icon={<Glyph icon={Plus} hue="purple" size={32} filled={false} />} label={t('pack.newRecording')} onClick={p.onOpenRecorder} />
            </li>
          </ul>
        )}
      </div>

      <div className="flex-1" />

      <Panel as="section" aria-labelledby="pack-workshops" className="flex flex-col gap-2.5 p-3.5">
        <h2 id="pack-workshops" className="text-base font-black text-nx-ink">
          {t('pack.workshops')}
        </h2>
        <div className={cx('grid gap-2', p.drawingsOnly ? 'grid-cols-1' : 'grid-cols-3')}>
          <GameButton tone="yellow" stacked onClick={p.onScanDrawing} className="!min-h-[84px] !rounded-[18px] !px-1 !text-base">
            <Glyph icon={Camera} hue="gold" size={28} />
            {t('pack.scanShort')}
          </GameButton>
          {!p.drawingsOnly && (<>
          <GameButton tone="mint" stacked onClick={() => p.onOpenMusic()} className="!min-h-[84px] !rounded-[18px] !px-1 !text-base">
            <Glyph icon={Music} hue="green" size={28} />
            {t('pack.musicShort')}
          </GameButton>
          <GameButton tone="coral" stacked onClick={p.onOpenRecorder} className="!min-h-[84px] !rounded-[18px] !px-1 !text-base">
            <Glyph icon={Mic} hue="rose" size={28} />
            {t('pack.recShort')}
          </GameButton>
          </>)}
        </div>
      </Panel>
    </ScreenBody>
  );
}

function AssetCard({
  selected,
  onToggle,
  label,
  thumb,
  name,
  meta,
  wide,
}: {
  selected: boolean;
  onToggle: () => void;
  label: string;
  thumb: React.ReactNode;
  name: string;
  meta: string;
  wide?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={`${label}${selected ? t('pack.inUse') : t('pack.notInUse')}`}
      onClick={onToggle}
      className={cx(
        'nx-btn flex w-full gap-2 rounded-[20px] border-2 p-2.5 text-left text-nx-ink',
        selected ? 'border-nx-purple bg-nx-violet' : 'border-nx-edge bg-white',
        wide ? 'flex-row items-center' : 'flex-col'
      )}
    >
      <span aria-hidden="true" className={cx('flex shrink-0 items-center justify-center overflow-hidden rounded-xl bg-nx-tint', wide ? 'h-16 w-16' : 'h-[110px] w-full')}>
        {thumb}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base font-black">{name}</span>
        <span className={cx('flex items-center gap-1 text-sm font-black', selected ? 'text-nx-forest' : 'text-nx-muted')}>
          {selected && <Check size={16} strokeWidth={3.5} aria-hidden="true" />}
          {meta}
          {selected ? ` · ${t('pack.inUseShort')}` : ''}
        </span>
      </span>
    </button>
  );
}

function AddCard({ icon, label, onClick, wide }: { icon: React.ReactNode; label: string; onClick: () => void; wide?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        'nx-flat flex w-full items-center justify-center gap-2 rounded-[20px] border-2 border-dashed border-nx-purple/40 bg-white/60 text-base font-black text-nx-ink',
        wide ? 'min-h-[84px] flex-row' : 'min-h-[170px] flex-col'
      )}
    >
      {icon}
      {label}
    </button>
  );
}

function NoteBars({ steps }: { steps: Array<number | null> }) {
  const max = 1100;
  return (
    <span className="flex h-12 w-12 items-end gap-px" aria-hidden="true">
      {steps.slice(0, 16).map((s, i) => (
        <span key={i} className="flex-1 rounded-sm bg-nx-purple" style={{ height: s ? `${Math.max(12, Math.min(100, (s / max) * 100))}%` : '6%', opacity: s ? 1 : 0.3 }} />
      ))}
    </span>
  );
}
