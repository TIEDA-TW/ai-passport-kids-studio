// 素材示範截圖工具：用平台真正的模擬器（MicroPython WASM + 貼圖編譯器）執行 6 個內建範本與
// 「內建角色 vs 組合器角色」對照畫面，把 240×320 的畫面原樣（1:1 像素）存成 PNG。
// 用法見 scripts/asset-demo/serve.py。這個工具只在驗收美術時使用，不會進入正式建置。
import { BUILTIN_TEMPLATES } from '../../src/data/templates';
import { compileBitmapsForApp } from '../../src/services/bitmapCompiler';
import { composeCharacterSvg, normalizeRecipe } from '../../src/services/characterComposer';
import { PassportSimulatorClient } from '../../src/services/simulatorClient';

type Btn = 'UP' | 'DOWN' | 'OK';
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const out = document.getElementById('out') as HTMLElement;
const statusEl = document.getElementById('status') as HTMLElement;
const log: string[] = [];

async function save(name: string, canvas: HTMLCanvasElement): Promise<void> {
  const blob: Blob = await new Promise((resolve) => canvas.toBlob((b) => resolve(b as Blob), 'image/png'));
  await fetch(`/__save?name=${encodeURIComponent(name)}`, { method: 'POST', body: blob });
  const img = document.createElement('img');
  img.src = URL.createObjectURL(blob);
  img.title = name;
  out.appendChild(img);
}

async function runAndShoot(
  label: string,
  code: string,
  svgAssets: Record<string, string> | undefined,
  steps: Array<{ name: string; press?: Btn; waitMs: number }>
): Promise<void> {
  statusEl.textContent = `執行 ${label}…`;
  const canvas = document.createElement('canvas');
  canvas.width = 240;
  canvas.height = 320;
  canvas.style.display = 'none';
  document.body.appendChild(canvas);
  const sim = new PassportSimulatorClient();
  sim.setMuted(true);
  sim.attachCanvas(canvas);
  sim.onError = (err) => log.push(`${label}: ${err.rawTraceback || err.friendlyMessage}`);
  try {
    const bitmaps = await compileBitmapsForApp(code, svgAssets);
    const bytes = Object.values(bitmaps).reduce((a, b) => a + b.hex.length / 2, 0);
    log.push(`${label}: ${Object.keys(bitmaps).length} 張貼圖，RLE 合計 ${bytes} bytes（${Object.entries(bitmaps).map(([k, b]) => `${k}:${b.width}`).join(' ')}）`);
    sim.run(code, bitmaps);
    for (const step of steps) {
      if (step.press) sim.sendButton(step.press, 'press');
      await sleep(step.waitMs);
      await save(step.name, canvas);
    }
  } catch (err) {
    log.push(`${label}: 例外 ${(err as Error).message}`);
  } finally {
    sim.stop();
    canvas.remove();
  }
}

const PLANS: Record<string, Array<{ name: string; press?: Btn; waitMs: number }>> = {
  'shout-jump-cat': [{ name: 'title', waitMs: 3000 }, { name: 'play', press: 'OK', waitMs: 1300 }],
  'reaction-challenge': [{ name: 'title', waitMs: 3000 }, { name: 'wait', press: 'OK', waitMs: 500 }, { name: 'go', waitMs: 3400 }, { name: 'result', press: 'OK', waitMs: 500 }],
  'pomodoro-timer': [{ name: 'title', waitMs: 3000 }, { name: 'play', press: 'OK', waitMs: 2200 }],
  'virtual-pet': [{ name: 'title', waitMs: 3000 }, { name: 'play', press: 'UP', waitMs: 450 }],
  'lunch-wheel': [{ name: 'title', waitMs: 3000 }, { name: 'play', press: 'OK', waitMs: 3200 }, { name: 'set2', press: 'DOWN', waitMs: 500 }],
  'space-dodger': [{ name: 'title', waitMs: 3000 }, { name: 'play', press: 'OK', waitMs: 1700 }],
};

// 內建角色 vs 組合器角色對照：第 1 排內建、第 2 排組合器（像素化後處理）、第 3 排同配方的舊做法（平滑向量直接縮圖）
const CUSTOM_RECIPES: Array<[string, Record<string, unknown>]> = [
  ['c1', { body: 'chibi', color: 'purple', color2: 'cream', ears: 'pointy', horns: 'antenna', wings: 'bat', tail: 'curl', snout: 'cat', eyes: 'big' }],
  ['c2', { base: 'cat', color: 'white', accent: 'orange', pattern: 'patches' }],
  ['c3', { base: 'bunny', color: 'pink', accessory: 'crown' }],
  ['c4', { base: 'bear', color: 'mint', color2: 'cream', accessory: 'scarf' }],
];

function buildCompare(): { code: string; svgAssets: Record<string, string> } {
  const svgAssets: Record<string, string> = {};
  for (const [key, raw] of CUSTOM_RECIPES) {
    const { recipe } = normalizeRecipe(raw);
    svgAssets[key] = composeCharacterSvg(recipe, { srcTag: 'composer' });
    svgAssets[`old_${key}`] = composeCharacterSvg(recipe, { size: 48 });
  }
  const code = `import passport
d = passport.display
LIB = ("ani_cat_big", "ani_fox_big", "ani_bunny_big", "ani_bear_big")
NEW = ("c1", "c2", "c3", "c4")
OLD = ("old_c1", "old_c2", "old_c3", "old_c4")

def row(ids, y, use_asset):
    for i in range(4):
        x = 8 + i * 58
        d.shadow(x + 24, y + 46, rx=18, ry=4)
        if use_asset:
            d.asset(ids[i], x, y)
        else:
            d.bitmap(ids[i], x, y)

def on_button(btn, ev):
    pass

def on_frame(dt):
    d.scene("meadow", 0)
    d.hud_bar("內建 vs 組合器", "48px")
    d.text("內建素材", 8, 36, passport.BROWN, size=0)
    row(LIB, 50, True)
    d.text("組合器（新：像素化）", 8, 110, passport.BROWN, size=0)
    row(NEW, 124, False)
    d.text("組合器（舊：平滑縮圖）", 8, 184, passport.BROWN, size=0)
    row(OLD, 198, False)
    d.round_rect(6, 258, 228, 56, 10, passport.CREAM, fill=True, border=passport.BROWN)
    d.asset("ani_cat_big", 14, 262)
    d.bitmap("c2", 68, 262)
    d.asset("ani_bunny_big", 122, 262)
    d.bitmap("c3", 176, 262)
    d.show()

passport.start(on_frame, on_button, fps=10)
`;
  return { code, svgAssets };
}

async function main(): Promise<void> {
  // 模擬器以目前網址為基底抓 ./wasm 與 ./assets：把網址列換成根路徑（不重新載入）
  history.replaceState(null, '', '/?asset-demo');
  for (const tpl of BUILTIN_TEMPLATES) {
    const steps = (PLANS[tpl.id] || [{ name: 'title', waitMs: 3000 }]).map((s) => ({ ...s, name: `template-${tpl.id}-${s.name}.png` }));
    await runAndShoot(tpl.name, tpl.code, tpl.svgAssets, steps);
  }
  const cmp = buildCompare();
  await runAndShoot('組合器對照', cmp.code, cmp.svgAssets, [{ name: 'composer-vs-library-240x320.png', waitMs: 3200 }]);
  await fetch('/__save?name=asset-demo-log.txt', { method: 'POST', body: log.join('\n') });
  statusEl.textContent = `完成：${log.join(' ｜ ')}`;
  (window as unknown as { __done: boolean }).__done = true;
  await fetch('/__quit', { method: 'POST' }).catch(() => undefined);
}

void main();
