// ui-next 對外資料契約：props 型別盡量直接沿用 src/types/app.ts 的真實型別，
// 第二階段只要把 App.tsx 的狀態對應到 AppNextState／AppNextActions 即可。
import type React from 'react';
import type {
  AgentProgressEvent,
  AssetUsageReport,
  ProjectRecording,
  RecordingTag,
  AppVersion,
  CastResultInfo,
  CastTarget,
  CustomBgmTrack,
  GameSpecDraft,
  GenerationMode,
  LlmConfig,
  Project,
  ScannedDrawingAsset,
  SimButton,
  SimButtonEvent,
  SimErrorInfo,
  SimStatus,
  TemplateItem,
} from '../types/app';

export interface LevelInfo {
  level: number;
  /** 字串表鍵（level.title1…） */
  title: string;
  current: number;
  goal: number;
}

export type CreateStyle = 'vibe' | 'spec';

export type { CastTarget, CastResultInfo };

/** 許願草稿：新作品一份、每個作品各一份（互不殘留） */
export interface WishDrafts {
  new: string;
  edit: Record<string, string>;
}

export function draftOf(drafts: WishDrafts, target: CastTarget): string {
  return target.kind === 'new' ? drafts.new : (drafts.edit[target.projectId] ?? '');
}

/** 許願畫面的導覽參數：'new' 或 'edit:<作品 id>'（目標跟著畫面走，不從堆疊推斷） */
export function vibeParam(target: CastTarget): string {
  return target.kind === 'new' ? 'new' : `edit:${target.projectId}`;
}

/** 解析許願畫面參數；沒有參數（例如測試直接堆疊 vibe）一律視為「做新的」 */
export function targetFromParam(param: string | undefined): CastTarget {
  if (param?.startsWith('edit:')) return { kind: 'edit', projectId: param.slice(5) };
  return { kind: 'new' };
}

/** 老師補充次數 QR 的學生端結果（與 cryptoStorage 的 TeacherQrRedeemResult 對齊，介面只需要這些欄位） */
export type TeacherQrOutcome =
  | { ok: true; remaining: number; applied: { reset: boolean; dailyLimit: boolean; config: boolean } }
  | { ok: false; reason: string; retryAfterMs?: number };
export type TeacherQrReadiness = 'ready' | 'no-pin' | 'needs-unlock' | 'weak-pin';

export interface GenerationState {
  isGenerating: boolean;
  progress: AgentProgressEvent | null;
  /** 最近一次生成失敗訊息（有值才顯示） */
  errorMessage?: string | null;
  /**
   * 最近一次生成的結果（與 isGenerating=false 在同一次 render 設定）：
   * success = 慶祝並回試玩；unverified = 回試玩但提示「可能有小問題」；cancelled = 什麼都不做；error = 留在生成畫面顯示錯誤。
   * 未提供時沿用舊邏輯（沒有 errorMessage 就視為成功）。
   */
  outcome?: 'success' | 'unverified' | 'error' | 'cancelled' | null;
  /** 這個版本沒有通過 AI 自己的試玩檢查（試玩畫面顯示「讓 AI 幫我修好它」） */
  unverified?: boolean;
  /** 這次施展魔法的明確目標（生成畫面顯示「做新遊戲」或「正在修改《名稱》」） */
  target?: CastTarget | null;
  /** edit／copy：發起時那個作品的名稱 */
  targetName?: string | null;
  /** 完成後實際寫入的作品與版本（完成提示用） */
  lastResult?: CastResultInfo | null;
}

/** 第二階段由 App.tsx 提供的真實狀態 */
export interface AppNextState {
  projects: Project[];
  currentProject: Project | null;
  currentVersion: AppVersion | null;
  versions: AppVersion[];
  /** 目前跑在模擬器的程式碼（進階層「看看 AI 寫的程式」） */
  code: string;
  controlsGuide: { up: string; down: string; ok: string };
  templates: TemplateItem[];

  llmConfig: LlmConfig;
  dailyUsed: number;

  simStatus: SimStatus;
  simError: SimErrorInfo | null;
  muted: boolean;

  /** 許願草稿（新作品與每個作品各一份） */
  wishDrafts: WishDrafts;
  /** 每個作品目前版本的縮圖（選「改哪一個作品」用；沒有縮圖時顯示佔位） */
  projectThumbs?: Record<string, string | undefined>;
  specDraft: GameSpecDraft;
  generation: GenerationState;

  /** 小朋友掃描的畫作（selected = 這個作品要帶上） */
  scannedDrawings: ScannedDrawingAsset[];
  /** 已存的自選音樂庫（全域；作品實際使用哪一首看 activeTrack） */
  customBgmTracks: CustomBgmTrack[];
  /** 這個作品使用中的音樂（每個作品各自設定；off／未設定時為 null） */
  activeTrack: CustomBgmTrack | null;
  /** 這個作品的錄音（最多 6 段，slot 1~6）；來自 useProjectMedia().recordings */
  recordings: ProjectRecording[];
  /** 「這個作品用了哪些素材」報告（buildAssetUsageReport） */
  assetUsage: AssetUsageReport | null;
  /** 家長／老師是否已通過外部驗證（整個 App 只有一道鎖，由 App 決定） */
  parentUnlocked: boolean;
  isExportingBin?: boolean;
  /** 家長層：生成模式（agent = 精品、fast = 快速）；未提供時不顯示選項 */
  generationMode?: GenerationMode;
  /** 家長層：今天累計用掉的 token（服務商有回報時才有） */
  tokensToday?: number;
}

export interface RecorderSavePayload {
  name: string;
  tag: RecordingTag;
  pcm: Uint8Array;
  durationMs: number;
  effect: string;
}

export interface AppNextActions {
  /** 改某個目標的許願草稿 */
  onDraftChange: (target: CastTarget, text: string) => void;
  onSpecChange: (spec: GameSpecDraft) => void;
  /** 「施展魔法」：一律帶明確目標（spec 只會是 new）；文字取該目標自己的草稿 */
  onCast: (style: CreateStyle, target: CastTarget) => void;
  /** 「改我的作品」選好作品：先切換成那個作品，再進入修改畫面（掌機、時光機、音樂都對得上） */
  onSelectProject?: (projectId: string) => Promise<void> | void;
  /** 學生端免解鎖：這台能不能用老師的補充次數 QR */
  onCheckTeacherQr?: () => Promise<TeacherQrReadiness>;
  /** 學生端免解鎖：驗證並套用老師的補充次數 QR（沒給就不顯示掃描入口） */
  onRedeemTeacherQr?: (raw: string) => Promise<TeacherQrOutcome>;
  /** 生成中取消（可選；沒給就不顯示取消鈕） */
  onCancelGeneration?: () => void;
  onPickTemplate: (tpl: TemplateItem) => void;

  onButton: (btn: SimButton, ev: SimButtonEvent) => void;
  onToggleMute: () => void;
  onRestart: () => void;
  onFixWithAi: () => void;
  onOpenTimeMachine: () => void;
  onFlashToDevice: () => void;

  onToggleDrawing: (id: string) => void;
  onScanDrawing: () => void;
  /** 設定這個作品的音樂（null = 不要音樂）；對應 useProjectMedia().setBgmTrack */
  onSetBgmTrack: (track: CustomBgmTrack | null) => void;
  /** 音樂工坊存檔：新曲（id 是新的）或覆蓋既有（id 相同）；由 App 寫進音樂庫 */
  onSaveMusic: (track: CustomBgmTrack, isNew: boolean) => void;
  /** 錄音棚存檔；對應 useProjectMedia().saveNewRecording */
  onSaveRecording: (payload: RecorderSavePayload) => Promise<void> | void;
  onRemoveRecording: (id: string) => void;
  onUpdateRecording?: (id: string, patch: { name?: string; tag?: RecordingTag }) => void;
  /** 語音輸入（Web Speech）；說完的字加進「這個目標」的草稿；不支援時給 undefined */
  onVoiceInput?: (target: CastTarget) => void;
  voiceListening?: boolean;

  /** 鎖頭按鈕：呼叫既有的家長驗證（ParentSettingsModal）。驗證通過後 App 把 parentUnlocked 設為 true */
  onOpenParentSettings: () => void;
  onDownloadBin: () => void;
  onDownloadPy: () => void;
  onInstallApp: () => void;
  /** 我的遊戲櫃（作品庫）；沒給就退回「切到試玩分頁」 */
  onOpenLibrary?: () => void;
  /** 家長面板關閉（App 用來重新上鎖） */
  onParentClosed?: () => void;
  /** 家長層：備份目前作品（.json） */
  onExportJson?: () => void;
  /** 家長層：打開遊戲櫃並顯示每個作品的下載與刪除 */
  onOpenParentLibrary?: () => void;
  /** 家長層：切換生成模式 */
  onSetGenerationMode?: (mode: GenerationMode) => void;
}

export interface AppNextProps {
  state: AppNextState;
  actions: AppNextActions;
  /** 掌機螢幕插槽：第二階段放 VirtualPassport 的 canvas；未提供時顯示佔位畫面 */
  deviceScreen?: React.ReactNode;
  /** App 送來的提示（id 改變就顯示一次）；與外殼自己的提示共用同一個 Toast */
  notice?: { id: number; text: string } | null;
  /** App 要求切換到某個主選單（id 改變就切換一次） */
  navRequest?: { id: number; tab: import('./nav/stack').TabId } | null;
  /** App 要求打開「今天的魔法次數」面板（例如送出時發現額度用完；id 改變就打開一次） */
  quotaRequest?: { id: number } | null;
  /** 測試用：初始根畫面與其上預先堆疊的畫面 */
  initialRoot?: import('./nav/stack').ScreenId;
  initialScreens?: import('./nav/stack').ScreenId[];
}

export const REMAINING = (cfg: LlmConfig, used: number): number => Math.max(0, cfg.dailyLimit - used);

