// 第一階段 mock 資料：型別與真實資料對齊，第二階段由 App.tsx 真實狀態取代
import { BUILTIN_TEMPLATES } from '../data/templates';
import type {
  AssetUsageReport,
  AppVersion,
  CustomBgmTrack,
  GameSpecDraft,
  LlmConfig,
  ProjectRecording,
  Project,
  ScannedDrawingAsset,
  SimErrorInfo,
} from '../types/app';
import type { AppNextState } from './types';

const svg = (body: string) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">${body}</svg>`)}`;

const CAT = svg(
  '<rect x="3" y="3" width="2" height="3" fill="#FF6B5E"/><rect x="11" y="3" width="2" height="3" fill="#FF6B5E"/><rect x="3" y="6" width="10" height="7" fill="#FF6B5E"/><rect x="5" y="8" width="2" height="2" fill="#1A1B4B"/><rect x="9" y="8" width="2" height="2" fill="#1A1B4B"/><rect x="7" y="11" width="2" height="1" fill="#1A1B4B"/>'
);
const FISH = svg('<rect x="3" y="6" width="8" height="4" fill="#5CC8FF"/><rect x="11" y="5" width="3" height="6" fill="#5CC8FF"/><rect x="5" y="7" width="1" height="1" fill="#1A1B4B"/>');
const CASTLE = svg(
  '<rect x="2" y="7" width="12" height="7" fill="#FFCB3D"/><rect x="2" y="4" width="3" height="3" fill="#FFCB3D"/><rect x="7" y="4" width="2" height="3" fill="#FFCB3D"/><rect x="11" y="4" width="3" height="3" fill="#FFCB3D"/><rect x="7" y="10" width="2" height="4" fill="#1A1B4B"/>'
);

const NOW = Date.now();

export const mockDrawings: ScannedDrawingAsset[] = [
  { id: 'd1', assetKey: 'hero_cat', name: '我畫的小貓', category: 'hero', description: '', useMode: 'trace', previewDataUrl: CAT, pixelSvg: '', selected: true, createdAt: NOW - 3000 },
  { id: 'd2', assetKey: 'item_fish', name: '好吃的魚', category: 'item', description: '', useMode: 'trace', previewDataUrl: FISH, pixelSvg: '', selected: false, createdAt: NOW - 2000 },
  { id: 'd3', assetKey: 'bg_castle', name: '彩虹城堡', category: 'background', description: '', useMode: 'ai-imitate', previewDataUrl: CASTLE, pixelSvg: '', selected: false, createdAt: NOW - 1000 },
];

export const mockTracks: CustomBgmTrack[] = [
  { id: 't1', name: '小貓散步曲', tempoBpm: 120, steps: [261.63, null, 329.63, null, 392, null, 329.63, null, 261.63, 293.66, 329.63, null, 392, 440, 392, null], selected: true, createdAt: NOW - 2000 },
  { id: 't2', name: '魚兒游游', tempoBpm: 160, steps: [440, 493.88, 523.25, null, 440, null, 392, null, 349.23, null, 392, 440, null, null, 329.63, null], selected: false, createdAt: NOW - 1000 },
];

export const mockRecordings: ProjectRecording[] = [
  { id: 'r1', projectId: 'p1', slot: 1, name: '耶！', tag: 'score', pcm: new Uint8Array(0), sampleRate: 16000, durationMs: 1800, createdAt: NOW - 1000 },
];

const code = `import passport

d = passport.display
score = 0
basket_x = 90

while True:
    d.fill(0)
    d.text("分數 %d" % score, 8, 8)
    d.show()
`;

export const mockProjects: Project[] = ['接金幣大作戰', '喊叫跳跳貓', '小魚冒險', '太空躲避球', '電子小寵物', '彩虹跑跑', '星星收集'].map((name, i) => ({
  id: `p${i + 1}`,
  name,
  currentVersionId: `v${i + 1}`,
  createdAt: NOW - (7 - i) * 86400000,
  updatedAt: NOW - (7 - i) * 3600000,
}));

export const mockVersion: AppVersion = {
  id: 'v1',
  projectId: 'p1',
  versionNumber: 3,
  summary: '接金幣，碰到炸彈就結束',
  promptUsed: '小貓接住從天上掉下來的魚',
  code,
  controlsGuide: { up: '籃子往左', down: '籃子往右', ok: '開始' },
  createdAt: NOW - 3600000,
};

export const mockUsage: AssetUsageReport = {
  items: [
    { key: 'cat', origin: 'kid-drawing', name: '我畫的小貓' },
    { key: 'fish', origin: 'library', name: '魚' },
    { key: 'bg', origin: 'fallback', name: '森林背景', note: 'AI 畫的圖沒有描邊，已換成內建背景' },
  ],
  counts: { library: 1, composer: 0, 'ai-drawn': 0, fallback: 1, 'kid-drawing': 1 },
  summary: '用了 3 個素材：1 個是你畫的、1 個內建、1 個替代。',
};

export const mockLlm: LlmConfig = { provider: 'gemini', apiKey: '', model: 'gemini-2.5-flash', dailyLimit: 30 };

export const mockSpec: GameSpecDraft = {
  genre: '',
  characters: '',
  controlsUp: '小貓往左走',
  controlsOk: '開始遊戲、重新再玩',
  controlsDown: '',
  rules: '',
  world: '',
  specialFx: '',
};

export const mockSimError: SimErrorInfo = {
  friendlyMessage: '程式裡有一個名字寫錯了，掌機找不到它，所以停下來了。',
  rawTraceback: 'Traceback (most recent call last):\n  File "main.py", line 12, in <module>\nNameError: name \'scor\' isn\'t defined',
  line: 12,
};

export function makeMockState(over: Partial<AppNextState> = {}): AppNextState {
  return {
    projects: mockProjects,
    currentProject: mockProjects[0],
    currentVersion: mockVersion,
    versions: [mockVersion],
    code,
    controlsGuide: mockVersion.controlsGuide,
    templates: BUILTIN_TEMPLATES.map((t, i) => ({
      ...t,
      name: ['反應力挑戰', '電子小寵物', '英文單字卡'][i] ?? t.name,
    })),
    llmConfig: mockLlm,
    dailyUsed: 3,
    simStatus: 'running',
    simError: null,
    muted: false,
    wishDrafts: { new: '小貓接住從天上掉下來的魚，接到一條加 10 分，碰到炸彈就結束。', edit: {} },
    specDraft: mockSpec,
    generation: { isGenerating: false, progress: null },
    scannedDrawings: mockDrawings,
    customBgmTracks: mockTracks,
    activeTrack: mockTracks[0],
    recordings: mockRecordings,
    assetUsage: mockUsage,
    parentUnlocked: false,
    ...over,
  };
}
