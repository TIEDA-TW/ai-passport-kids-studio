import React from 'react';
import { Copy, Sparkles, Wrench, X } from 'lucide-react';
import { t } from '../i18n/locale';
import { cx } from '../tokens';
import { IconButton } from './GameButton';

// 底部彈出的對話面板：Esc 關閉、焦點圈在面板內、關閉後焦點回到「打開它的按鈕」、點背景關閉。
// 標題列固定，內容區自己捲動（任何尺寸、含安全區都不會把關閉鈕捲出畫面）。
export function Sheet({
  open,
  title,
  onClose,
  children,
  className,
  wide,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  className?: string;
  /** 寬版面板（承載既有的大型元件，例如裝進掌機、遊戲櫃） */
  wide?: boolean;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const titleId = React.useId();
  const closeRef = React.useRef(onClose);
  closeRef.current = onClose;

  // 在 render 階段（子元素 autoFocus 之前）記下是誰打開的
  const wasOpen = React.useRef(false);
  const trigger = React.useRef<HTMLElement | null>(null);
  if (open && !wasOpen.current && typeof document !== 'undefined') {
    trigger.current = document.activeElement as HTMLElement | null;
  }
  wasOpen.current = open;

  React.useEffect(() => {
    if (!open) return;
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
      if (e.key === 'Tab' && ref.current) {
        const f = ref.current.querySelectorAll<HTMLElement>(
          'button:not(:disabled),a[href],input,textarea,[tabindex]:not([tabindex="-1"])'
        );
        if (!f.length) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (!ref.current.contains(document.activeElement)) {
          e.preventDefault();
          first.focus();
        } else if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      const prev = trigger.current;
      if (prev && document.contains(prev)) prev.focus?.();
    };
  }, [open]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-nx-ink/50 sm:items-center"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cx(
          'nx-sheet-up flex max-h-[min(92dvh,calc(100dvh-env(safe-area-inset-top)-8px))] w-full flex-col overflow-hidden rounded-t-[28px] border-2 border-nx-edge bg-white text-nx-ink shadow-nx-card outline-none sm:rounded-[28px]',
          wide ? 'max-w-[880px]' : 'max-w-[520px]',
          className
        )}
      >
        <div className="flex shrink-0 items-center gap-3 border-b-2 border-nx-edge px-4 py-3">
          <h2 id={titleId} className="nx-title flex-1 text-xl font-black">
            {title}
          </h2>
          <IconButton aria-label={t('common.close')} tone="panel" onClick={onClose}>
            <X size={22} strokeWidth={3} aria-hidden="true" />
          </IconButton>
        </div>
        <div className="app-scroll flex min-h-0 flex-1 flex-col gap-3 p-4 pb-[max(16px,env(safe-area-inset-bottom))]">{children}</div>
      </div>
    </div>
  );
}

// 完成提示的模式外觀（與 parts/ModeBadge 一致）：做新的 = 綠色星星、修改 = 橘色扳手、複製再改 = 藍色複製
const TOAST_MODE = {
  new: { icon: Sparkles, box: 'border-nx-green/40 bg-nx-mint', fg: 'text-nx-green' },
  edit: { icon: Wrench, box: 'border-nx-ember/40 bg-nx-orange', fg: 'text-nx-ember' },
  copy: { icon: Copy, box: 'border-nx-blue/40 bg-nx-sky', fg: 'text-nx-blue' },
} as const;
export type ToastMode = keyof typeof TOAST_MODE;

// 輕量提示：live region 常駐（讀屏才會念出），只換文字；mode = 施展魔法完成時依模式換顏色與圖示
export function Toast({ message, mode }: { message: string | null; mode?: ToastMode | null }) {
  const look = mode ? TOAST_MODE[mode] : null;
  const Icon = look?.icon;
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed left-1/2 top-[calc(env(safe-area-inset-top)+14px)] z-[60] max-w-[90vw] -translate-x-1/2">
      {message && (
        <div
          data-toast-mode={mode ?? undefined}
          className={cx(
            'nx-pop flex items-center gap-2 rounded-[22px] border-2 px-5 py-2.5 text-base font-black text-nx-ink shadow-nx-card',
            look ? look.box : 'border-nx-edge bg-white'
          )}
        >
          {Icon && (
            <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white">
              <Icon size={20} strokeWidth={2.5} fill="currentColor" fillOpacity={0.22} className={look!.fg} />
            </span>
          )}
          <span>{message}</span>
        </div>
      )}
    </div>
  );
}
