import { describe, expect, it } from 'vitest';
import {
  compileBitmapsForApp,
  encodeRgbaToCompiledBitmap,
  extractUsedBitmapIds,
  generateAssetCachePy,
  rasterizeSvgToBitmap,
  sanitizeSvg,
} from '../src/services/bitmapCompiler';

describe('bitmapCompiler (SVG 淨化與 RLE 全彩貼圖編譯)', () => {
  it('徹底清除 SVG 中的 script、iframe 與事件處理屬性', () => {
    const dirty = `<svg viewBox="0 0 32 32"><script>alert(1)</script><circle cx="16" cy="16" r="10" fill="#ff0000" onclick="evil()"/></svg>`;
    const clean = sanitizeSvg(dirty);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('onclick');
    expect(clean).toContain('<circle');
  });

  it('只擷取非註解程式碼中的 d.asset 與 d.bitmap ID 達成子集化', () => {
    const code = `import passport
# d.asset("ignored_comment_asset")
d.asset("cat_sit_orange_tabby", 10, 20)
d.bitmap("custom_boss", 100, 50)
`;
    expect(extractUsedBitmapIds(code)).toEqual(['cat_sit_orange_tabby', 'custom_boss']);
  });

  it('正確將 RGBA 像素量化並壓縮為單列 RLE 格式與 asset_cache.py', async () => {
    const w = 16;
    const h = 16;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (x >= 4 && x < 12 && y >= 4 && y < 12) {
          const off = (y * w + x) * 4;
          rgba[off] = 250;
          rgba[off + 1] = 150;
          rgba[off + 2] = 60;
          rgba[off + 3] = 255;
        }
      }
    }
    const bmp = encodeRgbaToCompiledBitmap('box_test', w, h, rgba);
    expect(bmp.width).toBe(16);
    expect(bmp.height).toBe(16);
    expect(bmp.palette565.length).toBe(2); // 0=透明 + 1色
    expect(bmp.rowsRle.length).toBe(16);
    expect(bmp.hex.startsWith('101001')).toBe(true); // 16, 16, 1 color

    const svgBmp = await rasterizeSvgToBitmap(
      'custom_cat',
      '<svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="10" fill="#fb923c" stroke="#451a03"/></svg>'
    );
    expect(svgBmp.width).toBe(32);
    expect(svgBmp.hex.length).toBeGreaterThan(20);

    const compiled = await compileBitmapsForApp(
      'import passport\nd.asset("cat_sit_orange_tabby", 0, 0)\nd.bitmap("my_hero", 10, 10)',
      { my_hero: '<svg viewBox="0 0 32 32"><rect x="4" y="4" width="24" height="24" fill="#38bdf8"/></svg>' }
    );
    expect(compiled['cat_sit_orange_tabby']).toBeDefined();
    expect(compiled['my_hero']).toBeDefined();
    const cachePy = generateAssetCachePy(compiled);
    expect(cachePy).toContain('BITMAPS = {');
    expect(cachePy).toContain('"cat_sit_orange_tabby"');
    expect(cachePy).toContain('"my_hero"');
  });
});
