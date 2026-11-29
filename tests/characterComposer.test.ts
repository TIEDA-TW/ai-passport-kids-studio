import { describe, expect, it } from 'vitest';
import { CREATURE_PRESETS, findPreset } from '../src/data/creaturePresets';
import {
  BODY_TYPES,
  composeCharacterSvg,
  deriveStroke,
  normalizeRecipe,
  resolveColor,
  type CharacterRecipe,
} from '../src/services/characterComposer';
import { inspectSvgQuality } from '../src/services/svgQuality';

describe('characterComposer（參數化角色組合器）', () => {
  it('物種表：動物 40 種以上，涵蓋陸海空蟲與幻想生物，ID 不重複', () => {
    const animals = CREATURE_PRESETS.filter((p) => p.cat === 'animals');
    expect(animals.length).toBeGreaterThanOrEqual(40);
    for (const g of ['land', 'sea', 'bird', 'bug', 'fantasy']) {
      expect(animals.filter((p) => p.group === g).length, g).toBeGreaterThanOrEqual(5);
    }
    expect(CREATURE_PRESETS.filter((p) => p.cat === 'heroes').length).toBeGreaterThanOrEqual(15);
    expect(new Set(CREATURE_PRESETS.map((p) => p.id)).size).toBe(CREATURE_PRESETS.length);
  });

  it('決定性：同一份配方永遠產生完全相同的 SVG', () => {
    for (const p of CREATURE_PRESETS) {
      expect(composeCharacterSvg(p.r), p.id).toBe(composeCharacterSvg({ ...p.r }));
    }
  });

  it('每個物種的輸出都通過與 AI 手繪相同的品質檢查（描邊、配色、不超出畫布）', () => {
    for (const p of CREATURE_PRESETS) {
      for (const frame of [0, 1] as const) {
        const svg = composeCharacterSvg(p.r, { frame });
        expect(svg, p.id).not.toMatch(/NaN|undefined|Infinity/);
        const q = inspectSvgQuality(svg);
        expect(q.issues.filter((x) => x.level === 'fail'), `${p.id} f${frame}`).toEqual([]);
        expect(q.stats.strokes, p.id).toBeGreaterThan(0);
        expect(q.stats.colors, p.id).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('每種體型用最少欄位都畫得出來，且兩格動畫真的不同', () => {
    for (const body of BODY_TYPES) {
      const a = composeCharacterSvg({ body });
      const b = composeCharacterSvg({ body }, { frame: 1 });
      expect(a, body).toContain('viewBox="0 0 32 32"');
      expect(a, body).not.toBe(b);
      expect(inspectSvgQuality(a).ok, body).toBe(true);
    }
  });

  it('48px 主角尺寸與來源標記', () => {
    const svg = composeCharacterSvg({ body: 'chibi' }, { size: 48, srcTag: 'composer' });
    expect(svg).toContain('viewBox="0 0 48 48"');
    expect(svg).toContain('data-src="composer"');
  });

  it('normalizeRecipe：base 繼承、同義詞容錯、未知值不會讓組合器壞掉', () => {
    const lion = normalizeRecipe({ base: '獅子', color: 'Blue', accessory: 'Top-Hat', eyes: 'cute' }).recipe;
    expect(lion.extras).toContain('mane');
    expect(lion.color).toBe(resolveColor('blue', ''));
    expect(lion.accessory).toBe('tophat');
    expect(lion.eyes).toBe('sparkle');

    const weird = normalizeRecipe({ body: 'spaceship', ears: 'rabbit', tail: 42, color: '不是顏色', pattern: 'tiger stripes', extras: ['neck', 'bogus'] });
    expect(weird.recipe.body).toBe('chibi');
    expect(weird.recipe.ears).toBe('long');
    expect(weird.recipe.pattern).toBe('stripes');
    expect(weird.recipe.extras).toEqual(['long_neck']);
    expect(weird.warnings.length).toBeGreaterThan(0);
    expect(composeCharacterSvg(weird.recipe)).toContain('<svg');

    for (const junk of [null, undefined, 'cat', 42, [], { base: 'no_such_animal' }]) {
      const r = normalizeRecipe(junk).recipe as CharacterRecipe;
      expect(inspectSvgQuality(composeCharacterSvg(r)).ok).toBe(true);
    }
    // 巢狀 face 物件也接受
    expect(normalizeRecipe({ face: { eyes: 'happy', mouth: 'open' } }).recipe).toMatchObject({ eyes: 'happy', mouth: 'open' });
  });

  it('配色：色名、中文色名、hex 都可解析；描邊一定比主色深', () => {
    expect(resolveColor('#ABC', '')).toBe('#aabbcc');
    expect(resolveColor('紅', '')).toBe(resolveColor('red', ''));
    expect(resolveColor('light blue', '')).toBe(resolveColor('blue', ''));
    for (const c of ['#fde047', '#ffffff', '#3a4354', '#ef4444', '#4ade80']) {
      const k = deriveStroke(c);
      const lum = (h: string): number => parseInt(h.slice(1, 3), 16) + parseInt(h.slice(3, 5), 16) + parseInt(h.slice(5, 7), 16);
      expect(lum(k)).toBeLessThan(lum(c));
      expect(lum(k)).toBeLessThan(260);
    }
  });

  it('不同配方欄位會產生不同圖（耳朵、花紋、配件、顏色）', () => {
    const base: CharacterRecipe = { body: 'chibi', color: 'orange', ears: 'pointy' };
    const variants: CharacterRecipe[] = [
      { ...base, ears: 'long' }, { ...base, pattern: 'stripes' }, { ...base, accessory: 'crown' }, { ...base, color: 'blue' },
      { ...base, wings: 'bat' }, { ...base, tail: 'fluffy' }, { ...base, horns: 'unicorn' }, { ...base, eyes: 'angry' },
    ];
    const all = new Set([composeCharacterSvg(base), ...variants.map((v) => composeCharacterSvg(v))]);
    expect(all.size).toBe(variants.length + 1);
  });

  it('findPreset 支援 id、英文名與中文名', () => {
    expect(findPreset('ani_fox')?.id).toBe('ani_fox');
    expect(findPreset('Fox')?.id).toBe('ani_fox');
    expect(findPreset('狐狸')?.id).toBe('ani_fox');
    expect(findPreset('不存在')).toBeUndefined();
  });
});

describe('組合器貼圖後處理（與內建素材相同的像素化）', () => {
  it('pixelateRgba：alpha 二值化、外框整格保留、填色不被外框染髒、清除碎點', async () => {
    const { pixelateRgba } = await import('../src/services/bitmapCompiler');
    const n = 8;
    const ss = 4;
    const big = n * ss;
    const src = new Uint8ClampedArray(big * big * 4);
    const put = (x: number, y: number, r: number, g: number, b: number, a = 255): void => {
      const o = (y * big + x) * 4;
      src[o] = r;
      src[o + 1] = g;
      src[o + 2] = b;
      src[o + 3] = a;
    };
    // 一個 5×5 格的橘色方塊（格座標 1..5），最外圈 2 個子像素是深褐外框
    for (let y = 4; y < 24; y++) {
      for (let x = 4; x < 24; x++) {
        const edge = x < 6 || x >= 22 || y < 6 || y >= 22;
        if (edge) put(x, y, 59, 29, 10);
        else put(x, y, 251, 146, 60);
      }
    }
    put(30, 30, 255, 0, 0); // 孤立碎點（不足半格，應消失）
    for (let y = 0; y < 2; y++) for (let x = 28; x < 32; x++) put(x, y, 0, 0, 255, 100); // 半透明（應消失）
    const out = pixelateRgba(src, n, ss);
    const px = (x: number, y: number): number[] => Array.from(out.slice((y * n + x) * 4, (y * n + x) * 4 + 4));
    expect(new Set(Array.from({ length: n * n }, (_, i) => out[i * 4 + 3]))).toEqual(new Set([0, 255]));
    expect(px(1, 1)).toEqual([59, 29, 10, 255]); // 邊緣格：整格外框色
    expect(px(3, 3)).toEqual([251, 146, 60, 255]); // 內部格：純填色
    expect(px(7, 7)[3]).toBe(0);
    expect(px(7, 0)[3]).toBe(0);
    expect(px(0, 0)[3]).toBe(0);
  });

  it('組合器角色一律編成 48px 貼圖（與內建角色的 _big 同大）', async () => {
    const { compileBitmapsForApp, COMPOSER_SPRITE_SIZE, isComposerSvg } = await import('../src/services/bitmapCompiler');
    const svg = composeCharacterSvg({ body: 'chibi', color: 'purple' }, { srcTag: 'composer' });
    expect(isComposerSvg(svg)).toBe(true);
    expect(isComposerSvg(composeCharacterSvg({ body: 'chibi' }))).toBe(false);
    const out = await compileBitmapsForApp('d.bitmap("my_pet", 0, 0)', { my_pet: svg });
    expect(out.my_pet.width).toBe(COMPOSER_SPRITE_SIZE);
    expect(out.my_pet.height).toBe(48);
  });
});
