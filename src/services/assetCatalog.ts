// PWA 內建素材庫服務（零伺服器本機檢索與按需合成）
// v3 架構：
//   1. 點陣素材包（public/assets/sprites.v1.json）：339 個原型全部由參考圖轉出，每個有 32×32 與 48×48 兩個尺寸。
//      這是所有內建素材的正式來源，模擬器與實機使用同一份像素。
//   2. 目錄檔（public/assets/catalog.v1.json）：原型的類別、中文名、檢索關鍵字；只有「素材包裡沒有」的原型才帶手繪 SVG 當備援。
//   3. 組合器物種配方（src/data/creaturePresets.ts）：提供中文別名，並作為孩子自訂角色（characters 配方）的起點。
//   4. 素材 ID 採「結構化解析」而非窮舉：<原型>[_<色盤>][_<配件>][_big][_f2]
//      例：ani_lion、ani_lion_big（48px）、ani_lion_f2（第二格動畫）、cat_sit_orange_tabby_crown（舊版 ID）
//      點陣素材是定色的：舊版 ID 的色盤字尾會被接受但不改變顏色；配件字尾會疊上對應的配件圖層。
import { CREATURE_PRESETS, getPresetById, type CreaturePreset } from '../data/creaturePresets';
import { ACCESSORY_TYPES, composeCharacterSvg, type CharacterRecipe } from './characterComposer';
import { compositeLayer, decodeSprite, spriteToSvg, squashFrame, type IndexedSprite, type LayerAnchor, type SpritePackData } from './spritePack';

export interface CompactPalette {
  m: string; // main
  s: string; // sub
  a: string; // accent
  k: string; // stroke
  h: string; // highlight
  e: string; // eye
}

/** 手繪原型：[category, zhName, keywords, defaultPaletteKey, svgTemplate, 原生畫布邊長(選填，32 或 48)] */
export type CatalogBaseTuple = [string, string, string, string, string, number?];

export interface AssetCatalogData {
  version: number;
  total: number;
  categories: string[];
  palettes: Record<string, CompactPalette>;
  overlays: Record<string, string>;
  bases: Record<string, CatalogBaseTuple>;
}

export interface RecommendedAssetItem {
  id: string;
  category: string;
  name: string;
  /** library = 手繪原型；character = 組合器物種 */
  kind?: 'library' | 'character';
  /** true 表示孩子的點子裡直接提到了這個東西 */
  matched?: boolean;
}

export interface LibraryEntry {
  id: string;
  category: string;
  name: string;
  kind: 'library' | 'character';
  /** 檢索用別名（中英文、孩子常用說法） */
  aliases: string[];
}

export interface ResolvedAsset {
  /** 向量素材的 SVG；點陣素材則是預覽用的像素 SVG（需要時才產生） */
  readonly svg: string;
  /** 點陣素材的索引圖（有這個欄位時，貼圖編譯器直接編碼，不經過 Canvas） */
  sprite?: IndexedSprite;
  /** 實際採用的原型 ID（不含色盤／配件／旗標） */
  baseId: string;
  kind: 'library' | 'character';
  /** false 表示 ID 有看不懂的部分或是靠模糊比對找到的替代品 */
  exact: boolean;
}

let cachedCatalog: AssetCatalogData | null = null;
let spritePack: SpritePackData | null = null;
const spriteCache = new Map<string, IndexedSprite | null>();
let entryCache: LibraryEntry[] | null = null;
let baseKeysByLength: string[] | null = null;
let aliasIndex: Map<string, LibraryEntry[]> | null = null;

function resetCaches(): void {
  entryCache = null;
  baseKeysByLength = null;
  aliasIndex = null;
}

export function setAssetCatalogForTest(data: AssetCatalogData, sprites: SpritePackData | null = null): void {
  cachedCatalog = data;
  spritePack = sprites;
  spriteCache.clear();
  resetCaches();
}

function isValidPack(x: unknown): x is SpritePackData {
  return Boolean(x && typeof x === 'object' && (x as SpritePackData).sprites && Array.isArray((x as SpritePackData).sizes));
}

export async function loadAssetCatalog(): Promise<AssetCatalogData> {
  if (cachedCatalog) return cachedCatalog;

  // 若為 Node 或 Vitest jsdom 測試環境，直接從本機磁碟讀取 public/assets/catalog.v1.json
  const isNodeOrJsdom =
    typeof window === 'undefined' ||
    (typeof navigator !== 'undefined' && navigator.userAgent.includes('jsdom'));

  if (isNodeOrJsdom) {
    const fsMod = 'node:fs';
    const pathMod = 'node:path';
    const fs = await import(/* @vite-ignore */ fsMod);
    const path = await import(/* @vite-ignore */ pathMod);
    const diskPath = path.resolve(process.cwd(), 'public/assets/catalog.v1.json');
    const parsed = JSON.parse(fs.readFileSync(diskPath, 'utf8')) as AssetCatalogData;
    try {
      const pack = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'public/assets/sprites.v1.json'), 'utf8'));
      spritePack = isValidPack(pack) ? pack : null;
    } catch {
      spritePack = null;
    }
    spriteCache.clear();
    cachedCatalog = parsed;
    resetCaches();
    return parsed;
  }

  const res = await fetch('./assets/catalog.v1.json');
  if (!res.ok) {
    throw new Error(`無法載入內建素材目錄 (${res.status})`);
  }
  const parsed = (await res.json()) as AssetCatalogData;
  // 點陣素材包與目錄一起載入（之後的解析都是同步的）；載入失敗時退回目錄內的備援 SVG 與組合器，不讓創作流程中斷
  try {
    const packRes = await fetch('./assets/sprites.v1.json');
    const pack = packRes.ok ? await packRes.json() : null;
    spritePack = isValidPack(pack) ? pack : null;
  } catch {
    spritePack = null;
  }
  spriteCache.clear();
  cachedCatalog = parsed;
  resetCaches();
  return parsed;
}

export function hasSpriteSync(baseId: string): boolean {
  return Boolean(spritePack?.sprites[baseId]);
}

function getPackSprite(table: 'sprites' | 'layers', id: string, sizeIdx: number): IndexedSprite | null {
  const key = `${table}:${id}:${sizeIdx}`;
  if (spriteCache.has(key)) return spriteCache.get(key) ?? null;
  const b64 = spritePack?.[table]?.[id]?.[sizeIdx];
  const decoded = b64 ? decodeSprite(b64) : null;
  spriteCache.set(key, decoded);
  return decoded;
}

// 舊版配件字尾／組合器配件名 → 配件圖層 ID 與擺放位置
const LAYER_FOR_OVERLAY: Record<string, [string, LayerAnchor]> = {
  crown: ['acc_crown', 'head-top'], helmet: ['acc_helmet', 'head-top'], wizard_hat: ['acc_wizard', 'head-top'], wizard: ['acc_wizard', 'head-top'],
  tophat: ['acc_tophat', 'head-top'], party: ['acc_party', 'head-top'], cap: ['acc_cap', 'head-top'], halo: ['acc_halo', 'head-top'],
  horns: ['horn_devil', 'head-top'], ribbon: ['acc_bow', 'head-side'], bow: ['acc_bow', 'head-side'], flower: ['acc_flower', 'head-side'],
  sparkle: ['acc_sparkle', 'top-right'], heart_tag: ['acc_heart_tag', 'top-right'], star_badge: ['acc_star_badge', 'bottom-right'],
  fire_aura: ['acc_fire_aura', 'bottom-left'], ice_aura: ['acc_ice_aura', 'top-left'],
};

function buildSpriteFromParsed(p: ParsedAssetId): IndexedSprite | null {
  const sizeIdx = p.big ? 1 : 0;
  let sprite = getPackSprite('sprites', p.baseId, sizeIdx);
  if (!sprite) return null;
  const layerInfo = p.overlayKey ? LAYER_FOR_OVERLAY[p.overlayKey] : undefined;
  if (layerInfo) {
    const layer = getPackSprite('layers', layerInfo[0], sizeIdx);
    if (layer) sprite = compositeLayer(sprite, layer, layerInfo[1]);
  }
  if (p.frame === 1) sprite = squashFrame(sprite);
  return sprite;
}

/** 列出所有原型（手繪 + 組合器物種）。需先 loadAssetCatalog()，否則只會有組合器物種。 */
export function listLibraryEntries(): LibraryEntry[] {
  if (entryCache) return entryCache;
  const out: LibraryEntry[] = CREATURE_PRESETS.map((p) => ({
    id: p.id,
    category: p.cat,
    name: p.names[0],
    // 素材包裡有圖的物種屬於「內建素材」；沒有圖時才由組合器即時畫出
    kind: spritePack?.sprites[p.id] ? ('library' as const) : ('character' as const),
    aliases: p.names,
  }));
  if (cachedCatalog) {
    for (const [key, tuple] of Object.entries(cachedCatalog.bases)) {
      if (getPresetById(key)) continue; // 同名時沿用物種表的中文別名
      out.push({ id: key, category: tuple[0], name: tuple[1], kind: 'library', aliases: [tuple[1], ...tuple[2].split(' ').filter(Boolean)] });
    }
  }
  if (cachedCatalog) entryCache = out;
  return out;
}

export async function getCatalogStats(): Promise<{
  /** 可用的貼圖數（原型 × 尺寸 × 動畫格，不含配件疊加） */
  total: number;
  prototypes: number;
  /** 由參考圖轉出的點陣原型數 */
  sprites: number;
  /** 沒有點陣圖、執行期由組合器畫的物種數 */
  characters: number;
  /** 沒有點陣圖、使用目錄內備援 SVG 的原型數 */
  handDrawn: number;
  categories: Record<string, number>;
}> {
  const cat = await loadAssetCatalog();
  const entries = listLibraryEntries();
  const categories: Record<string, number> = {};
  for (const e of entries) categories[e.category] = (categories[e.category] || 0) + 1;
  void cat;
  const sprites = entries.filter((e) => hasSpriteSync(e.id)).length;
  return {
    total: entries.length * 4,
    prototypes: entries.length,
    sprites,
    characters: entries.filter((e) => e.kind === 'character').length,
    handDrawn: entries.filter((e) => e.kind === 'library' && !hasSpriteSync(e.id)).length,
    categories,
  };
}

// 舊版配件層名稱 → 組合器配方欄位
function applyLegacyOverlay(recipe: CharacterRecipe, ovKey: string): CharacterRecipe {
  const map: Record<string, Partial<CharacterRecipe>> = {
    wizard_hat: { accessory: 'wizard' },
    ninja_band: { accessory: 'headband' },
    ribbon: { accessory: 'bow' },
    horns: { horns: 'devil' },
    wings: { wings: recipe.wings && recipe.wings !== 'none' ? recipe.wings : 'bird' },
  };
  if (map[ovKey]) return { ...recipe, ...map[ovKey] };
  if ((ACCESSORY_TYPES as readonly string[]).includes(ovKey)) return { ...recipe, accessory: ovKey as CharacterRecipe['accessory'] };
  return recipe;
}

function sortedBaseKeys(): string[] {
  if (baseKeysByLength) return baseKeysByLength;
  const keys = listLibraryEntries().map((e) => e.id);
  keys.sort((a, b) => b.length - a.length);
  if (cachedCatalog) baseKeysByLength = keys;
  return keys;
}

interface ParsedAssetId {
  baseId: string;
  paletteKey: string;
  overlayKey: string;
  big: boolean;
  frame: 0 | 1;
  leftover: string;
}

/** 把素材 ID 拆成 原型／色盤／配件／旗標；看不懂的殘餘字串放在 leftover */
export function parseAssetId(id: string): ParsedAssetId | null {
  let rest = String(id || '').trim();
  let big = false;
  let frame: 0 | 1 = 0;
  for (let i = 0; i < 2; i++) {
    if (/_f2$/.test(rest)) {
      frame = 1;
      rest = rest.slice(0, -3);
    } else if (/_big$/.test(rest)) {
      big = true;
      rest = rest.slice(0, -4);
    }
  }
  const baseId = sortedBaseKeys().find((k) => rest === k || rest.startsWith(`${k}_`));
  if (!baseId) return null;
  rest = rest.slice(baseId.length).replace(/^_/, '');
  let paletteKey = '';
  let overlayKey = '';
  if (rest && cachedCatalog) {
    const pal = Object.keys(cachedCatalog.palettes).find((k) => rest === k || rest.startsWith(`${k}_`));
    if (pal) {
      paletteKey = pal;
      rest = rest.slice(pal.length).replace(/^_/, '');
    }
    if (rest) {
      const ovKeys = [...Object.keys(cachedCatalog.overlays), ...ACCESSORY_TYPES];
      const ov = ovKeys.find((k) => rest === k);
      if (ov) {
        overlayKey = ov;
        rest = '';
      }
    }
  }
  return { baseId, paletteKey, overlayKey, big, frame, leftover: rest };
}

function wrapFlags(rawInner: string, big: boolean, frame: 0 | 1, native = 32): string {
  // 原型可以是 32 或 48 的原生畫布；一律先正規化到 32 單位座標，並統一套用圓角描邊端點
  const norm = native === 48 ? `<g transform="scale(${32 / 48})">${rawInner}</g>` : rawInner;
  const inner = `<g stroke-linejoin="round" stroke-linecap="round">${norm}</g>`;
  // 手繪原型的第二格動畫：以腳底為基準的輕微壓扁彈跳，任何物件都適用
  const body = frame === 1 ? `<g transform="translate(16 30) scale(1.06 .92) translate(-16 -30)">${inner}</g>` : inner;
  return big
    ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><g transform="scale(1.5)">${body}</g></svg>`
    : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${body}</svg>`;
}

function makeResolved(p: ParsedAssetId, exact: boolean): ResolvedAsset | null {
  const sprite = buildSpriteFromParsed(p);
  if (sprite) {
    let cachedSvg: string | null = null;
    return {
      get svg(): string {
        if (cachedSvg === null) cachedSvg = spriteToSvg(sprite);
        return cachedSvg;
      },
      sprite,
      baseId: p.baseId,
      kind: 'library',
      exact,
    };
  }
  const svg = buildFromParsed(p);
  return svg ? { svg, baseId: p.baseId, kind: getPresetById(p.baseId) ? 'character' : 'library', exact } : null;
}

function buildFromParsed(p: ParsedAssetId): string | null {
  const preset = getPresetById(p.baseId);
  if (preset) {
    let recipe: CharacterRecipe = { ...preset.r };
    const pal = p.paletteKey && cachedCatalog ? cachedCatalog.palettes[p.paletteKey] : null;
    if (pal) recipe = { ...recipe, color: pal.m, color2: pal.s, accent: pal.a };
    if (p.overlayKey && p.overlayKey !== 'none') recipe = applyLegacyOverlay(recipe, p.overlayKey);
    return composeCharacterSvg(recipe, { size: p.big ? 48 : 32, frame: p.frame });
  }
  if (!cachedCatalog) return null;
  const tuple = cachedCatalog.bases[p.baseId];
  if (!tuple) return null;
  const pal = cachedCatalog.palettes[p.paletteKey || tuple[3]] || Object.values(cachedCatalog.palettes)[0];
  if (!pal) return null;
  const body = tuple[4]
    .replaceAll('{{main}}', pal.m)
    .replaceAll('{{sub}}', pal.s)
    .replaceAll('{{accent}}', pal.a)
    .replaceAll('{{stroke}}', pal.k)
    .replaceAll('{{hi}}', pal.h)
    .replaceAll('{{eye}}', pal.e);
  const overlay = p.overlayKey ? cachedCatalog.overlays[p.overlayKey] || '' : '';
  return wrapFlags(body, p.big || tuple[5] === 48, p.frame, tuple[5] === 48 ? 48 : 32).replace('</svg>', `${overlay ? (p.big || tuple[5] === 48 ? `<g transform="scale(1.5)">${overlay}</g>` : overlay) : ''}</svg>`);
}

/** 嚴格判斷：ID 的每一段都看得懂才算庫內素材（用於掃描程式碼中的任意字串） */
export function hasCatalogAssetSync(id: string): boolean {
  const p = parseAssetId(id);
  return Boolean(p && !p.leftover);
}

/** 用英文鍵名或中文描述找最接近的原型 ID（找不到回傳 null） */
export function findNearestAssetId(key: string, contextText = ''): string | null {
  const entries = listLibraryEntries();
  const tokens = String(key || '')
    .toLowerCase()
    .split(/[^a-z0-9一-鿿]+/)
    .filter((t) => t.length >= 2 && !['hero', 'enemy', 'main', 'player', 'boss', 'the', 'my', 'big', 'img', 'sprite'].includes(t));
  // 1) 鍵名 token 與原型 ID／英文別名完全相同
  for (const tok of tokens) {
    const hit = entries.find((e) => e.id.replace(/^[a-z]+_/, '') === tok || e.aliases.some((a) => a.toLowerCase() === tok));
    if (hit) return hit.id;
  }
  // 2) 鍵名或中文描述中含有某個別名
  const direct = findDirectMatches(`${key} ${contextText}`);
  if (direct.length > 0) return direct[0].id;
  // 3) token 是某個原型 ID 的一部分（例如 "coin" → itm_coin）
  for (const tok of tokens) {
    if (tok.length < 3) continue;
    const hit = entries.find((e) => e.id.split('_').includes(tok));
    if (hit) return hit.id;
  }
  return null;
}

/** 解析素材 ID 並合成 SVG。loose=true 時容忍多餘字尾，並在完全不認得時改找最接近的原型。 */
export function resolveAssetSync(id: string, loose = false): ResolvedAsset | null {
  const parsed = parseAssetId(id);
  if (parsed && (loose || !parsed.leftover)) {
    const hit = makeResolved(parsed, !parsed.leftover);
    if (hit) return hit;
  }
  if (!loose) return null;
  const near = findNearestAssetId(id);
  if (!near) return null;
  const flags = `${/_big(_f2)?$/.test(id) ? '_big' : ''}${/_f2(_big)?$/.test(id) ? '_f2' : ''}`;
  const again = parseAssetId(near + flags);
  return again ? makeResolved(again, false) : null;
}

export function buildCatalogAssetSvgSync(id: string): string | null {
  return resolveAssetSync(id, false)?.svg ?? null;
}

export async function buildCatalogAssetSvg(id: string): Promise<string | null> {
  await loadAssetCatalog();
  return buildCatalogAssetSvgSync(id);
}

// ---------- 檢索 ----------

function getAliasIndex(): Map<string, LibraryEntry[]> {
  if (aliasIndex) return aliasIndex;
  const idx = new Map<string, LibraryEntry[]>();
  for (const e of listLibraryEntries()) {
    for (const raw of e.aliases) {
      const a = raw.toLowerCase();
      if (!a) continue;
      const list = idx.get(a) || [];
      if (!list.includes(e)) list.push(e);
      idx.set(a, list);
    }
  }
  if (cachedCatalog) aliasIndex = idx;
  return idx;
}

const isAscii = (s: string): boolean => /^[\x00-\x7f]+$/.test(s);

// 手繪原型的關鍵字裡混有玩法與形容詞，這些詞只用於主題加分，不視為「孩子點名要這個素材」
const GENERIC_WORDS = new Set(
  '跑酷 障礙 戰爭 戰鬥 射擊 收集 得分 加分 太空 魔法 危險 攻擊 防禦 可愛 萌 療癒 寵物 動物 運動 速食 甜點 點心 水果 蔬菜 飲料 早餐 日式 夏天 冬天 春天 秋天 聖誕 生日 派對 萬聖節 海底 海灘 海邊 森林 農場 牧場 地城 露營 音樂 節奏 樂器 工具 知識 時間 計時 倒數 方向 選擇 完成 正確 錯誤 開始 暫停 設定 注意 警告 神秘 驚喜 勝利 冠軍 過關 升級 無敵 加速 治療 回復 補血 休息 睡覺 打架 奔跑 跳躍 飛 飛行 發射 爆炸 爆破 掉落 滾動 擋路 路障 陷阱 尖刺 能量 充電 閃亮 閃閃 財寶 寶物 尋寶 航海 交通 號誌 入口 出口 上 下 左 右 色 暖 花 火 冰 雪 水 電 光 影 星 月 石 城 山 雨 草 樹 球 門 床 橋 店 塔 燈 蛋 肉 冰淇淋 打 砍 吸 爬 種'.split(' ')
);

/**
 * 在孩子的句子裡找「直接提到」的素材（最長別名優先，避免「熊貓」同時命中熊與貓）。
 * 回傳依出現位置排序的原型清單。
 */
export function findDirectMatches(text: string): LibraryEntry[] {
  const query = String(text || '').toLowerCase();
  if (!query.trim()) return [];
  const hits: Array<{ start: number; end: number; entries: LibraryEntry[] }> = [];
  for (const [alias, entries] of getAliasIndex()) {
    if (isAscii(alias) && alias.length < 3) continue;
    if (GENERIC_WORDS.has(alias)) continue; // 玩法／形容詞不算點名某個素材
    if (entries.length > 2) continue; // 太多原型共用的泛用詞（如「障礙」「危險」）不算點名，交給主題規則處理
    let from = 0;
    for (;;) {
      const at = query.indexOf(alias, from);
      if (at < 0) break;
      from = at + 1;
      if (isAscii(alias)) {
        const before = query[at - 1] || ' ';
        const after = query[at + alias.length] || ' ';
        if (/[a-z0-9]/.test(before) || /[a-z0-9]/.test(after)) continue;
      }
      hits.push({ start: at, end: at + alias.length, entries });
    }
  }
  hits.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);
  const taken: Array<[number, number]> = [];
  const accepted: Array<{ start: number; entries: LibraryEntry[] }> = [];
  for (const h of hits) {
    if (taken.some(([s, e]) => h.start >= s && h.end <= e)) continue;
    taken.push([h.start, h.end]);
    accepted.push({ start: h.start, entries: h.entries });
  }
  accepted.sort((a, b) => a.start - b.start);
  const seen = new Set<string>();
  const out: LibraryEntry[] = [];
  for (const a of accepted) {
    for (const e of a.entries) {
      if (!seen.has(e.id)) {
        seen.add(e.id);
        out.push(e);
      }
    }
  }
  return out;
}

// 主題詞 → 推薦的類別或原型（孩子不會逐一點名道具，但主題能推測需要哪些素材）
const THEME_RULES: Array<[RegExp, string[]]> = [
  [/貓|喵/, ['cats', 'food_fish', 'prop_yarn']],
  [/動物園|動物|寵物|森林|叢林|草原|農場|牧場/, ['animals', 'nat_tree', 'prop_bush', 'prop_fence', 'food_apple', 'food_carrot']],
  [/海|水族|潛水|釣魚|游泳|海底/, ['ani_fish', 'ani_shark', 'ani_octopus', 'ani_crab', 'ani_jellyfish', 'ani_turtle', 'ani_whale', 'prop_coral', 'prop_seaweed', 'prop_bubble', 'veh_sub', 'veh_boat', 'prop_shell']],
  [/鳥|飛|天空|雲/, ['ani_chick', 'ani_owl', 'ani_eagle', 'nat_cloud', 'veh_balloon', 'veh_plane']],
  [/蟲|花園|昆蟲/, ['ani_bee', 'ani_butterfly', 'ani_ladybug', 'ani_snail', 'nat_flower', 'prop_mushroom']],
  [/恐龍|侏羅紀|史前/, ['ani_dino', 'ani_bronto', 'ani_triceratops', 'obs_rock', 'obs_volcano', 'itm_egg', 'nat_meteor']],
  [/戰爭|戰鬥|打怪|勇者|騎士|冒險|RPG|rpg|城堡|防禦|塔防|守/, ['heroes', 'monsters', 'bld_castle', 'bld_tower', 'itm_sword', 'itm_shield', 'itm_potion', 'fx_fireball']],
  [/怪獸|怪物|魔王|敵人|妖怪|打怪/, ['monsters']],
  [/太空|宇宙|外星|星球|火箭|飛船|銀河/, ['veh_rocket', 'veh_ufo', 'veh_jet', 'hero_astro', 'mon_alien', 'nat_planet', 'nat_meteor', 'nat_star', 'fx_beam']],
  [/射擊|打飛機|子彈|雷射/, ['veh_jet', 'fx_beam', 'fx_fireball', 'fx_boom', 'fx_target', 'nat_meteor']],
  [/車|賽車|開車|馬路|交通|公車|火車/, ['vehicles', 'obs_cone', 'prop_sign', 'prop_trafficlight', 'itm_fuel']],
  [/船|海盜|航海/, ['veh_boat', 'veh_ship', 'hero_pirate', 'itm_chest', 'itm_map', 'ani_shark']],
  [/金幣|寶石|寶藏|收集|撿|得分|接/, ['itm_coin', 'itm_gem', 'itm_chest', 'itm_star', 'itm_key']],
  [/吃|食物|料理|餐廳|廚|美食|水果|甜點|蛋糕|點心|餵/, ['food', 'hero_chef']],
  [/跳|跑酷|障礙|閃避|躲|跑|平台/, ['obstacles', 'prop_platform', 'itm_coin', 'itm_star']],
  [/足球|籃球|棒球|運動|球/, ['itm_soccer', 'itm_basketball', 'hero_soccer', 'itm_trophy', 'prop_goal']],
  [/學校|上課|考試|數學|英文|單字|問答|猜謎|測驗/, ['hero_student', 'itm_book', 'itm_pencil', 'ui_check', 'ui_cross', 'ui_bubble', 'ui_badge']],
  [/醫生|醫院|救護/, ['hero_doctor', 'veh_ambulance', 'itm_medkit', 'itm_heart']],
  [/消防|救火|火災/, ['hero_firefighter', 'veh_firetruck', 'obs_fire', 'bld_house']],
  [/警察|小偷|抓/, ['hero_police', 'veh_police']],
  [/公主|王子|國王|童話/, ['hero_princess', 'hero_king', 'ani_unicorn', 'bld_castle', 'itm_crown']],
  [/魔法|巫|法術/, ['hero_mage', 'itm_wand', 'itm_potion', 'itm_book', 'fx_sparkle', 'nat_moon']],
  [/聖誕|下雪|冬天|雪/, ['prop_snowman', 'ani_penguin', 'ani_polar_bear', 'itm_gift', 'nat_snowflake', 'nat_tree']],
  [/萬聖|南瓜|鬼/, ['mon_ghost', 'mon_bat', 'prop_pumpkin', 'food_candy', 'ani_spider']],
  [/心情|表情|情緒|日記/, ['emoji']],
  [/音樂|節奏|跳舞|唱歌/, ['fx_music', 'itm_drum', 'ui_arrow_up', 'ui_arrow_down']],
  [/時鐘|計時|鬧鐘|番茄鐘|倒數/, ['itm_clock', 'ui_bar', 'ui_button']],
  [/種|植物|澆水|花/, ['nat_flower', 'nat_tree', 'prop_sprout', 'itm_watercan', 'nat_sun', 'ani_bee']],
];

const STAPLE_IDS = ['itm_coin', 'itm_heart', 'itm_star', 'fx_boom', 'fx_sparkle', 'ui_button', 'ui_badge'];

// 依據學生點子挑選最相關的多樣化素材（直接點名的排最前面，其次是主題相關，最後是通用道具）
export async function searchRecommendedAssets(promptText: string, limit = 30): Promise<RecommendedAssetItem[]> {
  await loadAssetCatalog();
  const entries = listLibraryEntries();
  const byId = new Map(entries.map((e) => [e.id, e]));
  const query = promptText.trim().toLowerCase();
  const scores = new Map<string, number>();
  const matchedIds = new Set<string>();
  const bump = (id: string, v: number): void => {
    if (byId.has(id)) scores.set(id, (scores.get(id) || 0) + v);
  };

  findDirectMatches(query).forEach((e, i) => {
    matchedIds.add(e.id);
    bump(e.id, 100000 - i * 1000); // 點名的素材依出現順序排在最前面，不受主題加分影響
  });

  for (const [re, targets] of THEME_RULES) {
    if (!re.test(query)) continue;
    targets.forEach((t, ti) => {
      if (byId.has(t)) {
        bump(t, 30 - ti * 0.5);
      } else {
        // 類別：該類所有原型都加一點分，前面的原型（較通用）分數略高
        entries.filter((e) => e.category === t).forEach((e, i) => bump(e.id, 16 - Math.min(i, 30) * 0.3));
      }
    });
  }
  // 泛用關鍵字（多個原型共用）：命中時小幅加分
  for (const [alias, list] of getAliasIndex()) {
    if (list.length > 2 && alias.length >= 2 && !isAscii(alias) && query.includes(alias)) list.forEach((e) => bump(e.id, 10));
  }
  STAPLE_IDS.forEach((id, i) => bump(id, 6 - i * 0.2));

  const ranked = Array.from(scores.entries()).sort((a, b) => b[1] - a[1]);
  const result: RecommendedAssetItem[] = [];
  const perCategory: Record<string, number> = {};
  for (const [id] of ranked) {
    const e = byId.get(id);
    if (!e) continue;
    const isMatch = matchedIds.has(id);
    const used = perCategory[e.category] || 0;
    if (!isMatch && used >= 8) continue; // 同類別不洗版，保持清單多元
    perCategory[e.category] = used + 1;
    result.push({ id: e.id, category: e.category, name: e.name, kind: e.kind, matched: isMatch || undefined });
    if (result.length >= limit) break;
  }
  return result;
}

/** 取 1～2 個與點子最相近的原型 SVG 原始碼，給提示詞當 few-shot 範例（讓 AI 改編而不是空手畫） */
export function getFewShotSvgs(ideaText: string, count = 2): Array<{ id: string; name: string; svg: string }> {
  const direct = findDirectMatches(ideaText);
  const picks: LibraryEntry[] = [];
  // 內建素材現在是點陣圖，沒有可讀的 SVG 原始碼；few-shot 一律用「同物種的組合器配方」畫出的向量圖，
  // 它與內建素材同一套造型語法（深褐外框、大眼高光、腮紅），適合讓 AI 照著改編。
  for (const e of direct) {
    if (picks.length < count && getPresetById(e.id)) picks.push(e);
  }
  const byId = new Map(listLibraryEntries().map((e) => [e.id, e]));
  for (const fallback of ['ani_cat', 'mon_slime', 'hero_knight']) {
    const e = byId.get(fallback);
    if (picks.length < count && e && !picks.includes(e)) picks.push(e);
  }
  const out: Array<{ id: string; name: string; svg: string }> = [];
  for (const e of picks.slice(0, count)) {
    const preset = getPresetById(e.id);
    if (preset) out.push({ id: e.id, name: e.name, svg: composeCharacterSvg(preset.r) });
  }
  return out;
}

export type { CreaturePreset };
