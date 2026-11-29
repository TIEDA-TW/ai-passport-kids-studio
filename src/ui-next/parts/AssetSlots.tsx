import { Mic, Music, Pencil, Plus } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { CustomBgmTrack, ProjectRecording, ScannedDrawingAsset } from '../../types/app';
import { Glyph } from '../ds/Glyph';
import { t } from '../i18n/locale';
import { cx, type NxHue } from '../tokens';

interface Props {
  drawings: ScannedDrawingAsset[];
  /** 這個作品使用中的音樂（每個作品各自設定） */
  activeTrack: CustomBgmTrack | null;
  /** 這個作品的錄音 */
  recordings: ProjectRecording[];
  onPickDrawing: () => void;
  onPickMusic: () => void;
  onPickRecording: () => void;
  /** 寬版：多一格「從背包拿」 */
  onOpenBackpack?: () => void;
  variant?: 'compact' | 'wide';
  /** 只顯示畫作格（做新遊戲時：音樂與錄音屬於某個作品，不帶進新作品） */
  only?: 'drawing';
}

interface Info {
  text: string;
  extra: number;
}

// 「帶上我的素材」：已選用的畫作／音樂／錄音是淡色卡（彩色圖示），沒有則顯示虛線新增格
export function AssetSlots({ drawings, activeTrack, recordings, onPickDrawing, onPickMusic, onPickRecording, onOpenBackpack, variant = 'compact', only }: Props) {
  const tall = variant === 'wide';
  const sel = drawings.filter((d) => d.selected);
  const d: Info | null = sel.length ? { text: sel[0].name, extra: sel.length - 1 } : null;
  const m: Info | null = activeTrack ? { text: activeTrack.name, extra: 0 } : null;
  const r: Info | null = recordings.length ? { text: recordings[0].name, extra: recordings.length - 1 } : null;
  const cell = cx(
    'nx-flat flex flex-col items-center justify-center gap-1 rounded-[18px] border-2 px-1 py-2 text-center text-nx-ink',
    tall ? 'min-h-[88px]' : 'min-h-[84px]'
  );
  const empty = 'border-dashed border-nx-purple/40 bg-white/60';
  const slot = (kind: string, n: Info | null, Icon: LucideIcon, hue: NxHue, soft: string, onClick: () => void) => (
    <button
      type="button"
      onClick={onClick}
      aria-label={n ? t(n.extra ? 'slots.ariaMore' : 'slots.aria', { kind, name: n.text, n: n.extra }) : t('slots.add', { kind })}
      className={cx(cell, n ? `border-transparent ${soft}` : empty)}
    >
      {n ? <Glyph icon={Icon} hue={hue} size={24} /> : <Glyph icon={Plus} hue="purple" size={24} filled={false} />}
      <span className="line-clamp-1 w-full text-sm font-black">{n ? `${n.text}${n.extra ? ` +${n.extra}` : ''}` : kind}</span>
    </button>
  );
  return (
    <div className={cx('grid gap-2', only ? 'grid-cols-3' : tall ? 'grid-cols-4' : 'grid-cols-3')}>
      {slot(t('slots.drawing'), d, Pencil, 'ember', 'bg-nx-orange', onPickDrawing)}
      {!only && slot(t('slots.music'), m, Music, 'purple', 'bg-nx-violet', onPickMusic)}
      {!only && slot(t('slots.recording'), r, Mic, 'rose', 'bg-nx-coral', onPickRecording)}
      {tall && onOpenBackpack && (
        <button type="button" onClick={onOpenBackpack} className={cx(cell, empty)}>
          <Glyph icon={Plus} hue="purple" size={24} filled={false} />
          <span className="text-sm font-black">{t('slots.fromBackpack')}</span>
        </button>
      )}
    </div>
  );
}
