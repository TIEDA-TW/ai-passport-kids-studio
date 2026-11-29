import { Mic, Sparkles, Square } from 'lucide-react';
import type { AgentProgressEvent, CustomBgmTrack, ProjectRecording, ScannedDrawingAsset } from '../../types/app';
import { GameButton } from '../ds/GameButton';
import { Card, Panel } from '../ds/Surface';
import { TextArea } from '../ds/Field';
import { t } from '../i18n/locale';
import { AssetSlots } from '../parts/AssetSlots';
import { MagicProgress } from '../parts/MagicProgress';

export interface StudioScreenProps {
  promptText: string;
  onPromptChange: (t: string) => void;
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
}

// 平板橫式工作台中欄（試玩分頁）：再改一下 + 素材 + 魔法進度 + 施展魔法；掌機常駐在左側
export function StudioScreen(p: StudioScreenProps) {
  const canCast = p.promptText.trim().length > 0 && p.remaining > 0 && !p.isGenerating;
  return (
    <div className="flex min-h-full flex-col gap-4 px-1 pb-2">
      <Card shadow="md" radius="xl" className="flex flex-col gap-3 p-[18px]">
        <div className="flex items-stretch gap-3.5">
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <TextArea
              label={t('vibe.labelIterate')}
              labelClassName="!text-xl"
              value={p.promptText}
              onChange={(e) => p.onPromptChange(e.target.value)}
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

      <GameButton tone="grad" size="xl" fullWidth disabled={!canCast} onClick={p.onCast} className="!h-[72px] !text-[26px]">
        <Sparkles size={28} strokeWidth={2.4} fill="#FFC93C" className="text-nx-yellow" aria-hidden="true" />
        {t('common.cast')}
      </GameButton>
    </div>
  );
}
