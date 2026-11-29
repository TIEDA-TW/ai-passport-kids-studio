// 素材後處理管線：把 LLM 回應中的素材整理成「一定好看、來源清楚」的 svgAssets
//   1. characters（角色配方）→ 由 characterComposer 組成 SVG
//   2. svg_assets（AI 手繪）→ 依家長的素材來源政策做品質把關／替換
//   3. 產生「這個作品用了哪些素材」報告
// 來源標記直接寫在 SVG 根節點的 data-src 屬性上，因此會跟著作品一起存進 IndexedDB、匯出檔與版本歷史，
// 任何時候都能用 buildAssetUsageReport(code, svgAssets) 重新算出報告，不需要另外的資料表。
import type { AssetOrigin, AssetSourcePolicy, AssetUsageItem, AssetUsageReport, LlmGenerationResult } from '../types/app';
import { findDirectMatches, findNearestAssetId, listLibraryEntries, resolveAssetSync } from './assetCatalog';
import { extractUsedBitmapIds, sanitizeSvg } from './bitmapCompiler';
import { composeCharacterSvg, normalizeRecipe } from './characterComposer';
import { autoFixSvg, inspectSvgQuality } from './svgQuality';

export const ASSET_POLICY_OPTIONS: Array<{ id: AssetSourcePolicy; label: string; desc: string }> = [
  { id: 'builtin-first', label: '優先用內建素材（建議）', desc: '先用素材庫與角色組合器；真的沒有才讓 AI 畫，而且畫不好會自動換成內建素材。' },
  { id: 'builtin-only', label: '只用內建素材與組合器', desc: '完全不採用 AI 自己畫的圖，風格最一致，適合課堂統一教學。' },
  { id: 'ai-free', label: '讓 AI 自由畫', desc: 'AI 可以自由手繪任何造型，最有變化，但品質比較不穩定。' },
];

export function normalizeAssetPolicy(raw: unknown): AssetSourcePolicy {
  return raw === 'builtin-only' || raw === 'ai-free' ? raw : 'builtin-first';
}

// 目前生效的政策：由設定儲存（cryptoStorage 的 load/save）同步進來，
// 讓不經過管線參數的呼叫點（例如快速模式的 buildCreatePrompt）也能自動套用，不必改動 App.tsx。
let activePolicy: AssetSourcePolicy = 'builtin-first';
export function setActiveAssetPolicy(policy: unknown): void {
  activePolicy = normalizeAssetPolicy(policy);
}
export function getActiveAssetPolicy(): AssetSourcePolicy {
  return activePolicy;
}

const SRC_RE = /\sdata-src\s*=\s*"([^"]*)"/i;

export function readSvgSource(svg: string): string | null {
  const root = String(svg || '').match(/<svg\b[^>]*>/i)?.[0] || '';
  return root.match(SRC_RE)?.[1] ?? null;
}

export function tagSvgSource(svg: string, tag: string): string {
  const clean = tag.replace(/[^a-zA-Z0-9_:.-]/g, '');
  const root = svg.match(/<svg\b[^>]*>/i)?.[0];
  if (!root) return svg;
  const nextRoot = SRC_RE.test(root) ? root.replace(SRC_RE, ` data-src="${clean}"`) : root.replace(/<svg\b/i, `<svg data-src="${clean}"`);
  return svg.replace(root, nextRoot);
}

export interface FinalizeOptions {
  policy?: AssetSourcePolicy;
  /** 孩子的原始點子（只用於 builtin-only 找不到對應素材時的最後依據） */
  ideaText?: string;
  /** 不可更動的鍵（小朋友的手繪真跡） */
  protectedKeys?: string[];
}

export interface FinalizeNote {
  key: string;
  action: 'composed' | 'kept-ai' | 'fixed-ai' | 'replaced' | 'dropped';
  detail: string;
}

/**
 * 整理一次 LLM 回應的素材。
 * @param rawCharacters LLM 回應 JSON 的 characters 欄位（鍵名 → 角色配方）
 */
export function finalizeGenerationAssets(
  result: LlmGenerationResult,
  rawCharacters: unknown,
  opts: FinalizeOptions = {}
): { result: LlmGenerationResult; notes: FinalizeNote[] } {
  const policy = opts.policy ?? activePolicy;
  const protectedKeys = new Set(opts.protectedKeys || []);
  const notes: FinalizeNote[] = [];
  const out: Record<string, string> = {};

  // 1) AI 手繪 SVG：依政策把關
  for (const [key, rawSvg] of Object.entries(result.svgAssets || {})) {
    const existingTag = readSvgSource(rawSvg);
    if (protectedKeys.has(key) || existingTag === 'kid' || (!existingTag && isKidDrawingSvg(rawSvg))) {
      out[key] = rawSvg; // 小朋友自己的畫永遠原樣保留
      continue;
    }
    if (existingTag && !existingTag.startsWith('ai')) {
      out[key] = rawSvg; // 已經是組合器或內建替代品（例如上一輪保留下來的）
      continue;
    }
    const clean = sanitizeSvg(rawSvg);
    if (policy === 'ai-free') {
      out[key] = tagSvgSource(clean, 'ai');
      notes.push({ key, action: 'kept-ai', detail: 'AI 自由手繪' });
      continue;
    }
    const report = inspectSvgQuality(clean);
    const nearest = findNearestAssetId(key);
    if (policy === 'builtin-only' || !report.ok) {
      const why = policy === 'builtin-only' ? '家長設定只用內建素材' : report.issues.filter((x) => x.level === 'fail').map((x) => x.message).join('；');
      let target = nearest;
      if (!target && policy === 'builtin-only') {
        target = findDirectMatches(opts.ideaText || '')[0]?.id ?? 'itm_star';
      }
      const resolved = target ? resolveAssetSync(target, true) : null;
      if (resolved) {
        // 存成「指向內建素材的別名」：體積極小，貼圖編譯器會依 data-ref 直接取用內建點陣圖
        out[key] = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" data-src="fallback:${resolved.baseId}" data-ref="${resolved.baseId}"/>`;
        notes.push({ key, action: 'replaced', detail: `${why} → 改用內建「${resolved.baseId}」` });
        continue;
      }
      // builtin-first 且找不到相近素材：保留 AI 的圖並盡量修正，總比消失好
      out[key] = tagSvgSource(autoFixSvg(clean, report), 'ai:lowq');
      notes.push({ key, action: 'fixed-ai', detail: `品質不佳（${why}）但庫內沒有相近素材，已盡量修正後保留` });
      continue;
    }
    const fixed = report.issues.length > 0 ? autoFixSvg(clean, report) : clean;
    out[key] = tagSvgSource(fixed, 'ai');
    notes.push({ key, action: report.issues.length > 0 ? 'fixed-ai' : 'kept-ai', detail: report.issues.map((x) => x.message).join('；') || '通過品質檢查' });
  }

  // 2) 角色配方 → 組合器（優先權高於同名的 AI 手繪）
  if (rawCharacters && typeof rawCharacters === 'object' && !Array.isArray(rawCharacters)) {
    for (const [rawKey, rawRecipe] of Object.entries(rawCharacters as Record<string, unknown>)) {
      const key = String(rawKey).trim();
      if (!key || protectedKeys.has(key)) continue;
      const { recipe, warnings } = normalizeRecipe(typeof rawRecipe === 'string' ? { base: rawRecipe } : rawRecipe);
      const big = Boolean(rawRecipe && typeof rawRecipe === 'object' && (rawRecipe as Record<string, unknown>).size === 48);
      out[key] = composeCharacterSvg(recipe, { size: big ? 48 : 32, srcTag: 'composer' });
      // 程式有用到 _f2 時才附上走路第二格（避免多佔掌機空間），可用 d.bitmap(key + "_f2", ...) 做兩格動畫
      if (result.code.includes('_f2')) out[`${key}_f2`] = composeCharacterSvg(recipe, { size: big ? 48 : 32, frame: 1, srcTag: 'composer' });
      notes.push({ key, action: 'composed', detail: warnings.join('；') || '由角色組合器產生' });
    }
  }

  const svgAssets = Object.keys(out).length > 0 ? out : undefined;
  const next: LlmGenerationResult = { ...result, svgAssets };
  next.assetUsage = buildAssetUsageReport(next.code, svgAssets);
  return { result: next, notes };
}

const EMPTY_COUNTS = (): Record<AssetOrigin, number> => ({ library: 0, composer: 0, 'ai-drawn': 0, fallback: 0, 'kid-drawing': 0 });

function isKidDrawingSvg(svg: string): boolean {
  // drawingProcessor 產生的是純 <rect> 像素格，且沒有來源標記
  return !/<(path|circle|ellipse|polygon)\b/i.test(svg) && (svg.match(/<rect\b/gi) || []).length >= 12;
}

/** 由程式碼與 svgAssets 算出素材來源報告（純函式，可在任何時候對任何版本呼叫） */
export function buildAssetUsageReport(code: string, svgAssets?: Record<string, string>): AssetUsageReport {
  const items: AssetUsageItem[] = [];
  const custom = svgAssets || {};
  const nameOf = new Map(listLibraryEntries().map((e) => [e.id, e.name]));
  const used = extractUsedBitmapIds(code || '', Object.keys(custom));
  const seen = new Set<string>();

  for (const id of used) {
    const groupKey = id.replace(/_f2$/, '');
    if (seen.has(groupKey)) continue;
    const svg = custom[id] ?? custom[groupKey];
    if (typeof svg === 'string') {
      seen.add(groupKey);
      const tag = readSvgSource(svg);
      if (tag === 'composer') items.push({ key: groupKey, origin: 'composer', note: '角色組合器' });
      else if (tag?.startsWith('fallback:')) {
        const base = tag.slice(9);
        items.push({ key: groupKey, origin: 'fallback', name: nameOf.get(base), note: `AI 畫的圖不合格或不被允許，已換成內建的「${nameOf.get(base) || base}」` });
      } else if (tag === 'kid' || (!tag && isKidDrawingSvg(svg))) items.push({ key: groupKey, origin: 'kid-drawing', note: '小朋友自己畫的' });
      else items.push({ key: groupKey, origin: 'ai-drawn', note: tag === 'ai:lowq' ? 'AI 手繪（品質偏低，建議改用內建素材）' : 'AI 手繪' });
      continue;
    }
    const resolved = resolveAssetSync(id, true);
    if (!resolved) continue;
    seen.add(groupKey);
    if (resolved.exact) items.push({ key: groupKey, origin: 'library', name: nameOf.get(resolved.baseId) });
    else items.push({ key: groupKey, origin: 'fallback', name: nameOf.get(resolved.baseId), note: `找不到「${id}」，已自動改用最接近的「${nameOf.get(resolved.baseId) || resolved.baseId}」` });
  }

  const counts = EMPTY_COUNTS();
  for (const it of items) counts[it.origin]++;
  const parts: string[] = [];
  if (counts.library) parts.push(`內建素材 ${counts.library} 個`);
  if (counts.composer) parts.push(`組合器角色 ${counts.composer} 個`);
  if (counts['kid-drawing']) parts.push(`你自己畫的 ${counts['kid-drawing']} 個`);
  if (counts['ai-drawn']) parts.push(`AI 手繪 ${counts['ai-drawn']} 個`);
  if (counts.fallback) parts.push(`自動替換 ${counts.fallback} 個`);
  return { items, counts, summary: parts.length > 0 ? `這個作品用了：${parts.join('、')}` : '這個作品沒有使用貼圖素材' };
}
