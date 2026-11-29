import React from 'react';
import { ArrowDown, ArrowUp, Circle } from 'lucide-react';
import type { SimButton, SimButtonEvent, SimErrorInfo, SimStatus } from '../../types/app';
import { HostSlot } from '../ds/Screen';
import { t } from '../i18n/locale';
import { cx, haptic } from '../tokens';
import { ErrorCard } from './ErrorCard';

export const SCREEN_W = 240;
export const SCREEN_H = 320;
/** 含 6px 螢幕外框 */
export const FRAME_W = SCREEN_W + 12;
export const FRAME_H = SCREEN_H + 12;
export const HOST_STYLE = `display:block;position:relative;width:${SCREEN_W}px;height:${SCREEN_H}px`;

// 佔位螢幕：第二階段由 deviceScreen 插槽（VirtualPassport 的 canvas）取代
function PlaceholderScreen({ status }: { status: SimStatus }) {
  if (status === 'booting') {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-white">
        <div className="nx-bob h-4 w-4 rounded-full bg-nx-gold" aria-hidden="true" />
        <p className="text-base font-black">{t('dock.booting')}</p>
      </div>
    );
  }
  if (status === 'idle' || status === 'stopped') {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center text-white">
        <p className="text-lg font-black">{status === 'idle' ? t('dock.pressOk') : t('dock.paused')}</p>
        <p className="text-sm font-bold text-nx-sky">{t('dock.pressOkHint')}</p>
      </div>
    );
  }
  return (
    <div className="relative h-full w-full" aria-hidden="true">
      <div className="absolute left-2.5 top-2 text-sm font-black text-white">{t('dock.score', { n: 120 })}</div>
      <div className="absolute right-2.5 top-2 text-sm font-black text-nx-gold">{t('dock.best', { n: 340 })}</div>
      <div className="absolute left-[52px] top-[70px] h-[18px] w-[18px] rounded-full bg-nx-gold" />
      <div className="absolute left-[150px] top-[130px] h-[18px] w-[18px] rounded-full bg-nx-gold" />
      <div className="absolute left-[104px] top-[190px] h-5 w-5 rounded-full bg-nx-rose" />
      <div className="absolute bottom-[18px] left-[90px] h-[18px] w-[60px] rounded-md bg-nx-sky" />
      <div className="absolute bottom-0 left-0 h-2.5 w-full bg-nx-green" />
    </div>
  );
}

// 畫進「持久節點」的螢幕內容：插槽（canvas）永遠掛載；出錯時卡片「疊」在螢幕上方，不取代它
export function DeviceScreenContent({
  status,
  error,
  screenSlot,
  onFixWithAi,
  onRestart,
}: {
  status: SimStatus;
  error: SimErrorInfo | null;
  screenSlot?: React.ReactNode;
  onFixWithAi: () => void;
  onRestart?: () => void;
}) {
  const hasError = status === 'error' && !!error;
  return (
    <>
      <div className="absolute inset-0 bg-nx-screen" aria-hidden={hasError || undefined}>
        {screenSlot ?? <PlaceholderScreen status={status} />}
      </div>
      {hasError && error && (
        <div className="absolute inset-0 overflow-y-auto bg-nx-screen/95 p-1.5">
          <ErrorCard error={error} onFix={onFixWithAi} onRestart={onRestart} compact className="min-h-full justify-center" />
        </div>
      )}
    </>
  );
}

const LONG_PRESS_MS = 500;

function Key({
  btn,
  label,
  aria,
  size,
  accent,
  onButton,
  children,
}: {
  btn: SimButton;
  label: string;
  aria: string;
  size: number;
  accent?: boolean;
  onButton: (btn: SimButton, ev: SimButtonEvent) => void;
  children: React.ReactNode;
}) {
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const longFired = React.useRef(false);
  const [down, setDown] = React.useState(false);
  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  React.useEffect(() => clear, []);
  return (
    <button
      type="button"
      aria-label={aria}
      data-pressed={down || undefined}
      style={{ width: size, height: size, touchAction: 'none' }}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        longFired.current = false;
        setDown(true);
        clear();
        timer.current = setTimeout(() => {
          longFired.current = true;
          haptic(15);
          onButton(btn, 'long');
        }, LONG_PRESS_MS);
      }}
      onPointerUp={() => {
        if (!down) return;
        clear();
        setDown(false);
        if (!longFired.current) {
          haptic();
          onButton(btn, 'press');
        }
      }}
      onPointerCancel={() => {
        clear();
        setDown(false);
      }}
      // 鍵盤（Enter／空白）與輔助科技的「啟動」沒有 pointer 事件，detail 為 0
      onClick={(e) => {
        if (e.detail === 0) onButton(btn, 'press');
      }}
      className={cx(
        'nx-btn flex shrink-0 select-none flex-col items-center justify-center gap-0.5 rounded-full border-2 text-white',
        accent ? 'border-transparent bg-nx-purple' : 'border-nx-body-edge bg-nx-body-key'
      )}
    >
      {children}
      <span aria-hidden="true" className="nx-num text-sm leading-none">
        {label}
      </span>
    </button>
  );
}

export function DeviceKeys({
  controlsGuide,
  onButton,
  className,
}: {
  controlsGuide: { up: string; down: string; ok: string };
  onButton: (btn: SimButton, ev: SimButtonEvent) => void;
  className?: string;
}) {
  return (
    <div className={cx('flex items-center gap-3.5', className)}>
      <Key btn="UP" label="UP" aria={t('dock.keyUp', { text: controlsGuide.up })} size={68} onButton={onButton}>
        <ArrowUp size={18} strokeWidth={3} aria-hidden="true" />
      </Key>
      <Key btn="OK" label="OK" aria={t('dock.keyOk', { text: controlsGuide.ok })} size={80} accent onButton={onButton}>
        <Circle size={16} strokeWidth={3} fill="currentColor" aria-hidden="true" />
      </Key>
      <Key btn="DOWN" label="DOWN" aria={t('dock.keyDown', { text: controlsGuide.down })} size={68} onButton={onButton}>
        <ArrowDown size={18} strokeWidth={3} aria-hidden="true" />
      </Key>
    </div>
  );
}

// 螢幕外框 + 持久節點插槽；scale 讓矮螢幕（手機橫式）等比縮放，邏輯尺寸 240×320 不變
export function ScreenFrame({ host, scale = 1 }: { host: HTMLElement; scale?: number }) {
  return (
    <div style={{ width: FRAME_W * scale, height: FRAME_H * scale }} className="shrink-0">
      <div
        data-device-screen-slot
        style={{ width: FRAME_W, height: FRAME_H, transform: `scale(${scale})`, transformOrigin: 'top left' }}
        className="overflow-hidden rounded-[14px] border-[6px] border-[#0f0c33] bg-nx-screen"
      >
        <HostSlot host={host} />
      </div>
    </div>
  );
}

export function StatusLine({ status }: { status: SimStatus }) {
  const run = status === 'running';
  return (
    <div className="flex w-full items-center justify-between px-1 text-sm font-black tracking-wide text-white/85">
      <span className="flex items-center gap-1.5">
        <span aria-hidden="true" className={cx('h-2 w-2 rounded-full', run ? 'bg-nx-mint' : 'bg-nx-yellow')} />
        AI PASSPORT
      </span>
      <span>{run ? t('dock.running') : status === 'error' ? t('dock.errored') : t('dock.standby')}</span>
    </div>
  );
}

// 掌機整機：深靛色機身、螢幕在上、上／OK／下三顆鍵在下（OK 為紫色）
export function DeviceDock({
  status,
  controlsGuide,
  host,
  onButton,
  className,
}: {
  status: SimStatus;
  controlsGuide: { up: string; down: string; ok: string };
  host: HTMLElement;
  onButton: (btn: SimButton, ev: SimButtonEvent) => void;
  className?: string;
}) {
  return (
    <section
      aria-label={t('dock.label')}
      className={cx(
        'nx-on-dark flex flex-col items-center gap-3 rounded-[32px] border-2 border-nx-body-edge bg-nx-ink p-4 text-white shadow-nx-card',
        className
      )}
    >
      <div className="w-[252px] max-w-full">
        <StatusLine status={status} />
      </div>
      <ScreenFrame host={host} />
      <DeviceKeys controlsGuide={controlsGuide} onButton={onButton} />
      <p className="flex flex-wrap justify-center gap-x-3 gap-y-0.5 text-center text-sm font-bold leading-snug text-white/90">
        <span>{t('dock.guideUp', { text: controlsGuide.up })}</span>
        <span>{t('dock.guideOk', { text: controlsGuide.ok })}</span>
        <span>{t('dock.guideDown', { text: controlsGuide.down })}</span>
      </p>
    </section>
  );
}
