import { describe, expect, it } from 'vitest';
import {
  buildStandalonePy,
  compileFontSubset,
  compileMultiSizeFontSubset,
  extractNonAsciiChars,
  generateFontCachePy,
  rasterizeChar,
} from '../src/services/fontCompiler';

describe('fontCompiler', () => {
  it('自動擷取程式碼中所有不重複的繁體中文字元，並略過註解省記憶體', () => {
    const chars = extractNonAsciiChars('# 註解的字\ntext("分數:100 分！", 0, 0)\n# 更多註解');
    expect(chars).toEqual(['分', '數', '！']);
  });

  it('編譯為 16x16 點陣 hex (64 chars) 並正確生成 font_cache.py 與單檔 .py', () => {
    const code = 'import passport\npassport.display.text_center("加油", 100)\n';
    const glyphs = compileFontSubset(code);
    expect(Object.keys(glyphs)).toEqual(['加', '油']);
    expect(glyphs['加'].length).toBe(64);

    const cachePy = generateFontCachePy(glyphs);
    expect(cachePy).toContain('GLYPHS = {');
    expect(cachePy).toContain('"加"');

    const standalone = buildStandalonePy(code, glyphs);
    expect(standalone).toContain('_FONT_16 = {');
    expect(standalone).toContain('passport.display.text_center("加油", 100)');
  });

  it('支援 12px(48 hex)、16px(64 hex) 與 24px(144 hex) 多尺寸清晰點陣字型編譯', () => {
    expect(rasterizeChar('貓', 12).length).toBe(48);
    expect(rasterizeChar('貓', 16).length).toBe(64);
    expect(rasterizeChar('貓', 24).length).toBe(144);

    const code = `import passport
passport.display.hud_bar("分數", "最高")
passport.display.text_center("跳跳貓", 60, passport.BROWN, size=2)
passport.display.text_center("準備開跑", 120, passport.BROWN, size=1)
`;
    const multi = compileMultiSizeFontSubset(code);
    expect(Object.keys(multi.g12).length).toBeGreaterThan(0);
    expect(Object.keys(multi.g16).length).toBeGreaterThan(0);
    expect(Object.keys(multi.g24).length).toBeGreaterThan(0);

    const cachePy = generateFontCachePy(multi);
    expect(cachePy).toContain('GLYPHS = {');
    expect(cachePy).toContain('GLYPHS_12 = {');
    expect(cachePy).toContain('GLYPHS_24 = {');

    const standalone = buildStandalonePy(code, multi);
    expect(standalone).toContain('_FONT_16 = {');
    expect(standalone).toContain('_FONT_12 = {');
    expect(standalone).toContain('_FONT_24 = {');
  });
});
