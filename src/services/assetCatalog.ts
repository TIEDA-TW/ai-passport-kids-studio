// PWA 內建 1,500+ 超輕量分類 SVG 素材目錄服務（零伺服器本機檢索與按需合成）

export interface CompactPalette {
  m: string; // main
  s: string; // sub
  a: string; // accent
  k: string; // stroke
  h: string; // highlight
  e: string; // eye
}

// 緊湊陣列項目：[id, category, zhName, baseKey, paletteKey, overlayKey, keywords]
export type CatalogTuple = [string, string, string, string, string, string, string];

export interface AssetCatalogData {
  version: number;
  total: number;
  categories: string[];
  palettes: Record<string, CompactPalette>;
  bases: Record<string, string>;
  overlays: Record<string, string>;
  items: CatalogTuple[];
}

export interface RecommendedAssetItem {
  id: string;
  category: string;
  name: string;
}

let cachedCatalog: AssetCatalogData | null = null;
let itemByIdCache: Map<string, CatalogTuple> | null = null;

// 中文常見主題詞擴展，協助快速精準推薦對應類別與素材
const QUERY_SYNONYMS: Array<[RegExp, string[]]> = [
  [/貓|喵|cat/i, ['cats', '貓', 'cat_sit', 'cat_warrior']],
  [/狗|兔|恐龍|熊|蛙|企鵝|狐|鴨|動物|寵物/i, ['animals', '動物']],
  [/戰爭|戰鬥|兵|騎士|勇者|忍者|法師|城堡|防禦|塔/i, ['cats', 'heroes', 'monsters', 'buildings', 'effects_ui', '戰爭', '城堡']],
  [/怪獸|怪物|史萊姆|龍|幽靈|哥布林|魔王|敵人/i, ['monsters', '怪獸', '魔王']],
  [/太空|宇宙|飛船|火箭|戰機|射擊|隕石|星球/i, ['vehicles', 'nature', 'effects_ui', '太空', '射擊']],
  [/車|賽車|船|海洋|魚/i, ['vehicles', 'nature', 'food']],
  [/金幣|寶石|藥水|寶箱|愛心|收集|得分/i, ['items', 'effects_ui', 'nature']],
  [/吃|食物|蛋糕|珍奶|漢堡|蘋果|點心/i, ['food', '食物']],
  [/跳|跑酷|障礙|箱子|仙人掌/i, ['cats', 'animals', 'buildings', 'nature', '障礙']],
];

export function setAssetCatalogForTest(data: AssetCatalogData): void {
  cachedCatalog = data;
  itemByIdCache = new Map(data.items.map((it) => [it[0], it]));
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
    cachedCatalog = parsed;
    itemByIdCache = new Map(parsed.items.map((it) => [it[0], it]));
    return parsed;
  }

  const res = await fetch('./assets/catalog.v1.json');
  if (!res.ok) {
    throw new Error(`無法載入內建素材目錄 (${res.status})`);
  }
  const parsed = (await res.json()) as AssetCatalogData;
  cachedCatalog = parsed;
  itemByIdCache = new Map(parsed.items.map((it) => [it[0], it]));
  return parsed;
}

export async function getCatalogStats(): Promise<{ total: number; categories: Record<string, number> }> {
  const cat = await loadAssetCatalog();
  const categories: Record<string, number> = {};
  for (const it of cat.items) {
    categories[it[1]] = (categories[it[1]] || 0) + 1;
  }
  return { total: cat.items.length, categories };
}

export function hasCatalogAssetSync(id: string): boolean {
  return Boolean(itemByIdCache?.has(id));
}

export function buildCatalogAssetSvgSync(id: string): string | null {
  if (!cachedCatalog || !itemByIdCache) return null;
  const item = itemByIdCache.get(id);
  if (!item) return null;

  const [, , , baseKey, palKey, ovKey] = item;
  const rawBase = cachedCatalog.bases[baseKey];
  const pal = cachedCatalog.palettes[palKey];
  if (!rawBase || !pal) return null;

  const rawOverlay = cachedCatalog.overlays[ovKey] || '';
  const bodySvg = rawBase
    .replaceAll('{{main}}', pal.m)
    .replaceAll('{{sub}}', pal.s)
    .replaceAll('{{accent}}', pal.a)
    .replaceAll('{{stroke}}', pal.k)
    .replaceAll('{{hi}}', pal.h)
    .replaceAll('{{eye}}', pal.e);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${bodySvg}${rawOverlay}</svg>`;
}

export async function buildCatalogAssetSvg(id: string): Promise<string | null> {
  await loadAssetCatalog();
  return buildCatalogAssetSvgSync(id);
}

// 依據學生點子挑選最相關的 30 筆多樣化素材 ID（涵蓋主角、敵人、道具、建築、特效）
export async function searchRecommendedAssets(
  promptText: string,
  limit = 30
): Promise<RecommendedAssetItem[]> {
  const cat = await loadAssetCatalog();
  const query = promptText.trim().toLowerCase();

  const expandedTokens = new Set<string>();
  for (const token of query.split(/[\s,，。！!？?、]+/).filter(Boolean)) {
    expandedTokens.add(token);
    for (const ch of token) {
      if (ch.charCodeAt(0) > 127) expandedTokens.add(ch);
    }
  }
  for (const [re, tags] of QUERY_SYNONYMS) {
    if (re.test(query)) {
      tags.forEach((t) => expandedTokens.add(t));
    }
  }

  const scored: Array<{ score: number; item: CatalogTuple }> = [];
  for (const item of cat.items) {
    const [id, category, zhName, baseKey, , ovKey, keywords] = item;
    let score = ovKey === 'none' ? 2 : 0; // 經典乾淨造型微加分

    const hay = `${id} ${category} ${zhName} ${baseKey} ${keywords}`.toLowerCase();
    for (const tok of expandedTokens) {
      if (tok === category) score += 8;
      else if (hay.includes(tok)) score += tok.length >= 2 ? 6 : 2;
    }

    // 通用常用道具／特效保底給微弱分數，確保清單同時含火球、金幣、愛心、星星
    if (['itm_coin', 'itm_heart', 'fx_fireball', 'fx_boom', 'nat_star'].includes(baseKey) && ovKey === 'none') {
      score += 3;
    }

    if (score > 2) {
      scored.push({ score, item });
    }
  }

  scored.sort((a, b) => b.score - a.score);

  // 確保相同原型不重複洗版，讓 AI 拿到豐富多元的角色與道具組合
  const result: RecommendedAssetItem[] = [];
  const baseUsedCount: Record<string, number> = {};
  for (const entry of scored) {
    const [id, category, name, baseKey] = entry.item;
    const used = baseUsedCount[baseKey] || 0;
    if (used >= 2) continue;
    baseUsedCount[baseKey] = used + 1;
    result.push({ id, category, name });
    if (result.length >= limit) break;
  }

  return result;
}
