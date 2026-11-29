import { t } from './i18n/locale';
import type { StringKey } from './i18n/strings';
import type { LevelInfo } from './types';

const TITLES: StringKey[] = ['level.title1', 'level.title2', 'level.title3', 'level.title4', 'level.title5'];
const PER_LEVEL = 5;

// 依作品數計算等級（每 5 個作品升一級）；純前端推導，不需要額外儲存。title 存的是字串表鍵，顯示時再翻譯
export function computeLevel(projectCount: number): LevelInfo {
  const n = Math.max(0, Math.floor(projectCount));
  const level = 1 + Math.floor(n / PER_LEVEL);
  return {
    level,
    title: TITLES[Math.min(level - 1, TITLES.length - 1)],
    current: n % PER_LEVEL,
    goal: PER_LEVEL,
  };
}

export function levelHint(info: LevelInfo): string {
  return t('level.hint', { n: info.goal - info.current });
}
