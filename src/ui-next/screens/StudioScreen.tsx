import { Copy, Gamepad2, Mic, Sparkles, Square, Wrench } from 'lucide-react';
import type { AgentProgressEvent, AppVersion, CustomBgmTrack, Project, ProjectRecording, ScannedDrawingAsset } from '../../types/app';
import { Chip } from '../ds/Chip';
import { GameButton } from '../ds/GameButton';
import { Glyph } from '../ds/Glyph';
import { Card, Panel } from '../ds/Surface';
import { TextArea } from '../ds/Field';
import { TopBar } from '../ds/TopBar';
import { t } from '../i18n/locale';
import { cx } from '../tokens';
import { AssetSlots } from '../parts/AssetSlots';
import { MagicProgress } from '../parts/MagicProgress';
import { ModeBadge } from '../parts/ModeBadge';
import { OutOfMagicCard } from '../parts/Quota';

export interface StudioScreenProps {
  /** 要修改的作品名稱（模式標示「正在修改：《名稱》」） */
  projectName: string;
  projectMissing?: boolean;
  copyMode?: boolean;
  onToggleCopy?: () => void;
  onSwitchNew: () => void;
  onBack: () => void;
  draft: string;
  onDraftChange: (t: string) => void;
  remaining: number;
  isGenerating: boolean;
  progress: AgentProgressEvent | null;
  /** 剛完成生成：三階段全部顯示完成，直到孩子開始輸入新的願望 */
  justFinished?: boolean;
  drawings: ScannedDrawingAsset[];
  activeTrack: CustomBgmTrack | null;
  recordings: ProjectRecording[];
  onVoiceInput?: () => void;
  voiceListening?: boolean;
  onOpenBackpack: () => void;
  onPickDrawing: () => void;
  onPickMusic: () => void;
  onPickRecording: () => void;
  onCast: () => void;
  onScanTeacherQr?: () => void;
}

// 平板橫式工作台中欄的「修改畫面」：按了「改這個作品」才會出現（試玩分頁本身以玩為主，不會誤改）
export function StudioScreen(p: StudioScreenProps) {
  const kind = p.copyMode ? 'copy' : 'edit';
  const canCast = p.draft.trim().length > 0 && p.remaining > 0 && !p.isGenerating && !p.projectMissing;
  return (
    <div className="flex min-h-full flex-col gap-4 px-1 pb-2">
      <TopBar title={t('vibe.iterateTitle')} onBack={p.onBack} />
      <ModeBadge kind={kind} name={p.projectName} />
      {p.projectMissing && (
        <p role="alert" className="rounded-2xl bg-nx-coral px-3 py-2 text-base font-black text-nx-ink">
          {t('mode.missing')}
        </p>
      )}
      {p.remaining <= 0 && <OutOfMagicCard onScan={p.onScanTeacherQr} />}
      <Card shadow="md" radius="xl" className="flex flex-col gap-3 p-[18px]">
        <div className="flex items-stretch gap-3.5">
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <TextArea
              label={t('vibe.labelIterate')}
              labelClassName="!text-xl"
              value={p.draft}
              onChange={(e) => p.onDraftChange(e.target.value)}
              placeholder={t('vibe.placeholderIterate')}
              rows={4}
              className="h-[120px] !text-[19px]"
            />
          </div>
          <GameButton
            tone="coral"
            aria-label={p.voiceListening ? t('vibe.voiceStop') : p.onVoiceInput ? t('vibe.voice') : t('vibe.voiceNo')}
            aria-pressed={p.voiceListening}
            disabled={!p.onVoiceInput}
            onClick={p.onVoiceInput}
            className={`!h-[120px] !w-[110px] shrink-0 !self-end !rounded-[20px] ${p.voiceListening ? 'nx-ring' : ''}`}
          >
            {p.voiceListening ? (
              <Square size={36} fill="currentColor" className="text-nx-rose" aria-hidden="true" />
            ) : (
              <Mic size={44} strokeWidth={2.4} fill="currentColor" fillOpacity={0.25} className="text-nx-rose" aria-hidden="true" />
            )}
          </GameButton>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {p.onToggleCopy && (
            <Chip selected={!!p.copyMode} onClick={p.onToggleCopy}>
              <Copy size={18} strokeWidth={2.5} className={p.copyMode ? 'text-white' : 'text-nx-blue'} aria-hidden="true" />
              {t('mode.copyToggle')}
            </Chip>
          )}
          <GameButton tone="white" size="sm" onClick={p.onSwitchNew} data-switch-new="" className="ml-auto">
            <Sparkles size={20} strokeWidth={2.4} fill="currentColor" fillOpacity={0.25} className="text-nx-green" aria-hidden="true" />
            {t('mode.switchNew')}
          </GameButton>
        </div>
      </Card>

      <Panel as="section" aria-labelledby="studio-assets" className="flex flex-col gap-3 p-4">
        <h2 id="studio-assets" className="text-lg font-black text-nx-ink">
          {t('studio.assets')}
        </h2>
        <AssetSlots
          variant="wide"
          drawings={p.drawings}
          activeTrack={p.activeTrack}
          recordings={p.recordings}
          onPickDrawing={p.onPickDrawing}
          onPickMusic={p.onPickMusic}
          onPickRecording={p.onPickRecording}
          onOpenBackpack={p.onOpenBackpack}
        />
      </Panel>

      <Panel as="section" aria-labelledby="studio-progress" className="flex flex-1 flex-col gap-3 p-4">
        <h2 id="studio-progress" className="text-lg font-black text-nx-ink">
          {t('studio.progress')}
        </h2>
        <MagicProgress progress={p.progress} active={p.isGenerating} complete={p.justFinished && !p.isGenerating} layout="row" />
      </Panel>

      {p.remaining > 0 && (
        <GameButton
          tone={kind === 'copy' ? 'sky' : 'orange'}
          size="xl"
          fullWidth
          disabled={!canCast}
          onClick={p.onCast}
          data-cast={kind}
          className={cx('!h-[72px] !text-[26px]', kind === 'copy' ? '!border-nx-blue/40' : '!border-nx-ember/40')}
        >
          {kind === 'copy' ? (
            <Copy size={28} strokeWidth={2.4} className="text-nx-blue" aria-hidden="true" />
          ) : (
            <Wrench size={28} strokeWidth={2.4} fill="currentColor" fillOpacity={0.25} className="text-nx-ember" aria-hidden="true" />
          )}
          {kind === 'copy' ? t('cast.copy') : t('cast.edit')}
        </GameButton>
      )}
    </div>
  );
}

export interface WidePlayHubProps {
  project: Project;
  version: AppVersion | null;
  activeMusicName?: string;
  onEdit: () => void;
  onNew: () => void;
}

// 平板橫式「試玩」分頁：以玩為主（掌機在左側）。要改得先按「改這個作品」才會展開修改畫面。
export function WidePlayHub({ project, version, activeMusicName, onEdit, onNew }: WidePlayHubProps) {
  return (
    <div className="flex min-h-full flex-col gap-4 px-1 pb-2">
      <Card shadow="md" radius="xl" className="flex items-center gap-4 p-[18px]">
        <Glyph icon={Gamepad2} hue="purple" size={30} tile tileSize={60} />
        <div className="min-w-0 flex-1">
          <h2 className="nx-title truncate text-2xl font-black text-nx-ink">{project.name}</h2>
          <p className="text-base font-bold text-nx-muted">
            {[version ? t('play.version', { n: version.versionNumber }) : null, activeMusicName ? t('play.music', { name: activeMusicName }) : null]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
      </Card>
      <Panel className="flex flex-col gap-2 p-4">
        <p className="nx-title text-xl font-black text-nx-ink">{t('hub.title')}</p>
        <p className="text-base font-bold leading-normal text-nx-ink">{t('hub.hint')}</p>
      </Panel>
      <div className="grid grid-cols-2 gap-3">
        <GameButton tone="orange" size="xl" onClick={onEdit} data-hub="edit" className="!h-[88px] !rounded-[24px] !border-nx-ember/40 !text-[22px]">
          <Wrench size={28} strokeWidth={2.4} fill="currentColor" fillOpacity={0.25} className="text-nx-ember" aria-hidden="true" />
          {t('hub.edit')}
        </GameButton>
        <GameButton tone="mint" size="xl" onClick={onNew} data-hub="new" className="!h-[88px] !rounded-[24px] !border-nx-green/40 !text-[22px]">
          <Sparkles size={28} strokeWidth={2.4} fill="currentColor" fillOpacity={0.25} className="text-nx-green" aria-hidden="true" />
          {t('hub.new')}
        </GameButton>
      </div>
    </div>
  );
}
