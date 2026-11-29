import React from 'react';
import { getRawSetting, setRawSetting } from '../../services/db';
import { STRINGS, type StringKey } from './strings';

// 語言設定：繁體中文（預設）→ 注音 → 简体中文 → English → 日本語，點一下循環；也可直接選。
// 注音 = 繁體中文字串 + 注音字體（只有這個模式才會載入注音字體檔）。
export type UiLocale = 'zh-Hant' | 'zh-Hant-bpmf' | 'zh-Hans' | 'en' | 'ja';

export const LOCALE_ORDER: UiLocale[] = ['zh-Hant', 'zh-Hant-bpmf', 'zh-Hans', 'en', 'ja'];
export const LOCALE_SETTING_KEY = 'ui.locale';
const LEGACY_ZHUYIN_KEY = 'ui.zhuyin'; // 舊版注音開關（true = 注音）

/** 短標與原文名稱（原文名稱不翻譯，讓孩子認得自己的語言） */
export const LOCALE_META: Record<UiLocale, { short: string; name: string; html: string }> = {
  'zh-Hant': { short: '繁', name: '繁體中文', html: 'zh-Hant' },
  'zh-Hant-bpmf': { short: 'ㄅ', name: '注音', html: 'zh-Hant' },
  'zh-Hans': { short: '简', name: '简体中文', html: 'zh-Hans' },
  en: { short: 'EN', name: 'English', html: 'en' },
  ja: { short: '日', name: '日本語', html: 'ja' },
};

let current: UiLocale = 'zh-Hant';
let loaded = false;
const listeners = new Set<() => void>();

function strKey(l: UiLocale): 'zh-Hant' | 'zh-Hans' | 'en' | 'ja' {
  return l === 'zh-Hant-bpmf' ? 'zh-Hant' : l;
}

function apply(l: UiLocale) {
  current = l;
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.setAttribute('lang', LOCALE_META[l].html);
    root.setAttribute('data-locale', l);
    if (l === 'zh-Hant-bpmf') root.setAttribute('data-zhuyin', 'on');
    else root.removeAttribute('data-zhuyin');
  }
  listeners.forEach((f) => f());
}

export function getLocale(): UiLocale {
  return current;
}

export function isUiLocale(v: unknown): v is UiLocale {
  return typeof v === 'string' && (LOCALE_ORDER as string[]).includes(v);
}

/** 啟動時讀取已存設定（向下相容舊的 ui.zhuyin = true） */
export function initLocale(): Promise<void> {
  if (loaded) return Promise.resolve();
  loaded = true;
  return getRawSetting<unknown>(LOCALE_SETTING_KEY)
    .then(async (v) => {
      if (isUiLocale(v)) return apply(v);
      const legacy = await getRawSetting<boolean>(LEGACY_ZHUYIN_KEY);
      if (legacy === true) apply('zh-Hant-bpmf');
    })
    .catch(() => undefined);
}

export async function setLocale(l: UiLocale): Promise<void> {
  apply(l);
  try {
    await setRawSetting(LOCALE_SETTING_KEY, l);
    // 同步寫回舊鍵，讓舊版（只認 ui.zhuyin）也一致
    await setRawSetting(LEGACY_ZHUYIN_KEY, l === 'zh-Hant-bpmf' ? true : null);
  } catch {
    /* 存不進去只是下次重開不記得 */
  }
}

export function nextLocale(l: UiLocale): UiLocale {
  return LOCALE_ORDER[(LOCALE_ORDER.indexOf(l) + 1) % LOCALE_ORDER.length];
}

export function useLocale(): [UiLocale, (l: UiLocale) => void] {
  const l = React.useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
    () => 'zh-Hant' as UiLocale
  );
  React.useEffect(() => {
    void initLocale();
  }, []);
  return [l, (v) => void setLocale(v)];
}

/** 取字串；{name} 會被 params 取代。缺字時退回繁體中文。 */
export function t(key: StringKey, params?: Record<string, string | number>): string {
  const table = STRINGS[strKey(current)];
  let s = table[key] ?? STRINGS['zh-Hant'][key] ?? key;
  if (params) for (const [k, v] of Object.entries(params)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

/** 查字串但不退回鍵名：沒有這個鍵時回傳 null（用於「有翻譯才用、沒有就沿用資料原文」的情況） */
export function tryT(key: string, params?: Record<string, string | number>): string | null {
  const table = STRINGS[strKey(current)] as Record<string, string>;
  const base = STRINGS['zh-Hant'] as Record<string, string>;
  if (!(key in base)) return null;
  let s = table[key] ?? base[key];
  if (params) for (const [k, v] of Object.entries(params)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

/** 目前是否為中文介面（繁體／注音／簡體）：來自服務層的中文訊息只有繁體中文，非繁中時需改用對照字串 */
export function isTraditionalChinese(l: UiLocale = current): boolean {
  return l === 'zh-Hant' || l === 'zh-Hant-bpmf';
}
