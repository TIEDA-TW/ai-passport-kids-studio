import React from 'react';
import { Sparkles } from 'lucide-react';
import type { GameSpecDraft } from '../../types/app';
import { GameButton } from '../ds/GameButton';
import { Card } from '../ds/Surface';
import { Chip } from '../ds/Chip';
import { ProgressSteps } from '../ds/Progress';
import { ScreenBody, useFocusHeading } from '../ds/Screen';
import { TextArea, TextInput } from '../ds/Field';
import { TopBar } from '../ds/TopBar';
import { t } from '../i18n/locale';
import type { StringKey } from '../i18n/strings';
import { cx } from '../tokens';
import { ModeBadge } from '../parts/ModeBadge';

type CardKey = 'characters' | 'genre' | 'controls' | 'rules' | 'world' | 'specialFx';

interface CardDef {
  key: CardKey;
  short: StringKey;
  question: StringKey;
  hints: StringKey[];
  tip: StringKey;
}

// 6 張設計卡 -> GameSpecDraft 欄位
export const SPEC_CARDS: CardDef[] = [
  { key: 'characters', short: 'spec.c1.short', question: 'spec.c1.q', hints: ['spec.c1.h1', 'spec.c1.h2', 'spec.c1.h3', 'spec.c1.h4'], tip: 'spec.c1.tip' },
  { key: 'genre', short: 'spec.c2.short', question: 'spec.c2.q', hints: ['spec.c2.h1', 'spec.c2.h2', 'spec.c2.h3', 'spec.c2.h4'], tip: 'spec.c2.tip' },
  { key: 'controls', short: 'spec.c3.short', question: 'spec.c3.q', hints: ['spec.c3.h1', 'spec.c3.h2', 'spec.c3.h3', 'spec.c3.h4'], tip: 'spec.c3.tip' },
  { key: 'rules', short: 'spec.c4.short', question: 'spec.c4.q', hints: ['spec.c4.h1', 'spec.c4.h2', 'spec.c4.h3', 'spec.c4.h4'], tip: 'spec.c4.tip' },
  { key: 'world', short: 'spec.c5.short', question: 'spec.c5.q', hints: ['spec.c5.h1', 'spec.c5.h2', 'spec.c5.h3', 'spec.c5.h4'], tip: 'spec.c5.tip' },
  { key: 'specialFx', short: 'spec.c6.short', question: 'spec.c6.q', hints: ['spec.c6.h1', 'spec.c6.h2', 'spec.c6.h3', 'spec.c6.h4'], tip: 'spec.c6.tip' },
];

type ControlKey = 'controlsUp' | 'controlsOk' | 'controlsDown';
const CONTROLS: Array<{ key: ControlKey; badge: StringKey | 'OK'; label: StringKey; tone: string }> = [
  { key: 'controlsUp', badge: 'spec.keyUp', label: 'spec.keyUpLabel', tone: 'bg-nx-sky text-nx-blue' },
  { key: 'controlsOk', badge: 'OK', label: 'spec.keyOkLabel', tone: 'bg-nx-coral text-nx-rose' },
  { key: 'controlsDown', badge: 'spec.keyDown', label: 'spec.keyDownLabel', tone: 'bg-nx-sky text-nx-blue' },
];

function isFilled(spec: GameSpecDraft, key: CardKey): boolean {
  if (key === 'controls') return !!(spec.controlsUp.trim() || spec.controlsOk.trim() || spec.controlsDown.trim());
  return !!spec[key].trim();
}

export interface SpecScreenProps {
  spec: GameSpecDraft;
  onSpecChange: (spec: GameSpecDraft) => void;
  remaining: number;
  isGenerating: boolean;
  onBack: () => void;
  onCast: () => void;
}

// 設計師模式：6 張設計卡一次一張，用步驟列顯示進度；上一張／下一張固定在底部
export function SpecScreen({ spec, onSpecChange, remaining, isGenerating, onBack, onCast }: SpecScreenProps) {
  const [step, setStep] = React.useState(0);
  const [lastControl, setLastControl] = React.useState<ControlKey>('controlsUp');
  const card = SPEC_CARDS[step];
  const last = step === SPEC_CARDS.length - 1;
  const headRef = useFocusHeading(step);
  const steps = SPEC_CARDS.map((c) => ({ label: t(c.short), done: isFilled(spec, c.key) }));
  const canCast = isFilled(spec, 'characters') && isFilled(spec, 'genre') && remaining > 0 && !isGenerating;

  const append = (cur: string, hint: string) => (cur.trim() ? `${cur.trim()}、${hint}` : hint);
  const addHint = (hint: string) => {
    if (card.key === 'controls') onSpecChange({ ...spec, [lastControl]: append(spec[lastControl], hint) });
    else onSpecChange({ ...spec, [card.key]: append(spec[card.key], hint) });
  };

  return (
    <ScreenBody
      gap="gap-3"
      actions={
        <>
          <div className="flex gap-3">
            <GameButton tone="white" size="lg" disabled={step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))} className="!w-[110px] shrink-0 !px-0 !text-[18px]">
              {t('spec.prev')}
            </GameButton>
            {last ? (
              <GameButton tone="grad" size="lg" fullWidth disabled={!canCast} onClick={onCast} className="flex-1 !text-[21px]">
                <Sparkles size={24} strokeWidth={2.4} fill="#FFC93C" className="text-nx-yellow" aria-hidden="true" />
                {t('cast.new')}
              </GameButton>
            ) : (
              <GameButton tone="purple" size="lg" fullWidth onClick={() => setStep((s) => s + 1)} className="flex-1 !text-[21px]">
                {t('spec.next', { name: t(SPEC_CARDS[step + 1].short) })}
              </GameButton>
            )}
          </div>
          {last && !canCast && remaining > 0 && (
            <p role="status" className="text-center text-sm font-bold text-nx-muted">
              {t('spec.needTwo')}
            </p>
          )}
        </>
      }
    >
      <TopBar title={t('create.spec')} onBack={onBack} />
      {/* 設計師模式一律做新作品 */}
      <ModeBadge kind="new" compact />
      <ProgressSteps steps={steps} current={step} onSelect={setStep} />

      <Card shadow="md" radius="xl" className="flex flex-1 flex-col gap-3 p-4">
        <p className="text-sm font-black text-nx-muted">{t('spec.cardOf', { n: step + 1, total: SPEC_CARDS.length })}</p>
        <div ref={headRef} tabIndex={-1} className="outline-none">
          <h2 className="nx-title text-2xl font-black leading-snug">{t(card.question)}</h2>
        </div>

        {card.key === 'controls' ? (
          CONTROLS.map((c) => (
            <div key={c.key} className="flex items-center gap-2.5">
              <span aria-hidden="true" className={cx('nx-num flex h-[52px] w-16 shrink-0 items-center justify-center rounded-[14px] text-base', c.tone)}>
                {c.badge === 'OK' ? 'OK' : t(c.badge)}
              </span>
              <TextInput
                label={t(c.label)}
                value={spec[c.key]}
                onFocus={() => setLastControl(c.key)}
                onChange={(e) => onSpecChange({ ...spec, [c.key]: e.target.value })}
                placeholder={t('spec.write')}
                attention={!spec[c.key].trim()}
              />
            </div>
          ))
        ) : (
          <TextArea
            label={t(card.question)}
            hideLabel
            value={spec[card.key]}
            onChange={(e) => onSpecChange({ ...spec, [card.key]: e.target.value })}
            placeholder={t('spec.write')}
            rows={3}
            className="h-[104px] !text-[17px]"
          />
        )}

        <div className="flex flex-col gap-2 rounded-2xl bg-nx-violet p-3">
          <p className="text-base font-black">{t('spec.stickers')}</p>
          <div className="flex flex-wrap gap-2">
            {card.hints.map((h) => (
              <Chip key={h} onClick={() => addHint(t(h))}>
                {t(h)}
              </Chip>
            ))}
          </div>
        </div>

        <div className="flex-1" />
        <p className="text-sm font-bold leading-normal text-nx-muted">{t('spec.tipPrefix', { tip: t(card.tip) })}</p>
      </Card>
    </ScreenBody>
  );
}
