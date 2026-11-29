import React from 'react';
import { CheckCircle2, Download, PlusSquare, Share, Smartphone, WifiOff } from 'lucide-react';
import { triggerHaptic } from '../hooks/usePwaInstall';
import { Sheet } from '../ui-next/ds/Dialog';
import { GameButton } from '../ui-next/ds/GameButton';
import { Glyph } from '../ui-next/ds/Glyph';
import { NoticeBox } from '../ui-next/ds/Surface';
import { t, useLocale } from '../ui-next/i18n/locale';
import type { NxHue } from '../ui-next/tokens';

interface InstallAppSheetProps {
  isOpen: boolean;
  onClose: () => void;
  isStandalone: boolean;
  canNativePrompt: boolean;
  isIosSafari: boolean;
  onPromptInstall: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
}

export const InstallAppSheet: React.FC<InstallAppSheetProps> = ({
  isOpen,
  onClose,
  isStandalone,
  canNativePrompt,
  isIosSafari,
  onPromptInstall,
}) => {
  useLocale(); // 語言改變時重新渲染（舊介面也能跟著切換）
  const [installing, setInstalling] = React.useState(false);

  if (!isOpen) return null;

  const handleInstall = async () => {
    triggerHaptic(15);
    setInstalling(true);
    try {
      const outcome = await onPromptInstall();
      if (outcome === 'accepted') {
        onClose();
      }
    } finally {
      setInstalling(false);
    }
  };

  const iosSteps: Array<{ icon: typeof Share; hue: NxHue; text: string }> = [
    { icon: Share, hue: 'blue', text: t('inst.ios1') },
    { icon: PlusSquare, hue: 'purple', text: t('inst.ios2') },
    { icon: Smartphone, hue: 'green', text: t('inst.ios3') },
  ];

  return (
    <div className="nx-root" style={{ display: 'contents' }}>
      <Sheet open={isOpen} title={t('inst.title')} onClose={onClose}>
        <div className="flex items-center gap-3">
          <img src="./icons/icon-192.png" alt="" className="h-14 w-14 shrink-0 rounded-2xl border-2 border-nx-edge" />
          <p className="text-base font-bold leading-snug text-nx-muted">{t('inst.sub')}</p>
        </div>

        {isStandalone ? (
          <NoticeBox tone="success" icon={<CheckCircle2 size={24} className="shrink-0 text-nx-green" aria-hidden="true" />}>
            <p className="text-lg font-black">{t('inst.already')}</p>
            <p className="mt-1 text-base font-bold">{t('inst.alreadySub')}</p>
          </NoticeBox>
        ) : canNativePrompt ? (
          <div className="flex flex-col gap-3">
            <GameButton tone="grad" size="lg" fullWidth disabled={installing} onClick={() => void handleInstall()}>
              <Download size={24} strokeWidth={2.5} aria-hidden="true" />
              {installing ? t('inst.installing') : t('inst.installNow')}
            </GameButton>
            <NoticeBox tone="info">{t('inst.benefit')}</NoticeBox>
          </div>
        ) : isIosSafari ? (
          <div className="flex flex-col gap-2.5">
            <h3 className="text-lg font-black text-nx-ink">{t('inst.iosTitle')}</h3>
            {iosSteps.map((s, i) => (
              <div key={i} className="flex min-h-16 items-center gap-3 rounded-2xl border-2 border-nx-edge bg-white p-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-nx-purple text-base font-black text-white">{i + 1}</span>
                <Glyph icon={s.icon} hue={s.hue} tile size={22} />
                <span className="min-w-0 flex-1 text-base font-black leading-snug text-nx-ink">{s.text}</span>
              </div>
            ))}
          </div>
        ) : (
          <NoticeBox tone="info">
            <p className="text-lg font-black">{t('inst.otherTitle')}</p>
            <p className="mt-1 text-base font-bold leading-relaxed">{t('inst.otherBody')}</p>
          </NoticeBox>
        )}

        <div className="flex items-center gap-2.5 rounded-2xl bg-nx-panel px-3.5 py-3 text-[15px] font-bold text-nx-ink">
          <WifiOff size={22} className="shrink-0 text-nx-purple" aria-hidden="true" />
          <span>{t('inst.offline')}</span>
        </div>
      </Sheet>
    </div>
  );
};
