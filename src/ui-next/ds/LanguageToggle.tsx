import React from 'react';
import { Check, Languages } from 'lucide-react';
import { LOCALE_META, LOCALE_ORDER, nextLocale, t, useLocale, type UiLocale } from '../i18n/locale';
import { cx, haptic } from '../tokens';
import { Sheet } from './Dialog';

// 語言選單：直接選語言（不必連按切換鍵）。名稱用該語言自己的寫法，孩子認得出來。
export function LanguagePicker({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [cur, setLocale] = useLocale();
  return (
    <Sheet open={open} title={t('lang.title')} onClose={onClose}>
      <div role="radiogroup" aria-label={t('lang.title')} className="flex flex-col gap-2">
        {LOCALE_ORDER.map((l) => {
          const on = l === cur;
          return (
            <button
              key={l}
              type="button"
              role="radio"
              aria-checked={on}
              lang={LOCALE_META[l].html}
              onClick={() => {
                setLocale(l);
                onClose();
              }}
              className={cx(
                'nx-flat flex min-h-14 items-center gap-3 rounded-2xl border-2 px-4 text-left text-lg font-black',
                on ? 'border-nx-purple bg-nx-violet text-nx-ink' : 'border-nx-edge bg-white text-nx-ink'
              )}
            >
              <span aria-hidden="true" className="nx-num flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-nx-purple text-base text-white">
                {LOCALE_META[l].short}
              </span>
              <span className="flex-1">{LOCALE_META[l].name}</span>
              {on && <Check size={22} strokeWidth={3.5} className="text-nx-green" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
    </Sheet>
  );
}

// 語言切換鍵：點一下依序循環（繁 → ㄅ → 简 → EN → 日 → 繁）；長按或右鍵直接開語言選單
export function LanguageToggle({ className }: { className?: string }) {
  const [cur, setLocale] = useLocale();
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const fired = React.useRef(false);
  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  React.useEffect(() => clear, []);
  const name = LOCALE_META[cur].name;
  return (
    <>
      <button
        type="button"
        aria-label={t('lang.toggle', { name })}
        title={t('lang.hint')}
        onContextMenu={(e) => {
          e.preventDefault();
          setPickerOpen(true);
        }}
        onPointerDown={() => {
          fired.current = false;
          clear();
          timer.current = setTimeout(() => {
            fired.current = true;
            haptic(15);
            setPickerOpen(true);
          }, 550);
        }}
        onPointerUp={clear}
        onPointerCancel={clear}
        onPointerLeave={clear}
        onClick={() => {
          if (fired.current) {
            fired.current = false;
            return;
          }
          haptic(8);
          setLocale(nextLocale(cur) as UiLocale);
        }}
        className={cx(
          'nx-flat nx-num flex h-[52px] w-[52px] shrink-0 select-none flex-col items-center justify-center rounded-[18px] border-2 border-nx-edge bg-white text-nx-ink shadow-nx-soft',
          className
        )}
      >
        <Languages size={16} strokeWidth={2.4} className="text-nx-purple" aria-hidden="true" />
        <span aria-hidden="true" className="text-base font-black leading-none">
          {LOCALE_META[cur].short}
        </span>
      </button>
      <LanguagePicker open={pickerOpen} onClose={() => setPickerOpen(false)} />
    </>
  );
}
