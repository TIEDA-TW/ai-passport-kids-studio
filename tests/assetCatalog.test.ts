import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildCatalogAssetSvg,
  getCatalogStats,
  hasCatalogAssetSync,
  loadAssetCatalog,
  searchRecommendedAssets,
} from '../src/services/assetCatalog';

describe('assetCatalog (1,000~2,000 超輕量分類 SVG 素材包)', () => {
  it('目錄檔存在且檔案精巧 (< 300 KB)，總數落在 1,000~2,000 且涵蓋 10 大類別', async () => {
    const filePath = path.resolve(process.cwd(), 'public/assets/catalog.v1.json');
    expect(fs.existsSync(filePath)).toBe(true);
    const sizeBytes = fs.statSync(filePath).size;
    expect(sizeBytes).toBeLessThan(300 * 1024);

    const cat = await loadAssetCatalog();
    expect(cat.total).toBeGreaterThanOrEqual(1000);
    expect(cat.total).toBeLessThanOrEqual(2000);
    expect(cat.categories.length).toBe(10);

    const ids = new Set(cat.items.map((it) => it[0]));
    expect(ids.size).toBe(cat.items.length);

    const stats = await getCatalogStats();
    for (const c of cat.categories) {
      expect(stats.categories[c]).toBeGreaterThanOrEqual(100);
    }
  });

  it('支援語意推薦且能組合產生乾淨合法的 32x32 SVG 字串', async () => {
    const catsRecs = await searchRecommendedAssets('我想做貓咪大戰爭守城堡遊戲', 24);
    expect(catsRecs.length).toBeGreaterThan(10);
    expect(catsRecs.some((r) => r.category === 'cats')).toBe(true);
    expect(catsRecs.some((r) => r.category === 'buildings' || r.category === 'monsters')).toBe(true);

    const firstId = catsRecs[0].id;
    expect(hasCatalogAssetSync(firstId)).toBe(true);
    const svg = await buildCatalogAssetSvg(firstId);
    expect(svg).not.toBeNull();
    expect(svg).toContain('<svg');
    expect(svg).toContain('viewBox="0 0 32 32"');
  });
});
