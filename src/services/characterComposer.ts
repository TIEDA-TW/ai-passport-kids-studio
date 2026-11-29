// 參數化角色組合器（決定性、零相依、純字串運算）
// LLM 只需要輸出一份小小的「角色配方」JSON，這裡用手工調校過的零件組出風格一致的 32×32 SVG。
// 造型語法（詳見 docs/asset-style-guide.md）：
//   大頭比例、2px 深色同色系描邊、圓潤外型、眼睛高光、粉色腮紅、腳底落在 y≈29（陰影由 d.shadow 負責）。
// 所有函式皆為純函式：同一份配方永遠產生同一張圖，方便測試與快取。

export const BODY_TYPES = [
  'chibi', 'round', 'quad', 'fish', 'tentacle', 'serpent', 'dino', 'human',
  'crab', 'snail', 'butterfly', 'spider', 'slime', 'ghost', 'star',
] as const;
export type BodyType = (typeof BODY_TYPES)[number];

export const EAR_TYPES = ['none', 'round', 'tiny', 'big', 'pointy', 'tall', 'long', 'floppy', 'side', 'eyebumps'] as const;
export const HORN_TYPES = ['none', 'small', 'devil', 'antlers', 'unicorn', 'ossicones', 'antenna', 'crest', 'comb', 'nose'] as const;
export const TAIL_TYPES = ['none', 'curl', 'fluffy', 'pom', 'thin', 'tuft', 'ring', 'fan', 'thick', 'curly'] as const;
export const WING_TYPES = ['none', 'bird', 'bat', 'fairy', 'bug', 'flipper'] as const;
export const BACK_TYPES = ['none', 'shell', 'spikes', 'wool', 'hump'] as const;
export const PATTERN_TYPES = ['none', 'stripes', 'spots', 'patches', 'mask', 'bandit', 'cheeks', 'face', 'bands'] as const;
export const SNOUT_TYPES = ['none', 'cat', 'dog', 'bear', 'pig', 'muzzle', 'beak', 'bill', 'monkey', 'trunk', 'bucktooth'] as const;
export const EYE_TYPES = ['dot', 'sparkle', 'happy', 'sleepy', 'angry', 'big', 'wink', 'cyclops'] as const;
export const MOUTH_TYPES = ['smile', 'open', 'teeth', 'fangs', 'frown', 'none'] as const;
export const BUILD_TYPES = ['slim', 'normal', 'chubby'] as const;
export const EXTRA_TYPES = ['mane', 'whiskers', 'tusks', 'long_neck', 'spout', 'dorsal', 'stinger', 'beard'] as const;
export const ACCESSORY_TYPES = [
  'none', 'crown', 'bow', 'glasses', 'flower', 'cap', 'halo', 'headband', 'tophat', 'party', 'wizard', 'helmet', 'scarf',
  'sparkle', 'fire_aura', 'ice_aura', 'star_badge', 'heart_tag',
] as const;
export const HAIR_TYPES = ['short', 'bob', 'long', 'spiky', 'bun', 'ponytail', 'bald'] as const;
export const HAT_TYPES = [
  'none', 'knight', 'wizard', 'crown', 'cap', 'chef', 'pirate', 'ninja', 'hardhat', 'police', 'nurse', 'astronaut',
  'fire', 'cowboy', 'grad', 'robot', 'tiara', 'explorer', 'hood',
] as const;
export const OUTFIT_TYPES = ['plain', 'belt', 'apron', 'armor', 'cape', 'coat', 'robe', 'suit', 'dress', 'stripe', 'overalls'] as const;
export const ITEM_TYPES = ['none', 'sword', 'wand', 'shield', 'bow', 'wrench', 'flag', 'pan', 'ball', 'book', 'hose', 'flask'] as const;

export interface CharacterRecipe {
  /** 以某個內建物種當起點（例如 "ani_lion" 或 "獅子"），其餘欄位只需寫出差異 */
  base?: string;
  body?: BodyType;
  build?: (typeof BUILD_TYPES)[number];
  color?: string;
  color2?: string;
  accent?: string;
  ears?: (typeof EAR_TYPES)[number];
  horns?: (typeof HORN_TYPES)[number];
  tail?: (typeof TAIL_TYPES)[number];
  wings?: (typeof WING_TYPES)[number];
  back?: (typeof BACK_TYPES)[number];
  pattern?: (typeof PATTERN_TYPES)[number];
  snout?: (typeof SNOUT_TYPES)[number];
  eyes?: (typeof EYE_TYPES)[number];
  mouth?: (typeof MOUTH_TYPES)[number];
  blush?: boolean;
  extras?: Array<(typeof EXTRA_TYPES)[number]>;
  accessory?: (typeof ACCESSORY_TYPES)[number];
  // 以下僅 body = "human" 使用
  skin?: string;
  hair?: string;
  hairStyle?: (typeof HAIR_TYPES)[number];
  hat?: (typeof HAT_TYPES)[number];
  outfit?: (typeof OUTFIT_TYPES)[number];
  item?: (typeof ITEM_TYPES)[number];
}

export interface ComposeOptions {
  /** 輸出尺寸：32（預設）或 48（主角大圖，細節更清楚） */
  size?: 32 | 48;
  /** 動畫格：0 = 站立，1 = 走路／拍翅第二格 */
  frame?: 0 | 1;
  /** 寫入 data-src 的來源標記（供「用了哪些素材」報告使用） */
  srcTag?: string;
}

// ---------- 顏色工具 ----------

export const NAMED_COLORS: Record<string, string> = {
  white: '#f8fafc', cream: '#fef3c7', beige: '#ecd9b0', yellow: '#fde047', gold: '#fbbf24', orange: '#fb923c',
  red: '#ef4444', rose: '#fb7185', pink: '#f9a8d4', purple: '#a78bfa', violet: '#8b5cf6', blue: '#60a5fa',
  navy: '#3b5fc0', sky: '#7dd3fc', teal: '#2dd4bf', mint: '#6ee7b7', green: '#4ade80', lime: '#a3e635',
  forest: '#22a05a', brown: '#b0703a', choco: '#8a4b22', tan: '#d9a066', gray: '#9aa7b8', silver: '#cbd5e1',
  black: '#3a4354', dark: '#2a3344', skin: '#fcd9b6',
  白: '#f8fafc', 米: '#fef3c7', 黃: '#fde047', 金: '#fbbf24', 橘: '#fb923c', 橙: '#fb923c', 紅: '#ef4444',
  粉: '#f9a8d4', 紫: '#a78bfa', 藍: '#60a5fa', 青: '#2dd4bf', 綠: '#4ade80', 棕: '#b0703a', 咖啡: '#8a4b22',
  灰: '#9aa7b8', 銀: '#cbd5e1', 黑: '#3a4354',
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function resolveColor(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const t = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(t)) return t;
  if (/^#[0-9a-f]{3}$/.test(t)) return `#${t[1]}${t[1]}${t[2]}${t[2]}${t[3]}${t[3]}`;
  if (NAMED_COLORS[t]) return NAMED_COLORS[t];
  // 容錯：「淺藍色」「dark green」這類說法取最後一個認得的色名
  for (const [name, hex] of Object.entries(NAMED_COLORS)) {
    if (t.includes(name)) return hex;
  }
  return fallback;
}

function hexToRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const h = (x: number) => clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

export function mixColor(a: string, b: string, t: number): string {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  return rgbToHex(ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t);
}

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

/** 內建點陣素材（參考圖）的標準外框色 */
export const OUTLINE_BROWN = '#3b1d0a';

/** 由主色推導「同色系深色描邊」：保留色相、壓低明度；黃色系往暖棕偏，避免變成橄欖綠 */
export function deriveStroke(main: string): string {
  const [r, g, b] = hexToRgb(main).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0.0001) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  } else {
    h = 220; // 無彩色一律用帶藍的深石板色
  }
  const l0 = (max + min) / 2;
  let s = d < 0.0001 ? 0.22 : d / (1 - Math.abs(2 * l0 - 1));
  if (h > 32 && h < 75) h = 24 + (h - 32) * 0.2;
  s = clamp(s * 0.85, 0.22, 0.62);
  const l = 0.17;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let rgb: [number, number, number] = [0, 0, 0];
  if (h < 60) rgb = [c, x, 0];
  else if (h < 120) rgb = [x, c, 0];
  else if (h < 180) rgb = [0, c, x];
  else if (h < 240) rgb = [0, x, c];
  else if (h < 300) rgb = [x, 0, c];
  else rgb = [c, 0, x];
  // 參考圖的外框幾乎都是同一個深褐色（#3b1d0a 一帶），只帶一點主色的色相；這裡以 78% 深褐 + 22% 同色相深色混合
  return mixColor(rgbToHex((rgb[0] + m) * 255, (rgb[1] + m) * 255, (rgb[2] + m) * 255), OUTLINE_BROWN, 0.78);
}

interface Pal {
  main: string;
  sub: string;
  accent: string;
  k: string; // 描邊
  shade: string; // 主色暗部（遠側的腳、花紋）
  eye: string;
  blush: string;
}

function buildPal(r: CharacterRecipe): Pal {
  const main = resolveColor(r.color, '#fb923c');
  const sub = resolveColor(r.color2, mixColor(main, '#fffbeb', 0.78));
  const accent = resolveColor(r.accent, '#fb7185');
  const k = deriveStroke(main);
  return {
    main,
    sub,
    accent,
    k,
    shade: mixColor(main, k, 0.32),
    eye: '#2a1408',
    blush: luminance(main) < 0.35 ? '#fda4af' : '#fb8fa0',
  };
}

// ---------- SVG 小工具 ----------

const n = (v: number): string => String(Math.round(v * 100) / 100);
// 預設外框 1.7 單位：組合器一律輸出 48px，換算約 2.5px，與參考圖轉出的內建素材外框粗細相近
const st = (k: string, w = 1.7): string => ` stroke="${k}" stroke-width="${n(w)}"`;
const E = (cx: number, cy: number, rx: number, ry: number, fill: string, s = '', extra = ''): string =>
  `<ellipse cx="${n(cx)}" cy="${n(cy)}" rx="${n(rx)}" ry="${n(ry)}" fill="${fill}"${s}${extra}/>`;
const C = (cx: number, cy: number, r: number, fill: string, s = '', extra = ''): string =>
  `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="${fill}"${s}${extra}/>`;
const PA = (d: string, fill: string, s = '', extra = ''): string => `<path d="${d}" fill="${fill}"${s}${extra}/>`;
const LN = (d: string, color: string, w: number): string =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${n(w)}"/>`;
/** 有描邊的粗線（尾巴、觸手、長頸、四肢）：先畫深色粗線再疊主色細線 */
const OL = (d: string, color: string, w: number, k: string, o = 1.7): string => LN(d, k, w + o) + LN(d, color, w);
const G = (transform: string, inner: string): string => (inner ? `<g transform="${transform}">${inner}</g>` : '');
const rot = (deg: number, cx: number, cy: number): string => ` transform="rotate(${n(deg)} ${n(cx)} ${n(cy)})"`;
const both = (fn: (sx: 1 | -1) => string): string => fn(-1) + fn(1);

interface Ctx {
  r: CharacterRecipe;
  p: Pal;
  f: 0 | 1;
  has: (x: (typeof EXTRA_TYPES)[number]) => boolean;
}

// ---------- 頭部（所有有臉的體型共用；座標以頭中心為原點，寬 9.5、高 8.5） ----------

const HEAD_TOP: Record<string, number> = {
  round: 10.8, tiny: 10.2, big: 10.6, pointy: 12.2, tall: 13.6, long: 15.6, floppy: 9.6, side: 9.6, eyebumps: 11.8,
  small: 11.8, devil: 12.6, antlers: 14.6, unicorn: 15.2, ossicones: 12.8, antenna: 13.8, crest: 12.6, comb: 12,
  mane: 12.4, crown: 12.8, bow: 11.4, flower: 11.2, cap: 10.8, halo: 13, headband: 9.6, tophat: 15, party: 15.2,
  wizard: 16.2, helmet: 10.6,
};

/** 頭頂需要預留的高度（頭部座標單位） */
function headTop(c: Ctx): number {
  const keys = [c.r.ears, c.r.horns, c.r.accessory, c.has('mane') ? 'mane' : ''];
  let top = 9.6;
  for (const key of keys) {
    if (key && HEAD_TOP[key]) top = Math.max(top, HEAD_TOP[key]);
  }
  return top;
}

function drawEars(c: Ctx, w: number, front: boolean): string {
  const { p } = c;
  const s = st(p.k, w);
  const s2 = st(p.k, w * 0.8);
  const inner = c.r.accent ? p.accent : mixColor(p.blush, p.sub, 0.35);
  const wig = c.f ? 1 : 0;
  switch (c.r.ears) {
    case 'round':
      return front ? '' : both((x) => C(x * 7.2, -6.2, 3.4, p.main, s) + C(x * 7.2, -6, 1.6, inner));
    case 'tiny':
      return front ? '' : both((x) => C(x * 6.8, -6.7, 2.4, p.main, s) + C(x * 6.8, -6.5, 1, inner));
    case 'big':
      return front ? '' : both((x) => C(x * 9, -4.6, 4.9, p.main, s) + C(x * 9, -4.4, 2.8, inner));
    case 'pointy':
      return front
        ? ''
        : both(
            (x) =>
              PA(`M${n(x * 9.1)} -1.5L${n(x * 8.9)} ${n(-11.2 + wig * 0.5)}L${n(x * 2.2)} -7.4z`, p.main, s) +
              PA(`M${n(x * 7.9)} -4.6L${n(x * 7.8)} -8.9L${n(x * 4.6)} -7.2z`, inner)
          );
    case 'tall':
      return front
        ? ''
        : both(
            (x) =>
              PA(`M${n(x * 9)} -2L${n(x * 9.6)} ${n(-12.6 + wig * 0.5)}L${n(x * 2)} -7.6z`, p.main, s) +
              PA(`M${n(x * 8.1)} -5L${n(x * 8.6)} -10.2L${n(x * 4.6)} -7.5z`, c.r.accent ? p.accent : p.shade)
          );
    case 'long':
      return front
        ? ''
        : both(
            (x) =>
              E(x * 4.2, -10.2, 2.5, 5.2, p.main, s, rot(x * (10 + wig * 6), x * 4.2, -6)) +
              E(x * 4.2, -10, 1.05, 3.4, inner, '', rot(x * (10 + wig * 6), x * 4.2, -6))
          );
    case 'floppy':
      return front
        ? both((x) => E(x * 9.2, -0.6, 2.9, 5.2, c.r.accent ? p.accent : p.shade, s2, rot(x * -14, x * 9.2, -5)))
        : '';
    case 'side':
      return front
        ? ''
        : both(
            (x) =>
              E(x * 10.6, -3.6, 3.6, 2.1, p.main, s2, rot(x * -22, x * 10.6, -3.6)) +
              E(x * 10.6, -3.5, 1.9, 0.9, inner, '', rot(x * -22, x * 10.6, -3.6))
          );
    case 'eyebumps':
      return front ? '' : both((x) => C(x * 5, -6.6, 4, p.main, s));
    default:
      return '';
  }
}

function drawHorns(c: Ctx, w: number): string {
  const { p } = c;
  const bone = '#fff7d6';
  const s = st(p.k, w * 0.75);
  switch (c.r.horns) {
    case 'small':
      return both((x) => PA(`M${n(x * 3)} -7.6L${n(x * 4.4)} -11.2L${n(x * 6.2)} -6.8z`, bone, s));
    case 'devil':
      return both((x) =>
        PA(`M${n(x * 3.4)} -7.4Q${n(x * 3.6)} -11 ${n(x * 7.6)} -12Q${n(x * 6.4)} -9.4 ${n(x * 7.2)} -6z`, c.r.accent ? p.accent : '#ef4444', s)
      );
    case 'antlers':
      return both((x) =>
        OL(`M${n(x * 3.4)} -7.6L${n(x * 5)} -12.4M${n(x * 4.3)} -10.2L${n(x * 7.6)} -11.6M${n(x * 4.7)} -11.4L${n(x * 2.6)} -13.6`, '#c08a4f', 1.3, p.k, 1.5)
      );
    case 'unicorn':
      return (
        PA('M-1.9 -7.6L0 -14.4L1.9 -7.6z', '#fde047', s) +
        LN('M-1 -9.6L1.2 -10.4M-.6 -11.6L.8 -12.2', '#f59e0b', 0.8)
      );
    case 'ossicones':
      return both((x) => OL(`M${n(x * 2.8)} -7.8L${n(x * 3.4)} -10.6`, p.main, 1.4, p.k, 1.5) + C(x * 3.5, -11, 1.5, p.shade, st(p.k, w * 0.6)));
    case 'antenna':
      return both(
        (x) =>
          LN(`M${n(x * 2.6)} -7.8Q${n(x * 3)} -11 ${n(x * 5.2)} -12`, p.k, 1.3) + C(x * 5.4, -12.1, 1.5, c.r.accent ? p.accent : '#fde047', st(p.k, w * 0.6))
      );
    case 'crest':
      return (
        PA('M0 -7.6Q-4.6 -9.2 -3.4 -12.4Q-1 -11.6 0 -9.6Q.6 -12.6 3.2 -13Q4.6 -10 0 -7.6z', c.r.accent ? p.accent : p.shade, s)
      );
    case 'nose':
      return PA('M-1.9 4.2L0 -2.2L1.9 4.2z', bone, s);
    case 'comb':
      return PA('M-3.4 -7.4Q-4.8 -11 -2 -10.6Q-1.6 -13 .4 -11.4Q2.4 -13 3 -10.4Q5.2 -10.4 3.6 -7.4z', '#ef4444', s);
    default:
      return '';
  }
}

function drawEyes(c: Ctx, w: number, onLight: boolean): string {
  const { p } = c;
  const bumps = c.r.ears === 'eyebumps';
  const ex = bumps ? 5 : 4.1;
  const ey = bumps ? -6.6 : 0.8;
  const style = bumps && c.r.eyes === 'dot' ? 'big' : c.r.eyes || 'dot';
  const dark = luminance(p.main) < 0.3 && !onLight;
  const eye = dark ? '#fef08a' : p.eye;
  const hi = dark ? '#ffffff' : '#ffffff';
  const one = (x: number, kind: string): string => {
    const cx = x * ex;
    switch (kind) {
      case 'sparkle':
        return C(cx, ey, 2.45, eye) + C(cx - 0.8, ey - 0.85, 0.95, hi) + C(cx + 0.85, ey + 0.9, 0.48, hi);
      case 'happy':
        return LN(`M${n(cx - 1.8)} ${n(ey + 0.7)}q1.8 -2.5 3.6 0`, eye, 1.35);
      case 'sleepy':
        return LN(`M${n(cx - 1.8)} ${n(ey)}q1.8 1.9 3.6 0`, eye, 1.35);
      case 'angry':
        return (
          C(cx, ey + 0.3, 1.6, eye) +
          C(cx - 0.5, ey - 0.2, 0.5, hi) +
          LN(`M${n(cx + x * 2.4)} ${n(ey - 3)}L${n(cx - x * 1.6)} ${n(ey - 1.6)}`, dark ? eye : p.k, 1.25)
        );
      case 'big':
        return C(cx, ey, 2.7, '#ffffff', st(p.k, w * 0.6)) + C(cx + 0.2, ey + 0.2, 1.5, p.eye) + C(cx - 0.4, ey - 0.4, 0.55, '#ffffff');
      default:
        return C(cx, ey, 1.8, eye) + C(cx - 0.6, ey - 0.65, 0.72, hi);
    }
  };
  if (style === 'wink') return one(-1, 'happy') + one(1, 'dot');
  if (style === 'cyclops') return C(0, ey - 0.6, 4.1, '#ffffff', st(p.k, w * 0.7)) + C(0.3, ey - 0.3, 2.2, p.eye) + C(-0.6, ey - 1.2, 0.8, '#ffffff');
  return one(-1, style) + one(1, style);
}

function drawMouth(c: Ctx, y: number): string {
  const { p } = c;
  switch (c.r.mouth || 'smile') {
    case 'open':
      return PA(`M-2 ${n(y - 0.4)}h4a2 2.1 0 0 1 -4 0z`, '#7f1d1d', st(p.k, 0.8)) + E(0, y + 1.1, 1, 0.55, '#fb7185');
    case 'teeth':
      return PA(`M-3.8 ${n(y - 0.6)}h7.6l-1 2.3h-5.6z`, '#ffffff', st(p.k, 0.9)) + LN(`M-1.3 ${n(y - 0.6)}v2.2M1.3 ${n(y - 0.6)}v2.2`, p.k, 0.6);
    case 'fangs':
      return (
        LN(`M-2.6 ${n(y - 0.3)}q2.6 1.7 5.2 0`, p.k, 1) +
        PA(`M-1.9 ${n(y + 0.2)}l.7 1.7.7-1.3z`, '#ffffff', st(p.k, 0.5)) +
        PA(`M1.9 ${n(y + 0.2)}l-.7 1.7-.7-1.3z`, '#ffffff', st(p.k, 0.5))
      );
    case 'frown':
      return LN(`M-1.6 ${n(y + 0.7)}q1.6 -1.4 3.2 0`, p.k, 1);
    case 'none':
      return '';
    default:
      // 參考圖風格：張開的小笑口（深色口腔 + 粉紅舌頭）
      return PA(`M-1.5 ${n(y - 0.5)}h3q0 2.5 -1.5 2.5t-1.5 -2.5z`, '#7a2e22', st(p.k, 0.7)) + E(0, y + 1.2, 0.8, 0.5, '#fb8fa0');
  }
}

function drawSnout(c: Ctx, w: number): string {
  const { p } = c;
  const nose = '#2b1b17';
  const pink = '#fb7185';
  const explicitMouth = c.r.mouth && c.r.mouth !== 'smile';
  switch (c.r.snout || 'none') {
    case 'cat':
      return PA('M-1.2 2.5h2.4l-1.2 1.4z', pink) + (explicitMouth ? drawMouth(c, 5) : LN('M-2 4.5q1 1.1 2 0q1 1.1 2 0', p.k, 0.9));
    case 'dog':
      return (
        E(0, 4.4, 3.8, 2.9, p.sub) + E(0, 3, 1.55, 1.1, nose) + (explicitMouth ? drawMouth(c, 5.6) : LN('M0 4.1v1.2M-1.6 5.5q1.6 1.2 3.2 0', p.k, 0.9))
      );
    case 'bear':
      return E(0, 4.3, 3.2, 2.5, p.sub) + E(0, 3.3, 1.35, 0.95, nose) + (explicitMouth ? drawMouth(c, 5.4) : LN('M0 4.2v.9M-1.2 5.3q1.2 .9 2.4 0', p.k, 0.9));
    case 'pig':
      return E(0, 4, 3.3, 2.4, c.r.accent ? p.accent : mixColor(p.main, '#f43f5e', 0.3), st(p.k, w * 0.65)) + both((x) => E(x * 1.15, 4, 0.55, 0.85, p.k));
    case 'muzzle':
      return (
        E(0, 5, 5.2, 3.1, p.sub, st(p.k, w * 0.65)) +
        both((x) => E(x * 1.9, 4.6, 0.6, 0.85, p.k)) +
        (explicitMouth ? drawMouth(c, 6.4) : LN('M-1.4 6.4q1.4 .9 2.8 0', p.k, 0.8))
      );
    case 'beak':
      return PA('M-2 2.6h4l-2 3.1z', '#fb923c', st(p.k, w * 0.55));
    case 'bill':
      return E(0, 4.5, 3.9, 2, '#fb923c', st(p.k, w * 0.6)) + LN('M-2.6 4.7q2.6 .8 5.2 0', p.k, 0.7);
    case 'monkey':
      return (
        both((x) => E(x * 3.2, 0.6, 4.4, 4.2, p.sub)) +
        E(0, 4.2, 5.4, 3.5, p.sub) +
        both((x) => C(x * 0.8, 3.3, 0.45, p.k)) +
        (explicitMouth ? drawMouth(c, 5.4) : LN('M-2 5q2 1.5 4 0', p.k, 0.9))
      );
    case 'trunk':
      return (
        (c.has('tusks') ? both((x) => PA(`M${n(x * 2.2)} 4.6q${n(x * 0.4)} 3 ${n(x * 2.6)} 3.6q${n(x * -0.6)} -1.8 ${n(x * -0.9)} -3.8z`, '#fffbeb', st(p.k, w * 0.5))) : '') +
        OL('M0 2.4C0.2 7.4 -0.6 9.8 -3.4 10.6', p.main, 3.1, p.k, w * 0.95) +
        LN('M-1.3 5.2h2.4M-1.4 7.4h2.2', p.shade, 0.7)
      );
    case 'bucktooth':
      return (
        PA('M-1.2 2.5h2.4l-1.2 1.4z', pink) +
        LN('M-1.8 4.3q.9 .9 1.8 0q.9 .9 1.8 0', p.k, 0.9) +
        PA('M-.95 4.9h1.9v1.6h-1.9z', '#ffffff', st(p.k, 0.6))
      );
    default:
      return drawMouth(c, 4.2);
  }
}

function drawHeadPattern(c: Ctx): string {
  const { p } = c;
  const pc = c.r.accent ? p.accent : p.shade;
  switch (c.r.pattern) {
    case 'stripes':
      return (
        PA('M-1.2 -8.2L0 -4.6L1.2 -8.2z', pc) +
        both((x) => PA(`M${n(x * 4)} -7.6L${n(x * 3.4)} -4.4L${n(x * 5.6)} -6.9z`, pc) + PA(`M${n(x * 9.3)} 0.2L${n(x * 6.4)} 1L${n(x * 9.1)} 2.4z`, pc))
      );
    case 'spots':
      return C(-5.4, -4.6, 1.3, pc) + C(5.8, -4, 1.1, pc) + C(0.6, -6.4, 1, pc) + C(-7.2, -0.6, 0.9, pc) + C(7.6, 0.6, 0.8, pc);
    case 'patches':
      return E(-5.4, -4.2, 3.3, 2.7, pc, '', rot(-20, -5.4, -4.2)) + E(6.3, -1.2, 2.3, 3, pc);
    case 'mask':
      return both((x) => E(x * 3.9, 1, 3, 3.4, pc, '', rot(x * 16, x * 3.9, 1)));
    case 'bandit':
      return PA('M-8.9 -1Q0 -2.8 8.9 -1L8.6 3Q0 1 -8.6 3z', pc);
    case 'cheeks':
      return PA('M-9.3 1.2Q-4.5 3.2 0 -0.6Q4.5 3.2 9.3 1.2Q8.4 8.3 0 8.5Q-8.4 8.3 -9.3 1.2z', p.sub);
    case 'face':
      return both((x) => E(x * 3.3, 1, 4.6, 4.8, p.sub)) + E(0, 4.4, 5.6, 3.6, p.sub);
    default:
      return '';
  }
}

function drawAccessory(c: Ctx, w: number): string {
  const { p } = c;
  const s = st(p.k, w * 0.7);
  switch (c.r.accessory) {
    case 'crown':
      return PA('M-4.6 -7.6L-5.4 -12.2L-2.6 -9.9L0 -12.9L2.6 -9.9L5.4 -12.2L4.6 -7.6z', '#facc15', s) + C(0, -9, 0.9, '#f43f5e');
    case 'bow':
      return PA('M4.6 -8.4L1.2 -10.9L1.6 -5.8zM4.6 -8.4L8 -10.9L7.6 -5.8z', '#f472b6', s) + C(4.6, -8.4, 1.2, '#fde047', st(p.k, w * 0.5));
    case 'glasses':
      return both((x) => C(x * 3.8, 0.8, 2.9, '#e0f2fe', st(p.k, 1), ' fill-opacity=".45"')) + LN('M-.9 .8h1.8', p.k, 1);
    case 'flower':
      return (
        [0, 72, 144, 216, 288].map((a) => C(5.8 + 2 * Math.cos((a * Math.PI) / 180), -7.6 + 2 * Math.sin((a * Math.PI) / 180), 1.5, '#f9a8d4', st(p.k, 0.6))).join('') +
        C(5.8, -7.6, 1.2, '#fde047')
      );
    case 'cap':
      return PA('M-7.6 -4.6Q-7.4 -10.2 0 -10.2Q7.4 -10.2 7.6 -4.6z', '#ef4444', s) + PA('M2 -5.2h8.4q.9 0 .6 1l-.2.5H2z', '#b91c1c', s);
    case 'halo':
      return E(0, -11.2, 5, 1.5, 'none', st('#b45309', 2.4)) + E(0, -11.2, 5, 1.5, 'none', st('#fde047', 1.2));
    case 'headband':
      return PA('M-9 -4.4Q0 -7.2 9 -4.4L9.2 -2.2Q0 -5 -9.2 -2.2z', '#ef4444', st(p.k, w * 0.5)) + PA('M8.6 -3.6l3.6 -1.6-.6 2.2 1.4 1.8z', '#ef4444', st(p.k, w * 0.5));
    case 'tophat':
      return PA('M-4.4 -7.4V-13.6H4.4V-7.4z', '#334155', s) + PA('M-7 -7.6h14v1.6h-14z', '#334155', s) + PA('M-4.4 -9.6h8.8v1.4h-8.8z', '#ef4444');
    case 'party':
      return PA('M-3.6 -7.4L0.4 -14.6L4 -7.2z', '#38bdf8', s) + C(0.4, -14.5, 1.2, '#fde047', st(p.k, 0.6)) + LN('M-2 -9.6l4.4 -.6M-1 -11.6l2.8 -.4', '#fde047', 0.9);
    case 'wizard':
      return (
        PA('M-6 -6.6L0.6 -15.6L6.4 -6.6z', '#7c3aed', s) +
        PA('M-9 -6.8Q0 -9.4 9 -6.8L8.6 -5Q0 -7.2 -8.6 -5z', '#6d28d9', s) +
        PA('M.4 -11.8l.6 1.2 1.3.2-1 .9.3 1.3-1.2-.7-1.2.7.3-1.3-1-.9 1.3-.2z', '#fde047')
      );
    case 'helmet':
      return PA('M-8.6 -3Q-8.6 -10.2 0 -10.2Q8.6 -10.2 8.6 -3L7 -4.4H-7z', '#cbd5e1', s) + PA('M-1 -10.4h2v5.6h-2z', '#ef4444', st(p.k, 0.6));
    default:
      return '';
  }
}

/** 不跟著頭走的絕對座標點綴（沿用舊版配件層） */
const ABS_OVERLAYS: Record<string, string> = {
  sparkle: '<path d="M26 4l1.1 2.7 2.7 1.1-2.7 1.1L26 11.6l-1.1-2.7-2.7-1.1 2.7-1.1z" fill="#fde047" stroke="#b45309" stroke-width=".7"/>',
  fire_aura: '<path d="M5 28c-2.2-2.4-1-4.6.4-5.8.2 1.4 1 1.8 1.6.6.8 1.6 1.4 3.6-.4 5.2z" fill="#fb923c" stroke="#b91c1c" stroke-width=".7"/><path d="M26.4 27c-1.6-1.8-.8-3.4.3-4.3.2 1 .8 1.3 1.2.4.6 1.2 1 2.7-.3 3.9z" fill="#fb923c" stroke="#b91c1c" stroke-width=".7"/>',
  ice_aura: '<path d="M4 6h4M6 4v4M24 25h4M26 23v4" stroke="#67e8f9" stroke-width="1.6" stroke-linecap="round"/>',
  star_badge: '<circle cx="26" cy="25.5" r="3.4" fill="#facc15" stroke="#713f12" stroke-width="1.1"/><circle cx="26" cy="25.5" r="1.2" fill="#ffffff"/>',
  heart_tag: '<path d="M26 11.4c-2.6-1.8-3.6-3.2-3.6-4.6a1.9 1.9 0 0 1 3.6-.8 1.9 1.9 0 0 1 3.6.8c0 1.4-1 2.8-3.6 4.6z" fill="#fb7185" stroke="#881337" stroke-width=".8"/>',
};

interface HeadOpts {
  x: number;
  y: number;
  s: number;
  /** 畫在頭形之後、五官之前（圓滾體型的肚皮） */
  inner?: string;
}

function drawHead(c: Ctx, o: HeadOpts): string {
  const { p } = c;
  const w = 1.7 / o.s;
  const onLight = c.r.pattern === 'face' || c.r.snout === 'monkey';
  let out = '';
  if (c.has('mane') && c.r.body === 'quad') {
    const mc = c.r.accent ? p.accent : p.shade;
    out += E(-7.6, -1.6, 4.4, 8, mc, st(p.k, w), rot(18, -7.6, -1.6));
  } else if (c.has('mane')) {
    const mc = c.r.accent ? p.accent : p.shade;
    let lobes = '';
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + (c.f ? 0.16 : 0);
      lobes += C(Math.cos(a) * 9.4, Math.sin(a) * 8.6 - 0.2, 3.5, mc, st(p.k, w));
    }
    out += lobes + E(0, -0.2, 9.6, 8.8, mc);
  }
  out += drawEars(c, w, false);
  out += E(0, 0, 9.5, 8.5, p.main, st(p.k, w));
  out += o.inner || '';
  out += drawHeadPattern(c);
  // 參考圖風格：頭頂左上一個小白高光
  out += E(-4.4, -5.4, 1.9, 0.95, '#ffffff', '', `${rot(-28, -4.4, -5.4)} opacity=".6"`);
  if (c.r.pattern === 'mask') {
    // 熊貓眼圈上要用白底眼睛才看得見
    out += both((x) => C(x * 3.8, 0.8, 1.5, '#ffffff') + C(x * 3.8, 0.9, 0.85, p.eye));
  } else {
    out += drawEyes(c, w, onLight);
  }
  if (c.r.blush !== false) out += both((x) => E(x * 6.6, 3.6, 1.9, 1.2, p.blush, '', ' opacity=".8"'));
  out += drawSnout(c, w);
  if (c.has('whiskers')) out += both((x) => LN(`M${n(x * 6.4)} 4.2l${n(x * 4.2)} -.9M${n(x * 6.4)} 5.6l${n(x * 4)} .7`, p.k, 0.7));
  if (c.has('beard')) out += PA('M-3.4 6.4Q0 12.6 3.4 6.4Q0 8 -3.4 6.4z', '#f8fafc', st(p.k, w * 0.6));
  if (c.has('mane') && c.r.body === 'quad') out += PA('M-5.6 -6.2Q-2 -10.6 3.6 -7.4Q.4 -6.6 -1 -4.2Q-2.6 -6.4 -5.6 -6.2z', c.r.accent ? p.accent : p.shade, st(p.k, w * 0.7));
  out += drawEars(c, w, true);
  out += drawHorns(c, w);
  out += drawAccessory(c, w);
  return G(`translate(${n(o.x)} ${n(o.y)})${o.s === 1 ? '' : ` scale(${n(o.s)})`}`, out);
}

// ---------- 尾巴與翅膀 ----------

function drawTail(c: Ctx, tx: number, ty: number, dir: 1 | -1 = 1): string {
  const { p } = c;
  const s = st(p.k, 1.8);
  const sway = c.f ? -1 : 0;
  let out = '';
  switch (c.r.tail) {
    case 'curl':
      out = OL(`M${n(tx - 1)} ${n(ty)}q5.4 0 5 -5.2q-.3 -2.6 -2.6 -2.2`, p.main, 2.3, p.k);
      break;
    case 'fluffy':
      out =
        PA(`M${n(tx - 2)} ${n(ty + 1.6)}q8.4 1 8.6 -6q0 -4.2 -3.6 -5.2q1.4 4.6 -4.6 7.4z`, p.main, s) +
        PA(`M${n(tx + 6.5)} ${n(ty - 5)}q-.2 -3.2 -3.3 -4.4q.9 2.6 -.2 4.3z`, p.sub);
      break;
    case 'ring':
      out =
        PA(`M${n(tx - 2)} ${n(ty + 1.6)}q8.4 1 8.6 -6q0 -4.2 -3.6 -5.2q1.4 4.6 -4.6 7.4z`, p.main, s) +
        LN(`M${n(tx + 2.4)} ${n(ty - 0.6)}l1.8 2M${n(tx + 4.2)} ${n(ty - 3.4)}l2.4 1M${n(tx + 3.8)} ${n(ty - 6.6)}l2.2 -.6`, c.r.accent ? p.accent : p.shade, 1.5);
      break;
    case 'pom':
      out = C(tx + 0.8, ty - 0.4, 2.5, p.sub, st(p.k, 1.6));
      break;
    case 'thin':
      out = OL(`M${n(tx - 1)} ${n(ty)}q6.4 .4 5.4 ${n(-6 + sway)}`, c.r.accent ? p.accent : p.main, 1.1, p.k, 1.6);
      break;
    case 'tuft':
      out =
        OL(`M${n(tx - 1)} ${n(ty)}q6 .4 5.4 ${n(-5.4 + sway)}`, p.main, 1.1, p.k, 1.6) +
        C(tx + 4.6, ty - 6 + sway, 1.9, c.r.accent ? p.accent : p.shade, st(p.k, 1.4));
      break;
    case 'fan':
      out = [-28, 0, 28]
        .map((a) => E(tx + 2.2, ty - 3.6, 1.9, 4.4, c.r.accent ? p.accent : p.shade, st(p.k, 1.4), rot(a + 38, tx - 0.5, ty)))
        .join('');
      break;
    case 'thick':
      out = PA(`M${n(tx - 3)} ${n(ty - 3.4)}q7.6 -.4 10.4 4.6q-6.4 2 -10.8 .2z`, p.main, s);
      break;
    case 'curly':
      out = OL(`M${n(tx - 0.5)} ${n(ty - 1)}q3.4 -.6 2.8 -3.2q-.6 -2 -2.2 -.8q-1 1.3 .8 1.9`, c.r.accent ? p.accent : p.main, 1, p.k, 1.5);
      break;
    default:
      return '';
  }
  return dir === 1 ? out : G(`translate(${n(tx * 2)} 0) scale(-1 1)`, out);
}

function drawWings(c: Ctx, wx: number, wy: number, spread = 5): string {
  const { p } = c;
  const flap = c.f ? -14 : 0;
  const s = st(p.k, 1.7);
  const side = (x: 1 | -1): string => {
    const bx = wx + x * spread;
    let shape = '';
    switch (c.r.wings) {
      case 'bird':
        shape = PA(
          `M${n(bx)} ${n(wy)}q${n(x * 7.6)} -5.6 ${n(x * 9.6)} 1.2q${n(x * -2.6)} 0 ${n(x * -3.2)} 1.8q${n(x * -2.8)} .2 ${n(x * -3.2)} 1.6q${n(x * -2)} -.6 ${n(x * -3.2)} -4.6z`,
          c.r.accent ? p.accent : p.sub,
          s
        );
        break;
      case 'bat':
        shape = PA(
          `M${n(bx)} ${n(wy + 1.5)}L${n(bx + x * 8.8)} ${n(wy - 5)}q${n(x * 1.4)} 4.4 ${n(x * -0.6)} 9l${n(x * -2.6)} -2.2l${n(x * -1.8)} 2.6l${n(x * -2.2)} -2.4z`,
          c.r.accent ? p.accent : p.shade,
          s
        );
        break;
      case 'fairy':
        shape =
          E(bx + x * 4.6, wy - 2.6, 5, 3.3, '#e0f2fe', st(p.k, 1.3), rot(x * -28, bx + x * 4.6, wy - 2.6)) +
          E(bx + x * 3.6, wy + 2.8, 3.3, 2.2, '#bae6fd', st(p.k, 1.3), rot(x * 22, bx + x * 3.6, wy + 2.8));
        break;
      case 'flipper':
        shape = E(bx + x * 1.2, wy + 2.6, 2.1, 4.6, p.main, s, rot(x * -24, bx, wy));
        break;
      case 'bug':
        shape = E(bx + x * 3.6, wy - 2.4, 5, 3, '#e0f2fe', st(p.k, 1.2), rot(x * -32, bx + x * 3.6, wy - 2.4) + ' fill-opacity=".9"');
        break;
      default:
        return '';
    }
    return flap ? G(`rotate(${n(x * flap)} ${n(bx)} ${n(wy)})`, shape) : shape;
  };
  return side(-1) + side(1);
}

// ---------- 各體型 ----------

const buildK = (c: Ctx): number => (c.r.build === 'slim' ? 0.88 : c.r.build === 'chubby' ? 1.1 : 1);

function bodyChibi(c: Ctx): string {
  const { p } = c;
  const top = headTop(c);
  const hs = top > 13 ? 0.9 : 1;
  const hy = Math.max(12.3, top * hs + 0.5);
  const bw = 7.2 * buildK(c);
  const by = Math.min(24.7, hy + 8.5 * hs + 2.5);
  const bh = Math.min(5.3, 29.9 - by);
  const s = st(p.k);
  const pc = c.r.accent ? p.accent : p.shade;
  let out = drawTail(c, 16 + bw - 0.6, by + 1.6);
  out += drawWings(c, 16, by - 2.2, bw - 1.2);
  if (c.r.back === 'spikes') out += [-1, 0, 1].map((i) => PA(`M${n(16 + bw - 1.5)} ${n(by - 2 + i * 2.6)}l3.4 .6-3 2z`, pc, st(p.k, 1.3))).join('');
  if (c.r.back === 'shell') out += E(16, by - 0.3, bw + 2.4, bh + 0.6, pc, s);
  out += E(16, by, bw, bh, p.main, s);
  if (c.r.pattern !== 'none' || c.r.color2) out += E(16, by + 1, bw * 0.6, bh * 0.66, p.sub);
  if (c.r.pattern === 'stripes') out += both((x) => PA(`M${n(16 + x * bw)} ${n(by - 1)}l${n(x * -2.6)} .8l${n(x * 2.5)} 1.2z`, pc));
  if (c.r.pattern === 'spots') out += C(16 - bw + 2, by - 0.6, 0.9, pc) + C(16 + bw - 1.8, by + 0.6, 0.9, pc);
  if (c.r.accessory === 'scarf') {
    out += PA(`M${n(16 - bw + 0.4)} ${n(by - bh + 1)}q${n(bw - 0.4)} 2.6 ${n(bw * 2 - 0.8)} 0l.4 2.2q${n(-bw)} 2.4 ${n(-bw * 2)} 0z`, '#ef4444', st(p.k, 1.2));
    out += PA(`M${n(16 + 2)} ${n(by - bh + 3.6)}l2.4 3.6l-2.6 .4z`, '#ef4444', st(p.k, 1.2));
  }
  // 腳掌（第二格左右腳交替抬起，做出原地踏步）
  // 參考圖的坐姿：後腳掌在身體兩側、兩隻前腳併在中間
  out += E(16 - bw * 0.82, by + bh - 0.9 - (c.f ? 1.1 : 0), 2.6, 1.8, p.main, st(p.k, 1.2));
  out += E(16 + bw * 0.82, by + bh - 0.9, 2.6, 1.8, p.main, st(p.k, 1.2));
  const pawCol = c.r.pattern !== 'none' || c.r.color2 ? p.sub : p.main;
  out += both((x) => E(16 + x * 2.2, by + bh - 0.7 - (c.f && x > 0 ? 0.9 : 0), 1.9, 1.5, pawCol, st(p.k, 1.1)));
  out += drawHead(c, { x: 16, y: hy + (c.f ? 0.7 : 0), s: hs });
  return out;
}

function bodyRound(c: Ctx): string {
  const { p } = c;
  const top = headTop(c);
  let hs = 1.12 * (c.r.build === 'slim' ? 0.94 : 1);
  if (top * hs > 15.2) hs = 1;
  const hy = Math.max(16.4, top * hs + 0.5);
  const bottom = hy + 8.5 * hs;
  const pc = c.r.accent ? p.accent : p.shade;
  const feetCol = c.r.snout === 'beak' || c.r.snout === 'bill' ? '#fb923c' : p.main;
  let out = '';
  if (c.r.back === 'spikes') {
    // 刺蝟：背後一圈尖刺
    let d = '';
    for (let i = 0; i <= 12; i++) {
      const a = Math.PI + (i / 12) * Math.PI;
      const rr = i % 2 === 0 ? 10.6 * hs : 13.2 * hs;
      d += `${i === 0 ? 'M' : 'L'}${n(16 + Math.cos(a) * rr * 1.06)} ${n(hy + 1 + Math.sin(a) * rr)}`;
    }
    out += PA(`${d}z`, pc, st(p.k, 1.8));
  }
  out += drawTail(c, 16 + 8.4 * hs, bottom - 2.4);
  out += drawWings(c, 16, hy + 1.5, 8.6 * hs);
  if (c.has('stinger')) out += PA(`M${n(16 + 8.6 * hs)} ${n(hy + 3)}l4 1.2-3.6 1.6z`, p.k);
  out += E(16 - 4, bottom + 0.3 - (c.f ? 1 : 0), 2.7, 1.6, feetCol, st(p.k, 1.6));
  out += E(16 + 4, bottom + 0.3, 2.7, 1.6, feetCol, st(p.k, 1.6));
  let inner = '';
  if (c.r.pattern === 'bands') {
    inner += LN('M-8.6 -3.4Q0 -5.6 8.6 -3.4', pc, 2.3) + LN('M-9 4.6Q0 6.8 9 4.6', pc, 2.3);
  } else if (c.r.pattern === 'face') {
    inner += E(0, 4.6, 6.6, 4, p.sub);
  } else if (c.r.pattern !== 'none') {
    inner += E(0, 3.6, 6.2, 4.7, p.sub);
  }  out += drawHead(c, { x: 16, y: hy + (c.f ? 0.6 : 0), s: hs, inner });
  return out;
}

function bodyQuad(c: Ctx): string {
  const { p } = c;
  const longNeck = c.has('long_neck');
  const bigHead = c.r.ears === 'big' || c.r.snout === 'trunk';
  const top = headTop(c);
  const hs = longNeck ? 0.64 : bigHead ? 0.8 : 0.76;
  const hx = longNeck ? 23.6 : bigHead ? 21.6 : 22.8;
  const hy = Math.max(longNeck ? 7.4 : bigHead ? 12.8 : 11.8, top * hs + 0.5);
  const k = buildK(c);
  const bx = 13.2;
  const by = longNeck ? 21.2 : 20;
  const brx = 9;
  const bry = (longNeck ? 5 : 6) * k;
  const s = st(p.k);
  const pc = c.r.accent ? p.accent : p.shade;
  const legTop = by + bry - 2.4;
  const leg = (x: number, far: boolean, lift: number): string =>
    `<rect x="${n(x - 1.7)}" y="${n(legTop)}" width="3.4" height="${n(29.4 - legTop - lift)}" rx="1.5" fill="${far ? p.shade : p.main}"${st(p.k, 1.7)}/>`;
  let out = '';
  out += drawTail(c, bx - brx + 1.4, by + 0.5, -1);
  out += leg(bx - 3.6, true, c.f ? 0 : 0.8) + leg(bx + 6.6, true, c.f ? 0.8 : 0);
  if (c.r.back === 'shell') {
    out += PA(`M${n(bx - brx - 0.6)} ${n(by + 1)}Q${n(bx - brx)} ${n(by - 11)} ${n(bx)} ${n(by - 11)}Q${n(bx + brx)} ${n(by - 11)} ${n(bx + brx + 0.6)} ${n(by + 1)}z`, pc, s);
    out += LN(`M${n(bx - 4)} ${n(by - 9.6)}l1.4 4.6l-3.6 3.4M${n(bx + 4)} ${n(by - 9.6)}l-1.4 4.6l3.6 3.4M${n(bx - 2.6)} ${n(by - 5)}h5.2`, mixColor(pc, p.k, 0.45), 1);
    out += E(bx + 0.6, by + 2.2, brx + 0.4, 3, p.main, s);
  } else if (c.r.back === 'wool') {
    let puffs = '';
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      puffs += C(bx + Math.cos(a) * (brx - 2.2), by - 0.6 + Math.sin(a) * (bry - 2), 3.5, p.sub, st(p.k, 1.8));
    }
    out += puffs + E(bx, by - 0.6, brx - 1.6, bry - 1.4, p.sub);
  } else {
    if (c.r.back === 'spikes')
      out += [-6, -2.6, 0.8, 4.2].map((dx) => PA(`M${n(bx + dx - 1.9)} ${n(by - bry + 1.6)}l1.9 -4l1.9 4z`, pc, st(p.k, 1.4))).join('');
    if (c.r.back === 'hump') out += E(bx - 1, by - bry + 0.4, 4.4, 5, p.main, s);
    out += E(bx, by, brx, bry, p.main, s);
    if (c.r.back === 'hump') out += E(bx - 1, by - bry + 2.2, 3.5, 3.6, p.main);
    if (c.r.color2 && c.r.pattern !== 'stripes' && c.r.pattern !== 'spots' && c.r.pattern !== 'patches') out += E(bx - 0.4, by + bry * 0.42, brx * 0.7, bry * 0.42, p.sub);
    if (c.r.pattern === 'stripes')
      out += [-5.6, -2.2, 1.2, 4.6].map((dx) => PA(`M${n(bx + dx - 1)} ${n(by - bry + 1.2)}l1 ${n(bry * 0.95)}l1 ${n(-bry * 0.95)}z`, pc)).join('');
    if (c.r.pattern === 'spots')
      out += C(bx - 5, by - 2, 1.5, pc) + C(bx - 0.6, by + 1.4, 1.3, pc) + C(bx + 3.4, by - 2.6, 1.2, pc) + C(bx - 3, by + 2.6, 1, pc) + C(bx + 5.4, by + 1.6, 1, pc);
    if (c.r.pattern === 'patches') out += E(bx - 4, by - 2, 3.3, 2.5, pc) + E(bx + 3.6, by + 1.4, 2.6, 2.1, pc);
    if (c.r.wings && c.r.wings !== 'none') {
      const wd = `M${n(bx + 1)} ${n(by - 0.6)}q-1.6 ${n(-8.6 - (c.f ? 1.6 : 0))} -9.6 -9.8q.8 3 3.2 4.2q-2.6 .2 -3.2 1.8q3.2 3 9.6 3.8z`;
      out += PA(wd, c.r.wings === 'bat' ? pc : c.r.accent ? p.accent : '#f8fafc', st(p.k, 1.7));
    }
  }
  out += leg(bx - 6, false, c.f ? 0.8 : 0) + leg(bx + 4.2, false, c.f ? 0 : 0.8);
  if (longNeck) {
    out += OL(`M${n(bx + 6.2)} ${n(by - 1.6)}L${n(hx - 0.8)} ${n(hy + 3)}`, p.main, 4.6, p.k, 3.4);
    if (c.r.pattern === 'spots') out += C(bx + 7.6, by - 5.4, 1, pc) + C(bx + 8.4, by - 9, 0.9, pc);
  }
  out += drawHead(c, { x: hx, y: hy + (c.f ? 0.5 : 0), s: hs });
  return out;
}

function bodyFish(c: Ctx): string {
  const { p } = c;
  const k = buildK(c);
  const whale = c.has('spout');
  const rx = c.r.build === 'slim' ? 11 : 10;
  const ry = (whale ? 8 : 7) * k;
  const cx = 16.6;
  const cy = whale ? 17.5 : 16.5;
  const s = st(p.k);
  const fin = c.r.accent ? p.accent : p.shade;
  const tw = c.f ? 1.6 : 0;
  let out = '';
  // 尾鰭
  out += PA(`M${n(cx - rx + 1.6)} ${n(cy)}L${n(1.6 + tw)} ${n(cy - 6)}Q${n(4.4)} ${n(cy)} ${n(1.6 + tw)} ${n(cy + 6)}z`, fin, s);
  if (c.has('dorsal')) out += PA(`M${n(cx - 3)} ${n(cy - ry + 0.8)}L${n(cx + 0.6)} ${n(cy - ry - 5.4)}L${n(cx + 4.4)} ${n(cy - ry + 0.8)}z`, p.main, s);
  else if (!whale) out += PA(`M${n(cx - 4.6)} ${n(cy - ry + 0.8)}Q${n(cx - 1)} ${n(cy - ry - 4.6)} ${n(cx + 3.6)} ${n(cy - ry + 0.8)}z`, fin, s);
  if (whale) {
    out += LN(`M${n(cx + 1)} ${n(cy - ry - 0.6)}v-2.4M${n(cx + 1)} ${n(cy - ry - 3)}q-3 -2.6 -4.4 .4M${n(cx + 1)} ${n(cy - ry - 3)}q3 -2.6 4.4 .4`, '#38bdf8', 1.5);
  }
  const beak = c.r.snout === 'beak' || c.r.snout === 'bill';
  if (beak) out += E(cx + rx - 0.4, cy + 1.6, 3.6, 2, p.main, s);
  if (c.r.horns === 'unicorn') out += PA(`M${n(cx + rx - 4.6)} ${n(cy - ry + 2.4)}L${n(cx + rx + 3.2)} ${n(cy - ry - 4.6)}L${n(cx + rx - 1.6)} ${n(cy - ry + 4.6)}z`, '#fde047', st(p.k, 1.4));
  out += E(cx, cy, rx, ry, p.main, s);
  if (beak) out += E(cx + rx - 0.8, cy + 1.6, 2.6, 1.1, p.main);
  if (c.r.color2 || c.r.pattern === 'cheeks' || whale) out += PA(`M${n(cx - rx + 1.6)} ${n(cy + 1.6)}Q${n(cx)} ${n(cy + 4.4)} ${n(cx + rx - 1.2)} ${n(cy + 1.6)}Q${n(cx + rx - 3)} ${n(cy + ry - 1)} ${n(cx)} ${n(cy + ry - 1)}Q${n(cx - rx + 3)} ${n(cy + ry - 1)} ${n(cx - rx + 1.6)} ${n(cy + 1.6)}z`, p.sub);
  if (c.r.pattern === 'bands')
    out += [-4.6, 1].map((dx) => PA(`M${n(cx + dx)} ${n(cy - ry + 1.3)}q2.6 ${n(ry - 1.3)} 0 ${n(ry * 2 - 2.6)}h2.6q2.6 ${n(-ry + 1.3)} 0 ${n(-ry * 2 + 2.6)}z`, '#ffffff', st(p.k, 1.1))).join('');
  if (c.r.pattern === 'stripes') out += [-5, -1.4].map((dx) => LN(`M${n(cx + dx)} ${n(cy - ry + 1.8)}q1.8 ${n(ry * 0.6)} 0 ${n(ry * 1.1)}`, fin, 1.6)).join('');
  if (c.r.pattern === 'spots') out += C(cx - 5.4, cy - 2.4, 1.2, fin) + C(cx - 2, cy - 4.2, 1, fin) + C(cx - 6.6, cy + 1, 0.9, fin);
  // 胸鰭
  out += PA(`M${n(cx - 1.6)} ${n(cy + 1.4)}q-3.4 1 -3.4 4.2q3.2 0 4.6 -2.8z`, fin, st(p.k, 1.4));
  // 臉（朝右）
  const ex = cx + rx * 0.5;
  const ey = cy - 1.8;
  const big = c.r.eyes === 'big';
  if (c.r.eyes === 'happy') out += LN(`M${n(ex - 1.8)} ${n(ey + 0.6)}q1.8 -2.4 3.6 0`, p.eye, 1.3);
  else if (c.r.eyes === 'angry') out += C(ex, ey + 0.2, 1.7, p.eye) + C(ex - 0.5, ey - 0.4, 0.55, '#fff') + LN(`M${n(ex - 2.6)} ${n(ey - 3)}L${n(ex + 1.8)} ${n(ey - 1.7)}`, p.k, 1.2);
  else out += (big ? C(ex, ey, 2.9, '#ffffff', st(p.k, 1.1)) : '') + C(ex + (big ? 0.3 : 0), ey, big ? 1.6 : 2.1, p.eye) + C(ex - 0.6, ey - 0.7, 0.75, '#ffffff');
  if (c.r.blush !== false) out += E(ex + 0.4, ey + 3.9, 1.7, 1, p.blush, '', ' opacity=".72"');
  const mx = cx + rx - 1.6;
  const my = cy + 1.8;
  if (c.r.mouth === 'teeth' || c.r.mouth === 'fangs') out += PA(`M${n(mx - 5.6)} ${n(my)}l1 1.5l1 -1.5l1 1.5l1 -1.5l1 1.5l.9 -1.5z`, '#ffffff', st(p.k, 0.8));
  else if (beak) out += LN(`M${n(mx - 1.6)} ${n(my + 0.2)}q2 .9 4 -.2`, p.k, 0.9);
  else if (c.r.mouth !== 'none') out += LN(`M${n(mx - 3)} ${n(my)}q1.6 1.5 3.1 .2`, p.k, 1);
  return out;
}

function bodyTentacle(c: Ctx): string {
  const { p } = c;
  if (c.r.ears === 'tall' || c.r.ears === 'pointy') return bodySquid(c);
  const jelly = c.r.build === 'slim';
  const top = headTop(c);
  const hy = Math.max(11.6, top + 0.5);
  let out = '';
  const legs = jelly ? [-6, -2, 2, 6] : [-8, -3, 3, 8];
  legs.forEach((dx, i) => {
    const x0 = 16 + dx * 0.72;
    const curl = (dx < 0 ? -1 : 1) * (jelly ? 1 : 3.2);
    const sway = c.f ? (i % 2 ? 1 : -1) : 0;
    const d = jelly
      ? `M${n(x0)} ${n(hy + 4)}q${n(-1.6 + sway)} 3.4 0 6.4q${n(1.6 - sway)} 2.6 0 5`
      : `M${n(x0)} ${n(hy + 5)}q${n(-curl * 0.2)} 6.6 ${n(curl)} ${n(9 + sway * 0.6)}q${n(curl * 0.5)} 1.6 ${n(curl * 1.1)} ${n(-0.2)}`;
    out += OL(d, jelly ? p.sub : p.main, jelly ? 1.5 : 3.2, p.k, jelly ? 1.5 : 1.9);
  });
  if (jelly) {
    out += PA(`M5.6 ${n(hy + 3.6)}Q5.6 ${n(hy - 9)} 16 ${n(hy - 9)}Q26.4 ${n(hy - 9)} 26.4 ${n(hy + 3.6)}q-2.6 2.4 -5.2 0q-2.6 2.4 -5.2 0q-2.6 2.4 -5.2 0q-2.6 2.4 -5.2 0z`, p.main, st(p.k));
    out += E(11.4, hy - 4.6, 2.6, 1.4, '#ffffff', '', `${rot(-28, 11.4, hy - 4.6)} opacity=".6"`);
    const jc: Ctx = { ...c, r: { ...c.r, ears: 'none' } };
    out += G(`translate(16 ${n(hy - 1.4)})`, drawEyes(jc, 2, false) + both((x) => E(x * 6.5, 3.4, 1.7, 1, p.blush, '', ' opacity=".72"')) + drawMouth(jc, 3.6));
    return out;
  }
  out += drawHead(c, { x: 16, y: hy + (c.f ? 0.6 : 0), s: 1.04 });
  return out;
}

function bodySquid(c: Ctx): string {
  const { p } = c;
  let out = '';
  [-5.4, -1.8, 1.8, 5.4].forEach((dx, i) => {
    const sway = c.f ? (i % 2 ? 0.9 : -0.9) : 0;
    out += OL(`M${n(16 + dx)} 22q${n(-1.2 + sway)} 3 0 4.6q${n(1 - sway)} 1.4 ${n(dx * 0.12)} 2.6`, p.main, 2.5, p.k, 1.8);
  });
  out += both((x) => PA(`M${n(16 + x * 5.4)} 8.6L${n(16 + x * 11.6)} 12.6L${n(16 + x * 6.6)} 14.4z`, p.shade, st(p.k, 1.7)));
  out += PA('M16 1.8Q7.4 9 7.6 18.6Q7.6 23.6 16 23.6Q24.4 23.6 24.4 18.6Q24.6 9 16 1.8z', p.main, st(p.k));
  out += E(12.2, 9.6, 1.5, 2.6, '#ffffff', '', `${rot(28, 12.2, 9.6)} opacity=".55"`);
  const fc: Ctx = { ...c, r: { ...c.r, ears: 'none' } };
  out += G(`translate(16 ${n(16.4 + (c.f ? 0.5 : 0))}) scale(.9)`, drawEyes(fc, 2, false) + both((x) => E(x * 6.4, 3.4, 1.7, 1, p.blush, '', ' opacity=".72"')) + drawMouth(fc, 3.8));
  return out;
}

function bodySerpent(c: Ctx): string {
  const { p } = c;
  const pc = c.r.accent ? p.accent : p.shade;
  const seg = c.r.build === 'chubby';
  let out = '';
  if (seg) {
    // 毛毛蟲：一節一節的圓
    const pts: Array<[number, number]> = [[5.4, 24.6], [10.4, 23.2 - (c.f ? 1.2 : 0)], [15.2, 24.4], [19.6, 22.2]];
    pts.forEach(([x, y], i) => {
      out += both((sx) => LN(`M${n(x + sx * 1.6)} ${n(y + 3.2)}v2.2`, p.k, 1.4));
      out += C(x, y, 4.3, i % 2 ? p.sub : p.main, st(p.k));
    });
    out += drawHead(c, { x: 22.4, y: 14.2 + (c.f ? 0.5 : 0), s: 0.78 });
    return out;
  }
  const d = c.f ? 'M4.4 25.2C8.6 19.4 12.2 30 16.4 25.4S22.6 21.4 21.8 15' : 'M4.4 26.4C8.6 21.6 12.2 29.6 16.4 25.4S22.6 21.4 21.8 15';
  out += OL(d, p.main, 5.4, p.k, 3.6);
  if (c.r.pattern === 'bands' || c.r.pattern === 'stripes') out += LN('M8 23.4l1.8 3M12.6 26.6l1.6 -3.2M18.2 22.6l2.8 1.6', pc, 1.8);
  if (c.r.pattern === 'spots') out += C(8.6, 24.4, 1.1, pc) + C(13.4, 26.4, 1.1, pc) + C(19.6, 22.6, 1.1, pc);
  if (c.r.color2) out += LN('M5.6 26.4C8.8 23.4 12.2 30.4 16 26.6', p.sub, 1.3);
  out += LN('M22.6 17.6v2.4l-1 1.4M22.6 20l1 1.4', '#ef4444', 0.9);
  out += drawHead(c, { x: 22, y: 11.2 + (c.f ? 0.5 : 0), s: 0.76 });
  return out;
}

function bodyDino(c: Ctx): string {
  const { p } = c;
  const s = st(p.k);
  const pc = c.r.accent ? p.accent : p.shade;
  const top = headTop(c);
  const hs = 0.9;
  const hy = Math.max(11.6, top * hs + 0.5);
  let out = '';
  // 粗尾巴往左後方
  out += PA(`M12.4 19.4Q5 19 2.4 ${n(25.6 - (c.f ? 1.4 : 0))}Q8 28.8 14 27z`, p.main, s);
  if (c.r.back !== 'none')
    out += [[8.6, 19.6, -30], [5.4, 21.6, -48]].map(([x, y, a]) => PA(`M${n(x - 1.6)} ${n(y)}l1.6 -3.2l1.6 3.2z`, pc, st(p.k, 1.3), rot(a, x, y))).join('');
  out += drawWings(c, 17, 20, 4.4);
  // 腳
  out += E(13.6, 28.3 - (c.f ? 1 : 0), 2.9, 1.7, p.main, st(p.k, 1.7)) + E(20.4, 28.3, 2.9, 1.7, p.main, st(p.k, 1.7));
  out += E(17, 23, 6.3 * buildK(c), 5.4, p.main, s);
  out += E(17.4, 24, 3.8, 3.6, p.sub);
  // 小短手
  out += both((x) => E(17.2 + x * 5.6, 21.4, 1.5, 2.1, p.main, st(p.k, 1.5), rot(x * -30, 17.2 + x * 5.6, 21.4)));
  if (c.r.back !== 'none') out += [[-4.6, -6.4], [0, -8.2], [4.6, -6.4]].map(([dx, dy]) => PA(`M${n(18 + dx - 1.7)} ${n(hy + dy * hs + 1)}l1.7 -3.4l1.7 3.4z`, pc, st(p.k, 1.3))).join('');
  out += drawHead(c, { x: 18, y: hy + (c.f ? 0.6 : 0), s: hs });
  return out;
}

function bodyCrab(c: Ctx): string {
  const { p } = c;
  const s = st(p.k);
  const up = c.f ? -1.4 : 0;
  let out = '';
  out += both((x) => LN(`M${n(16 + x * 7)} 22l${n(x * 4)} 3.4M${n(16 + x * 6)} 24.4l${n(x * 3.4)} 3.6M${n(16 + x * 4)} 25.6l${n(x * 2)} 3.4`, p.k, 1.7));
  out += both(
    (x) =>
      OL(`M${n(16 + x * 8)} 18.4L${n(16 + x * 11.4)} ${n(13.6 + up)}`, p.main, 1.6, p.k, 1.7) +
      PA(`M${n(16 + x * 9)} ${n(12 + up)}a3.5 3.5 0 1 1 ${n(x * 5.2)} 1.6l${n(x * -2.8)} -1.2l${n(x * 0.6)} -2.6z`, p.main, st(p.k, 1.7))
  );
  out += both((x) => LN(`M${n(16 + x * 3.4)} 14.6v-4`, p.k, 1.5) + C(16 + x * 3.4, 9.4, 2.3, '#ffffff', st(p.k, 1.3)) + C(16 + x * 3.6, 9.6, 1.1, p.eye));
  out += E(16, 20, 9.4, 6.4, p.main, s);
  out += E(16, 22.4, 6, 3, p.sub);
  out += both((x) => E(16 + x * 5.8, 20.6, 1.7, 1, p.blush, '', ' opacity=".72"'));
  out += LN('M14.2 19.6q1.8 1.7 3.6 0', p.k, 1);
  return out;
}

function bodySnail(c: Ctx): string {
  const { p } = c;
  const s = st(p.k);
  const shell = c.r.accent ? p.accent : '#fb923c';
  let out = '';
  out += PA(`M3.6 27.6Q2.6 23.6 8 23.4H22.6Q${n(24.4)} 18 ${n(23.4)} ${n(14.4 + (c.f ? 0.6 : 0))}h4.6Q30.4 22 28.6 26Q27.6 28 25 28z`, p.main, s);
  out += both((x) => LN(`M${n(25.6 + x * 1.5)} ${n(14.6 + (c.f ? 0.6 : 0))}l${n(x * 1.3)} -4.2`, p.k, 1.3) + C(25.6 + x * 2.9, 9.8 + (c.f ? 0.6 : 0), 1.5, p.main, st(p.k, 1.2)));
  out += C(13.6, 16.6, 9, shell, s);
  out += LN('M13.6 16.6m-5.6 0a5.6 5.6 0 1 1 5.6 5.6a3.4 3.4 0 1 1 3.2 -4.6', mixColor(shell, p.k, 0.5), 1.4);
  out += E(10.4, 11.6, 2.4, 1.2, '#ffffff', '', `${rot(-30, 10.4, 11.6)} opacity=".55"`);
  out += C(26, 18.4, 1.3, p.eye) + C(25.6, 18, 0.45, '#fff') + E(27.2, 21, 1.3, 0.8, p.blush, '', ' opacity=".72"') + LN('M25 21.4q1 .9 2 .2', p.k, 0.8);
  return out;
}

function bodyButterfly(c: Ctx): string {
  const { p } = c;
  const s = st(p.k, 1.8);
  const sq = c.f ? 0.78 : 1;
  const wing = (x: 1 | -1): string =>
    G(
      `translate(16 0) scale(${n(x * sq)} 1)`,
      PA('M1 15Q4 3.4 12.6 6.2Q15.2 12 9.4 15.6Q13.6 18.4 11.6 24Q5.4 27.4 1 18z', p.main, s) +
        C(8.4, 10.6, 2.5, p.sub) +
        C(7.4, 20.4, 1.8, c.r.accent ? p.accent : p.sub)
    );
  let out = wing(-1) + wing(1);
  out += both((x) => LN(`M${n(16 + x * 1)} 9.4q${n(x * 1)} -3.6 ${n(x * 3.4)} -4.4`, p.k, 1.2) + C(16 + x * 4.6, 4.8, 1.1, p.k));
  out += E(16, 19, 2.5, 6.4, p.shade, st(p.k, 1.7));
  out += C(16, 12, 3.9, p.shade, st(p.k, 1.7));
  out += both((x) => C(16 + x * 1.5, 11.8, 0.95, '#ffffff')) + both((x) => C(16 + x * 1.5, 11.9, 0.5, p.eye));
  out += LN('M15 13.6q1 .8 2 0', '#ffffff', 0.7);
  return out;
}

function bodySpider(c: Ctx): string {
  const { p } = c;
  let out = '';
  const lift = c.f ? 1.2 : 0;
  out += both(
    (x) =>
      LN(`M${n(16 + x * 6)} 15.6l${n(x * 4.6)} ${n(-4.2 - lift)}l${n(x * 2.6)} 3`, p.k, 1.7) +
      LN(`M${n(16 + x * 7)} 18l${n(x * 5)} -1.2l${n(x * 2)} ${n(3.6 + lift)}`, p.k, 1.7) +
      LN(`M${n(16 + x * 7)} 20.6l${n(x * 4.6)} 1.6l${n(x * 1)} ${n(4 - lift)}`, p.k, 1.7) +
      LN(`M${n(16 + x * 5.4)} 23l${n(x * 3)} 3.4l${n(x * -0.4)} 2.6`, p.k, 1.7)
  );
  out += LN('M16 2v6', p.k, 0.9);
  out += drawHead({ ...c, r: { ...c.r, ears: 'none', horns: 'none' } }, { x: 16, y: 17.6 + (c.f ? 0.5 : 0), s: 1 });
  return out;
}

function bodySlime(c: Ctx): string {
  const { p } = c;
  const sq = c.f ? 1.5 : 0;
  let out = PA(`M${n(4.6 - sq * 0.5)} 24.4C${n(4.6 - sq * 0.5)} ${n(14 + sq)} 10 ${n(7.6 + sq)} 16 ${n(7.6 + sq)}S${n(27.4 + sq * 0.5)} ${n(14 + sq)} ${n(27.4 + sq * 0.5)} 24.4C${n(27.4 + sq * 0.5)} 27.8 23 28.8 16 28.8S${n(4.6 - sq * 0.5)} 27.8 ${n(4.6 - sq * 0.5)} 24.4z`, p.main, st(p.k));
  out += E(11, 13.6 + sq, 2.9, 1.5, '#ffffff', '', `${rot(-28, 11, 13.6 + sq)} opacity=".7"`);
  const fc: Ctx = { ...c, r: { ...c.r, ears: 'none' } };
  out += G(`translate(16 ${n(19 + sq * 0.6)})`, drawEyes(fc, 2, false) + both((x) => E(x * 6.8, 3.4, 1.8, 1.05, p.blush, '', ' opacity=".72"')) + drawMouth(fc, 3.6)) + G(`translate(16 ${n(16.4 + sq)})`, drawHorns(c, 2) + drawAccessory(c, 2));
  return out;
}

function bodyGhost(c: Ctx): string {
  const { p } = c;
  const w = c.f ? 1 : 0;
  let out = PA(`M6 27.6V15.4a10 10 0 0 1 20 0V27.6l${n(-3.3)} ${n(-2.6 + w)}l-3.3 ${n(2.6 - w)}l-3.4 ${n(-2.6 + w)}l-3.3 ${n(2.6 - w)}l-3.4 ${n(-2.6 + w)}z`, p.main, st(p.k));
  out += both((x) => E(16 + x * 10.4, 19, 1.9, 2.6, p.main, st(p.k, 1.7), rot(x * -24, 16 + x * 10.4, 19)));
  const fc: Ctx = { ...c, r: { ...c.r, ears: 'none' } };
  out += G('translate(16 15)', drawEyes(fc, 2, false) + both((x) => E(x * 6.4, 3.4, 1.8, 1.05, p.blush, '', ' opacity=".72"')) + drawMouth(fc, 4) + drawAccessory(c, 2));
  return out;
}

function bodyStar(c: Ctx): string {
  const { p } = c;
  let d = '';
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i / 10) * Math.PI * 2 + (c.f ? 0.1 : 0);
    const rr = i % 2 === 0 ? 13 : 6.6;
    d += `${i === 0 ? 'M' : 'L'}${n(16 + Math.cos(a) * rr)} ${n(17 + Math.sin(a) * rr)}`;
  }
  let out = PA(`${d}z`, p.main, st(p.k, 2.4));
  out += C(11.6, 11.6, 0.9, p.sub) + C(21, 22.4, 0.8, p.sub) + C(10.4, 21.6, 0.8, p.sub);
  const fc: Ctx = { ...c, r: { ...c.r, ears: 'none' } };
  out += G('translate(16 16.4) scale(.82)', drawEyes(fc, 2, false) + both((x) => E(x * 6.4, 3.4, 1.8, 1.05, p.blush, '', ' opacity=".72"')) + drawMouth(fc, 3.8));
  return out;
}

// ---------- 人物（職業角色） ----------

function bodyHuman(c: Ctx): string {
  const r = c.r;
  const outfit = resolveColor(r.color, '#38bdf8');
  const k = deriveStroke(outfit);
  const skin = resolveColor(r.skin, '#fcd9b6');
  const hair = resolveColor(r.hair, '#7a4a21');
  const trim = resolveColor(r.color2, mixColor(outfit, '#ffffff', 0.72));
  const accent = resolveColor(r.accent, '#facc15');
  const pants = mixColor(outfit, k, 0.42);
  const s = st(k);
  const s15 = st(k, 1.5);
  const f = c.f;
  const hat = r.hat || 'none';
  const long = r.outfit === 'robe' || r.outfit === 'dress';
  const topExtra: Record<string, number> = { wizard: 3.2, chef: 2.4, crown: 1.2, tiara: 0.4, pirate: 1, grad: 0.8, cowboy: 0.6, fire: 0.4, explorer: 0.4 };
  const hy = 11.2 + (topExtra[hat] || 0) * 0.55;
  const hsz = topExtra[hat] && topExtra[hat] > 2 ? 0.9 : 1;
  const by = hy + 7.2 * hsz; // 身體頂端
  let out = '';

  // 披風（在身體後面）
  if (r.outfit === 'cape') out += PA(`M10.6 ${n(by + 0.6)}Q6.4 ${n(by + 5)} ${n(7.4 - (f ? 0.8 : 0))} 28.6h17.2Q25.6 ${n(by + 5)} 21.4 ${n(by + 0.6)}z`, accent, s15);
  if (r.wings === 'fairy' || r.wings === 'bird' || r.wings === 'bat' || r.wings === 'bug') out += drawWings({ ...c, p: { ...c.p, k, sub: trim, shade: pants } }, 16, by + 2.6, 4.6);
  // 後側頭髮
  const hairS = st(k, 1.7);
  if (hat !== 'astronaut' && hat !== 'robot' && hat !== 'ninja' && hat !== 'hood') {
    if (r.hairStyle === 'long') out += PA(`M${n(16 - 8.6 * hsz)} ${n(hy)}Q${n(16 - 9.6 * hsz)} ${n(hy + 10)} ${n(16 - 6)} ${n(hy + 11.4)}h12Q${n(16 + 9.6 * hsz)} ${n(hy + 10)} ${n(16 + 8.6 * hsz)} ${n(hy)}z`, hair, hairS);
    if (r.hairStyle === 'ponytail') out += PA(`M${n(16 + 6.4)} ${n(hy - 3)}q6.6 .6 5 8.4q-.4 1.6 -1.8 .6q.6 -4 -4.6 -4.6z`, hair, hairS);
    if (r.hairStyle === 'bun') out += both((x) => C(16 + x * 7, hy - 5.6, 2.7, hair, hairS));
  }
  // 腿與鞋
  if (!long) {
    out += `<rect x="12.1" y="${n(by + 5.6)}" width="3.5" height="${n(29 - by - 5.6 - (f ? 1.1 : 0))}" rx="1.3" fill="${pants}"${s15}/>`;
    out += `<rect x="16.4" y="${n(by + 5.6)}" width="3.5" height="${n(29 - by - 5.6)}" rx="1.3" fill="${pants}"${s15}/>`;
  }
  out += E(13.6, 29.2 - (f ? 1.1 : 0), 2.5, 1.35, k) + E(18.4, 29.2, 2.5, 1.35, k);
  // 手臂
  const armSwing = f ? 10 : 0;
  out += E(9.8, by + 4, 1.9, 3.1, outfit, s15, rot(20 + armSwing, 10.6, by + 1.6)) + C(8.9 - (f ? 0.5 : 0), by + 6.5, 1.55, skin, st(k, 1.3));
  out += E(22.2, by + 4, 1.9, 3.1, outfit, s15, rot(-20 - armSwing, 21.4, by + 1.6));
  // 身體
  const bb = long ? 28.4 : by + 7.4;
  const flare = long ? 2 : 0.7;
  out += PA(`M12.4 ${n(by)}h7.2q1.5 0 1.9 1.5L${n(22.4 + flare)} ${n(bb - 1)}q.2 1 -.9 1H${n(10.5 - flare)}q-1.1 0 -.9 -1L11 ${n(by + 1.5)}q.3 -1.5 1.4 -1.5z`, outfit, s);
  switch (r.outfit) {
    case 'belt':
      out += PA(`M10.4 ${n(by + 4.6)}h11.2v1.5H10.4z`, pants) + `<rect x="14.9" y="${n(by + 4.3)}" width="2.2" height="2.1" rx=".4" fill="${accent}"${st(k, 0.7)}/>`;
      break;
    case 'apron':
      out += PA(`M13 ${n(by + 0.4)}h6l1.2 ${n(bb - by - 1.6)}h-8.4z`, '#ffffff', st(k, 1)) + LN(`M14.4 ${n(by + 3.6)}h3.2`, mixColor('#ffffff', k, 0.3), 0.8);
      break;
    case 'armor':
      out += PA(`M12 ${n(by + 0.6)}h8l.6 3.6q-4.6 2.2 -9.2 0z`, trim, st(k, 1.1)) + C(16, by + 2.3, 1.1, accent, st(k, 0.6)) + PA(`M10.6 ${n(by + 5.4)}h10.8v1.3H10.6z`, pants);
      break;
    case 'coat':
      out += PA(`M16 ${n(by + 0.4)}l-2.2 0l2.2 3.2l2.2 -3.2z`, '#ffffff') + LN(`M16 ${n(by + 3.6)}V${n(bb - 1)}`, k, 0.9) + C(14.6, by + 5, 0.5, k) + PA(`M17.4 ${n(by + 2.4)}h2.4v1.6h-2.4z`, accent);
      break;
    case 'robe':
      out += LN(`M16 ${n(by + 0.6)}V${n(bb - 1)}`, trim, 1.5) + PA(`M${n(10.5 - flare)} ${n(bb - 2.6)}H${n(21.5 + flare)}v1.6H${n(10.5 - flare)}z`, accent);
      break;
    case 'dress':
      out += PA(`M${n(10.8 - flare)} ${n(bb - 3)}q5.2 1.6 ${n(10.4 + flare * 2)} 0l.2 1.9H${n(10.5 - flare)}z`, trim) + PA(`M13.4 ${n(by + 0.3)}h5.2l-2.6 2.4z`, trim);
      break;
    case 'suit':
      out += `<rect x="13.2" y="${n(by + 1.6)}" width="5.6" height="3.6" rx=".8" fill="${trim}"${st(k, 0.9)}/>` + C(14.8, by + 3.4, 0.65, '#ef4444') + C(17.2, by + 3.4, 0.65, '#22c55e');
      break;
    case 'stripe':
      out += LN(`M11.2 ${n(by + 2.6)}h9.6M10.9 ${n(by + 5)}h10.2`, trim, 1.3);
      break;
    case 'overalls':
      out += PA(`M12.6 ${n(by + 2.8)}h6.8l.8 4.2h-8.4z`, pants) + LN(`M13.2 ${n(by + 0.4)}v2.6M18.8 ${n(by + 0.4)}v2.6`, pants, 1.3) + both((x) => C(16 + x * 2.6, by + 3.6, 0.55, accent));
      break;
    case 'cape':
      out += PA(`M13.6 ${n(by + 0.2)}h4.8l-2.4 2z`, accent, st(k, 0.8));
      break;
    default:
      out += PA(`M13.8 ${n(by + 0.2)}h4.4l-2.2 1.9z`, trim);
  }
  out += C(23.1 + (f ? 0.5 : 0), by + 6.5, 1.55, skin, st(k, 1.3));

  // 手持物（右手，畫面右側）
  const ix = 24.4 + (f ? 0.5 : 0);
  const iy = by + 6.2;
  switch (r.item) {
    case 'sword':
      out += PA(`M${n(ix - 1.1)} ${n(iy - 2)}V${n(iy - 11)}l1.1 -2l1.1 2V${n(iy - 2)}z`, '#e2e8f0', st(k, 1)) + PA(`M${n(ix - 2.6)} ${n(iy - 2.4)}h5.2v1.4h-5.2z`, accent, st(k, 0.8)) + LN(`M${n(ix)} ${n(iy - 1)}v2`, '#92400e', 1.5);
      break;
    case 'wand':
      out += LN(`M${n(ix)} ${n(iy + 1.6)}V${n(iy - 8)}`, '#92400e', 1.4) + PA(`M${n(ix)} ${n(iy - 12.6)}l1 2.1l2.3.3l-1.7 1.6l.4 2.3l-2 -1.1l-2 1.1l.4 -2.3l-1.7 -1.6l2.3 -.3z`, '#fde047', st(k, 0.8));
      break;
    case 'shield':
      out += PA(`M${n(ix - 3.4)} ${n(iy - 6.4)}h6.6v4.4q0 3.4 -3.3 5q-3.3 -1.6 -3.3 -5z`, trim, st(k, 1.2)) + LN(`M${n(ix - 0.1)} ${n(iy - 5)}v5.4M${n(ix - 2)} ${n(iy - 2.8)}h3.8`, accent, 1.2);
      break;
    case 'bow':
      out += LN(`M${n(ix - 0.6)} ${n(iy - 8.4)}q5.4 6.2 0 12.4`, '#92400e', 1.5) + LN(`M${n(ix - 0.6)} ${n(iy - 8.4)}v12.4`, '#f8fafc', 0.6);
      break;
    case 'wrench':
      out += LN(`M${n(ix)} ${n(iy + 1)}V${n(iy - 6.6)}`, '#94a3b8', 1.7) + PA(`M${n(ix - 2.2)} ${n(iy - 9.6)}q0 3.4 2.2 3.4q2.2 0 2.2 -3.4l-1.4 1.4h-1.6z`, '#cbd5e1', st(k, 0.9));
      break;
    case 'flag':
      out += LN(`M${n(ix)} ${n(iy + 1.6)}V${n(iy - 12)}`, '#92400e', 1.3) + PA(`M${n(ix + 0.5)} ${n(iy - 12)}l5.4 2.2l-5.4 2.4z`, accent, st(k, 0.9));
      break;
    case 'pan':
      out += LN(`M${n(ix)} ${n(iy + 1)}V${n(iy - 4)}`, '#475569', 1.5) + E(ix + 0.4, iy - 6.6, 3.3, 2.5, '#475569', st(k, 1)) + E(ix + 0.4, iy - 6.8, 1.9, 1.2, '#fde047');
      break;
    case 'ball':
      out += C(ix + 1, iy + 1.4, 2.7, '#ffffff', st(k, 1.1)) + PA(`M${n(ix + 1)} ${n(iy + 0.2)}l1.1 .8l-.4 1.3h-1.4l-.4 -1.3z`, k);
      break;
    case 'book':
      out += `<rect x="${n(ix - 2.4)}" y="${n(iy - 3)}" width="5" height="6" rx=".6" fill="${accent}"${st(k, 1)}/>` + LN(`M${n(ix - 1)} ${n(iy - 1.4)}h2.2`, '#ffffff', 0.8);
      break;
    case 'hose':
      out += LN(`M${n(ix - 1)} ${n(iy)}l3 -3`, '#475569', 2) + LN(`M${n(ix + 2.6)} ${n(iy - 3.6)}q2 -2.4 3.6 -.6M${n(ix + 2.8)} ${n(iy - 2.6)}q2.6 -.4 3.2 1.6`, '#38bdf8', 1.1);
      break;
    case 'flask':
      out += PA(`M${n(ix - 0.9)} ${n(iy - 6.6)}h1.8v2.6l2.2 4q.4 1.2 -.9 1.2h-4.4q-1.3 0 -.9 -1.2l2.2 -4z`, '#e0f2fe', st(k, 1)) + PA(`M${n(ix - 2)} ${n(iy - 1)}h4l.5 1q.2 .8 -.6 .8h-3.8q-.8 0 -.6 -.8z`, '#4ade80');
      break;
    default:
      break;
  }

  // 頭
  const H = (inner: string): string => G(`translate(16 ${n(hy + (f ? 0.6 : 0))})${hsz === 1 ? '' : ` scale(${n(hsz)})`}`, inner);
  let head = '';
  const hs = st(k, 2 / hsz);
  const hs7 = st(k, 1.6 / hsz);
  head += both((x) => C(x * 7.6, 1, 1.5, skin, hs7));
  head += C(0, 0, 7.7, skin, hs);
  const covered = hat === 'astronaut' || hat === 'robot' || hat === 'ninja' || hat === 'knight' || hat === 'hood';
  // 前側頭髮
  if (!covered) {
    switch (r.hairStyle || 'short') {
      case 'bald':
        break;
      case 'spiky':
        head += PA('M-7.8 .2Q-8.6 -5 -5.6 -7.4L-5 -10.4L-2.4 -8.4L0 -11.2L2.4 -8.4L5 -10.4L5.6 -7.4Q8.6 -5 7.8 .2Q5 -3.4 0 -3.6Q-5 -3.4 -7.8 .2z', hair, hs7);
        break;
      case 'bob':
        head += PA('M-8 4.6Q-9.4 -8.4 0 -8.4Q9.4 -8.4 8 4.6Q6.6 4.2 6.4 -1.4Q2 -2 0 -4.4Q-2 -2 -6.4 -1.4Q-6.6 4.2 -8 4.6z', hair, hs7);
        break;
      default:
        head += PA('M-7.9 .4Q-8.6 -8.4 0 -8.4Q8.6 -8.4 7.9 .4Q6 -3 2.4 -3.8Q0 -2 -3.6 -3.4Q-6.4 -2.6 -7.9 .4z', hair, hs7);
    }
  }
  // 五官
  const fc: Ctx = { ...c, p: { ...c.p, k, main: skin, eye: '#231815' }, r: { ...c.r, ears: 'none' } };
  let face = '';
  if (hat === 'robot') {
    face = '';
  } else {
    face += G('translate(0 1.2) scale(.86)', drawEyes(fc, 2, true)) + both((x) => E(x * 5, 3.8, 1.5, 0.9, '#fb7185', '', ' opacity=".7"'));
    face += hat === 'ninja' ? '' : G('translate(0 .6)', drawMouth(fc, 4));
    if (c.has('beard')) face += PA('M-4.6 3.4Q-4 9.6 0 10.4Q4 9.6 4.6 3.4Q0 6.6 -4.6 3.4z', '#f1f5f9', hs7);
  }
  head += face;
  // 帽子
  switch (hat) {
    case 'knight':
      head += PA('M-8.3 2.4V-1Q-8.3 -8.8 0 -8.8Q8.3 -8.8 8.3 -1V2.4L5.4 3.6V-.8H-5.4V3.6z', '#cbd5e1', hs7) + PA('M-1 -9h2v4.4h-2z', accent, st(k, 0.8)) + PA('M-1.2 -12.4Q1.6 -12.6 2.4 -9.4L-.8 -8.6z', '#ef4444', st(k, 1));
      break;
    case 'wizard':
      head += PA('M-6.6 -5.2L1 -15.4L6.8 -5.2z', outfit, hs7) + PA('M-9.6 -5.2Q0 -8 9.6 -5.2L9.2 -3.2Q0 -5.8 -9.2 -3.2z', pants, hs7) + PA('M.4 -11.4l.6 1.3 1.4.2-1 1 .2 1.4-1.2-.7-1.2.7.2-1.4-1-1 1.4-.2z', '#fde047');
      break;
    case 'crown':
      head += PA('M-5.2 -6.2L-6 -11.2L-3 -8.8L0 -12L3 -8.8L6 -11.2L5.2 -6.2z', '#facc15', hs7) + C(0, -7.8, 0.95, '#ef4444');
      break;
    case 'tiara':
      head += PA('M-4 -7L-2.6 -9.6L0 -7.6L2.6 -9.6L4 -7z', '#facc15', st(k, 1.1)) + C(0, -8.2, 0.8, '#f472b6');
      break;
    case 'cap':
      head += PA('M-7.9 -2.6Q-7.9 -9 0 -9Q7.9 -9 7.9 -2.6z', accent, hs7) + PA('M1.4 -3.2h8.6q1 0 .7 1l-.3.9H1.4z', mixColor(accent, k, 0.3), hs7);
      break;
    case 'chef':
      head += PA('M-5.6 -6.4V-9.6a3.4 3.4 0 0 1 2.2 -6a3.8 3.8 0 0 1 6.8 0a3.4 3.4 0 0 1 2.2 6V-6.4z', '#ffffff', hs7) + LN('M-5.4 -8h10.8', mixColor('#ffffff', k, 0.3), 0.9);
      break;
    case 'pirate':
      head += PA('M-9.2 -3.6Q-8.6 -11.2 0 -11.2Q8.6 -11.2 9.2 -3.6Q0 -6.4 -9.2 -3.6z', '#334155', hs7) + C(0, -7.6, 1.5, '#f8fafc') + LN('M-1.8 -5.6l3.6 -3.6M1.8 -5.6l-3.6 -3.6', '#f8fafc', 0.7);
      head += E(-3.3, 1.2, 2.3, 2, '#1e293b') + LN('M-7.4 -1.6L7.2 -1.2', '#1e293b', 0.9);
      break;
    case 'ninja':
      head += PA('M-8.4 -1.6Q-8.4 -8.8 0 -8.8Q8.4 -8.8 8.4 -1.6Q0 -3.6 -8.4 -1.6z', outfit, hs7) + PA('M-7.8 3.4Q0 2 7.8 3.4Q7 8.6 0 8.6Q-7 8.6 -7.8 3.4z', outfit, hs7);
      head += PA('M-8.6 -4.4Q0 -6.6 8.6 -4.4V-2.6Q0 -4.8 -8.6 -2.6z', accent, st(k, 0.9)) + PA('M8.2 -4l3.8 -1.4-.8 2.2 1.4 1.8z', accent, st(k, 0.9));
      break;
    case 'hood':
      head += PA('M-8.6 4Q-10.4 -9.4 0 -9.6Q10.4 -9.4 8.6 4Q7 -4.6 0 -5Q-7 -4.6 -8.6 4z', outfit, hs7);
      break;
    case 'hardhat':
      head += PA('M-8 -3Q-8 -9.4 0 -9.4Q8 -9.4 8 -3z', '#facc15', hs7) + PA('M-9.4 -3.4h18.8v1.8H-9.4z', '#facc15', hs7) + PA('M-1 -9.4h2v6h-2z', '#f59e0b');
      break;
    case 'police':
      head += PA('M-8 -3.4Q-9 -8.4 0 -9.6Q9 -8.4 8 -3.4z', '#1e3a8a', hs7) + PA('M-7 -3.6h14v1.7H-7z', '#0f172a', hs7) + PA('M0 -8.2l1.5 1.1l-.6 1.8h-1.8l-.6 -1.8z', '#facc15');
      break;
    case 'nurse':
      head += PA('M-5.4 -6V-9.8h10.8V-6z', '#ffffff', hs7) + LN('M0 -9.2v2.6M-1.3 -7.9h2.6', '#ef4444', 1.1);
      break;
    case 'astronaut':
      head = C(0, 0, 9.3, '#f8fafc', hs) + C(0, 0.4, 6.7, '#bae6fd', hs7) + G('translate(0 0)', C(0, 0.8, 5.2, skin) + face) + PA('M-4.6 -3.6q1.4 -2 3.6 -2.4', 'none', st('#ffffff', 1.2)) + both((x) => `<rect x="${n(x * 9.4 - 1)}" y="-1.6" width="2" height="4" rx=".8" fill="${accent}"${st(k, 0.9)}/>`);
      break;
    case 'fire':
      head += PA('M-8 -2.6Q-8 -9.6 0 -9.6Q8 -9.6 8 -2.6z', '#ef4444', hs7) + PA('M-9.6 -3h17.4q3 .4 3 2.6H-9.6z', '#ef4444', hs7) + PA('M0 -8.4l1.6 1.6l-1.6 2.6l-1.6 -2.6z', '#facc15', st(k, 0.7));
      break;
    case 'cowboy':
      head += PA('M-5.4 -4.6Q-6 -11 -2.4 -10.6Q0 -9 2.4 -10.6Q6 -11 5.4 -4.6z', '#b0703a', hs7) + PA('M-11.4 -4.6Q-6 -2.2 0 -4.2Q6 -2.2 11.4 -4.6Q7 -6.6 0 -6.2Q-7 -6.6 -11.4 -4.6z', '#b0703a', hs7);
      break;
    case 'grad':
      head += PA('M-7 -5.8Q0 -8.4 7 -5.8V-3.8Q0 -6 -7 -3.8z', '#1e293b', hs7) + PA('M-10 -8.4L0 -11.6L10 -8.4L0 -5.6z', '#1e293b', hs7) + LN('M7.4 -8v4.4', '#facc15', 1);
      break;
    case 'explorer':
      head += PA('M-7.4 -3.4Q-7.4 -9.6 0 -9.6Q7.4 -9.6 7.4 -3.4z', '#d9a066', hs7) + PA('M-10.4 -3.6h20.8q-.6 2 -3 2H-7.4q-2.4 0 -3 -2z', '#d9a066', hs7) + PA('M-7.2 -5h14.4v1.2H-7.2z', '#8a4b22');
      break;
    case 'robot':
      head =
        LN('M0 -8.4v-3.4', k, 1.6) + C(0, -12.4, 1.6, accent, st(k, 1)) +
        both((x) => `<rect x="${n(x * 9.2 - 1.2)}" y="-2" width="2.4" height="4.4" rx=".8" fill="${pants}"${st(k, 1.1)}/>`) +
        `<rect x="-8.4" y="-8.2" width="16.8" height="15.4" rx="4" fill="${trim}"${hs}/>` +
        `<rect x="-6" y="-4.6" width="12" height="7.4" rx="2.4" fill="#1e293b"/>` +
        both((x) => C(x * 2.9, -1, 1.6, accent) + C(x * 2.9 - 0.4, -1.5, 0.5, '#ffffff')) +
        LN('M-2 4.8h4', k, 1);
      break;
    default:
      break;
  }
  if (r.accessory && r.accessory !== 'none' && !ABS_OVERLAYS[r.accessory] && hat === 'none') head += drawAccessory({ ...c, p: { ...c.p, k } }, 2);
  out += H(head);
  return out;
}

// ---------- 入口 ----------

const BODY_FN: Record<BodyType, (c: Ctx) => string> = {
  chibi: bodyChibi,
  round: bodyRound,
  quad: bodyQuad,
  fish: bodyFish,
  tentacle: bodyTentacle,
  serpent: bodySerpent,
  dino: bodyDino,
  human: bodyHuman,
  crab: bodyCrab,
  snail: bodySnail,
  butterfly: bodyButterfly,
  spider: bodySpider,
  slime: bodySlime,
  ghost: bodyGhost,
  star: bodyStar,
};

function pick<T extends string>(list: readonly T[], raw: unknown, synonyms: Record<string, T>, fallback: T | undefined): T | undefined {
  if (typeof raw !== 'string') return fallback;
  const t = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if ((list as readonly string[]).includes(t)) return t as T;
  const squashed = t.replace(/_/g, '');
  const loose = list.find((x) => x.replace(/_/g, '') === squashed);
  if (loose) return loose;
  if (synonyms[t]) return synonyms[t];
  for (const [key, val] of Object.entries(synonyms)) {
    if (t.includes(key)) return val;
  }
  return fallback;
}

const BODY_SYN: Record<string, BodyType> = {
  cat: 'chibi', dog: 'chibi', bear: 'chibi', sit: 'chibi', biped: 'chibi', bird: 'round', ball: 'round', blob: 'round', circle: 'round',
  horse: 'quad', four: 'quad', side: 'quad', whale: 'fish', shark: 'fish', octopus: 'tentacle', jelly: 'tentacle', squid: 'tentacle',
  snake: 'serpent', worm: 'serpent', caterpillar: 'serpent', trex: 'dino', dinosaur: 'dino', dragon: 'dino', person: 'human', people: 'human',
  kid: 'human', boy: 'human', girl: 'human', bug: 'round', insect: 'round',
};
const EAR_SYN: Record<string, (typeof EAR_TYPES)[number]> = {
  cat: 'pointy', triangle: 'pointy', fox: 'tall', rabbit: 'long', bunny: 'long', dog: 'floppy', droopy: 'floppy', bear: 'round',
  mouse: 'big', elephant: 'big', cow: 'side', frog: 'eyebumps', small: 'tiny',
};
const HORN_SYN: Record<string, (typeof HORN_TYPES)[number]> = {
  horn: 'small', deer: 'antlers', antler: 'antlers', demon: 'devil', giraffe: 'ossicones', feeler: 'antenna', feather: 'crest', rooster: 'comb',
};
const TAIL_SYN: Record<string, (typeof TAIL_TYPES)[number]> = {
  cat: 'curl', long: 'thin', fox: 'fluffy', bushy: 'fluffy', squirrel: 'fluffy', rabbit: 'pom', short: 'pom', lion: 'tuft', raccoon: 'ring',
  feather: 'fan', bird: 'fan', dino: 'thick', dragon: 'thick', pig: 'curly',
};
const WING_SYN: Record<string, (typeof WING_TYPES)[number]> = { feather: 'bird', angel: 'bird', dragon: 'bat', demon: 'bat', butterfly: 'fairy', bee: 'bug', insect: 'bug' };
const PATTERN_SYN: Record<string, (typeof PATTERN_TYPES)[number]> = {
  stripe: 'stripes', tiger: 'stripes', spot: 'spots', dot: 'spots', cow: 'patches', patch: 'patches', panda: 'mask', raccoon: 'bandit', belly: 'cheeks',
  penguin: 'face', band: 'bands', bee: 'bands',
};
const SNOUT_SYN: Record<string, (typeof SNOUT_TYPES)[number]> = {
  nose: 'cat', puppy: 'dog', horse: 'muzzle', cow: 'muzzle', bird: 'beak', duck: 'bill', elephant: 'trunk', mouse: 'bucktooth', rabbit: 'bucktooth', tooth: 'bucktooth',
};
const EYE_SYN: Record<string, (typeof EYE_TYPES)[number]> = { round: 'dot', cute: 'sparkle', shiny: 'sparkle', smile: 'happy', closed: 'sleepy', sleep: 'sleepy', mad: 'angry', large: 'big' };
const MOUTH_SYN: Record<string, (typeof MOUTH_TYPES)[number]> = { happy: 'smile', laugh: 'open', grin: 'teeth', tooth: 'teeth', fang: 'fangs', sad: 'frown' };
const ACC_SYN: Record<string, (typeof ACCESSORY_TYPES)[number]> = {
  ribbon: 'bow', wizard_hat: 'wizard', hat: 'cap', ninja_band: 'headband', horns: 'none', wings: 'none', sunglasses: 'glasses',
};

export interface NormalizedRecipe {
  recipe: CharacterRecipe;
  warnings: string[];
}

/** 取得物種預設配方的函式（由 creaturePresets 註冊，避免循環相依） */
let presetLookup: (key: string) => CharacterRecipe | null = () => null;
export function registerPresetLookup(fn: (key: string) => CharacterRecipe | null): void {
  presetLookup = fn;
}

/** 把 LLM 給的任意物件整理成合法配方：未知值退回預設、可用 base 繼承內建物種 */
export function normalizeRecipe(raw: unknown): NormalizedRecipe {
  const warnings: string[] = [];
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  let baseRecipe: CharacterRecipe = {};
  if (typeof src.base === 'string' && src.base.trim()) {
    const found = presetLookup(src.base.trim());
    if (found) baseRecipe = found;
    else warnings.push(`找不到內建物種「${src.base}」，改用通用體型`);
  }
  const face = (src.face && typeof src.face === 'object' ? src.face : {}) as Record<string, unknown>;
  const get = (key: string): unknown => (src[key] !== undefined ? src[key] : face[key]);
  const r: CharacterRecipe = { ...baseRecipe };
  const setIf = <K extends keyof CharacterRecipe>(key: K, val: CharacterRecipe[K] | undefined): void => {
    if (val !== undefined) r[key] = val;
  };
  setIf('body', pick(BODY_TYPES, get('body'), BODY_SYN, undefined));
  setIf('build', pick(BUILD_TYPES, get('build'), { thin: 'slim', fat: 'chubby', big: 'chubby', small: 'slim' }, undefined));
  setIf('ears', pick(EAR_TYPES, get('ears'), EAR_SYN, undefined));
  setIf('horns', pick(HORN_TYPES, get('horns'), HORN_SYN, undefined));
  setIf('tail', pick(TAIL_TYPES, get('tail'), TAIL_SYN, undefined));
  setIf('wings', pick(WING_TYPES, get('wings'), WING_SYN, undefined));
  setIf('back', pick(BACK_TYPES, get('back'), { turtle: 'shell', spike: 'spikes', sheep: 'wool', camel: 'hump' }, undefined));
  setIf('pattern', pick(PATTERN_TYPES, get('pattern'), PATTERN_SYN, undefined));
  setIf('snout', pick(SNOUT_TYPES, get('snout') ?? get('nose'), SNOUT_SYN, undefined));
  setIf('eyes', pick(EYE_TYPES, get('eyes'), EYE_SYN, undefined));
  setIf('mouth', pick(MOUTH_TYPES, get('mouth'), MOUTH_SYN, undefined));
  setIf('accessory', pick(ACCESSORY_TYPES, get('accessory'), ACC_SYN, undefined));
  setIf('hairStyle', pick(HAIR_TYPES, get('hairStyle') ?? get('hair_style'), { pony: 'ponytail', twin: 'bun', none: 'bald' }, undefined));
  setIf('hat', pick(HAT_TYPES, get('hat'), { helmet: 'knight', witch: 'wizard', king: 'crown', queen: 'tiara', princess: 'tiara', builder: 'hardhat', doctor: 'nurse', space: 'astronaut', firefighter: 'fire', student: 'grad' }, undefined));
  setIf('outfit', pick(OUTFIT_TYPES, get('outfit'), { armour: 'armor', lab: 'coat', doctor: 'coat', skirt: 'dress', space: 'suit', farmer: 'overalls', wizard: 'robe' }, undefined));
  setIf('item', pick(ITEM_TYPES, get('item'), { staff: 'wand', tool: 'wrench', soccer: 'ball', potion: 'flask' }, undefined));
  for (const key of ['color', 'color2', 'accent', 'skin', 'hair'] as const) {
    const v = get(key);
    if (typeof v === 'string' && v.trim()) {
      const resolved = resolveColor(v, '');
      if (resolved) r[key] = resolved;
      else warnings.push(`看不懂顏色「${v}」，已改用預設色`);
    }
  }
  const blush = get('blush');
  if (typeof blush === 'boolean') r.blush = blush;
  const extrasRaw = get('extras');
  if (Array.isArray(extrasRaw)) {
    const picked = extrasRaw
      .map((x) => pick(EXTRA_TYPES, x, { neck: 'long_neck', whisker: 'whiskers', tusk: 'tusks', fin: 'dorsal', sting: 'stinger' }, undefined))
      .filter((x): x is (typeof EXTRA_TYPES)[number] => Boolean(x));
    r.extras = Array.from(new Set([...(baseRecipe.extras || []), ...picked]));
  }
  if (!r.body) r.body = 'chibi';
  return { recipe: r, warnings };
}

/** 依配方組出 SVG 字串（決定性）。size=48 時輸出 48×48 viewBox，編譯器會產生 48px 貼圖。 */
export function composeCharacterSvg(recipe: CharacterRecipe, opts: ComposeOptions = {}): string {
  const r: CharacterRecipe = { body: 'chibi', ...recipe };
  const extras = new Set(r.extras || []);
  const c: Ctx = { r, p: buildPal(r), f: opts.frame === 1 ? 1 : 0, has: (x) => extras.has(x) };
  const fn = BODY_FN[r.body as BodyType] || bodyChibi;
  let inner = fn(c);
  if (r.accessory && ABS_OVERLAYS[r.accessory]) inner += ABS_OVERLAYS[r.accessory];
  const size = opts.size === 48 ? 48 : 32;
  const tag = opts.srcTag ? ` data-src="${opts.srcTag.replace(/[^a-zA-Z0-9_:.-]/g, '')}"` : '';
  const body = `<g stroke-linecap="round" stroke-linejoin="round">${inner}</g>`;
  return size === 48
    ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"${tag}><g transform="scale(1.5)">${body}</g></svg>`
    : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"${tag}>${body}</svg>`;
}

/** 給提示詞用的精簡欄位說明（保持短小，避免浪費 token） */
export const RECIPE_FIELD_DOC = `body: ${BODY_TYPES.join('|')}
build: ${BUILD_TYPES.join('|')}
color / color2 / accent: 色名(${Object.keys(NAMED_COLORS).filter((k) => /^[a-z]+$/.test(k)).join(', ')}) 或 #rrggbb
ears: ${EAR_TYPES.join('|')}
horns: ${HORN_TYPES.join('|')}
tail: ${TAIL_TYPES.join('|')}
wings: ${WING_TYPES.join('|')}
back: ${BACK_TYPES.join('|')}
pattern: ${PATTERN_TYPES.join('|')}
snout: ${SNOUT_TYPES.join('|')}
eyes: ${EYE_TYPES.join('|')}
mouth: ${MOUTH_TYPES.join('|')}
blush: true|false
extras: [${EXTRA_TYPES.join(', ')}]
accessory: ${ACCESSORY_TYPES.filter((a) => a !== 'none').join('|')}
（body 為 human 時另有）skin, hair, hairStyle: ${HAIR_TYPES.join('|')}；hat: ${HAT_TYPES.join('|')}；outfit: ${OUTFIT_TYPES.join('|')}；item: ${ITEM_TYPES.join('|')}`;
