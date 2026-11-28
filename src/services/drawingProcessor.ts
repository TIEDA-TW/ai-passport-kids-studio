import type { ArucoSheetLayout, DrawingRoleCategory } from '../types/app';
import {
  applyHomography,
  computeHomography,
  detectSheetFromImageData,
  type Point2D,
} from './arucoEngine';
import { SHEET_LAYOUTS, type NormalizedSheetSlot } from './arucoSheetGenerator';

// 魔法紙上畫作透視矯正、紙色自適應去背、色彩增強與 32x32 全彩 SVG 真跡編譯引擎

export interface ProcessedSlotResult {
  slotIndex: number;
  defaultAssetKey: string;
  defaultName: string;
  defaultCategory: DrawingRoleCategory;
  hintLabel: string;
  previewDataUrl: string;
  pixelSvg: string;
  inkCoverage: number;
  isEmpty: boolean;
}

export interface ProcessedScanResult {
  detected: boolean;
  fallbackMode: boolean;
  layout: ArucoSheetLayout;
  matchedIds: number[];
  slots: ProcessedSlotResult[];
}

// 依據偵測到的畫紙四角與標準化槽位座標，將原圖對應區域透視反投影裁切為 256x256 RGBA 陣列
export function warpBoxToRgba(
  srcRgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  sheetQuad: [Point2D, Point2D, Point2D, Point2D],
  normBox: { u0: number; v0: number; u1: number; v1: number },
  outSize = 256
): Uint8ClampedArray {
  // 先求標準矩形 [0..1]x[0..1] -> 原圖 sheetQuad 的單應性投影
  const hUnitToSrc = computeHomography(
    [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ],
    sheetQuad
  );

  // 向內縮 3% 安全邊距，徹底避開畫紙淡藍色虛線邊框
  const insetU = (normBox.u1 - normBox.u0) * 0.03;
  const insetV = (normBox.v1 - normBox.v0) * 0.03;
  const u0 = normBox.u0 + insetU;
  const v0 = normBox.v0 + insetV;
  const u1 = normBox.u1 - insetU;
  const v1 = normBox.v1 - insetV;

  const srcBoxCorners = [
    applyHomography(hUnitToSrc, u0, v0),
    applyHomography(hUnitToSrc, u1, v0),
    applyHomography(hUnitToSrc, u1, v1),
    applyHomography(hUnitToSrc, u0, v1),
  ];

  // 求輸出 256x256 -> 原圖局部區域的反向單應性投影
  const hOutToSrc = computeHomography(
    [
      { x: 0, y: 0 },
      { x: outSize, y: 0 },
      { x: outSize, y: outSize },
      { x: 0, y: outSize },
    ],
    srcBoxCorners
  );

  const out = new Uint8ClampedArray(outSize * outSize * 4);
  for (let y = 0; y < outSize; y++) {
    for (let x = 0; x < outSize; x++) {
      const sp = applyHomography(hOutToSrc, x + 0.5, y + 0.5);
      const sx = Math.max(0, Math.min(srcW - 1.001, sp.x));
      const sy = Math.max(0, Math.min(srcH - 1.001, sp.y));
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const fx = sx - x0;
      const fy = sy - y0;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x0 + 1) * 4;
      const i01 = ((y0 + 1) * srcW + x0) * 4;
      const i11 = ((y0 + 1) * srcW + x0 + 1) * 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const dstIdx = (y * outSize + x) * 4;
      out[dstIdx] = Math.round(srcRgba[i00] * w00 + srcRgba[i10] * w10 + srcRgba[i01] * w01 + srcRgba[i11] * w11);
      out[dstIdx + 1] = Math.round(srcRgba[i00 + 1] * w00 + srcRgba[i10 + 1] * w10 + srcRgba[i01 + 1] * w01 + srcRgba[i11 + 1] * w11);
      out[dstIdx + 2] = Math.round(srcRgba[i00 + 2] * w00 + srcRgba[i10 + 2] * w10 + srcRgba[i01 + 2] * w01 + srcRgba[i11 + 2] * w11);
      out[dstIdx + 3] = 255;
    }
  }
  return out;
}

function medianOf(arr: number[]): number {
  if (arr.length === 0) return 245;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

// 紙色自適應去背＋色彩鮮豔度增強＋自動緊湊置中裁切
export function removePaperBackgroundAndEnhance(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  threshold = 38
): { croppedRgba: Uint8ClampedArray; inkCoverage: number; isEmpty: boolean } {
  // 1. 取外圍 6px 邊緣的中位數 RGB 作為紙張環境底色
  const rSamples: number[] = [];
  const gSamples: number[] = [];
  const bSamples: number[] = [];
  const borderPad = Math.max(2, Math.min(8, Math.floor(width * 0.04)));

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x < borderPad || x >= width - borderPad || y < borderPad || y >= height - borderPad) {
        const i = (y * width + x) * 4;
        if (rgba[i + 3] > 20) {
          rSamples.push(rgba[i]);
          gSamples.push(rgba[i + 1]);
          bSamples.push(rgba[i + 2]);
        }
      }
    }
  }

  const pr = medianOf(rSamples);
  const pg = medianOf(gSamples);
  const pb = medianOf(bSamples);
  const paperLuma = pr * 0.299 + pg * 0.587 + pb * 0.114;

  const mask = new Uint8Array(width * height);
  const work = new Uint8ClampedArray(rgba.length);

  // 2. 逐像素紙底分離與色彩鮮豔度增強
  for (let p = 0; p < width * height; p++) {
    const i = p * 4;
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const a = rgba[i + 3];
    if (a < 40) continue;

    const dr = r - pr;
    const dg = g - pg;
    const db = b - pb;
    const distPaper = Math.sqrt(dr * dr + dg * dg + db * db);
    const avgD = (dr + dg + db) / 3;
    // 計算「相對於紙底色」的色相偏移（抗室內暖黃燈光把白紙染黃造成誤判）
    const chromaDiffFromPaper = Math.max(
      Math.abs(dr - avgD),
      Math.abs(dg - avgD),
      Math.abs(db - avgD)
    );
    const luma = r * 0.299 + g * 0.587 + b * 0.114;
    const lumaDrop = paperLuma - luma;

    // 判斷是否為紙張底色、輕微陰影或印刷淡藍虛線殘留
    const isLightCyanGuide = r > 155 && g > 200 && b > 228 && b - r > 28;
    const isPaperPixel =
      isLightCyanGuide ||
      (distPaper < threshold &&
        chromaDiffFromPaper < Math.max(18, threshold * 0.55) &&
        lumaDrop < threshold * 0.82) ||
      (luma > paperLuma - threshold * 0.35 && chromaDiffFromPaper < 16);

    if (isPaperPixel) continue;

    // 適度增強飽和度與深色筆跡對比（確保畫到 240x320 小螢幕依然亮眼飽滿）
    const avg = (r + g + b) / 3;
    const boost = 1.24;
    const nr = Math.max(0, Math.min(255, Math.round(avg + (r - avg) * boost)));
    const ng = Math.max(0, Math.min(255, Math.round(avg + (g - avg) * boost)));
    const nb = Math.max(0, Math.min(255, Math.round(avg + (b - avg) * boost)));

    work[i] = nr;
    work[i + 1] = ng;
    work[i + 2] = nb;
    work[i + 3] = 255;
    mask[p] = 1;
  }

  // 3. 3x3 孤點噪聲濾除並計算緊湊包圍盒
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  let fgCount = 0;

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const p = y * width + x;
      if (!mask[p]) continue;
      const neighbors =
        mask[p - 1] +
        mask[p + 1] +
        mask[p - width] +
        mask[p + width] +
        mask[p - width - 1] +
        mask[p - width + 1] +
        mask[p + width - 1] +
        mask[p + width + 1];
      if (neighbors < 2) {
        work[p * 4 + 3] = 0;
        continue;
      }
      fgCount++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  const inkCoverage = fgCount / (width * height);
  if (fgCount < 16 || inkCoverage < 0.005 || maxX <= minX || maxY <= minY) {
    return {
      croppedRgba: new Uint8ClampedArray(width * height * 4),
      inkCoverage,
      isEmpty: true,
    };
  }

  // 4. 依最大邊等比縮放並置中填入正方畫布（保留 8% 內距）
  const out = new Uint8ClampedArray(width * height * 4);
  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  const targetMax = Math.round(width * 0.84);
  const scale = targetMax / Math.max(bw, bh);
  const dstW = Math.max(1, Math.round(bw * scale));
  const dstH = Math.max(1, Math.round(bh * scale));
  const offX = Math.floor((width - dstW) / 2);
  const offY = Math.floor((height - dstH) / 2);

  for (let dy = 0; dy < dstH; dy++) {
    const sy = Math.min(maxY, minY + Math.floor(dy / scale));
    for (let dx = 0; dx < dstW; dx++) {
      const sx = Math.min(maxX, minX + Math.floor(dx / scale));
      const si = (sy * width + sx) * 4;
      if (work[si + 3] < 128) continue;
      const di = ((offY + dy) * width + (offX + dx)) * 4;
      out[di] = work[si];
      out[di + 1] = work[si + 1];
      out[di + 2] = work[si + 2];
      out[di + 3] = 255;
    }
  }

  return { croppedRgba: out, inkCoverage, isEmpty: false };
}

function rgbToHex(r: number, g: number, b: number): string {
  return (
    '#' +
    r.toString(16).padStart(2, '0') +
    g.toString(16).padStart(2, '0') +
    b.toString(16).padStart(2, '0')
  );
}

// 將去背置中的 RGBA 畫作採樣降維為 32x32 並編譯成 RLE 輕量 SVG 字串
export function rgbaToPixelArtSvg(rgba: Uint8ClampedArray, srcSize = 256, outGrid = 32): string {
  const block = Math.max(1, Math.floor(srcSize / outGrid));
  const grid: Array<[number, number, number] | null> = new Array(outGrid * outGrid).fill(null);

  for (let gy = 0; gy < outGrid; gy++) {
    for (let gx = 0; gx < outGrid; gx++) {
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let cnt = 0;
      for (let by = 0; by < block; by++) {
        const sy = gy * block + by;
        for (let bx = 0; bx < block; bx++) {
          const sx = gx * block + bx;
          const idx = (sy * srcSize + sx) * 4;
          if (rgba[idx + 3] >= 128) {
            rSum += rgba[idx];
            gSum += rgba[idx + 1];
            bSum += rgba[idx + 2];
            cnt++;
          }
        }
      }
      // 區塊內不透明像素達 22% 即保留（避免細筆畫斷線）
      if (cnt >= Math.max(1, Math.floor(block * block * 0.22))) {
        // 色彩微量化為每通道 64 級，提升相鄰合併率縮小 SVG 體積
        const qr = Math.min(255, Math.round(rSum / cnt / 16) * 16);
        const qg = Math.min(255, Math.round(gSum / cnt / 16) * 16);
        const qb = Math.min(255, Math.round(bSum / cnt / 16) * 16);
        grid[gy * outGrid + gx] = [qr, qg, qb];
      }
    }
  }

  const rects: string[] = [];
  for (let gy = 0; gy < outGrid; gy++) {
    let gx = 0;
    while (gx < outGrid) {
      const col = grid[gy * outGrid + gx];
      if (!col) {
        gx++;
        continue;
      }
      const hex = rgbToHex(col[0], col[1], col[2]);
      let run = 1;
      while (gx + run < outGrid) {
        const next = grid[gy * outGrid + gx + run];
        if (!next || rgbToHex(next[0], next[1], next[2]) !== hex) break;
        run++;
      }
      rects.push(`<rect x="${gx}" y="${gy}" width="${run}" height="1" fill="${hex}"/>`);
      gx += run;
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${outGrid} ${outGrid}">${rects.join('')}</svg>`;
}

export function rgbaToPngDataUrl(rgba: Uint8ClampedArray, width: number, height: number): string {
  if (
    typeof document === 'undefined' ||
    (typeof navigator !== 'undefined' && navigator.userAgent.includes('jsdom'))
  ) {
    return '';
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    const imgData = new ImageData(new Uint8ClampedArray(rgba), width, height);
    ctx.putImageData(imgData, 0, 0);
    return canvas.toDataURL('image/png');
  } catch {
    return '';
  }
}

export async function fileToImageData(file: File | Blob): Promise<ImageData> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('圖片讀取失敗，請換一張清晰的相片再試試！'));
      el.src = url;
    });
    const maxDim = 1800;
    const scale = Math.max(img.width, img.height) > maxDim ? maxDim / Math.max(img.width, img.height) : 1;
    const w = Math.max(32, Math.round(img.width * scale));
    const h = Math.max(32, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('無法建立 Canvas 環境');
    ctx.drawImage(img, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function processSingleRegion(
  srcRgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  quad: [Point2D, Point2D, Point2D, Point2D],
  slot: NormalizedSheetSlot,
  threshold: number
): ProcessedSlotResult {
  const outSize = 256;
  const warped = warpBoxToRgba(srcRgba, srcW, srcH, quad, slot, outSize);
  const { croppedRgba, inkCoverage, isEmpty } = removePaperBackgroundAndEnhance(
    warped,
    outSize,
    outSize,
    threshold
  );
  const previewDataUrl = isEmpty ? '' : rgbaToPngDataUrl(croppedRgba, outSize, outSize);
  const pixelSvg = isEmpty
    ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"/>`
    : rgbaToPixelArtSvg(croppedRgba, outSize, 32);

  return {
    slotIndex: slot.slotIndex,
    defaultAssetKey: slot.defaultAssetKey,
    defaultName: slot.defaultName,
    defaultCategory: slot.defaultCategory,
    hintLabel: slot.hintLabel,
    previewDataUrl,
    pixelSvg,
    inkCoverage,
    isEmpty,
  };
}

// 完整端到端影像處理：偵測 ArUco 畫紙（或無標記時啟動置中智慧裁切）→ 去背 → 32x32 SVG 編譯
export async function processUploadedDrawingImage(
  imgData: Pick<ImageData, 'data' | 'width' | 'height'>,
  threshold = 38
): Promise<ProcessedScanResult> {
  const detection = detectSheetFromImageData(imgData.data, imgData.width, imgData.height);

  if (detection.detected && detection.sheetQuad) {
    const spec = SHEET_LAYOUTS[detection.layout];
    const slots = spec.slots.map((slot) =>
      processSingleRegion(imgData.data, imgData.width, imgData.height, detection.sheetQuad!, slot, threshold)
    );
    return {
      detected: true,
      fallbackMode: false,
      layout: detection.layout,
      matchedIds: detection.matchedIds,
      slots,
    };
  }

  // 保底模式：若沒印畫紙直接拍白紙，取原圖中央 82% 最大正方區域進行去背與編譯
  const minSide = Math.min(imgData.width, imgData.height);
  const cropSide = Math.round(minSide * 0.82);
  const x0 = Math.floor((imgData.width - cropSide) / 2);
  const y0 = Math.floor((imgData.height - cropSide) / 2);
  const fallbackQuad: [Point2D, Point2D, Point2D, Point2D] = [
    { x: x0, y: y0 },
    { x: x0 + cropSide, y: y0 },
    { x: x0 + cropSide, y: y0 + cropSide },
    { x: x0, y: y0 + cropSide },
  ];
  const slot: NormalizedSheetSlot = {
    slotIndex: 0,
    defaultAssetKey: 'custom_hero_draw',
    defaultName: '手繪主角',
    defaultCategory: 'hero',
    hintLabel: '智慧置中裁切結果',
    u0: 0,
    v0: 0,
    u1: 1,
    v1: 1,
  };

  return {
    detected: false,
    fallbackMode: true,
    layout: 'single',
    matchedIds: detection.matchedIds,
    slots: [processSingleRegion(imgData.data, imgData.width, imgData.height, fallbackQuad, slot, threshold)],
  };
}
