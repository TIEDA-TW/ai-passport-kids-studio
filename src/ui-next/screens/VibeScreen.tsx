import { Copy, Mic, Sparkles, Square, Wrench } from 'lucide-react';
import type { CustomBgmTrack, ProjectRecording, ScannedDrawingAsset } from '../../types/app';
import { GameButton } from '../ds/GameButton';
import { Card, Panel } from '../ds/Surface';
import { Chip } from '../ds/Chip';
import { ScreenBody } from '../ds/Screen';
import { TextArea } from '../ds/Field';
import { TopBar } from '../ds/TopBar';
import { t } from '../i18n/locale';
import type { StringKey } from '../i18n/strings';
import { cx } from '../tokens';
import { AssetSlots } from '../parts/AssetSlots';
import { ModeBadge } from '../parts/ModeBadge';
import { OutOfMagicCard } from '../parts/Quota';

export const VIBE_HINTS: Array<{ label: StringKey; insert: StringKey }> = [
  { label: 'vibe.hint.hero', insert: 'vibe.hint.hero.ins' },
  { label: 'vibe.hint.score', insert: 'vibe.hint.score.ins' },
  { label: 'vibe.hint.lose', insert: 'vibe.hint.lose.ins' },
  { label: 'vibe.hint.keys', insert: 'vibe.hint.keys.ins' },
];

export interface VibeScreenProps {
  /** 明確模式：new = 做新遊戲；edit = 修改 projectName 這個作品 */
  mode: 'new' | 'edit';
  /** edit：要修改的作品名稱 */
  projectName?: string;
  /** edit：要修改的作品已經不存在（停用送出） */
  projectMissing?: boolean;
  /** edit：勾選「複製一份再改」（結果另存新作品，原作品不動） */
  copyMode?: boolean;
  onToggleCopy?: () => void;
  /** edit：次要動作「我想做全新的」 */
  onSwitchNew?: () => void;
  /** 這個目標自己的草稿 */
  draft: string;
  onDraftChange: (text: string) => void;
  /** 今天還剩幾次；0 時顯示「今天的魔法用完了」卡片 */
  remaining: number;
  isGenerating: boolean;
  drawings: ScannedDrawingAsset[];
  /** 這個作品使用中的音樂（只有 edit 才顯示） */
  activeTrack: CustomBgmTrack | null;
  /** 這個作品的錄音（只有 edit 才顯示） */
  recordings: ProjectRecording[];
  onVoiceInput?: () => void;
  voiceListening?: boolean;
  onBack: () => void;
  onOpenBackpack: () => void;
  onPickDrawing: () => void;
  onPickMusic: () => void;
  onPickRecording: () => void;
  onCast: () => void;
  /** 額度用完時「掃描老師的 QR 碼」 */
  onScanTeacherQr?: () => void;
  /** 上次的願望（只在 edit 顯示成摘要，輸入框保持空白） */
  lastPrompt?: string;
}

// 許願畫面：最上方是醒目的模式標示（做新遊戲／正在修改《作品》），主要按鈕文字也跟著模式不同
export function VibeScreen(p: VibeScreenProps) {
  const edit = p.mode === 'edit';
  const kind = edit ? (p.copyMode ? 'copy' : 'edit') : 'new';
  const canCast = p.draft.trim().length > 0 && p.remaining > 0 && !p.isGenerating && !(edit && p.projectMissing);
  const addHint = (insert: string) => {
    if (p.draft.includes(insert)) return;
    const base = p.draft.trim();
    p.onDraftChange(base ? `${base}\n${insert}` : insert);
  };
  const castLabel = kind === 'new' ? t('cast.new') : kind === 'copy' ? t('cast.copy') : t('cast.edit');
  const CastIcon = kind === 'new' ? Sparkles : kind === 'copy' ? Copy : Wrench;
  return (
    <ScreenBody
      actions={
        p.remaining <= 0 ? undefined : (
          <GameButton
            tone={kind === 'new' ? 'grad' : kind === 'copy' ? 'sky' : 'orange'}
            size="xl"
            fullWidth
            disabled={!canCast}
            onClick={p.onCast}
            data-cast={kind}
            className={cx('!h-[68px]', kind === 'edit' && '!border-nx-ember/40', kind === 'copy' && '!border-nx-blue/40')}
          >
            <CastIcon
              size={28}
              strokeWidth={2.4}
              fill={kind === 'new' ? '#FFC93C' : 'currentColor'}
              fillOpacity={kind === 'new' ? 1 : 0.25}
              className={kind === 'new' ? 'text-nx-yellow' : kind === 'copy' ? 'text-nx-blue' : 'text-nx-ember'}
              aria-hidden="true"
            />
            <span className="min-w-0 truncate">{castLabel}</span>
          </GameButton>
        )
      }
    >
      <TopBar title={edit ? t('vibe.iterateTitle') : t('create.vibe')} onBack={p.onBack} />
      <ModeBadge kind={kind} name={p.projectName} />
      {/* 今天的額度用完：用卡片說明，主要按鈕改成「掃描老師的 QR 碼」 */}
      {p.remaining <= 0 && <OutOfMagicCard onScan={p.onScanTeacherQr} />}

      {edit && p.projectMissing && (
        <p role="alert" className="rounded-2xl bg-nx-coral px-3 py-2 text-base font-black text-nx-ink">
          {t('mode.missing')}
        </p>
      )}

      {edit && p.lastPrompt && (
        <p className="rounded-2xl bg-nx-violet px-3 py-2 text-sm font-bold text-nx-muted">
          {t('vibe.lastWish')} <span className="text-nx-ink">{p.lastPrompt}</span>
        </p>
      )}

      <Card shadow="md" radius="xl" className="flex flex-col gap-3 p-4">
        <TextArea
          label={edit ? t('vibe.labelIterate') : t('vibe.label')}
          value={p.draft}
          onChange={(e) => p.onDraftChange(e.target.value)}
          placeholder={edit ? t('vibe.placeholderIterate') : t('vibe.placeholder')}
          rows={4}
          className="h-[120px]"
        />
        <div className="flex items-center gap-3">
          <GameButton
            shape="round"
            tone="coral"
            aria-label={p.voiceListening ? t('vibe.voiceStop') : p.onVoiceInput ? t('vibe.voice') : t('vibe.voiceNo')}
            aria-pressed={p.voiceListening}
            disabled={!p.onVoiceInput}
            onClick={p.onVoiceInput}
            className={`!h-[72px] !w-[72px] ${p.voiceListening ? 'nx-ring' : ''}`}
          >
            {p.voiceListening ? (
              <Square size={28} fill="currentColor" className="text-nx-rose" aria-hidden="true" />
            ) : (
              <Mic size={32} strokeWidth={2.4} fill="currentColor" fillOpacity={0.25} className="text-nx-rose" aria-hidden="true" />
            )}
          </GameButton>
          <p className="flex-1 text-base font-bold leading-normal text-nx-muted">
            {p.onVoiceInput ? (p.voiceListening ? t('vibe.listening') : t('vibe.voiceHint')) : t('vibe.voiceNoHint')}
          </p>
        </div>
      </Card>

      {edit && (p.onToggleCopy || p.onSwitchNew) && (
        <div className="flex flex-col gap-2 min-[560px]:flex-row">
          {p.onToggleCopy && (
            <Chip selected={!!p.copyMode} onClick={p.onToggleCopy} className="!min-h-12 justify-center">
              <Copy size={18} strokeWidth={2.5} className="text-nx-blue" aria-hidden="true" />
              {t('mode.copyToggle')}
            </Chip>
          )}
          {p.onSwitchNew && (
            <GameButton tone="white" size="md" onClick={p.onSwitchNew} data-switch-new="" className="min-[560px]:ml-auto">
              <Sparkles size={20} strokeWidth={2.4} fill="currentColor" fillOpacity={0.25} className="text-nx-green" aria-hidden="true" />
              {t('mode.switchNew')}
            </GameButton>
          )}
        </div>
      )}

      <Panel as="section" aria-labelledby="vibe-hints" className="flex flex-col gap-2.5 p-3.5">
        <h2 id="vibe-hints" className="text-base font-black text-nx-ink">
          {t('vibe.hints')}
        </h2>
        <div className="flex flex-wrap gap-2">
          {VIBE_HINTS.map((h) => (
            <Chip key={h.label} selected={p.draft.includes(t(h.insert))} onClick={() => addHint(t(h.insert))}>
              {t(h.label)}
            </Chip>
          ))}
        </div>
      </Panel>

      <Panel as="section" aria-labelledby="vibe-assets" className="flex flex-col gap-2.5 p-3.5">
        <div className="flex items-center justify-between">
          <h2 id="vibe-assets" className="text-base font-black text-nx-ink">
            {t('vibe.assets')}
          </h2>
          <button type="button" onClick={p.onOpenBackpack} className="nx-flat min-h-12 rounded-xl px-2 text-base font-black text-nx-purple-deep underline underline-offset-4">
            {t('vibe.openBackpack')}
          </button>
        </div>
        {edit ? (
          <AssetSlots
            drawings={p.drawings}
            activeTrack={p.activeTrack}
            recordings={p.recordings}
            onPickDrawing={p.onPickDrawing}
            onPickMusic={p.onPickMusic}
            onPickRecording={p.onPickRecording}
          />
        ) : (
          <>
            {/* 做新的：只帶畫作（背包裡的共用素材）；音樂與錄音屬於某個作品，不能沾到舊作品 */}
            <AssetSlots drawings={p.drawings} activeTrack={null} recordings={[]} onPickDrawing={p.onPickDrawing} onPickMusic={p.onPickMusic} onPickRecording={p.onPickRecording} only="drawing" />
            <p className="text-sm font-bold leading-snug text-nx-muted">{t('mode.newAssetsNote')}</p>
          </>
        )}
      </Panel>
    </ScreenBody>
  );
}
