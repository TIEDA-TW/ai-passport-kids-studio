import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { formatGameKitsBlock, MECHANIC_SNIPPETS, SCENE_LAYOUTS, selectGameKits, WAVE_TEMPLATES } from '../src/data/gameKits';
import { hasCatalogAssetSync, loadAssetCatalog, searchRecommendedAssets } from '../src/services/assetCatalog';
import {
  buildAssetUsageReport,
  finalizeGenerationAssets,
  getActiveAssetPolicy,
  normalizeAssetPolicy,
  readSvgSource,
  setActiveAssetPolicy,
} from '../src/services/assetPipeline';
import { lintPassportCode } from '../src/services/codeLinter';
import { decodeConfigFromQr, encodeConfigForQr } from '../src/services/cryptoStorage';
import { parseLlmJsonResponse } from '../src/services/llmClient';
import { buildAgentPlanPrompt, buildCreatePrompt, PASSPORT_SYSTEM_PROMPT } from '../src/services/promptTemplates';
import { autoFixSvg, inspectSvgQuality, pathPoints } from '../src/services/svgQuality';
import type { LlmGenerationResult } from '../src/types/app';

const GOOD_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect x="5" y="8" width="22" height="18" rx="4" fill="#38bdf8" stroke="#0c4a6e" stroke-width="2"/><circle cx="12" cy="16" r="2" fill="#0c4a6e"/><circle cx="20" cy="16" r="2" fill="#0c4a6e"/><path d="M12 21q4 3 8 0" fill="none" stroke="#0c4a6e" stroke-width="1.5"/></svg>';
const BAD_TINY_SVG = '<svg viewBox="0 0 32 32"><rect x="1" y="1" width="6" height="6" fill="red"/></svg>';
const NO_STROKE_SVG =
  '<svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="12" fill="#fde047"/><circle cx="12" cy="14" r="2" fill="#222222"/><circle cx="20" cy="14" r="2" fill="#222222"/></svg>';

function mockResult(code: string, svgAssets?: Record<string, string>): LlmGenerationResult {
  return { appName: '測試', kidSummary: '', controlsGuide: { up: '', down: '', ok: '' }, code, svgAssets };
}

beforeAll(async () => {
  await loadAssetCatalog();
});
beforeEach(() => setActiveAssetPolicy('builtin-first'));

describe('svgQuality（AI 手繪 SVG 品質把關）', () => {
  it('合格的圖通過；太小、單色、超出畫布、含文字、沒 viewBox 都會被抓到', () => {
    expect(inspectSvgQuality(GOOD_SVG).ok).toBe(true);
    const codes = (svg: string): string[] => inspectSvgQuality(svg).issues.map((x) => x.code);
    expect(codes(BAD_TINY_SVG)).toEqual(expect.arrayContaining(['too-simple']));
    expect(codes('<svg viewBox="0 0 32 32"><rect x="1" y="1" width="6" height="6" fill="red" stroke="#000" stroke-width="2"/><rect x="2" y="2" width="3" height="3" fill="blue"/><rect x="3" y="3" width="1" height="1" fill="green"/></svg>')).toContain('too-small');
    expect(codes(GOOD_SVG.replace('x="5" y="8" width="22"', 'x="5" y="8" width="60"'))).toContain('out-of-canvas');
    expect(codes(GOOD_SVG.replace('</svg>', '<text x="1" y="9">HI</text></svg>'))).toContain('forbidden-element');
    expect(codes(GOOD_SVG.replace(' viewBox="0 0 32 32"', ''))).toContain('no-viewbox');
    expect(codes(NO_STROKE_SVG)).toContain('no-stroke');
    expect(codes(GOOD_SVG.replace('viewBox="0 0 32 32"', 'viewBox="0 0 64 20"'))).toContain('bad-viewbox');
    expect(inspectSvgQuality('').ok).toBe(false);
  });

  it('path 走訪支援相對與絕對指令', () => {
    const pts = pathPoints('M2 3l4 0v5H1zq2 2 4 4');
    expect(pts[0]).toEqual([2, 3]);
    expect(pts).toContainEqual([6, 3]);
    expect(pts).toContainEqual([6, 8]);
    expect(pts).toContainEqual([1, 8]);
  });

  it('autoFix：沒描邊的圖會補上根節點描邊並通過檢查', () => {
    const fixed = autoFixSvg(NO_STROKE_SVG);
    expect(fixed).toContain('stroke="#3b1d0a"');
    expect(inspectSvgQuality(fixed).issues.map((x) => x.code)).not.toContain('no-stroke');
  });
});

describe('assetPipeline（角色配方、來源政策、使用報告）', () => {
  const CODE = 'import passport\nd = passport.display\nd.asset("ani_elephant", 10, 10)\nd.asset("itm_coin", 50, 10)\nd.bitmap("my_hero", 90, 10)\nd.bitmap("robot_box", 130, 10)\nd.bitmap("giraffe_pic", 170, 10)';

  it('模擬 LLM 回應：characters 配方會被組合器畫出來，並出現在使用報告', () => {
    const raw = JSON.stringify({
      app_name: '動物園',
      kid_summary: 'x',
      controls_guide: { up: 'a', down: 'b', ok: 'c' },
      characters: { my_hero: { base: '狐狸', color: 'purple', wings: 'bat', accessory: 'crown' } },
      svg_assets: { robot_box: GOOD_SVG, giraffe_pic: BAD_TINY_SVG },
      code: CODE,
    });
    const res = parseLlmJsonResponse(raw, { policy: 'builtin-first' });
    expect(readSvgSource(res.svgAssets!.my_hero)).toBe('composer');
    expect(readSvgSource(res.svgAssets!.robot_box)).toBe('ai');
    // 不合格的手繪長頸鹿 → 自動換成內建長頸鹿
    expect(readSvgSource(res.svgAssets!.giraffe_pic)).toBe('fallback:ani_giraffe');
    const byKey = Object.fromEntries(res.assetUsage!.items.map((i) => [i.key, i.origin]));
    expect(byKey).toEqual({ ani_elephant: 'library', itm_coin: 'library', my_hero: 'composer', robot_box: 'ai-drawn', giraffe_pic: 'fallback' });
    expect(res.assetUsage!.counts).toMatchObject({ library: 2, composer: 1, 'ai-drawn': 1, fallback: 1 });
    expect(res.assetUsage!.summary).toContain('內建素材 2 個');
  });

  it('builtin-only：所有 AI 手繪都被換掉；ai-free：原樣保留', () => {
    const base = mockResult(CODE, { robot_box: GOOD_SVG, giraffe_pic: BAD_TINY_SVG });
    const only = finalizeGenerationAssets(base, undefined, { policy: 'builtin-only', ideaText: '機器人和長頸鹿' }).result;
    expect(readSvgSource(only.svgAssets!.robot_box)).toBe('fallback:hero_robot');
    expect(readSvgSource(only.svgAssets!.giraffe_pic)).toBe('fallback:ani_giraffe');
    expect(only.assetUsage!.counts['ai-drawn']).toBe(0);

    const free = finalizeGenerationAssets(base, undefined, { policy: 'ai-free' }).result;
    expect(readSvgSource(free.svgAssets!.giraffe_pic)).toBe('ai');
    expect(free.svgAssets!.giraffe_pic).toContain('width="6"');
    expect(free.assetUsage!.counts['ai-drawn']).toBe(2);
  });

  it('builtin-first：不合格但庫內沒有相近素材時，修正後保留並標記低品質', () => {
    const res = finalizeGenerationAssets(mockResult('d.bitmap("qqxx", 0, 0)', { qqxx: BAD_TINY_SVG }), undefined, { policy: 'builtin-first' }).result;
    expect(readSvgSource(res.svgAssets!.qqxx)).toBe('ai:lowq');
    expect(res.assetUsage!.items[0].note).toContain('品質偏低');
  });

  it('小朋友的手繪真跡不受任何政策影響；重複整理是冪等的', () => {
    const kid = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${'<rect x="1" y="1" width="1" height="1" fill="#000"/>'.repeat(20)}</svg>`;
    const base = mockResult('d.bitmap("draw_hero", 0, 0)\nd.bitmap("locked", 0, 0)', { draw_hero: kid, locked: BAD_TINY_SVG });
    const once = finalizeGenerationAssets(base, undefined, { policy: 'builtin-only', protectedKeys: ['locked'] }).result;
    expect(once.svgAssets!.draw_hero).toBe(kid);
    expect(once.svgAssets!.locked).toBe(BAD_TINY_SVG);
    expect(once.assetUsage!.items.find((i) => i.key === 'draw_hero')?.origin).toBe('kid-drawing');
    const twice = finalizeGenerationAssets(once, undefined, { policy: 'builtin-only', protectedKeys: ['locked'] }).result;
    expect(twice.svgAssets).toEqual(once.svgAssets);
  });

  it('使用報告：亂編的內建 ID 會標示為自動替換；_f2 動畫格不重複計算', () => {
    const rep = buildAssetUsageReport('d.asset("ani_lion", 0, 0)\nd.asset("ani_lion_f2", 0, 0)\nd.asset("ani_elephant_superbig", 0, 0)');
    expect(rep.items.map((i) => [i.key, i.origin])).toEqual([['ani_lion', 'library'], ['ani_elephant_superbig', 'fallback']]);
    expect(buildAssetUsageReport('print(1)').summary).toContain('沒有使用貼圖');
  });

  it('角色配方在程式用到 _f2 時會自動附上第二格', () => {
    const res = finalizeGenerationAssets(mockResult('d.bitmap("pet" + "_f2", 0, 0)\nd.bitmap("pet", 0, 0)'), { pet: { base: 'cat' } }).result;
    expect(Object.keys(res.svgAssets!).sort()).toEqual(['pet', 'pet_f2']);
    expect(res.svgAssets!.pet).not.toBe(res.svgAssets!.pet_f2);
  });
});

describe('家長素材來源開關 → 提示詞真的不同', () => {
  it('設定正規化與 QR 傳遞', () => {
    expect(normalizeAssetPolicy(undefined)).toBe('builtin-first');
    expect(normalizeAssetPolicy('whatever')).toBe('builtin-first');
    const cfg = { provider: 'gemini' as const, apiKey: 'k', model: 'm', dailyLimit: 40, assetSourcePolicy: 'builtin-only' as const };
    expect(decodeConfigFromQr(encodeConfigForQr(cfg)).assetSourcePolicy).toBe('builtin-only');
  });

  it('三種政策產生不同規則；builtin-only 不提供手繪範例', async () => {
    const idea = '我想做大象和水豚的跑酷遊戲';
    const recs = await searchRecommendedAssets(idea, 20);
    const prompts: Record<string, string> = {};
    for (const policy of ['builtin-first', 'builtin-only', 'ai-free'] as const) {
      setActiveAssetPolicy(policy);
      expect(getActiveAssetPolicy()).toBe(policy);
      prompts[policy] = buildCreatePrompt(idea, undefined, 'cream-pixel', recs);
    }
    expect(new Set(Object.values(prompts)).size).toBe(3);
    expect(prompts['builtin-first']).toContain('優先用內建素材');
    expect(prompts['builtin-first']).toContain('"ani_elephant"');
    expect(prompts['builtin-first']).toContain('★ 小朋友點名要的');
    expect(prompts['builtin-first']).toContain('characters');
    expect(prompts['builtin-first']).toContain('# ani_elephant'); // few-shot 範例
    expect(prompts['builtin-only']).toContain('禁止輸出');
    expect(prompts['builtin-only']).not.toContain('SVG 原始碼範例');
    expect(prompts['ai-free']).toContain('自由在');
    expect(prompts['ai-free']).toContain('SVG 原始碼範例');
    // 設計樣板庫依點子挑選
    expect(prompts['builtin-first']).toContain('scn_meadow_run');
    expect(prompts['builtin-first']).toContain('mech_jump_gravity');
  });

  it('企劃提示詞與系統提示詞都包含角色配方與新 ID 規則', async () => {
    const recs = await searchRecommendedAssets('獅子', 10);
    const plan = buildAgentPlanPrompt({ mode: 'create', userIdea: '獅子接水果', recommendedAssets: recs });
    expect(plan).toContain('character_recipes_needed');
    expect(plan).toContain('kits_used');
    expect(PASSPORT_SYSTEM_PROMPT).toContain('"characters"');
    expect(PASSPORT_SYSTEM_PROMPT).toContain('_big');
    expect(PASSPORT_SYSTEM_PROMPT).not.toContain('1,472');
  });
});

describe('gameKits（非圖片素材目錄）', () => {
  it('樣板引用的素材 ID 都存在，id 符合命名慣例', () => {
    for (const s of SCENE_LAYOUTS) {
      expect(s.id).toMatch(/^scn_[a-z_]+$/);
      for (const [id] of s.props) expect(hasCatalogAssetSync(id), `${s.id} → ${id}`).toBe(true);
    }
    for (const w of WAVE_TEMPLATES) {
      expect(w.id).toMatch(/^wav_[a-z_]+$/);
      for (const m of w.code.matchAll(/"((?:mon|itm|ani)_[a-z_]+)"/g)) expect(hasCatalogAssetSync(m[1]), m[1]).toBe(true);
    }
    for (const m of MECHANIC_SNIPPETS) expect(m.id).toMatch(/^mech_[a-z_]+$/);
  });

  it('機制片段通過平台的 MicroPython 靜態檢查（不含禁用語法）', () => {
    for (const m of [...MECHANIC_SNIPPETS, ...WAVE_TEMPLATES]) {
      const code = `import passport\nimport random\nd = passport.display\n${m.code}\n`;
      const errors = lintPassportCode(code).issues.filter((i) => i.severity === 'error');
      expect(errors, m.id).toEqual([]);
    }
  });

  it('依點子挑選：跑酷拿到跳躍與障礙波次，問答拿到問答版面，且長度受控', () => {
    const run = selectGameKits('恐龍跑酷跳過障礙');
    expect(run.mechanics.map((m) => m.id)).toContain('mech_jump_gravity');
    expect(run.waves[0]?.id).toBe('wav_ramp_up');
    expect(selectGameKits('九九乘法問答').uiKit.id).toBe('uik_quiz');
    expect(selectGameKits('隨便').mechanics.length).toBeLessThanOrEqual(4);
    expect(formatGameKitsBlock('太空射擊打外星人').length).toBeLessThan(4500);
  });
});
