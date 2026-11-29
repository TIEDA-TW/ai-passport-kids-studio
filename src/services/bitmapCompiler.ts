import { hasCatalogAssetSync, loadAssetCatalog, resolveAssetSync, type ResolvedAsset } from './assetCatalog';
import { encodeSpriteRows, type IndexedSprite } from './spritePack';
import { stripPythonComments } from './fontCompiler';

// 零伺服器瀏覽器端 SVG 淨化與全彩掌機 RGB565+RLE 貼圖編譯器
// 輸出緊湊單列式 RLE 格式，專為 ESP32-C3 32px 條帶雙緩衝直繪與 Web Canvas 1:1 渲染設計

export interface CompiledBitmap {
  id: string;
  width: number;
  height: number;
  hex: string;
  palette565: number[]; // index 0 = 透明，1..31 = RGB565 顏色
  rowsRle: number[][]; // 每列由 ((runLen - 1) << 5) | colorIdx 位元組構成
}

// 嚴格淨化 AI 生成的 SVG，防止任何 XSS 或外部網路請求
export function sanitizeSvg(rawSvg: string): string {
  let clean = String(rawSvg || '').trim();
  clean = clean
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object[\s\S]*?<\/object>/gi, '')
    .replace(/<embed[\s\S]*?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(?:xlink:)?href\s*=\s*(?:"(?:javascript:|https?:|data:)[^"]*"|'(?:javascript:|https?:|data:)[^']*')/gi, '');

  if (!/<svg[\s>]/i.test(clean)) {
    clean = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${clean}</svg>`;
  } else {
    if (!/xmlns=/i.test(clean)) {
      clean = clean.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    }
    if (!/viewBox=/i.test(clean)) {
      clean = clean.replace(/<svg/i, '<svg viewBox="0 0 32 32"');
    }
  }
  return clean;
}

// 擷取程式碼中所有實際呼叫或參照到的內建/自訂貼圖 ID（支援變數與 list 內字串字面值）
export function extractUsedBitmapIds(
  code: string,
  extraKeys?: string[]
): string[] {
  const stripped = stripPythonComments(code);
  const seen = new Set<string>();
  const directRe = /\.(?:asset|bitmap)\s*\(\s*(['"])([^'"\n\r]+)\1/g;
  for (const m of stripped.matchAll(directRe)) {
    const id = m[2].trim();
    if (id) seen.add(id);
  }
  const extraSet = extraKeys ? new Set(extraKeys) : null;
  const anyStrRe = /(['"])([a-zA-Z0-9_-]{3,48})\1/g;
  for (const m of stripped.matchAll(anyStrRe)) {
    const cand = m[2];
    if (hasCatalogAssetSync(cand) || (extraSet && extraSet.has(cand))) {
      seen.add(cand);
    }
  }
  return Array.from(seen);
}

export function detectSvgTargetSize(svg: string): { width: number; height: number } {
  const vb = svg.match(/viewBox\s*=\s*["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i);
  if (vb) {
    const vw = Number(vb[1]);
    const vh = Number(vb[2]);
    if (vw >= 56 && vh >= 56) return { width: 64, height: 64 };
    if (vw >= 40 && vh >= 40) return { width: 48, height: 48 };
  }
  return { width: 32, height: 32 };
}

function rgb888To565(r: number, g: number, b: number): number {
  return ((r & 0xf8) << 8) | ((g & 0xfc) << 3) | (b >> 3);
}

function rgb565To888(c: number): [number, number, number] {
  const r = Math.round(((c >> 11) & 0x1f) * (255 / 31));
  const g = Math.round(((c >> 5) & 0x3f) * (255 / 63));
  const b = Math.round((c & 0x1f) * (255 / 31));
  return [r, g, b];
}

// 將 RGBA 像素陣列量化至最多 31 色 RGB565 + 透明，並壓縮成每列 RLE 位元組與 Hex 字串
export function encodeRgbaToCompiledBitmap(
  id: string,
  width: number,
  height: number,
  rgba: Uint8ClampedArray
): CompiledBitmap {
  const counts = new Map<number, number>();
  const pixelCount = width * height;
  const raw565 = new Int32Array(pixelCount);

  for (let i = 0; i < pixelCount; i++) {
    const off = i * 4;
    const a = rgba[off + 3];
    if (a < 110) {
      raw565[i] = -1;
      continue;
    }
    const c565 = rgb888To565(rgba[off], rgba[off + 1], rgba[off + 2]);
    raw565[i] = c565;
    counts.set(c565, (counts.get(c565) || 0) + 1);
  }

  // 選出最高頻的 31 種顏色作為調色盤 (index 1..31, 0 保留給透明)
  const sortedColors = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 31)
    .map(([c]) => c);

  const palette565 = [0, ...sortedColors];
  const colorToIdx = new Map<number, number>();
  const paletteRgb: Array<[number, number, number]> = [[0, 0, 0]];
  for (let idx = 1; idx < palette565.length; idx++) {
    colorToIdx.set(palette565[idx], idx);
    paletteRgb.push(rgb565To888(palette565[idx]));
  }

  const findNearestIdx = (c565: number): number => {
    const exact = colorToIdx.get(c565);
    if (exact !== undefined) return exact;
    const [tr, tg, tb] = rgb565To888(c565);
    let bestIdx = 1;
    let bestDist = Infinity;
    for (let idx = 1; idx < paletteRgb.length; idx++) {
      const [pr, pg, pb] = paletteRgb[idx];
      const d = (tr - pr) ** 2 + (tg - pg) ** 2 + (tb - pb) ** 2;
      if (d < bestDist) {
        bestDist = d;
        bestIdx = idx;
      }
    }
    colorToIdx.set(c565, bestIdx);
    return bestIdx;
  };

  // 每列編碼成 RLE 位元組：bits[7:5] = run_len - 1 (1..8), bits[4:0] = color_idx (0..31)
  const rowsRle: number[][] = [];
  const bytes: number[] = [width & 0xff, height & 0xff, sortedColors.length & 0xff];

  for (const c of sortedColors) {
    bytes.push((c >> 8) & 0xff, c & 0xff);
  }

  for (let y = 0; y < height; y++) {
    const rowBytes: number[] = [];
    let x = 0;
    while (x < width) {
      const val = raw565[y * width + x];
      const idx = val < 0 ? 0 : findNearestIdx(val);
      let run = 1;
      while (x + run < width && run < 8) {
        const nextVal = raw565[y * width + x + run];
        const nextIdx = nextVal < 0 ? 0 : findNearestIdx(nextVal);
        if (nextIdx !== idx) break;
        run++;
      }
      rowBytes.push((((run - 1) & 0x07) << 5) | (idx & 0x1f));
      x += run;
    }
    rowsRle.push(rowBytes);
    bytes.push(rowBytes.length & 0xff, ...rowBytes);
  }

  const hex = bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
  return {
    id,
    width,
    height,
    hex,
    palette565,
    rowsRle,
  };
}

// 在無瀏覽器 Canvas 或 jsdom 測試環境中，依 SVG 內含色碼產生確定性測試貼圖
function rasterizeFallbackPixels(svg: string, width: number, height: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const hexColors = Array.from(svg.matchAll(/#([0-9a-fA-F]{6})\b/g)).map((m) => parseInt(m[1], 16));
  const mainCol = hexColors[0] ?? 0xfb923c;
  const accentCol = hexColors[1] ?? 0x451a03;
  const cx = width / 2;
  const cy = height / 2;
  const rOuter = width * 0.38;
  const rInner = width * 0.28;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dist = Math.hypot(x - cx + 0.5, y - cy + 0.5);
      if (dist <= rOuter) {
        const col = dist > rInner ? accentCol : mainCol;
        const off = (y * width + x) * 4;
        rgba[off] = (col >> 16) & 0xff;
        rgba[off + 1] = (col >> 8) & 0xff;
        rgba[off + 2] = col & 0xff;
        rgba[off + 3] = 255;
      }
    }
  }
  return rgba;
}

const compiledBitmapMemo = new Map<string, CompiledBitmap>();

// 透過瀏覽器離屏 Canvas 將淨化後 SVG 光柵化並壓縮為掌機貼圖
/** 角色組合器輸出的貼圖邊長：與內建角色的 "_big" 版本相同，放在同一個畫面才會一樣大 */
export const COMPOSER_SPRITE_SIZE = 48;
const PIXEL_ART_SUPERSAMPLE = 8;

export function isComposerSvg(svg: string): boolean {
  const root = String(svg || '').match(/<svg\b[^>]*>/i)?.[0] || '';
  return /\sdata-src\s*=\s*"composer"/i.test(root);
}

/**
 * 把超取樣的 RGBA 影像縮成「像素貼圖」：與 scripts/build-sprites.py 處理參考圖的方法相同
 * （外框保留、填色不被外框染髒、alpha 二值化、清除碎點），讓組合器畫的角色和內建素材有同樣的像素筆觸。
 * @param src 邊長為 n*ss 的 RGBA（未預乘）
 */
export function pixelateRgba(src: Uint8ClampedArray, n: number, ss: number): Uint8ClampedArray {
  const big = n * ss;
  const out = new Uint8ClampedArray(n * n * 4);
  const opaque = new Uint8Array(n * n);
  const darkFrac = new Float32Array(n * n);
  const darkRgb = new Float32Array(n * n * 3);
  const lightRgb = new Float32Array(n * n * 3);
  const hasLight = new Uint8Array(n * n);
  const hasDark = new Uint8Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let alphaSum = 0;
      let nOp = 0;
      let nDark = 0;
      let nLight = 0;
      const d = [0, 0, 0];
      const l = [0, 0, 0];
      for (let sy = 0; sy < ss; sy++) {
        let off = ((y * ss + sy) * big + x * ss) * 4;
        for (let sx = 0; sx < ss; sx++, off += 4) {
          const a = src[off + 3];
          alphaSum += a;
          if (a <= 127) continue;
          nOp++;
          const r = src[off];
          const g = src[off + 1];
          const b = src[off + 2];
          if (0.299 * r + 0.587 * g + 0.114 * b < 0.3 * 255) {
            nDark++;
            d[0] += r;
            d[1] += g;
            d[2] += b;
          } else {
            nLight++;
            l[0] += r;
            l[1] += g;
            l[2] += b;
          }
        }
      }
      const i = y * n + x;
      opaque[i] = alphaSum / (ss * ss) >= 127.5 ? 1 : 0;
      darkFrac[i] = nOp ? nDark / nOp : 0;
      hasDark[i] = nDark > 0 ? 1 : 0;
      hasLight[i] = nLight > 0 ? 1 : 0;
      for (let c = 0; c < 3; c++) {
        darkRgb[i * 3 + c] = nDark ? d[c] / nDark : 0;
        lightRgb[i * 3 + c] = nLight ? l[c] / nLight : 0;
      }
    }
  }
  const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= n || y >= n ? 0 : opaque[y * n + x]);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      if (!opaque[i]) continue;
      const edge = !(at(x, y - 1) && at(x, y + 1) && at(x - 1, y) && at(x + 1, y));
      const useDark = (hasDark[i] && darkFrac[i] >= (edge ? 0.22 : 0.46)) || !hasLight[i];
      const srcRgb = useDark ? darkRgb : lightRgb;
      out[i * 4] = Math.round(srcRgb[i * 3]);
      out[i * 4 + 1] = Math.round(srcRgb[i * 3 + 1]);
      out[i * 4 + 2] = Math.round(srcRgb[i * 3 + 2]);
      out[i * 4 + 3] = 255;
    }
  }
  // 清除 2～4 點以下的孤立碎點（8 連通）
  const limit = n <= 32 ? 2 : 4;
  const seen = new Uint8Array(n * n);
  for (let start = 0; start < n * n; start++) {
    if (!out[start * 4 + 3] || seen[start]) continue;
    const comp: number[] = [];
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const cur = stack.pop() as number;
      comp.push(cur);
      const cx = cur % n;
      const cy = (cur - cx) / n;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= n || ny >= n) continue;
          const ni = ny * n + nx;
          if (out[ni * 4 + 3] && !seen[ni]) {
            seen[ni] = 1;
            stack.push(ni);
          }
        }
      }
    }
    if (comp.length <= limit) for (const ci of comp) out[ci * 4 + 3] = 0;
  }
  return out;
}

export async function rasterizeSvgToBitmap(id: string, rawSvg: string): Promise<CompiledBitmap> {
  const safeSvg = sanitizeSvg(rawSvg);
  // 組合器角色：一律輸出 48px，並以超取樣 + 像素化處理，筆觸與內建素材一致
  const composer = isComposerSvg(safeSvg);
  const { width, height } = composer ? { width: COMPOSER_SPRITE_SIZE, height: COMPOSER_SPRITE_SIZE } : detectSvgTargetSize(safeSvg);
  const memoKey = `${id}:${width}x${height}:${safeSvg}`;
  const memoHit = compiledBitmapMemo.get(memoKey);
  if (memoHit) return memoHit;

  if (
    typeof document === 'undefined' ||
    typeof Image === 'undefined' ||
    (typeof navigator !== 'undefined' && navigator.userAgent.includes('jsdom'))
  ) {
    const rgba = rasterizeFallbackPixels(safeSvg, width, height);
    const compiled = encodeRgbaToCompiledBitmap(id, width, height, rgba);
    compiledBitmapMemo.set(memoKey, compiled);
    return compiled;
  }

  const ss = composer ? PIXEL_ART_SUPERSAMPLE : 1;
  // 超取樣時明確指定 SVG 的輸出尺寸，確保瀏覽器以向量重新繪製而不是放大點陣
  const drawSvg = composer ? safeSvg.replace(/<svg\b/i, `<svg width="${width * ss}" height="${height * ss}"`) : safeSvg;
  const blob = new Blob([drawSvg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`SVG 圖片解析失敗: ${id}`));
      el.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = width * ss;
    canvas.height = height * ss;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('無法取得 Canvas 2D 環境');
    }
    ctx.clearRect(0, 0, width * ss, height * ss);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(img, 0, 0, width * ss, height * ss);
    const rawData = ctx.getImageData(0, 0, width * ss, height * ss).data;
    const imgData = composer ? pixelateRgba(rawData, width, ss) : rawData;
    const compiled = encodeRgbaToCompiledBitmap(id, width, height, imgData);
    if (compiledBitmapMemo.size > 256) compiledBitmapMemo.clear();
    compiledBitmapMemo.set(memoKey, compiled);
    return compiled;
  } catch {
    const rgba = rasterizeFallbackPixels(safeSvg, width, height);
    return encodeRgbaToCompiledBitmap(id, width, height, rgba);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// 內建點陣素材：索引圖直接編成掌機貼圖位元組（不經過 Canvas，模擬器與實機 .bin 逐位元組相同）
export function compileIndexedSprite(id: string, sprite: IndexedSprite): CompiledBitmap {
  const rowsRle = encodeSpriteRows(sprite);
  const colors = sprite.palette565.slice(1);
  const bytes: number[] = [sprite.width & 0xff, sprite.height & 0xff, colors.length & 0xff];
  for (const c of colors) bytes.push((c >> 8) & 0xff, c & 0xff);
  for (const row of rowsRle) bytes.push(row.length & 0xff, ...row);
  return {
    id,
    width: sprite.width,
    height: sprite.height,
    hex: bytes.map((b) => b.toString(16).padStart(2, '0')).join(''),
    palette565: sprite.palette565.slice(),
    rowsRle,
  };
}

/** 自訂貼圖若只是「指向內建素材的別名」（例如 AI 手繪不合格時的替代品），回傳它指向的素材 ID */
export function readSvgAssetRef(svg: string): string | null {
  const root = String(svg || '').match(/<svg\b[^>]*>/i)?.[0] || '';
  return root.match(/\sdata-ref\s*=\s*"([a-z0-9_]+)"/i)?.[1] ?? null;
}

// 掃描 main.py 與客製 SVG 資產，只編譯實際使用到的貼圖（內建素材、角色配方、手繪 SVG 與小朋友的畫）
export async function compileBitmapsForApp(
  mainPy: string,
  customSvgAssets?: Record<string, string>
): Promise<Record<string, CompiledBitmap>> {
  await loadAssetCatalog();
  const extraKeys = customSvgAssets ? Object.keys(customSvgAssets) : undefined;
  const usedIds = extractUsedBitmapIds(mainPy, extraKeys);
  const allTargets = new Map<string, string | IndexedSprite>();
  const targetOf = (resolved: ResolvedAsset): string | IndexedSprite => resolved.sprite ?? resolved.svg;
  const customTarget = (svg: string): string | IndexedSprite => {
    const ref = readSvgAssetRef(svg);
    const resolved = ref ? resolveAssetSync(ref, true) : null;
    return resolved ? targetOf(resolved) : svg;
  };

  for (const id of usedIds) {
    if (customSvgAssets && typeof customSvgAssets[id] === 'string' && customSvgAssets[id].trim()) {
      allTargets.set(id, customTarget(customSvgAssets[id]));
    } else {
      // 寬鬆解析：ID 多了看不懂的字尾、或 AI 自己編了不存在的 ID 時，改用最接近的內建素材，避免畫面出現空框
      const builtIn = resolveAssetSync(id, true);
      if (builtIn) {
        allTargets.set(id, targetOf(builtIn));
      }
    }
  }

  // 程式用字串相加切換動畫格／大圖（例如 hero + "_f2"）時，靜態分析看不到完整 ID，這裡主動補上變體
  for (const suffix of ['_f2', '_big', '_big_f2']) {
    if (!mainPy.includes(`"${suffix}"`) && !mainPy.includes(`'${suffix}'`)) continue;
    for (const id of usedIds) {
      // 只替「角色」補變體（動物／人物／怪物／貓）：道具與場景小物很少做動畫，全部補會白白佔用掌機記憶體
      if (!/^(ani|hero|mon|cat)_/.test(id)) continue;
      if (/_f2$/.test(id) || (/_big$/.test(id) && suffix !== '_f2') || allTargets.has(id + suffix) || !hasCatalogAssetSync(id)) continue;
      if (customSvgAssets && typeof customSvgAssets[id] === 'string') continue;
      const variant = resolveAssetSync(id + suffix, true);
      if (variant) allTargets.set(id + suffix, targetOf(variant));
    }
  }

  // 若 customSvgAssets 中有被字串拼組使用的 key（雖不在靜態分析內），也一併納入編譯
  if (customSvgAssets) {
    for (const [key, svg] of Object.entries(customSvgAssets)) {
      if (!allTargets.has(key) && typeof svg === 'string' && svg.trim()) {
        allTargets.set(key, customTarget(svg));
      }
    }
  }

  const out: Record<string, CompiledBitmap> = {};
  const entries = Array.from(allTargets.entries());
  const compiledList = await Promise.all(
    entries.map(([id, target]) => (typeof target === 'string' ? rasterizeSvgToBitmap(id, target) : Promise.resolve(compileIndexedSprite(id, target))))
  );
  for (const item of compiledList) {
    out[item.id] = item;
  }
  return out;
}

// 產生 ESP32-C3 VFS 使用的 asset_cache.py
export function generateAssetCachePy(bitmaps: Record<string, CompiledBitmap>): string {
  const entries = Object.values(bitmaps)
    .map((bmp) => `    ${JSON.stringify(bmp.id)}: "${bmp.hex}",`)
    .join('\n');
  return `# -*- coding: utf-8 -*-\n# 自動子集化全彩掌機 RLE 貼圖快取\nBITMAPS = {\n${entries}\n}\n`;
}
