// ui-next 入口：預設介面，由 main.tsx 動態載入（舊介面 ?classic=1 不會下載這包，也不會下載這些字體）
import React from 'react';
import '@fontsource-variable/noto-sans-tc/wght.css';
import '@fontsource-variable/fredoka/wght.css';
import { RealAppNext } from './RealAppNext';
import { initLocale } from './i18n/locale';

// 設計檢視用的假資料外殼（?next=mock）另外切成一包，真實介面不會載入
const MockAppNext = React.lazy(() => import('./MockAppNext').then((m) => ({ default: m.MockAppNext })));

export { AppNext } from './AppNext';
export type { AppNextProps, AppNextState, AppNextActions } from './types';
export { getLocale, setLocale, useLocale, t, LOCALE_ORDER } from './i18n/locale';
export type { UiLocale } from './i18n/locale';

// iOS Safari 需要有 touch 監聽器，:active（實體按鍵按下位移）才會生效
if (typeof document !== 'undefined') document.addEventListener('touchstart', () => undefined, { passive: true });

// 還原上次的語言設定（注音字體只有在注音模式才會下載）
void initLocale();

export function NextEntry({ mock }: { mock?: boolean }) {
  if (mock) {
    return (
      <React.Suspense fallback={null}>
        <MockAppNext />
      </React.Suspense>
    );
  }
  return <RealAppNext />;
}
