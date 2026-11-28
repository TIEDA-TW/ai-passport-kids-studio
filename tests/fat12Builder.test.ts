import { describe, expect, it } from 'vitest';
import {
  FAT_SECTOR_SIZE,
  FAT_TOTAL_SECTORS,
  buildFat12Image,
  extractFat12Files,
} from '../src/services/fat12Builder';

describe('fat12Builder', () => {
  it('建立符合 4096B sector 與 5 MiB (1280 sectors) 的標準 FAT12 映像檔', () => {
    const { image, trimmedImage, usedSectors } = buildFat12Image([
      { name: 'boot.py', content: 'print("boot")' },
      { name: 'main.py', content: 'print("hello passport")' },
    ]);

    expect(image.length).toBe(FAT_TOTAL_SECTORS * FAT_SECTOR_SIZE);
    expect(image[510]).toBe(0x55);
    expect(image[511]).toBe(0xaa);
    // BPB: bytesPerSector = 4096 (0x1000)
    expect(image[11] | (image[12] << 8)).toBe(4096);
    expect(trimmedImage.length).toBe(usedSectors * FAT_SECTOR_SIZE);
    expect(trimmedImage.length).toBeLessThan(200_000);
  });

  it('正確寫入多個長檔名檔案 (LFN) 並透過 extractFat12Files 完整還原內容', () => {
    const bigContent = 'A'.repeat(9500) + '\n# 繁體中文結尾';
    const inputFiles = [
      { name: 'boot.py', content: 'import passport_sdk\n' },
      { name: 'passport_sdk.py', content: '# SDK 內容\n' + bigContent },
      { name: 'captive_portal.py', content: 'def start(): pass\n' },
      { name: 'font_cache.py', content: 'GLYPHS = {"測": "0000"}\n' },
      { name: 'main.py', content: 'import passport\npassport.display.text_center("測試", 100)\n' },
    ];

    const { trimmedImage } = buildFat12Image(inputFiles);
    const extracted = extractFat12Files(trimmedImage);
    const decoder = new TextDecoder();

    expect(Object.keys(extracted).sort()).toEqual(inputFiles.map((f) => f.name).sort());
    for (const f of inputFiles) {
      expect(decoder.decode(extracted[f.name])).toBe(f.content);
    }
  });
});
