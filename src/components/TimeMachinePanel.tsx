import React from 'react';
import { Check, History, RotateCcw } from 'lucide-react';
import { triggerHaptic } from '../hooks/usePwaInstall';
import { GameButton } from '../ui-next/ds/GameButton';
import { Glyph } from '../ui-next/ds/Glyph';
import { Card } from '../ui-next/ds/Surface';
import { LOCALE_META, t, useLocale } from '../ui-next/i18n/locale';
import { cx } from '../ui-next/tokens';
import type { AppVersion } from '../types/app';

interface TimeMachinePanelProps {
  versions: AppVersion[];
  currentVersionId: string;
  onRestoreVersion: (versionId: string) => void;
}

// 作品時光機：每版含縮圖與一鍵還原（新介面風格；文字走 ui-next 字串表）
export const TimeMachinePanel: React.FC<TimeMachinePanelProps> = ({
  versions,
  currentVersionId,
  onRestoreVersion,
}) => {
  const [locale] = useLocale();
  const htmlLang = LOCALE_META[locale].html;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 rounded-2xl border-2 border-nx-edge bg-nx-tint px-3 py-2.5">
        <Glyph icon={History} hue="blue" tile />
        <p className="text-base font-black text-nx-ink">{t('tm.count', { n: versions.length })}</p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {[...versions].reverse().map((v) => {
          const isCurrent = v.id === currentVersionId;
          return (
            <Card
              key={v.id}
              shadow="none"
              className={cx('flex flex-col justify-between p-3', isCurrent && '!border-nx-purple !bg-nx-tint')}
            >
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span
                    className={cx(
                      'rounded-full px-3 py-1 text-sm font-black',
                      isCurrent ? 'bg-nx-purple text-white' : 'bg-nx-violet text-nx-purple-deep'
                    )}
                  >
                    {t('tm.version', { n: v.versionNumber })}
                  </span>
                  <span className="text-sm font-bold text-nx-muted">
                    {new Date(v.createdAt).toLocaleTimeString(htmlLang, { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                {v.thumbnailDataUrl && (
                  <img
                    src={v.thumbnailDataUrl}
                    alt={t('tm.shotAlt', { n: v.versionNumber })}
                    className="passport-pixelated mb-2.5 h-32 w-full rounded-xl border-2 border-nx-edge bg-nx-screen object-contain"
                  />
                )}
                <p className="line-clamp-2 text-base font-bold leading-snug text-nx-ink">{v.summary}</p>
              </div>

              {isCurrent ? (
                <div className="mt-3 flex min-h-12 items-center justify-center gap-1.5 rounded-2xl bg-nx-violet text-base font-black text-nx-purple-deep">
                  <Check size={20} strokeWidth={3} aria-hidden="true" />
                  {t('tm.current')}
                </div>
              ) : (
                <GameButton
                  tone="white"
                  size="md"
                  fullWidth
                  className="mt-3"
                  onClick={() => {
                    triggerHaptic(12);
                    onRestoreVersion(v.id);
                  }}
                >
                  <RotateCcw size={20} strokeWidth={2.5} className="text-nx-blue" aria-hidden="true" />
                  {t('tm.restore', { n: v.versionNumber })}
                </GameButton>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
};
