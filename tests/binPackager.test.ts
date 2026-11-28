import { describe, expect, it } from 'vitest';
import {
  FLASH_MAX_BYTES,
  VFS_OFFSET,
  buildMergedFirmwareFromBase,
  sanitizeFileName,
} from '../src/services/binPackager';
import { compileBitmapsForApp } from '../src/services/bitmapCompiler';
import { extractFat12Files } from '../src/services/fat12Builder';

describe('binPackager', () => {
  it('將底座固件與 FAT12 VFS 拼裝在 0x300000 偏移，且正確包含多尺寸中文字型與完整 SDK', () => {
    const fakeBase = new Uint8Array(1024 * 1024).fill(0x5a);
    const mainPy = `import passport
passport.display.hud_bar("電量", "高分")
passport.display.text_center("太空戰機", 100, passport.GOLD, size=2)
passport.audio.sfx("start")
lvl = passport.mic.level()
`;
    const { mergedBin, vfsTrimmedBin } = buildMergedFirmwareFromBase(fakeBase, mainPy);

    expect(mergedBin.length).toBe(VFS_OFFSET + vfsTrimmedBin.length);
    expect(mergedBin.length).toBeLessThanOrEqual(FLASH_MAX_BYTES);

    // 確認 0x0 底座與 0xFF 填充區域
    expect(mergedBin[0]).toBe(0x5a);
    expect(mergedBin[fakeBase.length]).toBe(0xff);
    expect(mergedBin[VFS_OFFSET - 1]).toBe(0xff);

    // 從合併檔的 0x300000 偏移抽取檔案驗證 passport.py、別名模組與多尺寸中文字型皆完整存在
    const vfsSlice = mergedBin.subarray(VFS_OFFSET);
    const files = extractFat12Files(vfsSlice);
    const decoder = new TextDecoder();
    expect(decoder.decode(files['main.py'])).toBe(mainPy);
    expect(decoder.decode(files['boot.py'])).toContain('PASSPORT_TRACEBACK_BEGIN');
    const sdk = decoder.decode(files['passport.py']);
    expect(sdk).toContain('class Display');
    expect(sdk).toContain('def sprite');
    expect(sdk).toContain('class Mic');
    expect(decoder.decode(files['passport_sdk.py'])).toContain('from passport import *');
    expect(decoder.decode(files['captive_portal.py'])).toContain('AI-Passport-');

    const fontCache = decoder.decode(files['font_cache.py']);
    expect(fontCache).toContain('"太"');
    expect(fontCache).toContain('GLYPHS_12');
    expect(fontCache).toContain('GLYPHS_24');
    expect(fontCache).toContain('"無"');
    expect(fontCache).toContain('"配"');
    expect(fontCache).toContain('"錯"');
  });

  it('將全彩貼圖 asset_cache.py 一併打入 FAT12 VFS 供實機快速載入', async () => {
    const fakeBase = new Uint8Array(1024 * 1024).fill(0x5a);
    const mainPy = `import passport
passport.display.scene("meadow", 0)
passport.display.asset("cat_sit_orange_tabby", 40, 180)
passport.display.fx_burst(100, 100, 0.5)
`;
    const compiled = await compileBitmapsForApp(mainPy);
    const { mergedBin } = buildMergedFirmwareFromBase(fakeBase, mainPy, compiled);
    const files = extractFat12Files(mergedBin.subarray(VFS_OFFSET));
    const decoder = new TextDecoder();
    expect(decoder.decode(files['asset_cache.py'])).toContain('"cat_sit_orange_tabby"');
    expect(decoder.decode(files['passport.py'])).toContain('def scene');
  });

  it('正確淨化檔案名稱中的非法字元並保留中文', () => {
    expect(sanitizeFileName('太空 閃躲戰:/?*')).toBe('太空_閃躲戰____');
    expect(sanitizeFileName('   ')).toBe('ai_passport_app');
  });
});
