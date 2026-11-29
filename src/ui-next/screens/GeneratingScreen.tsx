import { Wand2 } from 'lucide-react';
import type { AgentProgressEvent } from '../../types/app';
import { GameButton } from '../ds/GameButton';
import { Panel } from '../ds/Surface';
import { ScreenBody } from '../ds/Screen';
import { TopBar } from '../ds/TopBar';
import { t } from '../i18n/locale';
import { MagicProgress } from '../parts/MagicProgress';
import { ModeBadge, type ModeKind } from '../parts/ModeBadge';

export interface GeneratingScreenProps {
  progress: AgentProgressEvent | null;
  isGenerating: boolean;
  /** 失敗時的訊息（有值就顯示重試） */
  errorMessage?: string | null;
  /** 這次是做新的、修改還是複製再改（由控制器記下的明確目標，不看目前選到哪個作品） */
  mode?: ModeKind | null;
  /** edit／copy：發起時那個作品的名稱 */
  targetName?: string | null;
  /** 取消生成；生成中提供取消鈕，結束後則是「先回去」 */
  onCancel?: () => void;
  onRetry?: () => void;
}

// 魔法生成中：三階段（想企劃／寫程式／試玩檢查）對應 AgentProgressEvent.step
export function GeneratingScreen({ progress, isGenerating, errorMessage, mode, targetName, onCancel, onRetry }: GeneratingScreenProps) {
  const step = progress?.step ?? 1;
  return (
    <ScreenBody
      gap="gap-4"
      actions={
        <>
          {errorMessage && onRetry && (
            <GameButton tone="purple" size="lg" fullWidth onClick={onRetry}>
              {t('gen.retry')}
            </GameButton>
          )}
          {onCancel && (
            <GameButton tone="white" size="md" fullWidth onClick={onCancel}>
              {isGenerating ? t('gen.cancel') : t('gen.back')}
            </GameButton>
          )}
        </>
      }
    >
      <TopBar title={t('gen.title')} />
      {mode && <ModeBadge kind={mode} name={targetName} compact />}

      <div className="flex flex-col items-center gap-3 rounded-3xl border-2 border-nx-edge bg-nx-violet p-6 text-center shadow-nx-card">
        <div
          aria-hidden="true"
          className={`flex h-24 w-24 items-center justify-center rounded-full bg-white text-nx-purple shadow-nx-soft ${isGenerating ? 'nx-bob' : ''}`}
        >
          <Wand2 size={52} strokeWidth={2.2} fill="currentColor" fillOpacity={0.22} />
        </div>
        <p className="nx-title text-2xl font-black leading-snug" aria-live="polite">
          {errorMessage ? t('gen.failed') : (progress?.label ?? t('gen.preparing'))}
        </p>
        <p className="min-h-6 text-base font-bold text-nx-ink">{errorMessage ?? progress?.detail ?? t('gen.wait')}</p>
        <p className="text-sm font-black text-nx-ink">{t('gen.level', { n: step })}</p>
      </div>

      <MagicProgress progress={progress} active={isGenerating} layout="stack" />

      <Panel tone="white" bordered className="p-3.5 text-base font-bold leading-relaxed text-nx-muted">
        {t('gen.tip')}
      </Panel>
    </ScreenBody>
  );
}
