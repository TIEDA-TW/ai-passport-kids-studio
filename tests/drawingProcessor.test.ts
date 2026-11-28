import { describe, expect, it } from 'vitest';
import { rasterizeSvgToBitmap, sanitizeSvg } from '../src/services/bitmapCompiler';
import {
  processUploadedDrawingImage,
  removePaperBackgroundAndEnhance,
  rgbaToPixelArtSvg,
} from '../src/services/drawingProcessor';

describe('drawingProcessor (紙色自適應去背與 32x32 SVG 真跡編譯)', () => {
  it('能自動分離偏暖黃紙底並保留中央彩色筆觸，過濾空白區域', () => {
    const size = 128;
    const rgba = new Uint8ClampedArray(size * size * 4);

    // 填入偏暖黃紙色 (246, 238, 214)
    for (let i = 0; i < size * size; i++) {
      rgba[i * 4] = 246;
      rgba[i * 4 + 1] = 238;
      rgba[i * 4 + 2] = 214;
      rgba[i * 4 + 3] = 255;
    }

    // 測試空白紙應回傳 isEmpty = true
    const emptyRes = removePaperBackgroundAndEnhance(rgba, size, size, 38);
    expect(emptyRes.isEmpty).toBe(true);

    // 在中央畫一個鮮橘色圓形角色 + 深棕色眼睛
    for (let y = 36; y <= 92; y++) {
      for (let x = 36; x <= 92; x++) {
        const d = Math.hypot(x - 64, y - 64);
        if (d <= 26) {
          const i = (y * size + x) * 4;
          rgba[i] = 250;
          rgba[i + 1] = 120;
          rgba[i + 2] = 24;
        }
      }
    }

    const res = removePaperBackgroundAndEnhance(rgba, size, size, 38);
    expect(res.isEmpty).toBe(false);
    expect(res.inkCoverage).toBeGreaterThan(0.05);
    // 角落必須是透明的（alpha = 0）
    expect(res.croppedRgba[3]).toBe(0);
    // 中心點必須保留不透明（alpha = 255）且橘色飽和保留
    const midIdx = (64 * size + 64) * 4;
    expect(res.croppedRgba[midIdx + 3]).toBe(255);
    expect(res.croppedRgba[midIdx]).toBeGreaterThan(200);
  });

  it('將去背 RGBA 編譯為緊湊合法的 32x32 SVG 並可編譯成 ESP32-C3 RLE 掌機貼圖', async () => {
    const size = 256;
    const rgba = new Uint8ClampedArray(size * size * 4);
    for (let y = 64; y < 192; y++) {
      for (let x = 64; x < 192; x++) {
        const i = (y * size + x) * 4;
        rgba[i] = 37;
        rgba[i + 1] = 99;
        rgba[i + 2] = 235;
        rgba[i + 3] = 255;
      }
    }

    const svg = rgbaToPixelArtSvg(rgba, size, 32);
    expect(svg).toContain('<svg');
    expect(svg).toContain('viewBox="0 0 32 32"');
    expect(svg).toContain('<rect');
    expect(svg.length).toBeLessThan(8000);
    expect(sanitizeSvg(svg)).toContain('<svg');

    const bmp = await rasterizeSvgToBitmap('custom_fish_draw', svg);
    expect(bmp.width).toBe(32);
    expect(bmp.height).toBe(32);
    expect(bmp.palette565.length).toBeGreaterThanOrEqual(2);

    // 確認無標記時的保底裁切模式也能正常執行
    const whiteFallback = new Uint8ClampedArray(256 * 256 * 4);
    for (let i = 0; i < 256 * 256; i++) {
      whiteFallback[i * 4] = 250;
      whiteFallback[i * 4 + 1] = 250;
      whiteFallback[i * 4 + 2] = 250;
      whiteFallback[i * 4 + 3] = 255;
    }
    for (let y = 90; y < 170; y++) {
      for (let x = 90; x < 170; x++) {
        const i = (y * 256 + x) * 4;
        whiteFallback[i] = 220;
        whiteFallback[i + 1] = 38;
        whiteFallback[i + 2] = 38;
      }
    }
    const scanOut = await processUploadedDrawingImage({ data: whiteFallback, width: 256, height: 256 });
    expect(scanOut.fallbackMode).toBe(true);
    expect(scanOut.slots.length).toBe(1);
    expect(scanOut.slots[0].isEmpty).toBe(false);
  });
});
