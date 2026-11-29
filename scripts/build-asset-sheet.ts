// 產生素材總覽頁（美術驗收用，不會被 PWA 打包）
// 【注意】只在驗收美術時手動執行，會讀寫 docs/asset-sheet/（docs/ 不進版本庫）；正式建置與測試不依賴這支腳本。
// 用法：先 python scripts/build-sprites.py（產生素材包與 compare-*.png），再 npx vite-node scripts/build-asset-sheet.ts
// 輸出：docs/asset-sheet/index.html（dev server：/docs/asset-sheet/index.html）
//   1. 參考圖 vs 成品比對圖（compare-<類別>.png，由 build-sprites.py 產生）與相似度最低清單
//   2. 舊版 ID 與配件圖層疊加結果
//   3. 兩格動畫（_f2）
//   4. 角色組合器：庫裡沒有的生物（隨機配方），旁邊放同類內建素材對照風格
import fs from 'node:fs';
import path from 'node:path';
import { composeCharacterSvg, normalizeRecipe } from '../src/services/characterComposer';
import { getCatalogStats, loadAssetCatalog, resolveAssetSync } from '../src/services/assetCatalog';

const OUT_DIR = path.resolve(process.cwd(), 'docs/asset-sheet');

// 「庫裡沒有的生物」隨機配方：模擬 LLM 會輸出的 characters 欄位，驗證組合器的泛化能力
export const RANDOM_RECIPES: Array<[string, Record<string, unknown>]> = [
  ['粉紅水豚', { base: '水豚', color: 'pink', accessory: 'flower' }],
  ['三花貓', { base: 'cat', color: 'white', accent: 'orange', pattern: 'patches' }],
  ['黑貓巫師', { base: 'cat', color: 'black', pattern: 'none', accessory: 'wizard', eyes: 'sparkle' }],
  ['藍色小龍', { base: 'dragon', color: 'blue', color2: 'cream', accent: 'navy' }],
  ['彩虹獨角獸', { base: 'unicorn', color: 'pink', accent: 'purple', wings: 'fairy' }],
  ['土撥鼠', { body: 'chibi', color: 'tan', color2: 'cream', ears: 'tiny', snout: 'bucktooth', build: 'chubby' }],
  ['食蟻獸', { body: 'quad', color: 'gray', ears: 'tiny', snout: 'trunk', tail: 'fluffy', pattern: 'stripes' }],
  ['斑點狗', { base: 'dog', color: 'white', accent: 'black', pattern: 'spots' }],
  ['紫色外星貓', { body: 'chibi', color: 'purple', ears: 'pointy', horns: 'antenna', eyes: 'big', tail: 'curl', snout: 'cat' }],
  ['雪豹', { base: 'leopard', color: 'silver', color2: 'white', accent: 'gray' }],
  ['金色鯉魚', { body: 'fish', color: 'gold', color2: 'white', accent: 'red', pattern: 'spots', extras: ['whiskers'] }],
  ['天使小豬', { base: 'pig', wings: 'bird', accessory: 'halo' }],
  ['綠色獨眼怪寶寶', { base: 'cyclops', color: 'teal', accessory: 'bow' }],
  ['劍齒虎', { base: 'tiger', color: 'tan', mouth: 'fangs', eyes: 'angry' }],
  ['麋鹿', { base: 'deer', color: 'choco', pattern: 'none', accessory: 'scarf' }],
  ['粉紅章魚公主', { base: 'octopus', color: 'rose', accessory: 'crown', eyes: 'sparkle' }],
  ['小雞廚師(錯字容錯)', { base: 'chick', accessory: 'Top-Hat', eyes: 'cute', color: 'Yellow' }],
  ['黑白乳牛貓', { body: 'chibi', color: 'white', accent: 'dark', ears: 'pointy', pattern: 'patches', snout: 'cat', tail: 'curl' }],
  ['電氣鼠', { base: 'mouse', color: 'yellow', accent: 'red', ears: 'tall', tail: 'thick', eyes: 'sparkle' }],
  ['忍者青蛙', { base: 'frog', accessory: 'headband', eyes: 'angry' }],
  ['翼龍', { body: 'dino', color: 'purple', color2: 'cream', wings: 'bat', horns: 'crest', back: 'none' }],
  ['太空兔', { base: 'bunny', color: 'sky', accessory: 'glasses' }],
  ['綠髮女劍士', { body: 'human', color: 'teal', hair: 'green', hairStyle: 'ponytail', outfit: 'armor', item: 'sword' }],
  ['藍色史萊姆王', { base: 'slime', color: 'blue', accessory: 'crown', eyes: 'happy' }],
];

const sized = (svg: string, px: number): string => svg.replace('<svg ', `<svg width="${px}" height="${px}" `);
const spriteSvg = (id: string): string => resolveAssetSync(id, true)?.svg || '';

function cell(inner: string, title: string, sub: string): string {
  return `<div class="c"><div class="row">${inner}</div><div>${title}</div><small>${sub}</small></div>`;
}

async function main(): Promise<void> {
  await loadAssetCatalog();
  const stats = await getCatalogStats();
  const sim = JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'similarity.json'), 'utf8')) as { items: Array<{ id: string; size: number; score: number; iou: number; colorDiff: number }> };
  const sections: string[] = [];

  const cats = fs.readdirSync(OUT_DIR).filter((f) => /^compare-.*\.png$/.test(f)).sort();
  sections.push(
    `<h2>參考圖 vs 成品（每格由左至右：參考圖｜48px 成品放大 2 倍｜32px 成品放大 3 倍｜48px 實際大小｜32px 實際大小）</h2>${cats
      .map((f) => `<h3>${f.replace(/^compare-|\.png$/g, '')}</h3><img class="cmp" src="${f}" alt="${f}">`)
      .join('')}`
  );

  const lowest = sim.items.slice(0, 20);
  sections.push(
    `<h2>客觀相似度最低 20 筆（score = 100 × 輪廓 IoU × (1 − 1.6 × 顏色差)）</h2><div class="g">${lowest
      .map((r) =>
        cell(
          `<img src="../asset-refs/cells/${r.id}.png" width="96" height="96"><span class="s">${sized(spriteSvg(r.size === 48 ? `${r.id}_big` : r.id), 96)}</span>`,
          `${r.id} @${r.size}`,
          `score ${r.score}｜IoU ${r.iou}｜色差 ${r.colorDiff}`
        )
      )
      .join('')}</div>`
  );

  const legacy = ['cat_sit_orange_tabby', 'cat_sit_orange_tabby_helmet', 'cat_sit_tuxedo_dark_crown', 'cat_chibi_calico_warm', 'ani_bear_choco_bear_crown', 'hero_knight_ruby_flame', 'mon_slime_emerald_leaf_horns', 'ani_bunny_cream_vanilla_ribbon', 'veh_jet_sky_azure', 'itm_coin_gold_sun_sparkle', 'bld_crate_gold_sun', 'ani_fox_wizard_hat_big', 'ani_penguin_halo_big', 'ani_elephant_gray', 'elephant'];
  sections.push(
    `<h2>舊版 ID 與配件圖層（色盤字尾不改色；配件字尾自動找頭頂疊圖；亂編 ID 改用最接近素材）</h2><div class="g">${legacy
      .map((id) => cell(`<span class="s">${sized(spriteSvg(id), 96)}</span>`, id, resolveAssetSync(id, true)?.baseId || '無'))
      .join('')}</div>`
  );

  const anim = ['ani_cat_big', 'ani_elephant_big', 'ani_chick_big', 'hero_knight_big', 'mon_slime_big', 'ani_octopus_big', 'itm_coin', 'veh_car', 'food_boba', 'mon_bat_big'];
  sections.push(
    `<h2>兩格動畫（_f2：腳底不動的壓扁彈跳）</h2><div class="g">${anim
      .map((id) => cell(`<span class="s">${sized(spriteSvg(id), 96)}</span><span class="s">${sized(spriteSvg(`${id}_f2`), 96)}</span><span class="anim"><span>${sized(spriteSvg(id), 48)}</span><span>${sized(spriteSvg(`${id}_f2`), 48)}</span></span>`, id, '左：第一格　中：第二格　右：播放'))
      .join('')}</div>`
  );

  const neighbours = ['ani_capybara_big', 'ani_cat_big', 'ani_cat_big', 'mon_dragon_big', 'ani_unicorn_big', 'ani_hamster_big', 'ani_elephant_big', 'ani_puppy_big', 'mon_alien_big', 'ani_leopard_big', 'ani_fish_big', 'ani_pig_big', 'mon_cyclops_big', 'ani_tiger_big', 'ani_deer_big', 'ani_octopus_big', 'ani_chick_big', 'ani_cow_big', 'ani_mouse_big', 'ani_frog_big', 'ani_dino_big', 'ani_bunny_big', 'hero_knight_big', 'mon_slime_big'];
  sections.push(
    `<h2>角色組合器（庫裡沒有的生物才會用到）— 左：組合器輸出，右：最接近的內建素材（風格對照）</h2><div class="g">${RANDOM_RECIPES.map(([name, raw], i) => {
      const { recipe, warnings } = normalizeRecipe(raw);
      return cell(`<span class="s">${sized(composeCharacterSvg(recipe, { size: 48 }), 96)}</span><span class="s">${sized(spriteSvg(neighbours[i]), 96)}</span>`, name, warnings.length ? `⚠ ${warnings.join('；')}` : JSON.stringify(raw).slice(0, 70));
    }).join('')}</div>`
  );

  const html = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>AI Passport 素材總覽</title><style>
body{font:13px "Noto Sans TC",sans-serif;background:#1e293b;color:#fff;margin:16px}
h1{font-size:20px}h2{margin:22px 0 8px;font-size:16px}h3{margin:10px 0 4px;font-size:13px;opacity:.8}
.g{display:grid;grid-template-columns:repeat(6,1fr);gap:8px}
.c{background:#3b4a63;border-radius:8px;padding:6px;text-align:center;overflow:hidden}
.c .row{display:flex;align-items:flex-end;justify-content:center;gap:6px}
.c .s{background:#8ecf7a;border-radius:4px;padding:2px;line-height:0}
.c img{background:#8ecf7a;border-radius:4px}
small{opacity:.65;font-size:10px;word-break:break-all}
img.cmp{max-width:100%;image-rendering:pixelated;border-radius:6px}
.anim{display:inline-block;width:48px;height:48px;position:relative;background:#8ecf7a;border-radius:4px}
.anim span{position:absolute;inset:0;line-height:0}
.anim span:nth-child(1){animation:blink .5s steps(1) infinite}
.anim span:nth-child(2){animation:blink .5s steps(1) infinite reverse;animation-delay:-.25s}
@keyframes blink{0%{opacity:1}50%{opacity:0}}
</style></head><body><h1>AI Passport 素材總覽：${stats.sprites} 個原型全部由參考圖轉出（32px + 48px）</h1>
<p>實機尺寸示範畫面見 <a style="color:#7dd3fc" href="sim-demo.html">sim-demo.html</a>（真的用模擬器跑 MicroPython）。產生時間：${new Date().toISOString().slice(0, 16)}</p>
${sections.join('\n')}
</body></html>`;

  fs.writeFileSync(path.join(OUT_DIR, 'index.html'), html, 'utf8');
  console.log(`已輸出 ${path.join(OUT_DIR, 'index.html')}（${(Buffer.byteLength(html) / 1024).toFixed(0)} KB）`);
}

void main();
