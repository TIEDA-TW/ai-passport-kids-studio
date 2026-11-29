// 點陣素材包（public/assets/sprites.v1.json）的解碼與像素級加工
// 素材包由 scripts/build-sprites.py 從參考圖轉出，每個 id 有 32×32 與 48×48 兩個尺寸，
// 位元組格式與 bitmapCompiler 的 CompiledBitmap 完全相同（寬、高、色數、RGB565 調色盤、逐列 RLE）。
// 這裡只處理「索引圖」：解碼、第二格動畫（壓扁彈跳）、疊配件層、轉成預覽用 SVG。
// 全部是純函式、不需要 Canvas，所以模擬器、實機 .bin 與測試環境拿到的是同一份像素。

export interface SpritePackData {
  version: number;
  sizes: number[];
  layerSizes: number[];
  sprites: Record<string, string[]>;
  layers: Record<string, string[]>;
}

/** 索引圖：pixels[y*width+x] = 調色盤索引（0 = 透明），palette565[0] 固定為 0 */
export interface IndexedSprite {
  width: number;
  height: number;
  palette565: number[];
  pixels: Uint8Array;
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

export function decodeSprite(b64: string): IndexedSprite | null {
  try {
    const raw = base64ToBytes(b64);
    const width = raw[0];
    const height = raw[1];
    const nCol = raw[2];
    let pos = 3;
    const palette565 = [0];
    for (let i = 0; i < nCol; i++) {
      palette565.push((raw[pos] << 8) | raw[pos + 1]);
      pos += 2;
    }
    const pixels = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      const rlen = raw[pos++];
      let x = 0;
      for (let k = 0; k < rlen; k++) {
        const b = raw[pos + k];
        const run = (b >> 5) + 1;
        const idx = b & 0x1f;
        for (let r = 0; r < run && x < width; r++) pixels[y * width + x++] = idx;
      }
      pos += rlen;
    }
    if (!width || !height || pos > raw.length) return null;
    return { width, height, palette565, pixels };
  } catch {
    return null;
  }
}

/** 逐列 RLE（每個位元組：高 3 位 = 連續長度-1，低 5 位 = 調色盤索引），與掌機 SDK 的解碼器一致 */
export function encodeSpriteRows(sprite: IndexedSprite): number[][] {
  const rows: number[][] = [];
  for (let y = 0; y < sprite.height; y++) {
    const row: number[] = [];
    let x = 0;
    while (x < sprite.width) {
      const v = sprite.pixels[y * sprite.width + x];
      let run = 1;
      while (x + run < sprite.width && run < 8 && sprite.pixels[y * sprite.width + x + run] === v) run++;
      row.push(((run - 1) << 5) | (v & 0x1f));
      x += run;
    }
    rows.push(row);
  }
  return rows;
}

/**
 * 第二格動畫：腳底不動、整體壓扁（32px 少 1 列、48px 少 2 列），做出走路／呼吸的彈跳感。
 * 做法是抽掉靠近中段的幾列再把上半部往下推，全程不重新取樣，所以外框線不會糊。
 */
export function squashFrame(sprite: IndexedSprite): IndexedSprite {
  const { width, height } = sprite;
  const drop = height >= 44 ? 2 : 1;
  const removed = new Set<number>();
  for (let i = 0; i < drop; i++) removed.add(Math.floor(height * (0.52 + i * 0.2)));
  const pixels = new Uint8Array(width * height);
  let dst = height - 1;
  for (let y = height - 1; y >= 0; y--) {
    if (removed.has(y)) continue;
    pixels.set(sprite.pixels.subarray(y * width, (y + 1) * width), dst * width);
    dst--;
  }
  return { width, height, palette565: sprite.palette565, pixels };
}

function dist565(a: number, b: number): number {
  const dr = ((a >> 11) & 31) - ((b >> 11) & 31);
  const dg = (((a >> 5) & 63) - ((b >> 5) & 63)) / 2;
  const db = (a & 31) - (b & 31);
  return dr * dr + dg * dg + db * db;
}

export type LayerAnchor = 'head-top' | 'head-side' | 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';

/** 把配件層疊到角色上（自動找頭頂位置；調色盤超過 31 色時改用最接近的既有顏色） */
export function compositeLayer(base: IndexedSprite, layer: IndexedSprite, anchor: LayerAnchor): IndexedSprite {
  const { width, height } = base;
  const palette565 = base.palette565.slice();
  const pixels = base.pixels.slice();
  const map = layer.palette565.map((c, i) => {
    if (i === 0) return 0;
    const exact = palette565.indexOf(c, 1);
    if (exact > 0) return exact;
    if (palette565.length < 32) {
      palette565.push(c);
      return palette565.length - 1;
    }
    let best = 1;
    let bestD = Infinity;
    for (let k = 1; k < palette565.length; k++) {
      const d = dist565(palette565[k], c);
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    }
    return best;
  });

  // 找主體的頭頂：最上方的不透明列，以及頂部 1/4 區域的水平重心
  let top = 0;
  outer: for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (base.pixels[y * width + x]) {
        top = y;
        break outer;
      }
    }
  }
  let sumX = 0;
  let cnt = 0;
  const band = Math.min(height, top + Math.max(3, Math.floor(height / 4)));
  for (let y = top; y < band; y++) {
    for (let x = 0; x < width; x++) {
      if (base.pixels[y * width + x]) {
        sumX += x;
        cnt++;
      }
    }
  }
  const headX = cnt ? Math.round(sumX / cnt) : Math.floor(width / 2);

  let ox = 0;
  let oy = 0;
  switch (anchor) {
    case 'head-top':
      ox = headX - Math.floor(layer.width / 2);
      oy = top - Math.floor(layer.height * 0.6);
      break;
    case 'head-side':
      ox = headX + Math.floor(layer.width * 0.1);
      oy = top - Math.floor(layer.height * 0.25);
      break;
    case 'top-right':
      ox = width - layer.width;
      break;
    case 'top-left':
      break;
    case 'bottom-right':
      ox = width - layer.width;
      oy = height - layer.height;
      break;
    case 'bottom-left':
      oy = height - layer.height;
      break;
  }
  ox = Math.max(0, Math.min(width - layer.width, ox));
  oy = Math.max(0, Math.min(height - layer.height, oy));
  for (let y = 0; y < layer.height; y++) {
    for (let x = 0; x < layer.width; x++) {
      const v = layer.pixels[y * layer.width + x];
      if (v) pixels[(oy + y) * width + ox + x] = map[v];
    }
  }
  return { width, height, palette565, pixels };
}

function css565(c: number): string {
  const r = Math.round(((c >> 11) & 0x1f) * (255 / 31));
  const g = Math.round(((c >> 5) & 0x3f) * (255 / 63));
  const b = Math.round((c & 0x1f) * (255 / 31));
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** 轉成預覽用 SVG（每段同色像素一個 path 片段；僅供介面顯示與總覽頁，不是掌機繪圖路徑） */
export function spriteToSvg(sprite: IndexedSprite): string {
  const runs: string[][] = sprite.palette565.map(() => []);
  for (let y = 0; y < sprite.height; y++) {
    let x = 0;
    while (x < sprite.width) {
      const v = sprite.pixels[y * sprite.width + x];
      let run = 1;
      while (x + run < sprite.width && sprite.pixels[y * sprite.width + x + run] === v) run++;
      if (v) runs[v].push(`M${x} ${y}h${run}v1h-${run}z`);
      x += run;
    }
  }
  const paths = runs.map((segs, i) => (i > 0 && segs.length ? `<path fill="${css565(sprite.palette565[i])}" d="${segs.join('')}"/>` : '')).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${sprite.width} ${sprite.height}" shape-rendering="crispEdges" data-src="sprite">${paths}</svg>`;
}
