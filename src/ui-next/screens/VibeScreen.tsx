import { Mic, Sparkles, Square } from 'lucide-react';
import type { CustomBgmTrack, ProjectRecording, ScannedDrawingAsset } from '../../types/app';
import { GameButton } from '../ds/GameButton';
import { Card, Panel } from '../ds/Surface';
import { Chip } from '../ds/Chip';
import { ScreenBody } from '../ds/Screen';
import { TextArea } from '../ds/Field';
import { TopBar } from '../ds/TopBar';
import { t } from '../i18n/locale';
import type { StringKey } from '../i18n/strings';
import { AssetSlots } from '../parts/AssetSlots';

export const VIBE_HINTS: Array<{ label: StringKey; insert: StringKey }> = [
  { label: 'vibe.hint.hero', insert: 'vibe.hint.hero.ins' },
  { label: 'vibe.hint.score', insert: 'vibe.hint.score.ins' },
  { label: 'vibe.hint.lose', insert: 'vibe.hint.lose.ins' },
  { label: 'vibe.hint.keys', insert: 'vibe.hint.keys.ins' },
];

export interface VibeScreenProps {
  promptText: string;
  onPromptChange: (text: string) => void;
  /** 今天還剩幾次；0 時無法施展魔法 */
  remaining: number;
  isGenerating: boolean;
  drawings: ScannedDrawingAsset[];
  /** 這個作品使用中的音樂 */
  activeTrack: CustomBgmTrack | null;
  /** 這個作品的錄音 */
  recordings: ProjectRecording[];
  /** 語音輸入；不支援時不傳，按鈕會停用 */
  onVoiceInput?: () => void;
  voiceListening?: boolean;
  onBack: () => void;
  onOpenBackpack: () => void;
  onPickDrawing: () => void;
  onPickMusic: () => void;
  onPickRecording: () => void;
  onCast: () => void;
  /** 是否為「再改一下」（改既有作品）；影響標題 */
  iterate?: boolean;
  /** 上次的願望（只在「再改一下」顯示成摘要，輸入框保持空白） */
  lastPrompt?: string;
}

// 許願模式：一句話許願 + 語音 + 提示貼紙 + 帶上素材 + 施展魔法（主要行動固定在底部）
export function VibeScreen(p: VibeScreenProps) {
  const canCast = p.promptText.trim().length > 0 && p.remaining > 0 && !p.isGenerating;
  const addHint = (insert: string) => {
    if (p.promptText.includes(insert)) return;
    const base = p.promptText.trim();
    p.onPromptChange(base ? `${base}\n${insert}` : insert);
  };
  return (
    <ScreenBody
      actions={
        <>
          <GameButton tone="grad" size="xl" fullWidth disabled={!canCast} onClick={p.onCast} className="!h-[68px]">
            <Sparkles size={28} strokeWidth={2.4} fill="#FFC93C" className="text-nx-yellow" aria-hidden="true" />
            {t('common.cast')}
          </GameButton>
          {p.remaining <= 0 && (
            <p role="status" className="text-center text-sm font-bold text-nx-muted">
              {t('create.none')}
            </p>
          )}
        </>
      }
    >
      <TopBar title={p.iterate ? t('vibe.iterateTitle') : t('create.vibe')} onBack={p.onBack} />

      {p.iterate && p.lastPrompt && (
        <p className="rounded-2xl bg-nx-violet px-3 py-2 text-sm font-bold text-nx-muted">
          {t('vibe.lastWish')} <span className="text-nx-ink">{p.lastPrompt}</span>
        </p>
      )}

      <Card shadow="md" radius="xl" className="flex flex-col gap-3 p-4">
        <TextArea
          label={p.iterate ? t('vibe.labelIterate') : t('vibe.label')}
          value={p.promptText}
          onChange={(e) => p.onPromptChange(e.target.value)}
          placeholder={p.iterate ? t('vibe.placeholderIterate') : t('vibe.placeholder')}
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

      <Panel as="section" aria-labelledby="vibe-hints" className="flex flex-col gap-2.5 p-3.5">
        <h2 id="vibe-hints" className="text-base font-black text-nx-ink">
          {t('vibe.hints')}
        </h2>
        <div className="flex flex-wrap gap-2">
          {VIBE_HINTS.map((h) => (
            <Chip key={h.label} selected={p.promptText.includes(t(h.insert))} onClick={() => addHint(t(h.insert))}>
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
        <AssetSlots
          drawings={p.drawings}
          activeTrack={p.activeTrack}
          recordings={p.recordings}
          onPickDrawing={p.onPickDrawing}
          onPickMusic={p.onPickMusic}
          onPickRecording={p.onPickRecording}
        />
      </Panel>
    </ScreenBody>
  );
}
