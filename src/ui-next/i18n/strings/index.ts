import { en } from './en';
import { ja } from './ja';
import { zhHans } from './zh-Hans';
import { zhHant, type StringKey } from './zh-Hant';

export type { StringKey };
export const STRINGS = {
  'zh-Hant': zhHant as Record<StringKey, string>,
  'zh-Hans': zhHans,
  en,
  ja,
} as const;
