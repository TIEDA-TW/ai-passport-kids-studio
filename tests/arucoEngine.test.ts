import { describe, expect, it } from 'vitest';
import {
  ARUCO_4X4_DICT,
  applyHomography,
  computeHomography,
  detectArucoMarkers,
  detectSheetFromImageData,
  getAllDictRotationsForTest,
  getMarkerGrid6x6,
} from '../src/services/arucoEngine';
import {
  MARKER_CENTER_MARGIN_X,
  MARKER_CENTER_MARGIN_Y,
  MARKER_DRAW_SIZE,
  SHEET_HEIGHT,
  SHEET_LAYOUTS,
  SHEET_WIDTH,
} from '../src/services/arucoSheetGenerator';

function popcount16(v: number): number {
  let x = v & 0xffff;
  let c = 0;
  while (x) {
    x &= x - 1;
    c++;
  }
  return c;
}

// 在純 Node/jsdom 環境合成含透視變形與偏暖光照的 A4 ArUco 測試影像 RGBA 陣列
function renderSyntheticWarpedSheet(
  layout: 'single' | 'quad',
  width = 620,
  height = 877
): { rgba: Uint8ClampedArray; width: number; height: number; expectedQuad: Array<{ x: number; y: number }> } {
  const rgba = new Uint8ClampedArray(width * height * 4);
  // 模擬偏暖米白紙色與柔和橫向光線漸層
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const shade = Math.round(248 - (x / width) * 18 - (y / height) * 12);
      const idx = (y * width + x) * 4;
      rgba[idx] = shade;
      rgba[idx + 1] = Math.max(0, shade - 5);
      rgba[idx + 2] = Math.max(0, shade - 16);
      rgba[idx + 3] = 255;
    }
  }

  // 目標稍微傾斜的透視四邊形（於合成照片中）
  const dstSheetCorners = [
    { x: width * 0.08, y: height * 0.07 },
    { x: width * 0.90, y: height * 0.10 },
    { x: width * 0.93, y: height * 0.91 },
    { x: width * 0.06, y: height * 0.89 },
  ];

  // A4 四角標記中心於畫紙上的標準座標
  const sheetCenters = [
    { x: MARKER_CENTER_MARGIN_X, y: MARKER_CENTER_MARGIN_Y },
    { x: SHEET_WIDTH - MARKER_CENTER_MARGIN_X, y: MARKER_CENTER_MARGIN_Y },
    { x: SHEET_WIDTH - MARKER_CENTER_MARGIN_X, y: SHEET_HEIGHT - MARKER_CENTER_MARGIN_Y },
    { x: MARKER_CENTER_MARGIN_X, y: SHEET_HEIGHT - MARKER_CENTER_MARGIN_Y },
  ];

  const H = computeHomography(sheetCenters, dstSheetCorners);
  const spec = SHEET_LAYOUTS[layout];

  spec.markerIds.forEach((id, mIdx) => {
    const grid = getMarkerGrid6x6(id);
    const cx = sheetCenters[mIdx].x;
    const cy = sheetCenters[mIdx].y;
    const half = MARKER_DRAW_SIZE / 2;
    const cell = MARKER_DRAW_SIZE / 6;

    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 6; c++) {
        if (grid[r][c] !== 0) continue;
        // 將黑格畫進透視影像裡
        const sx0 = cx - half + c * cell;
        const sy0 = cy - half + r * cell;
        for (let py = 0; py < cell; py += 1.5) {
          for (let px = 0; px < cell; px += 1.5) {
            const pt = applyHomography(H, sx0 + px, sy0 + py);
            const ix = Math.round(pt.x);
            const iy = Math.round(pt.y);
            for (let dy = -1; dy <= 1; dy++) {
              for (let dx = -1; dx <= 1; dx++) {
                const tx = ix + dx;
                const ty = iy + dy;
                if (tx >= 0 && tx < width && ty >= 0 && ty < height) {
                  const i = (ty * width + tx) * 4;
                  rgba[i] = 22;
                  rgba[i + 1] = 22;
                  rgba[i + 2] = 26;
                }
              }
            }
          }
        }
      }
    }
  });

  return { rgba, width, height, expectedQuad: dstSheetCorners };
}

describe('arucoEngine (純 TS 4x4 ArUco 偵測與透視幾何)', () => {
  it('8 組 4x4 ArUco 字典與全部 32 個旋轉樣式彼此漢明距離皆 >= 4', () => {
    expect(ARUCO_4X4_DICT.length).toBe(8);
    const allRotations = getAllDictRotationsForTest();
    expect(allRotations.length).toBe(32);

    let minDist = 16;
    for (let i = 0; i < allRotations.length; i++) {
      for (let j = i + 1; j < allRotations.length; j++) {
        const dist = popcount16(allRotations[i].bits ^ allRotations[j].bits);
        if (dist < minDist) minDist = dist;
      }
    }
    expect(minDist).toBeGreaterThanOrEqual(4);
  });

  it('能在微透視與暖光漸層的合成圖片精準辨識「單格大畫紙 (0~3)」與「四格創作紙 (4~7)」', () => {
    const single = renderSyntheticWarpedSheet('single');
    const singleRes = detectSheetFromImageData(single.rgba, single.width, single.height);
    expect(singleRes.detected).toBe(true);
    expect(singleRes.layout).toBe('single');
    expect(singleRes.matchedIds).toEqual([0, 1, 2, 3]);
    expect(singleRes.sheetQuad).toBeDefined();
    singleRes.sheetQuad!.forEach((pt, idx) => {
      expect(Math.hypot(pt.x - single.expectedQuad[idx].x, pt.y - single.expectedQuad[idx].y)).toBeLessThan(5);
    });

    const quad = renderSyntheticWarpedSheet('quad');
    const quadMarkers = detectArucoMarkers(quad.rgba, quad.width, quad.height);
    expect(quadMarkers.map((m) => m.id)).toEqual([4, 5, 6, 7]);
    const quadRes = detectSheetFromImageData(quad.rgba, quad.width, quad.height);
    expect(quadRes.detected).toBe(true);
    expect(quadRes.layout).toBe('quad');
    expect(quadRes.matchedIds).toEqual([4, 5, 6, 7]);
  });
});
