// 提示詞的「素材／美術」區塊產生器（素材引擎負責；promptTemplates.ts 只負責把它插進各階段提示詞）
// 依家長的素材來源政策產生不同的規則，並附上：推薦素材清單、角色配方說明、few-shot SVG 範例、設計樣板庫。
import type { AssetSourcePolicy } from '../types/app';
import { formatGameKitsBlock } from '../data/gameKits';
import { findDirectMatches, getFewShotSvgs, type RecommendedAssetItem } from './assetCatalog';
import { getActiveAssetPolicy } from './assetPipeline';
import { RECIPE_FIELD_DOC } from './characterComposer';

export interface AssetGuidanceOptions {
  /** 孩子的點子（用來挑 few-shot 範例與設計樣板；沒給就只列清單） */
  userIdea?: string;
  /** 未指定時採用家長設定中目前生效的政策 */
  policy?: AssetSourcePolicy;
  /** 是否附上設計樣板庫（場景配置／UI／波次／機制片段）；精修階段可關閉以節省 token */
  includeKits?: boolean;
}

/** 系統提示詞中與政策無關的素材 API 說明（三種取得貼圖的方式） */
export const ASSET_API_DOC = `  - \`d.asset(asset_id, x, y, scale=1, flip_x=False)\`
    # 【首選】直接呼叫 PWA 內建素材庫（339 種日系 Q 版貼圖：動物 78、人物職業 24、怪物 18、貓 8，以及載具、食物、道具、障礙物、UI、場景小物、表情、特效，風格統一）。
    # 尺寸：原型 ID 本身是 32×32；加 \`_big\` 是 48×48（臉部清楚很多）。**主角、敵人、魔王等角色一律用 \`_big\`**（碰撞框與陰影改用 48：\`d.shadow(x + 24, y + 46, rx=18)\`）；金幣、道具、障礙物、場景小物用 32×32 即可。封面大圖用 \`_big\` 搭配 \`scale=2\`。掌機記憶體有限：一個作品的 \`_big\` 角色最多 5 種（其餘敵人或配角用 32×32），貼圖總數不超過 20 張。
    # 動畫：任何 ID 最後再加 \`_f2\` 是彈跳第二格，例如 "ani_lion_big" 與 "ani_lion_big_f2" 每 4 幀交替。請從提示詞的推薦清單挑選，ID 必須一字不差。
  - \`d.bitmap(key, x, y, scale=1, flip_x=False)\`
    # 繪製你在回應 JSON 的 \`characters\`（角色配方，由平台組合器畫出可愛角色）或 \`svg_assets\`（手繪 SVG，僅在提示詞允許時使用）定義的貼圖。`;

/** 系統提示詞「畫質鐵律」第 1 條（素材選用順序） */
export const ASSET_RULE_DOC = `1. **角色與物件一律用貼圖，嚴禁手打 ASCII 方塊或只用 d.rect/d.circle 拼湊主角**。選用順序：① 推薦清單裡有 → \`d.asset("素材ID", x, y)\`；② 清單沒有的生物或人物 → 在回應 JSON 的 \`"characters"\` 寫一份角色配方（只要填體型、耳朵、花紋、顏色等欄位，平台會組出風格一致的可愛角色），再用 \`d.bitmap("鍵名", x, y)\`；③ 以上都無法表達、且提示詞明確允許時，才在 \`"svg_assets"\` 手繪。`;

/** 回應 JSON 格式中的素材欄位說明 */
export const ASSET_JSON_FIELDS_DOC = `  "characters": {
    "選填鍵名": { "base": "最接近的內建物種（如 ani_cat、獅子，可省略）", "body": "chibi", "color": "orange", "ears": "pointy", "pattern": "stripes", "accessory": "crown" }
  },
  "svg_assets": {
    "選填鍵名": "只有在提示詞的素材規則允許手繪時才填：<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'>...</svg>；否則請省略此欄位"
  },`;

const POLICY_RULES: Record<AssetSourcePolicy, string> = {
  'builtin-first': `【素材來源規則：優先用內建素材】
1. 推薦清單裡有的東西，一律用 \`d.asset("ID", x, y)\`，不要自己重畫。
2. 清單裡沒有的生物／人物，用 \`"characters"\` 角色配方（見下方欄位表），不要手寫 SVG。
3. 只有「不是生物、清單也沒有」的特殊物件，才可以在 \`"svg_assets"\` 手繪；必須參考下方範例的畫法改編。畫不合格的圖會被平台自動換成內建素材。`,
  'builtin-only': `【素材來源規則：只用內建素材與組合器（家長／老師設定）】
1. 所有貼圖只能來自：推薦清單的 \`d.asset("ID", x, y)\`，或 \`"characters"\` 角色配方 + \`d.bitmap\`。
2. **禁止輸出 \`"svg_assets"\` 手繪 SVG**（小朋友匯入的手繪真跡除外）；即使輸出也會被平台丟棄並換成內建素材。
3. 清單裡沒有的物件，請挑清單中最接近的素材代替，並在 kid_summary 用一句話告訴小朋友你用了什麼代替。`,
  'ai-free': `【素材來源規則：AI 自由創作（家長／老師設定）】
1. 你可以自由在 \`"svg_assets"\` 手繪任何造型，也可以混用 \`d.asset\` 內建素材與 \`"characters"\` 角色配方。
2. 手繪時務必遵守下方的畫法規範與範例，讓整個作品的風格一致。`,
};

const DRAWING_STYLE_DOC = `【手繪 SVG 畫法規範（與內建素材同一套造型語法）】
- 畫布固定 viewBox="0 0 32 32"（主角大圖可用 0 0 48 48），角色要填滿約 80% 畫布、置中、腳底落在 y≈29。
- 每個主要色塊都要有同色系深色描邊 stroke-width="2"、stroke-linejoin="round"；全圖 4~7 種顏色、5~25 個圖形。
- 大頭小身體（頭約佔 60%）、圓潤外型、黑色圓眼加白色高光、粉紅腮紅；不要用 <text>、<image>、漸層或濾鏡。`;

function formatAssetList(assets: RecommendedAssetItem[]): string {
  const line = (a: RecommendedAssetItem): string => `  - "${a.id}"（${a.name}）`;
  const matched = assets.filter((a) => a.matched);
  const rest = assets.filter((a) => !a.matched);
  const parts: string[] = [];
  if (matched.length > 0) parts.push(`★ 小朋友點名要的（務必使用）：\n${matched.map(line).join('\n')}`);
  if (rest.length > 0) parts.push(`其他推薦（道具、敵人、場景小物、UI）：\n${rest.map(line).join('\n')}`);
  return parts.join('\n');
}

/** 產生完整的素材指引區塊 */
export function buildAssetGuidanceBlock(
  assets?: RecommendedAssetItem[],
  existingSvgKeys?: string[],
  opts: AssetGuidanceOptions = {}
): string {
  const policy = opts.policy ?? getActiveAssetPolicy();
  const idea = (opts.userIdea || '').trim();
  const parts: string[] = [];

  if (assets && assets.length > 0) {
    parts.push(
      `【PWA 內建素材庫推薦清單（直接用 d.asset("id", x, y)，免手繪、風格統一；角色請加 "_big" 用 48px 版本，再加 "_f2" 是第二格動畫）】\n${formatAssetList(assets)}`
    );
  }
  parts.push(POLICY_RULES[policy]);

  parts.push(
    `【角色配方 characters 欄位表（清單沒有的生物／人物請用這個；畫出來固定是 48×48，和內建角色的 "_big" 一樣大，座標、陰影與碰撞框請用 48 計算）】\n${RECIPE_FIELD_DOC}\n範例："characters": { "my_hero": { "base": "ani_fox", "color": "purple", "wings": "bat", "accessory": "crown" } } → 程式中 d.bitmap("my_hero", x, y)；動畫第二格用 d.bitmap("my_hero_f2", x, y)。`
  );

  if (policy !== 'builtin-only' && idea) {
    const shots = getFewShotSvgs(idea, 2);
    if (shots.length > 0) {
      parts.push(
        `${DRAWING_STYLE_DOC}\n【內建素材的 SVG 原始碼範例（若真的需要手繪，請以這些為底稿「改編」，沿用相同的比例、描邊粗細與五官畫法）】\n${shots
          .map((s) => `# ${s.id}（${s.name}）\n${s.svg}`)
          .join('\n')}`
      );
    }
  }

  if (existingSvgKeys && existingSvgKeys.length > 0) {
    parts.push(
      `【目前作品已有的自訂貼圖鍵值（可繼續用 d.bitmap("key", x, y)；若要換造型，請用同名鍵在 characters${policy === 'builtin-only' ? '' : ' 或 svg_assets'} 重新定義）】\n${existingSvgKeys
        .filter((k) => !/_f2$/.test(k))
        .map((k) => `"${k}"`)
        .join(', ')}`
    );
  }

  if (opts.includeKits !== false && idea) parts.push(formatGameKitsBlock(idea));
  return parts.join('\n\n');
}

/** 給企劃階段用：點子裡直接提到、而且庫裡有的素材 ID（方便測試與除錯） */
export function listMentionedAssetIds(userIdea: string): string[] {
  return findDirectMatches(userIdea).map((e) => e.id);
}
