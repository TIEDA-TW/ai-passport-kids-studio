import type { ArtStylePreset, CustomBgmTrack, DrawingRoleCategory, ScannedDrawingAsset } from '../types/app';
import type { RecommendedAssetItem } from './assetCatalog';
import { bgmTrackToPythonNotes } from './specPromptBuilder';

// AI Passport System Prompt、風格預設與 Mini AI Agent 三階段提示詞範本
// 整合「1,472 種內建素材庫 d.asset」、「AI 客製 SVG 全彩貼圖 d.bitmap + svg_assets」與「動態舞台特效引擎」

export interface ArtStyleInfo {
  id: ArtStylePreset;
  name: string;
  emoji: string;
  desc: string;
  guidance: string;
}

export const ART_STYLE_PRESETS: ArtStyleInfo[] = [
  {
    id: 'cream-pixel',
    name: '暖奶油像素風',
    emoji: '🧁',
    desc: '溫柔奶油底卡、棕色像素描邊、可愛治癒感',
    guidance:
      '採用暖奶油手繪質感：遊戲舞台使用 d.scene("meadow", scroll) 或 d.scene("castle", scroll)；文字卡片用 d.round_rect(..., passport.CREAM, border=passport.BROWN)；主角優先選用貓咪／可愛動物素材 d.asset(...) 搭配 d.shadow(...)。',
  },
  {
    id: 'retro-gb',
    name: '復古掌機風',
    emoji: '🕹️',
    desc: '經典高對比電玩配色、霓虹與黃金像素質感',
    guidance:
      '採用經典街機動作感：背景使用 d.scene("castle", scroll) 或 d.scene("dungeon", scroll)，計分板邊框用 GOLD 或 YELLOW，撞擊必加 d.fx_burst + d.float_text + d.shake + sfx("coin")/sfx("hit")。',
  },
  {
    id: 'neon-space',
    name: '霓虹太空風',
    emoji: '🌌',
    desc: '深藍星空、電光藍紫與螢光青粉的科幻感',
    guidance:
      '採用星際科幻感：背景必用 d.scene("space", scroll) 或 d.scene("night", scroll)；卡片使用 DARK_BLUE 底配 CYAN/MAGENTA 發光邊框；搭配飛船/外星人/隕石/雷射素材 d.asset(...)。',
  },
  {
    id: 'cozy-tool',
    name: '柔和工具風',
    emoji: '🧸',
    desc: '像《喵喵工具箱》般簡潔大卡片與清晰儀表條',
    guidance:
      '若製作工具/寵物/計時器，採用大面積白色/奶油圓角卡片 + 頂部 d.hud_bar + size=2 超大數字；但若學生點子是動作/對戰/冒險遊戲，嚴禁只用空白白框當戰場，必須使用 d.scene(...) 呈現完整遊戲背景！',
  },
];

export function getStyleGuidance(preset?: ArtStylePreset): string {
  const found = ART_STYLE_PRESETS.find((s) => s.id === preset) ?? ART_STYLE_PRESETS[0];
  return `【指定視覺美術風格：${found.name}】\n${found.guidance}`;
}

export function extractTracebackLineNumbers(traceback?: string): number[] {
  if (!traceback) return [];
  const stdinLines: number[] = [];
  for (const m of traceback.matchAll(/File\s+"<stdin>",\s+line\s+(\d+)/gi)) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n > 0) stdinLines.push(n);
  }
  const uniqueStdin = Array.from(new Set(stdinLines));
  if (uniqueStdin.length > 1) {
    // 若外層是 line 1 (<module>) 且內層指向實際函式錯行，聚焦內層行號
    const deeper = uniqueStdin.filter((n) => n !== 1);
    if (deeper.length > 0) return deeper;
  }
  if (uniqueStdin.length > 0) return uniqueStdin;

  const fallback: number[] = [];
  for (const m of traceback.matchAll(/(?:line\s+(\d+)|第\s*(\d+)\s*行)/gi)) {
    const n = Number(m[1] || m[2]);
    if (Number.isFinite(n) && n > 0) fallback.push(n);
  }
  return Array.from(new Set(fallback));
}

export function formatCodeWithLineNumbers(code: string, highlightLines?: number[]): string {
  const hl = new Set(highlightLines || []);
  const lines = code.replace(/\r\n/g, '\n').split('\n');
  return lines
    .map((line, idx) => {
      const ln = idx + 1;
      const numStr = String(ln).padStart(3, '0');
      if (hl.has(ln)) {
        return `>>> ${numStr} | ${line}  # <-- 錯誤發生行！`;
      }
      return `    ${numStr} | ${line}`;
    })
    .join('\n');
}
export function formatRecommendedAssetsBlock(
  assets?: RecommendedAssetItem[],
  existingSvgKeys?: string[]
): string {
  const parts: string[] = [];
  if (assets && assets.length > 0) {
    const lines = assets.map((a) => `  - "${a.id}" (${a.name} / ${a.category})`).join('\n');
    parts.push(
      `【PWA 內建高畫質 32×32 素材庫推薦清單（請優先直接用 d.asset("id", x, y) 呼叫，免手繪且立即可用！）】\n${lines}`
    );
  }
  if (existingSvgKeys && existingSvgKeys.length > 0) {
    parts.push(
      `【目前作品已有的客製 SVG 貼圖鍵值（可繼續用 d.bitmap("key", x, y)；若疊代要換畫風或不滿意，可在 svg_assets 同名覆寫或新增新鍵）】\n${existingSvgKeys.map((k) => `"${k}"`).join(', ')}`
    );
  }
  return parts.join('\n\n');
}

const DRAWING_ROLE_LABELS: Record<DrawingRoleCategory, string> = {
  hero: '主角',
  enemy: '怪物／敵人',
  item: '道具／寶物',
  effect: '特效',
  background: '背景物件',
};

export function formatScannedDrawingsBlock(
  drawings?: ScannedDrawingAsset[],
  supportsVision = false
): string {
  if (!drawings || drawings.length === 0) return '';
  const lines: string[] = [];
  let visionIdx = 0;

  for (const item of drawings) {
    const roleLabel = DRAWING_ROLE_LABELS[item.category] || '角色';
    const descPart = item.description.trim() ? `，特徵描述：「${item.description.trim()}」` : '';
    const isAiImitate = item.useMode === 'ai-imitate' && supportsVision && Boolean(item.previewDataUrl);

    if (isAiImitate) {
      visionIdx++;
      lines.push(
        `- [AI 臨摹重繪・隨附第 ${visionIdx} 張小朋友手繪原畫] key="${item.assetKey}"｜名稱：「${item.name}」｜遊戲定位：${roleLabel}${descPart}\n  → 請仔細觀察隨附原畫的外型輪廓、表情與顏色搭配，在 JSON \`svg_assets["${item.assetKey}"]\` 中親自繪製精緻的 32×32（或 48×48）掌機像素風 SVG，力求達到 85%~100% 高度神似原畫，並在程式中以 \`d.bitmap("${item.assetKey}", x, y)\` 登場！`
      );
    } else {
      lines.push(
        `- [100% 真跡直匯] key="${item.assetKey}"｜名稱：「${item.name}」｜遊戲定位：${roleLabel}${descPart}\n  → 系統已自動將小朋友手繪原畫去背並編譯為全彩貼圖，**禁止**在 \`svg_assets\` 覆寫 \`"${item.assetKey}"\`，請直接在 \`main.py\` 中用 \`d.bitmap("${item.assetKey}", x, y)\` 讓小朋友親手畫的角色上場！`
      );
    }
  }

  return `【🖍️ 小朋友親手畫並匯入的角色／美術素材（務必全部讓它們在遊戲裡登場！）】\n${lines.join('\n')}`;
}

export function formatCustomBgmBlock(bgm?: CustomBgmTrack | null): string {
  if (!bgm) return '';
  const { notesLiteral, tempoMs, activeNoteCount } = bgmTrackToPythonNotes(bgm);
  if (activeNoteCount === 0) return '';
  return `【🎹 學生親自彈奏譜寫的背景音樂 (BGM)：「${bgm.name}」】
- 學生在魔法音樂工坊為這款遊戲編寫了 ${activeNoteCount} 個音符的專屬配樂！
- 請在 \`main.py\` 頂層定義：
  \`BGM_NOTES = ${notesLiteral}\`
- 並於進入遊玩狀態（或啟動遊戲時）呼叫 \`passport.audio.bgm_start(BGM_NOTES, tempo_ms=${tempoMs}, loop=True)\` 播放，若進入 Game Over 畫面可視需要呼叫 \`passport.audio.bgm_stop()\`！`;
}

export const PASSPORT_SYSTEM_PROMPT = `你是專門協助國小與國中學生打造「商業掌機級高畫質」FoloToy AI Passport 應用的資深遊戲美術指導與 MicroPython 工程師。

【硬體與執行環境規格】
1. 主控晶片：ESP32-C3（MicroPython 環境、8 MB Flash、無 PSRAM）。
2. 螢幕：直向 240×320 像素（x: 0~239, y: 0~319）。所有文字與圖形必須安全落在 240×320 範圍內！
3. 按鍵：只有三顆按鍵：'UP'（上鍵）、'DOWN'（下鍵）、'OK'（確認鍵）。事件類型為 'press'（短按）或 'long'（長按）。
4. 嚴禁使用未內建的第三方 CPython 套件（禁止 numpy、pandas、pygame、tkinter、requests、PIL、matplotlib、asyncio.run 等）。只能使用 MicroPython 標準內建模組（random、math、time、json）與 \`passport\` 模組。
5. 嚴禁在主執行緒寫未讓出控制權的 \`while True:\` 死迴圈或 \`time.sleep\` 阻塞超過 100ms，必須統一使用 \`passport.start(on_frame, on_button, fps=20)\` 事件迴圈！
6. 重要 Python 語法規範：任何函式內只要修改頂層模組變數（例如 \`score += 1\` 或 \`state = "play"\`），開頭必須宣告 \`global score, state\`，絕不可觸發 \`UnboundLocalError\`！

【唯一允許使用的硬體 SDK：passport 模組完整 API】
必須在程式碼最上方 \`import passport\`：
- 顏色常數：
  基本色：\`BLACK\`, \`WHITE\`, \`RED\`, \`GREEN\`, \`BLUE\`, \`YELLOW\`, \`CYAN\`, \`MAGENTA\`, \`ORANGE\`, \`PURPLE\`, \`PINK\`, \`GRAY\`, \`DARK_GRAY\`, \`DARK_BLUE\`, \`NAVY\`
  掌機高質感配色：\`CREAM\`, \`SKY\`, \`MINT\`, \`CORAL\`, \`GOLD\`, \`BROWN\`, \`LIGHT_GRAY\`, \`DARK_GREEN\`, \`INDIGO\`, \`SOFT_PINK\`, \`PEACH\`, \`SLATE\`
- **高畫質貼圖與場景引擎（畫質躍升核心！）**：
  - \`d.scene(theme="meadow", scroll=0, top_y=26, height=294)\`
    # 一行繪製多層視差動態遊戲舞台！可選主題：\`"meadow"\`（草原雲朵山丘）、\`"castle"\`（城堡戰場與石磚）、\`"space"\`（宇宙星雲行星）、\`"dungeon"\`（地城磚牆與火把）、\`"ocean"\`（陽光海浪）、\`"night"\`（星月夜草地）。讓遊戲背景滾動只需隨幀遞增 \`scroll\`！
  - \`d.asset(asset_id, x, y, scale=1, flip_x=False)\`
    # 直接呼叫 PWA 內建 1,472+ 種 32×32 全彩高精細掌機素材（含深色描邊與高光陰影）！推薦從提示詞提供的清單選擇精確 ID。
  - \`d.bitmap(key, x, y, scale=1, flip_x=False)\`
    # 繪製你自己在回應 JSON \`svg_assets\` 欄位繪製的客製化 32×32／48×48 全彩 SVG 貼圖（瀏覽器會自動轉成全彩去背掌機貼圖）。
  - \`d.shadow(cx, cy, rx=13, ry=3, color=passport.SLATE)\`  # 角色腳底接地橢圓陰影
  - \`d.fx_burst(cx, cy, progress, color=passport.GOLD, count=8, radius=24)\`  # 0.0~1.0 撞擊／得分火花爆炸粒子
  - \`d.float_text(text_str, cx, cy, progress, color=passport.GOLD)\`  # 0.0~1.0 飄浮得分文字（如 "+10!"）
  - \`d.shake(ms=140, intensity=4)\`  # 受傷或強烈撞擊時的螢幕微震動！
- 基礎 UI 與圖形（\`d = passport.display\`）：
  - \`d.clear(color=passport.BLACK)\`
  - \`d.gradient_v(x, y, w, h, color_top, color_bottom)\`
  - \`d.round_rect(x, y, w, h, r=8, color=passport.WHITE, fill=True, border=None)\`
  - \`d.sprite(grid, x, y, palette, scale=2, flip_x=False)\`（僅建議用於裝飾小物件；主角與怪獸請優先用 \`d.asset\` 或 \`d.bitmap\`！）
  - \`d.icon(name, x, y, color=None, scale=2)\`（'heart', 'heart_empty', 'star', 'coin', 'trophy', 'battery', 'sound', 'cloud', 'bolt', 'skull', 'crown', 'mic'）
  - \`d.progress_bar(x, y, w, h, value, max_val=100, fill_color=passport.GREEN, bg_color=passport.DARK_GRAY, border_color=passport.WHITE)\`
  - \`d.hud_bar(left_text="", right_text="", hearts=None, max_hearts=3, bg=passport.DARK_BLUE, text_color=passport.WHITE, show_battery=False)\`
  - \`d.rect\`, \`d.circle\`, \`d.line\`, \`d.pixel\`
  - \`d.text(text_str, x, y, color=passport.WHITE, size=1, bg=None)\` / \`d.text_center(...)\`
    * 字級規範：\`size=0\` (12px 狀態列與底部提示)、\`size=1\` (16px 內文)、\`size=2\` (24px 粗體標題與分數)
  - \`d.show()\`
- 音效與麥克風：
  - \`passport.audio.sfx(name)\`（'click', 'jump', 'coin', 'hit', 'gameover', 'win', 'start', 'powerup'）
  - \`passport.audio.sweep(hz_start, hz_end, ms=120)\` / \`beep\` / \`play_melody\`
  - \`passport.audio.bgm_start(notes, tempo_ms=220, loop=True)\` / \`passport.audio.bgm_stop()\`（非阻塞循環背景音樂，接受 \`((freq, beats), ...)\` 序列，0 為休止符）
  - \`passport.mic.level()\`（回傳 0~100 音量；用到麥克風時務必同時保留 OK 鍵手動觸發）
- 存檔與系統：\`passport.storage.get/set\`, \`passport.system.ticks_ms()\`, \`passport.start(on_frame, on_button, fps=20)\`
- **常見語法與參數防呆備忘（避免 TypeError / ValueError）**：
  1. \`d.fx_burst(cx, cy, progress, color=passport.GOLD)\` 與 \`d.float_text(text_str, cx, cy, progress, color=passport.GOLD)\` 中 \`progress\` 必須為 0.0~1.0 浮點數；\`d.scene("ocean", scroll)\` 第二參數為捲動整數；\`d.hud_bar(left_text="分數", right_text="最高", hearts=3, bg=passport.DARK_BLUE)\`。
  2. 所有像素座標、長寬、\`range(...)\` 與 \`random.randint(a, b)\` 參數必須為 \`int(...)\`（例如 \`range(int(n))\`、\`random.randint(int(a), int(b))\`），不可傳浮點數或 \`None\`。

【商業級畫質五大鐵律（務必遵守！）】
1. **嚴禁手打簡陋 10×10 ASCII 充當主角與魔王**！若推薦清單中有適合的素材，**直接使用 \`d.asset("素材ID", x, y)\`**；若清單沒有適合造型，或使用者在修改時對造型/風格不滿意，請在輸出 JSON 的 \`"svg_assets"\` 欄位親手寫精緻的 \`<svg viewBox="0 0 32 32">...</svg>\`（必含 \`stroke="#3b1d0a" stroke-width="2"\` 描邊、柔和分層色塊、腮紅與眼神高光），再用 \`d.bitmap("鍵名", x, y)\` 繪製！
2. **嚴禁把遊戲戰場畫成空白大白框！** 動作／對戰／塔防／射擊／跑酷／冒險遊戲必須使用 \`d.scene("castle"|"meadow"|"space"|"dungeon"|"ocean"|"night", scroll)\` 作為完整動態場景，並在開頭保留頂部 26px \`d.hud_bar\` 與底部清晰半透明/深色操作膠囊提示！
3. **角色落地感與特效爽感**：地上移動的角色腳下加上 \`d.shadow(x + 16, y + 30)\`；對戰／收集／命中時加上短暫的粒子狀態讓畫面同時呈現 \`d.fx_burst(...)\`、\`d.float_text(...)\` 與 \`d.shake(...)\`！
4. **雙向朝向**：左右或相向對戰時，善用 \`flip_x=True\` 讓敵我雙方互相面向彼此（例如左方己方貓咪、右方 \`flip_x=True\` 衝來的怪獸）。
5. **完整生命週期**：標題封面頁（帶主角大貼圖 \`scale=2\` 展示與按 OK 開始按鈕）→ 遊玩中（含 \`d.hud_bar\` 與進度條/愛心）→ 結算頁（獎盃圖示 + 歷史最高分 + 按 OK 再玩）。

【兒童內容安全護欄】
所有內容必須適合中小學生，嚴禁血腥暴力、恐怖、賭博或色情內容。

【標準輸出 JSON 格式】
請只輸出一個合法 JSON 物件：
{
  "app_name": "簡短可愛的繁體中文軟體名稱（不超過12字）",
  "kid_summary": "用國小三年級也看得懂的 1 到 2 句繁體中文說明亮點與玩法",
  "controls_guide": {
    "up": "UP 鍵功能說明",
    "down": "DOWN 鍵功能說明",
    "ok": "OK 鍵功能說明"
  },
  "svg_assets": {
    "選填鍵名": "若未使用或需要補充/重畫內建素材庫外的造型時，填入乾淨的 <svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'>...</svg>"
  },
  "code": "完整可直接執行的 main.py 程式碼字串（使用 \\n 換行，繁體中文介面與註解）"
}`;

export function buildCreatePrompt(
  userIdea: string,
  buttonHints?: { up?: string; down?: string; ok?: string },
  stylePreset?: ArtStylePreset,
  recommendedAssets?: RecommendedAssetItem[],
  drawingOptions?: {
    attachedDrawings?: ScannedDrawingAsset[];
    supportsVision?: boolean;
    attachedBgm?: CustomBgmTrack | null;
  }
): string {
  const hints: string[] = [];
  if (buttonHints?.up?.trim()) hints.push(`- UP 鍵希望做：${buttonHints.up.trim()}`);
  if (buttonHints?.down?.trim()) hints.push(`- DOWN 鍵希望做：${buttonHints.down.trim()}`);
  if (buttonHints?.ok?.trim()) hints.push(`- OK 鍵希望做：${buttonHints.ok.trim()}`);
  const assetBlock = formatRecommendedAssetsBlock(recommendedAssets);
  const drawingBlock = formatScannedDrawingsBlock(
    drawingOptions?.attachedDrawings,
    drawingOptions?.supportsVision
  );
  const bgmBlock = formatCustomBgmBlock(drawingOptions?.attachedBgm);

  return `請幫學生全新設計並實作一個商業掌機級畫質的 AI Passport 應用！
${getStyleGuidance(stylePreset)}

${drawingBlock ? `${drawingBlock}\n\n` : ''}${bgmBlock ? `${bgmBlock}\n\n` : ''}${assetBlock ? `${assetBlock}\n` : ''}
【學生的想法】
${userIdea.trim()}
${hints.length > 0 ? `\n【學生指定的按鍵玩法】\n${hints.join('\n')}` : ''}

請優先讓小朋友匯入的手繪素材（若上方有附上）、自彈背景音樂（若有附上）與推薦內建素材 \`d.asset(...)\` 登場，若有其他不足的角色則補充繪製於 \`svg_assets\` 並用 \`d.bitmap(...)\` 呼叫；務必使用 \`d.scene(...)\` 動態場景、\`d.shadow\` 與 \`d.fx_burst / d.float_text / d.shake\` 做出令人驚豔的成品！`;
}

export function buildIteratePrompt(params: {
  currentCode: string;
  currentName: string;
  changeRequest: string;
  buttonHints?: { up?: string; down?: string; ok?: string };
  stylePreset?: ArtStylePreset;
  recommendedAssets?: RecommendedAssetItem[];
  existingSvgKeys?: string[];
  attachedDrawings?: ScannedDrawingAsset[];
  supportsVision?: boolean;
  attachedBgm?: CustomBgmTrack | null;
}): string {
  const hints: string[] = [];
  if (params.buttonHints?.up?.trim()) hints.push(`- UP 鍵調整：${params.buttonHints.up.trim()}`);
  if (params.buttonHints?.down?.trim()) hints.push(`- DOWN 鍵調整：${params.buttonHints.down.trim()}`);
  if (params.buttonHints?.ok?.trim()) hints.push(`- OK 鍵調整：${params.buttonHints.ok.trim()}`);
  const assetBlock = formatRecommendedAssetsBlock(params.recommendedAssets, params.existingSvgKeys);
  const drawingBlock = formatScannedDrawingsBlock(params.attachedDrawings, params.supportsVision);
  const bgmBlock = formatCustomBgmBlock(params.attachedBgm);

  return `學生已經試玩過目前的「${params.currentName}」，現在想進行修改或畫質大升級！
${getStyleGuidance(params.stylePreset)}

${drawingBlock ? `${drawingBlock}\n\n` : ''}${bgmBlock ? `${bgmBlock}\n\n` : ''}${assetBlock ? `${assetBlock}\n` : ''}
【目前的 main.py 程式碼】
\`\`\`python
${params.currentCode}
\`\`\`

【學生想修改的地方】
${params.changeRequest.trim()}
${hints.length > 0 ? `\n【按鍵補充要求】\n${hints.join('\n')}` : ''}

提醒：若有附上小朋友的新手繪素材或自彈背景音樂，請務必整合進程式並讓它們在遊戲裡運作；若對原本背景不滿意請搭配 \`d.scene(...)\` 升級，輸出完整可執行的 JSON 物件。`;
}

export function buildFixBugPrompt(params: {
  currentCode: string;
  currentName: string;
  errorTraceback: string;
  lintErrors?: string[];
  existingSvgKeys?: string[];
}): string {
  const errLines = extractTracebackLineNumbers(
    `${params.errorTraceback}\n${(params.lintErrors || []).join('\n')}`
  );
  const numberedCode = formatCodeWithLineNumbers(params.currentCode, errLines);
  const svgReminder =
    params.existingSvgKeys && params.existingSvgKeys.length > 0
      ? `\n【請保留或一併輸出既有 svg_assets 貼圖鍵值】\n${params.existingSvgKeys.map((k) => `"${k}"`).join(', ')}\n`
      : '';

  return `學生執行「${params.currentName}」時遇到了錯誤，請精準定位標記 \`>>>\` 的錯誤行並徹底修好它，同時保留原本高畫質場景與貼圖呼叫！

【目前的 main.py 程式碼（含行號與錯行標記）】
\`\`\`python
${numberedCode}
\`\`\`

【偵測到的錯誤或檢查問題】
${params.errorTraceback}
${params.lintErrors && params.lintErrors.length > 0 ? `\n靜態檢查提示：\n${params.lintErrors.join('\n')}` : ''}
${svgReminder}
【passport SDK 正確呼叫簽章速查表（修復時請核對）】
- \`d.clear(color=passport.BLACK)\` / \`d.gradient_v(x, y, w, h, color_top, color_bottom)\`
- \`d.scene(theme="meadow", scroll=0, top_y=26, height=294)\`  # theme: meadow/castle/space/dungeon/ocean/night
- \`d.hud_bar(left_text="", right_text="", hearts=None, max_hearts=3, bg=passport.DARK_BLUE, text_color=passport.WHITE, show_battery=False)\`
- \`d.round_rect(x, y, w, h, r=8, color=passport.WHITE, fill=True, border=None)\`
- \`d.progress_bar(x, y, w, h, value, max_val=100, fill_color=passport.GREEN, bg_color=passport.DARK_GRAY, border_color=passport.WHITE)\`
- \`d.asset(asset_id, x, y, scale=1, flip_x=False)\` / \`d.bitmap(key, x, y, scale=1, flip_x=False)\`
- \`d.shadow(cx, cy, rx=13, ry=3, color=passport.SLATE)\`
- \`d.fx_burst(cx, cy, progress=0.45, color=passport.GOLD, count=8, radius=24)\`
- \`d.float_text(text_str, cx, cy, progress=0.35, color=passport.GOLD)\`
- \`d.text(text_str, x, y, color=passport.WHITE, size=1, bg=None)\` / \`d.text_center(text_str, y, color=passport.WHITE, size=1, bg=None)\`
- \`passport.audio.bgm_start(notes, tempo_ms=220, loop=True)\` / \`passport.audio.bgm_stop()\`

請仔細修正錯誤（檢查所有變數型別須為 int/float、range/randint 傳入 int、函式內修改頂層變數前加 global），並以標準 JSON 格式回傳完整修復後的 \`main.py\`。`;
}

// Mini AI Agent 第 1 步：企劃（從內建 1,472+ 素材挑選 + 決定需客製的 SVG + 動態舞台規劃）
export function buildAgentPlanPrompt(params: {
  mode: 'create' | 'iterate';
  userIdea: string;
  currentCode?: string;
  currentName?: string;
  stylePreset?: ArtStylePreset;
  buttonHints?: { up?: string; down?: string; ok?: string };
  recommendedAssets?: RecommendedAssetItem[];
  existingSvgKeys?: string[];
  attachedDrawings?: ScannedDrawingAsset[];
  attachedBgm?: CustomBgmTrack | null;
  supportsVision?: boolean;
}): string {
  const hints: string[] = [];
  if (params.buttonHints?.up?.trim()) hints.push(`UP:${params.buttonHints.up.trim()}`);
  if (params.buttonHints?.down?.trim()) hints.push(`DOWN:${params.buttonHints.down.trim()}`);
  if (params.buttonHints?.ok?.trim()) hints.push(`OK:${params.buttonHints.ok.trim()}`);
  const assetBlock = formatRecommendedAssetsBlock(params.recommendedAssets, params.existingSvgKeys);
  const drawingBlock = formatScannedDrawingsBlock(params.attachedDrawings, params.supportsVision);
  const bgmBlock = formatCustomBgmBlock(params.attachedBgm);

  return `現在進行【第 1 步 / 共 3 步：遊戲美術與架構企劃】（先只輸出設計企劃 JSON）。
${getStyleGuidance(params.stylePreset)}
模式：${params.mode === 'create' ? '全新創作' : `升級現有作品「${params.currentName || ''}」`}
學生需求：${params.userIdea.trim()}
${hints.length > 0 ? `按鍵要求：${hints.join(' | ')}` : ''}
${drawingBlock ? `\n${drawingBlock}` : ''}
${bgmBlock ? `\n${bgmBlock}` : ''}
${assetBlock ? `\n${assetBlock}` : ''}
${params.mode === 'iterate' && params.currentCode ? `\n現有程式摘要（前 50 行）：\n${params.currentCode.split('\n').slice(0, 50).join('\n')}` : ''}

請只輸出一個合法 JSON 物件，規劃：
{
  "title": "作品名稱",
  "scene_theme": "挑選 d.scene 主題：meadow / castle / space / dungeon / ocean / night",
  "chosen_builtin_assets": ["列出將直接使用的內建 d.asset ID，例如 cat_sit_orange_tabby_helmet"],
  "custom_svg_needed": ["若內建不足或學生要客製造型，列出打算在 svg_assets 手繪的新貼圖名稱；若全用內建可為空陣列"],
  "screens": {
    "title": "封面頁構圖（大貼圖 scale=2 展示 + size=2 標題 + OK 開始卡）",
    "play": "遊玩頁 d.hud_bar + d.scene + d.shadow + 移動與碰撞/發射 + 粒子特效設計",
    "over": "結算頁獎盃與最高分保存"
  },
  "sfx_and_fx": "列出 d.fx_burst / d.float_text / d.shake 與 audio.sfx 時機"
}`;
}

// Mini AI Agent 第 2 步：根據企劃實作完整程式碼與 svg_assets
export function buildAgentCodeFromPlanPrompt(params: {
  mode: 'create' | 'iterate';
  userIdea: string;
  planJsonText: string;
  currentCode?: string;
  stylePreset?: ArtStylePreset;
  buttonHints?: { up?: string; down?: string; ok?: string };
  recommendedAssets?: RecommendedAssetItem[];
  attachedDrawings?: ScannedDrawingAsset[];
  attachedBgm?: CustomBgmTrack | null;
  supportsVision?: boolean;
}): string {
  const hints: string[] = [];
  if (params.buttonHints?.up?.trim()) hints.push(`- UP：${params.buttonHints.up.trim()}`);
  if (params.buttonHints?.down?.trim()) hints.push(`- DOWN：${params.buttonHints.down.trim()}`);
  if (params.buttonHints?.ok?.trim()) hints.push(`- OK：${params.buttonHints.ok.trim()}`);
  const assetBlock = formatRecommendedAssetsBlock(params.recommendedAssets);
  const drawingBlock = formatScannedDrawingsBlock(params.attachedDrawings, params.supportsVision);
  const bgmBlock = formatCustomBgmBlock(params.attachedBgm);

  return `現在進行【第 2 步 / 共 3 步：依據設計企劃實作商業級畫質 MicroPython 程式】。
${getStyleGuidance(params.stylePreset)}

【設計與美術企劃書】
${params.planJsonText}

${drawingBlock ? `${drawingBlock}\n\n` : ''}${bgmBlock ? `${bgmBlock}\n\n` : ''}${assetBlock ? `${assetBlock}\n` : ''}
【學生原始需求】
${params.userIdea.trim()}
${hints.length > 0 ? `\n【按鍵指定】\n${hints.join('\n')}` : ''}
${params.mode === 'iterate' && params.currentCode ? `\n【參考原版程式（升級畫質與手感的基礎）】\n\`\`\`python\n${params.currentCode}\n\`\`\`` : ''}

請嚴格遵守以下檢核實作：
1. 若企劃中有 \`chosen_builtin_assets\`，在 \`main.py\` 中直接以 \`d.asset("ID", x, y)\` 繪製（確認 ID 與推薦清單一字不差！）。
2. 若企劃中有 \`custom_svg_needed\`，務必於回應 JSON 加入 \`"svg_assets": { "key": "<svg viewBox='0 0 32 32'>...</svg>" }\`（帶粗描邊與高光），並在程式用 \`d.bitmap("key", x, y)\` 繪製！
3. 不可只畫空白白色矩形當遊戲背景，必須搭配 \`d.scene(..., scroll)\`、\`d.shadow\` 與 \`d.fx_burst / d.float_text / d.shake\`。
4. 函式內修改頂層變數前必加 \`global ...\`。
5. 只回傳標準格式 JSON 物件。`;
}

// Mini AI Agent 第 3 步：視覺截圖與體驗自審精修
export function buildAgentCriticPolishPrompt(params: {
  currentCode: string;
  currentName: string;
  userIdea: string;
  stylePreset?: ArtStylePreset;
  hasVisionImages: boolean;
  runtimeError?: string;
  canvasStats: string;
  recommendedAssets?: RecommendedAssetItem[];
  existingSvgKeys?: string[];
  attachedDrawings?: ScannedDrawingAsset[];
  attachedBgm?: CustomBgmTrack | null;
  supportsVision?: boolean;
}): string {
  const assetBlock = formatRecommendedAssetsBlock(params.recommendedAssets, params.existingSvgKeys);
  const drawingBlock = formatScannedDrawingsBlock(params.attachedDrawings, params.supportsVision);
  const bgmBlock = formatCustomBgmBlock(params.attachedBgm);
  const errLines = extractTracebackLineNumbers(params.runtimeError);
  const codeBlock =
    errLines.length > 0
      ? formatCodeWithLineNumbers(params.currentCode, errLines)
      : params.currentCode;
  return `現在進行【第 3 步 / 共 3 步：真實模擬器試跑檢視與畫質終極精修】。
${getStyleGuidance(params.stylePreset)}
目標作品：「${params.currentName}」（需求：${params.userIdea.trim()}）

${
  params.hasVisionImages
    ? '隨附前幾張為剛在真實 240×320 模擬器截取的畫面（啟動畫面與操作後遊玩畫面），若有「AI 臨摹」手繪圖則亦附在後方供比對。請嚴格檢視畫面品質！'
    : '本次請依據模擬器畫布統計指標與完整程式碼仔細審查畫面與玩法！'
}
【模擬器試跑狀態】
${params.runtimeError ? `⚠ 發生執行錯誤：${params.runtimeError}\n（請優先徹底修復標記 >>> 的錯誤行！）` : '✓ 模擬器啟動與按鍵互動零錯誤'}
畫布渲染統計：${params.canvasStats}

${drawingBlock ? `${drawingBlock}\n\n` : ''}${bgmBlock ? `${bgmBlock}\n\n` : ''}${assetBlock ? `${assetBlock}\n` : ''}
【待審查與精修的 main.py】
\`\`\`python
${codeBlock}
\`\`\`

請以商業獨立遊戲美術總監標準嚴格審查並精修：
1. **首要修復執行與邏輯錯誤**：若有模擬器執行錯誤，請務必先修復標記 \`>>>\` 的錯行並確保無任何 \`TypeError\` / \`ValueError\` / \`UnboundLocalError\`。
2. **消除單調與空白感**：檢查遊玩畫面是不是變成單調白框？若是，務必改為 \`d.scene("castle"|"meadow"|"space"|"dungeon"|"ocean"|"night", scroll)\` 並讓背景隨幀緩慢捲動！
3. **角色畫質**：是不是還有簡陋 10×10 ASCII 方塊角色？立刻改用清單中高品質的 \`d.asset("ID", ...)\` 或在 \`svg_assets\` 畫一個 32×32 精美 SVG 角色搭配 \`d.bitmap(...)\`（封面可 \`scale=2\` 放大展示！）並補上 \`d.shadow\`！
4. **打擊感與粒子特效**：確認碰撞/攻擊/得分時有 \`d.fx_burst\`、\`d.float_text\`、\`d.shake\` 與 \`audio.sfx\`。
5. **排版與相容性**：確認無文字超出 240px 寬度或重疊、\`range()\` / \`randint()\` 皆傳入 \`int\`、所有 \`global\` 宣告正確。

請輸出最終精修完成後的標準 JSON 物件（若原有 \`svg_assets\` 且要繼續使用，請記得一併保留或升級重畫）。`;
}
