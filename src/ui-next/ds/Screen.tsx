import React from 'react';
import { cx } from '../tokens';

// 畫面主體：垂直排列。actions 是「主要行動列」，固定貼在可視區底部（sticky），
// 不必捲動就看得到，也不會被底部選單（在捲動容器外）或安全區遮住。
export function ScreenBody({
  children,
  actions,
  className,
  gap = 'gap-3.5',
}: {
  children: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
  gap?: string;
}) {
  return (
    <div className="mx-auto flex min-h-full w-full max-w-[720px] flex-col">
      <div className={cx('flex flex-1 flex-col px-4 pb-4 pt-3', gap, className)}>{children}</div>
      {actions && (
        <div className="sticky bottom-0 z-10 flex flex-col gap-2 border-t-2 border-nx-edge bg-nx-page/95 px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 backdrop-blur-sm">
          {actions}
        </div>
      )}
    </div>
  );
}

/** 畫面標題改變時，把焦點移到標題（鍵盤／讀屏使用者知道換頁了） */
export function useFocusHeading(dep: unknown) {
  const ref = React.useRef<HTMLDivElement>(null);
  const first = React.useRef(true);
  React.useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    ref.current?.focus();
  }, [dep]);
  return ref;
}

// ---- 持久節點：讓掌機螢幕與畫面內容在版面切換（旋轉、斷點）時不被卸載 ----
/** 建立一次、永遠存在的 DOM 容器；用 createPortal 把內容畫進去 */
export function usePersistentHost(styleCss = 'display:contents'): HTMLDivElement {
  const ref = React.useRef<HTMLDivElement | null>(null);
  if (!ref.current && typeof document !== 'undefined') {
    const el = document.createElement('div');
    el.style.cssText = styleCss;
    ref.current = el;
  }
  return ref.current as HTMLDivElement;
}

/** 把持久節點「搬」到目前版面的這個位置（舊位置卸載時自動移出） */
export function HostSlot({ host, className }: { host: HTMLElement; className?: string }) {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.appendChild(host);
    return () => {
      if (host.parentNode === el) el.removeChild(host);
    };
  }, [host]);
  return <div ref={ref} className={className} />;
}

// 畫面標題文字提供者：讓 TopBar 的返回鍵文字與實際目的地一致
export const BackLabelContext = React.createContext<string | null>(null);
