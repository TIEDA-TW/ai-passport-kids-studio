import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildCatalogAssetSvg,
  findDirectMatches,
  findNearestAssetId,
  getCatalogStats,
  getFewShotSvgs,
  hasCatalogAssetSync,
  listLibraryEntries,
  loadAssetCatalog,
  parseAssetId,
  resolveAssetSync,
  searchRecommendedAssets,
} from '../src/services/assetCatalog';
import { compileBitmapsForApp, generateAssetCachePy } from '../src/services/bitmapCompiler';

describe('assetCatalog v3（參考圖點陣素材包 + 結構化 ID）', () => {
  it('目錄檔精巧 (< 200 KB)，原型總數 300+，動物 40+ 且涵蓋孩子常用類別', async () => {
    const filePath = path.resolve(process.cwd(), 'public/assets/catalog.v1.json');
    expect(fs.statSync(filePath).size).toBeLessThan(60 * 1024);
    // 點陣素材包：339 個原型 × 2 尺寸，控制在 1 MB 內（PWA 離線快取）
    expect(fs.statSync(path.resolve(process.cwd(), 'public/assets/sprites.v1.json')).size).toBeLessThan(1024 * 1024);

    const cat = await loadAssetCatalog();
    expect(cat.version).toBe(2);
    const stats = await getCatalogStats();
    expect(stats.prototypes).toBeGreaterThanOrEqual(300);
    // 每一個原型都有參考圖轉出的點陣圖，不需要組合器或備援 SVG
    expect(stats.sprites).toBe(stats.prototypes);
    expect(stats.characters).toBe(0);
    expect(stats.handDrawn).toBe(0);
    expect(stats.categories.animals).toBeGreaterThanOrEqual(40);
    for (const c of ['heroes', 'monsters', 'vehicles', 'food', 'items', 'obstacles', 'ui', 'props', 'emoji', 'nature', 'buildings']) {
      expect(stats.categories[c], c).toBeGreaterThanOrEqual(8);
    }
    const ids = listLibraryEntries().map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id, id).toMatch(/^[a-z]+_[a-z0-9_]+$/);
  });

  it('每一個原型都能合成合法 SVG（含 _big 48px 與 _f2 動畫格）', async () => {
    await loadAssetCatalog();
    // 每一個原型都有 32px、48px（_big）與第二格動畫（_f2）的點陣圖，且不超過 31 色
    for (const e of listLibraryEntries()) {
      const base = resolveAssetSync(e.id);
      const big = resolveAssetSync(`${e.id}_big`);
      const f2 = resolveAssetSync(`${e.id}_f2`);
      expect(base?.sprite?.width, e.id).toBe(32);
      expect(base?.sprite?.height, e.id).toBe(32);
      expect(big?.sprite?.width, e.id).toBe(48);
      expect(base!.sprite!.palette565.length, e.id).toBeLessThanOrEqual(32);
      expect(base!.sprite!.palette565.length, e.id).toBeGreaterThanOrEqual(3);
      expect(base!.sprite!.pixels.filter((v) => v > 0).length, e.id).toBeGreaterThan(32 * 32 * 0.15);
      expect(Array.from(f2!.sprite!.pixels), e.id).not.toEqual(Array.from(base!.sprite!.pixels));
      // 第二格只是壓扁：最底下一列（腳底）不變
      expect(Array.from(f2!.sprite!.pixels.slice(-32)), e.id).toEqual(Array.from(base!.sprite!.pixels.slice(-32)));
    }
    const svg = resolveAssetSync('ani_lion')!.svg;
    expect(svg).toContain('viewBox="0 0 32 32"');
    expect(svg).toContain('data-src="sprite"');
  });

  it('舊版窮舉 ID（原型_色盤_配件）仍然有效：色盤字尾被接受但不改色，配件字尾會疊上配件圖層', async () => {
    await loadAssetCatalog();
    for (const id of ['cat_sit_orange_tabby', 'cat_sit_orange_tabby_helmet', 'bld_crate_gold_sun', 'veh_jet_sky_azure', 'food_fish_peach_sweet', 'ani_bear_choco_bear_crown', 'hero_knight_ruby_flame']) {
      expect(hasCatalogAssetSync(id), id).toBe(true);
    }
    expect(parseAssetId('cat_sit_tuxedo_dark_crown')).toMatchObject({ baseId: 'cat_sit', paletteKey: 'tuxedo_dark', overlayKey: 'crown' });
    const px = (id: string): number[] => Array.from(resolveAssetSync(id)!.sprite!.pixels);
    expect(resolveAssetSync('veh_car_sky_azure')).toMatchObject({ baseId: 'veh_car', exact: true });
    expect(px('veh_car_sky_azure')).toEqual(px('veh_car'));
    expect(px('cat_sit_orange_tabby_helmet')).not.toEqual(px('cat_sit'));
    expect(px('cat_sit_orange_tabby_crown')).not.toEqual(px('cat_sit_orange_tabby_helmet'));
    expect(resolveAssetSync('cat_sit_orange_tabby_crown')!.sprite!.palette565.length).toBeLessThanOrEqual(32);
    expect(await buildCatalogAssetSvg('cat_sit_orange_tabby')).toContain('<svg');
  });

  it('嚴格模式不把一般字串當素材；寬鬆模式能救回 AI 亂編的 ID', async () => {
    await loadAssetCatalog();
    for (const s of ['play', 'title', 'meadow', 'best', 'score', 'cat_sit_score']) expect(hasCatalogAssetSync(s), s).toBe(false);
    expect(resolveAssetSync('ani_elephant_gray', true)).toMatchObject({ baseId: 'ani_elephant', exact: false });
    expect(resolveAssetSync('elephant', true)?.baseId).toBe('ani_elephant');
    expect(resolveAssetSync('gold_coin_big', true)?.baseId).toBe('itm_coin');
    expect(resolveAssetSync('zzzz_unknown_thing', true)).toBeNull();
    expect(findNearestAssetId('my_giraffe_hero')).toBe('ani_giraffe');
  });

  it('中文動物名與孩子常用說法都能命中，且最長詞優先（熊貓不會變成熊＋貓）', async () => {
    await loadAssetCatalog();
    const cases: Array<[string, string]> = [
      ['我想做大象踢足球', 'ani_elephant'], ['長頸鹿吃樹葉', 'ani_giraffe'], ['獅子王', 'ani_lion'], ['熊貓吃竹子', 'ani_panda'],
      ['章魚哥', 'ani_octopus'], ['小狗狗接飛盤', 'ani_puppy'], ['兔兔跳跳', 'ani_bunny'], ['恐龍跑酷', 'ani_dino'],
      ['鯊魚來了', 'ani_shark'], ['企鵝滑冰', 'ani_penguin'], ['蜜蜂採花', 'ani_bee'], ['水豚泡溫泉', 'ani_capybara'],
      ['獨角獸', 'ani_unicorn'], ['噴火龍', 'mon_dragon'], ['史萊姆', 'mon_slime'], ['消防員救火', 'hero_firefighter'],
      ['珍奶', 'food_boba'], ['a game about a tiger', 'ani_tiger'],
    ];
    for (const [text, id] of cases) expect(findDirectMatches(text).map((e) => e.id), text).toContain(id);
    const panda = findDirectMatches('熊貓').map((e) => e.id);
    expect(panda).toEqual(['ani_panda']);
    expect(findDirectMatches('catch the ball').map((e) => e.id)).not.toContain('ani_cat');
  });

  it('推薦清單把點名的素材排最前面並補上主題相關道具，維持類別多元', async () => {
    const recs = await searchRecommendedAssets('我想做大象和長頸鹿在草原跑酷閃避障礙', 30);
    expect(recs[0].matched).toBe(true);
    expect(recs.slice(0, 2).map((r) => r.id).sort()).toEqual(['ani_elephant', 'ani_giraffe']);
    expect(recs.some((r) => r.category === 'obstacles')).toBe(true);
    expect(recs.some((r) => r.id === 'itm_coin')).toBe(true);
    expect(new Set(recs.map((r) => r.category)).size).toBeGreaterThanOrEqual(4);

    const cats = await searchRecommendedAssets('我想做貓咪大戰爭守城堡遊戲', 24);
    expect(cats.length).toBeGreaterThan(10);
    expect(cats.some((r) => r.category === 'cats')).toBe(true);
    expect(cats.some((r) => r.category === 'buildings' || r.category === 'monsters')).toBe(true);
  });

  it('few-shot 會挑與點子最相近的原型 SVG', async () => {
    await loadAssetCatalog();
    const shots = getFewShotSvgs('幫我做一隻狐狸', 2);
    expect(shots).toHaveLength(2);
    expect(shots[0].id).toBe('ani_fox');
    // few-shot 給的是可讀的向量 SVG（組合器畫的），不是像素格
    expect(shots[0].svg).toContain('<ellipse');
    expect(shots[0].svg).not.toContain('data-src="sprite"');
  });

  it('貼圖編譯器：亂編的 ID 改用最接近素材、字串相加的 _f2 會補編譯', async () => {
    const code = 'import passport\nd = passport.display\nhero = "ani_lion"\nd.asset(hero + "_f2", 0, 0)\nd.asset("ani_elephant_superbig", 40, 0)\nd.asset("hero_knight_big", 80, 0)';
    const out = await compileBitmapsForApp(code);
    // 角色（含 _big）會補上 _f2；亂編的 ID 不補
    expect(Object.keys(out).sort()).toEqual(['ani_elephant_superbig', 'ani_lion', 'ani_lion_f2', 'hero_knight_big', 'hero_knight_big_f2']);
    // 道具與場景小物不自動補動畫格，避免白白佔用掌機記憶體
    const props = await compileBitmapsForApp('d.asset("itm_coin", 0, 0)\nd.asset("ani_cat_big" + "_f2", 0, 0)');
    expect(Object.keys(props).sort()).toEqual(['ani_cat_big', 'ani_cat_big_f2', 'itm_coin']);
    expect(out.hero_knight_big.width).toBe(48);
    expect(out.ani_lion.width).toBe(32);
    expect(out.ani_lion_f2.hex).not.toBe(out.ani_lion.hex);
  });

  it('模擬器與實機一致：編譯出的貼圖位元組就是素材包裡的位元組（不經過 Canvas 重新取樣）', async () => {
    const pack = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'public/assets/sprites.v1.json'), 'utf8'));
    const out = await compileBitmapsForApp(['d.asset("ani_lion", 0, 0)', 'd.asset("ani_lion_big", 0, 0)', 'd.asset("itm_coin", 0, 0)'].join('\n'));
    expect(out.ani_lion.hex).toBe(Buffer.from(pack.sprites.ani_lion[0], 'base64').toString('hex'));
    expect(out.ani_lion_big.hex).toBe(Buffer.from(pack.sprites.ani_lion[1], 'base64').toString('hex'));
    expect(out.itm_coin.hex).toBe(Buffer.from(pack.sprites.itm_coin[0], 'base64').toString('hex'));
    // asset_cache.py（燒進掌機的貼圖表）用的是同一份 hex
    expect(generateAssetCachePy(out)).toContain(out.ani_lion.hex);
    // 掌機每列 RLE 長度以 1 個位元組記錄：任何一列都不可超過 255
    for (const b of Object.values(out)) for (const row of b.rowsRle) expect(row.length).toBeLessThanOrEqual(255);
  });

  it('自訂貼圖別名（data-ref）會直接取用內建點陣圖', async () => {
    const alias = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" data-src="fallback:ani_giraffe" data-ref="ani_giraffe"/>';
    const out = await compileBitmapsForApp(['d.bitmap("my_pic", 0, 0)', 'd.asset("ani_giraffe", 0, 0)'].join('\n'), { my_pic: alias });
    expect(out.my_pic.hex).toBe(out.ani_giraffe.hex);
  });
});
