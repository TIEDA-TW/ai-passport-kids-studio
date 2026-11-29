// AI Passport 平台核心型別定義

export type LlmProvider = 'gemini' | 'deepseek' | 'openai' | 'openrouter' | 'custom';

export type GenerationMode = 'fast' | 'agent';

export type ArtStylePreset = 'cream-pixel' | 'retro-gb' | 'neon-space' | 'cozy-tool';

// 紙上畫作掃描相關型別：角色定位、使用模式、A4 ArUco 版型與匯入素材資料
export type DrawingRoleCategory = 'hero' | 'enemy' | 'item' | 'effect' | 'background';
export type DrawingUseMode = 'trace' | 'ai-imitate';
export type ArucoSheetLayout = 'single' | 'quad';

export interface ScannedDrawingAsset {
  id: string;
  assetKey: string;
  name: string;
  category: DrawingRoleCategory;
  description: string;
  useMode: DrawingUseMode;
  previewDataUrl: string;
  pixelSvg: string;
  selected: boolean;
  createdAt: number;
}

// 國小 AI 創作學習平台雙型態：simple = Vibe 自由許願；spec = 結構化遊戲設計書
export type CreatePromptStyle = 'simple' | 'spec';

export interface GameSpecDraft {
  genre: string;
  characters: string;
  controlsUp: string;
  controlsOk: string;
  controlsDown: string;
  rules: string;
  world: string;
  specialFx: string;
}

// ===== 音樂／錄音（音訊工程師負責區塊）=====

// 音樂工坊段落代號：最多 A/B/C/D 四段，每段 16 格
export type BgmSectionId = 'A' | 'B' | 'C' | 'D';

// 一段 16 格旋律：steps[i] 為頻率 Hz（null = 休止）；ties[i] = true 代表第 i 格延續前一格的音（長音）
export interface BgmSection {
  id: BgmSectionId;
  steps: Array<number | null>;
  ties?: boolean[];
}

// 自彈音符背景音樂軌道
// v1（舊資料）：只有 steps（16 格）；v2：sections + order（播放順序，例如 A A B C）
// 為了向下相容，v2 仍會把第一段寫回 steps，舊版程式讀到也能播放
export interface CustomBgmTrack {
  id: string;
  name: string;
  tempoBpm: number;
  steps: Array<number | null>;
  selected: boolean;
  createdAt: number;
  sections?: BgmSection[];
  order?: BgmSectionId[];
  /** 若由內建旋律庫套用而來，記錄來源旋律 id */
  libraryId?: string;
}

// 每個作品的背景音樂選擇（跟著作品存，而不是全域）
// - undefined（未設定）：平台不介入，LLM 自己寫的 bgm_start 照常播放（舊作品相容）
// - off：使用者明確取消音樂，連舊程式寫死的 BGM_NOTES 也會被靜音
// - track：平台決定性注入這首音樂並自動播放（LLM 的 bgm_start 會改播這首）
export type ProjectBgmChoice = { kind: 'off' } | { kind: 'track'; track: CustomBgmTrack };

// 錄音播放時機標籤：得分／遊戲開始／遊戲結束／自訂
export type RecordingTag = 'score' | 'start' | 'gameover' | 'custom';

// 學生錄製的遊戲音效（16 kHz、16-bit 有號小端、單聲道 PCM）
export interface ProjectRecording {
  id: string;
  projectId: string;
  /** 1~6，對應裝置檔名 /snd_<slot>.raw 與 SDK id "snd_<slot>" */
  slot: number;
  name: string;
  tag: RecordingTag;
  pcm: Uint8Array;
  sampleRate: number;
  durationMs: number;
  effect?: string;
  createdAt: number;
}

export interface ProjectMediaSettings {
  projectId: string;
  bgm?: ProjectBgmChoice;
  updatedAt: number;
}

export interface AgentProgressEvent {
  step: 1 | 2 | 3;
  totalSteps: 3;
  label: string;
  detail?: string;
}

export interface ExportedProjectBundle {
  format: 'ai-passport-project-v1';
  exportedAt: number;
  projectName: string;
  controlsGuide: {
    up: string;
    down: string;
    ok: string;
  };
  summary: string;
  code: string;
  svgAssets?: Record<string, string>;
}

export interface LlmConfig {
  provider: LlmProvider;
  apiKey: string;
  model: string;
  baseUrl?: string;
  dailyLimit: number;
  /** 家長／老師的素材來源開關（未設定時視為 builtin-first） */
  assetSourcePolicy?: AssetSourcePolicy;
}

// 素材來源政策：優先用內建素材（預設）／只用內建素材與組合器／讓 AI 自由畫
export type AssetSourcePolicy = 'builtin-first' | 'builtin-only' | 'ai-free';

// 單一素材的來源：library 內建庫、composer 角色組合器、ai-drawn AI 手繪 SVG、
// fallback AI 手繪不合格或被政策禁止而改用的內建替代品、kid-drawing 小朋友自己的畫
export type AssetOrigin = 'library' | 'composer' | 'ai-drawn' | 'fallback' | 'kid-drawing';

export interface AssetUsageItem {
  /** 程式裡使用的 ID 或 svg_assets 鍵名 */
  key: string;
  origin: AssetOrigin;
  /** 顯示給孩子看的中文名稱（庫內素材才有） */
  name?: string;
  /** 補充說明，例如「AI 畫的圖沒有描邊，已換成內建的大象」 */
  note?: string;
}

// 「這個作品用了哪些素材」報告：可隨時用 buildAssetUsageReport(code, svgAssets) 重新計算
export interface AssetUsageReport {
  items: AssetUsageItem[];
  counts: Record<AssetOrigin, number>;
  /** 一句給孩子看的摘要 */
  summary: string;
}

export interface ParentSettings {
  pinHash: string | null; // null 表示使用預設隨機數學題解鎖
  dailyLimit: number;
}

export interface LlmGenerationResult {
  appName: string;
  kidSummary: string;
  controlsGuide: {
    up: string;
    down: string;
    ok: string;
  };
  code: string;
  svgAssets?: Record<string, string>;
  /** 本次生成用了哪些庫內素材／組合器角色／AI 手繪（素材透明化） */
  assetUsage?: AssetUsageReport;
  /**
   * 管線驗證結果（選用，舊呼叫端可忽略）：
   * true = 通過靜態檢查且在離屏模擬器實際試跑零錯誤；false = 未驗證或已知仍有問題（例如額度用完、取消、修復失敗）。
   * undefined = 舊版路徑未回報。
   */
  verified?: boolean;
  /** 給家長／介面顯示的提醒（例如「額度不足，已採用尚未驗證的草稿」） */
  warnings?: string[];
  /** 選用：使用者取消時管線改回傳已有草稿，會標記 cancelled=true */
  cancelled?: boolean;
}

/** 遊戲內顯示文字的語言（app_name、kid_summary、controls_guide 與畫面文字） */
export type OutputLocale = 'zh-Hant' | 'zh-Hans' | 'en' | 'ja';

export interface LintIssue {
  line: number;
  severity: 'error' | 'warning';
  message: string;
  /** 選用：規則代號（供本地自動修復器辨識，例如 missing-global、range-float） */
  rule?: string;
  /** 選用：規則附帶資料（例如變數名稱、函式定義行號） */
  data?: Record<string, string | number>;
}

export interface LintResult {
  ok: boolean;
  issues: LintIssue[];
}

export type SimButton = 'UP' | 'DOWN' | 'OK';
export type SimButtonEvent = 'press' | 'long';

export interface SimErrorInfo {
  friendlyMessage: string;
  rawTraceback: string;
  line?: number;
}

export type SimStatus = 'idle' | 'booting' | 'running' | 'error' | 'stopped';

export interface AppVersion {
  id: string;
  projectId: string;
  versionNumber: number;
  summary: string;
  promptUsed: string;
  code: string;
  controlsGuide: {
    up: string;
    down: string;
    ok: string;
  };
  svgAssets?: Record<string, string>;
  thumbnailDataUrl?: string;
  createdAt: number;
}

export interface Project {
  id: string;
  name: string;
  currentVersionId: string;
  templateId?: string;
  createdAt: number;
  updatedAt: number;
}

/**
 * 施展魔法的「明確目標」：一定由畫面在送出時指定，不再從導覽堆疊或目前作品猜測。
 * - new：做一個全新的作品（不帶任何既有作品的程式碼、圖片素材、名稱、音樂或錄音；完成後建立新作品）
 * - edit：修改指定的那一個作品（完成後對它新增一個版本）
 * - copy：以指定作品為底修改，但結果另存成新作品（原作品不會被改動）
 */
export type CastTarget = { kind: 'new' } | { kind: 'edit'; projectId: string } | { kind: 'copy'; projectId: string };

/** 一次施展魔法完成後的結果（給完成提示用） */
export interface CastResultInfo {
  kind: CastTarget['kind'];
  /** 實際寫入的作品 */
  projectId: string;
  projectName: string;
  versionNumber: number;
  /** copy：原作品名稱 */
  sourceName?: string;
}

export interface TemplateItem {
  id: string;
  name: string;
  emoji: string;
  color: string;
  shortDesc: string;
  controlsGuide: {
    up: string;
    down: string;
    ok: string;
  };
  code: string;
  svgAssets?: Record<string, string>;
}

export interface FlashProgress {
  stage: 'connecting' | 'preparing' | 'writing' | 'verifying' | 'done' | 'error';
  percent: number;
  message: string;
}

export interface DeviceCapabilities {
  os: 'desktop' | 'android' | 'ios';
  hasWebSerial: boolean;
  hasWebUsb: boolean;
  canUsbFlash: boolean;
  recommendedMode: 'raw-repl' | 'esptool' | 'wifi-portal';
}
