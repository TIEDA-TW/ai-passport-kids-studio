// 向下相容的注音開關介面（已併入 i18n/locale.ts）
import { getLocale, initLocale, setLocale, useLocale } from './i18n/locale';

export const ZHUYIN_SETTING_KEY = 'ui.zhuyin';
export const initZhuyin = initLocale;
export const setZhuyin = (on: boolean) => setLocale(on ? 'zh-Hant-bpmf' : 'zh-Hant');
export function useZhuyin(): [boolean, (on: boolean) => void] {
  const [l] = useLocale();
  return [l === 'zh-Hant-bpmf', (v) => void setZhuyin(v)];
}
export const isZhuyin = () => getLocale() === 'zh-Hant-bpmf';
