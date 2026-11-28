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

// 自彈音符背景音樂軌道（16 拍頻率 Hz 陣列，null 代表休止符）
export interface CustomBgmTrack {
  id: string;
  name: string;
  tempoBpm: number;
  steps: Array<number | null>;
  selected: boolean;
  createdAt: number;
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
}

export interface LintIssue {
  line: number;
  severity: 'error' | 'warning';
  message: string;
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
