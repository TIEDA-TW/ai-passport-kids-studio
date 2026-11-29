// 設計 token（與 src/index.css 的 @theme 同步；TS 端供動態樣式使用）
export const nx = {
  ink: '#2B2466',
  page: '#F2EEFF',
  panel: '#EAE4FF',
  tint: '#F7F4FF',
  edge: '#DDD3FF',
  lilac: '#5F5999',
  muted: '#4F4A88',
  purple: '#6D4AFF',
  purpleDeep: '#5A38E6',
  pinkEnd: '#D6338F',
  gold: '#F2A100',
  rose: '#E0386B',
  green: '#0B7F52',
  blue: '#2A6FE0',
  ember: '#E0620F',
  white: '#FFFFFF',
} as const;

export type NxTone = 'purple' | 'grad' | 'yellow' | 'coral' | 'mint' | 'sky' | 'orange' | 'white' | 'panel' | 'ink';

// 色調 -> Tailwind 類別（底色 + 文字色；對比皆 >= 4.5:1）
export const toneClass: Record<NxTone, string> = {
  purple: 'bg-nx-purple text-white border-transparent',
  grad: 'nx-grad text-white border-transparent',
  yellow: 'bg-nx-yellow text-nx-ink border-nx-edge',
  coral: 'bg-nx-coral text-nx-ink border-nx-edge',
  mint: 'bg-nx-mint text-nx-ink border-nx-edge',
  sky: 'bg-nx-sky text-nx-ink border-nx-edge',
  orange: 'bg-nx-orange text-nx-ink border-nx-edge',
  white: 'bg-white text-nx-ink border-nx-edge',
  panel: 'bg-nx-panel text-nx-ink border-nx-edge',
  ink: 'bg-nx-ink text-white border-transparent',
};

/** 圖示色相：soft = 淡底塊、fg = 圖示顏色 */
export type NxHue = 'purple' | 'gold' | 'rose' | 'green' | 'blue' | 'ember';
export const hueClass: Record<NxHue, { soft: string; fg: string }> = {
  purple: { soft: 'bg-nx-violet', fg: 'text-nx-purple' },
  gold: { soft: 'bg-nx-yellow', fg: 'text-nx-gold' },
  rose: { soft: 'bg-nx-coral', fg: 'text-nx-rose' },
  green: { soft: 'bg-nx-mint', fg: 'text-nx-green' },
  blue: { soft: 'bg-nx-sky', fg: 'text-nx-blue' },
  ember: { soft: 'bg-nx-orange', fg: 'text-nx-ember' },
};

// 淺色模式不再需要切換焦點色（保留給舊呼叫端）
export const lightTones: ReadonlySet<NxTone> = new Set<NxTone>([]);

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export function haptic(ms = 10): void {
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(ms);
  } catch {
    // 不支援即忽略
  }
}
