import React from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Code2,
  Eye,
  History,
  Loader2,
  Mic,
  MicOff,
  Music,
  RotateCcw,
  Sparkles,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import { triggerHaptic } from '../hooks/usePwaInstall';
import { ART_STYLE_PRESETS } from '../services/promptTemplates';
import {
  EMPTY_GAME_SPEC,
  SPEC_CONTROLS_CHIPS,
  SPEC_TEXT_SECTIONS,
  compileGameSpecToPrompt,
  hasAnySpecContent,
} from '../services/specPromptBuilder';
import type {
  AgentProgressEvent,
  AppVersion,
  ArtStylePreset,
  CreatePromptStyle,
  CustomBgmTrack,
  GameSpecDraft,
  GenerationMode,
  LintResult,
  ProjectRecording,
  ScannedDrawingAsset,
} from '../types/app';
import { TimeMachinePanel } from './TimeMachinePanel';

interface KidPromptBuilderProps {
  mode: 'create' | 'iterate';
  onModeChange: (m: 'create' | 'iterate') => void;
  generationMode: GenerationMode;
  onGenerationModeChange: (m: GenerationMode) => void;
  stylePreset: ArtStylePreset;
  onStylePresetChange: (s: ArtStylePreset) => void;
  agentProgress: AgentProgressEvent | null;
  promptText: string;
  onPromptTextChange: (val: string) => void;
  onSubmitPrompt: (
    buttonHints?: { up?: string; down?: string; ok?: string },
    overridePromptText?: string
  ) => void;
  isGenerating: boolean;
  generationStage: string;
  currentCode: string;
  onManualCodeChange: (newCode: string) => void;
  lintResult: LintResult;
  lastSummary: string;
  versions: AppVersion[];
  currentVersionId: string;
  onRestoreVersion: (versionId: string) => void;
  scannedDrawings: ScannedDrawingAsset[];
  onOpenMagicDrawing: () => void;
  onToggleDrawingSelected: (drawingId: string) => void;
  activeBgm: CustomBgmTrack | null;
  onOpenMagicMusic: () => void;
  onClearActiveBgm: () => void;
  /** 音訊：目前作品的錄音（最多 6 段） */
  recordings?: ProjectRecording[];
  /** 音訊：開啟魔法錄音室 */
  onOpenMagicRecorder?: () => void;
}

const SIMPLE_IDEA_STICKERS = [
  { emoji: '🐱', label: '忍者跳金幣', prompt: '做一個小忍者接金幣跳躍遊戲，有像素人物和星空城堡' },
  { emoji: '🎂', label: '吹蠟燭遊戲', prompt: '做一個吹氣滅蠟燭的生日蛋糕互動小遊戲（支援麥克風）' },
  { emoji: '🛸', label: '飛碟抓寶石', prompt: '做一個外星小飛碟捉寶石遊戲，有愛心血條和魔王關卡' },
  { emoji: '🍅', label: '番茄鐘工具', prompt: '做一個可愛番茄計時器加隨機鼓勵語錄卡片' },
];

const ITERATE_IDEA_STICKERS = [
  { emoji: '🎨', label: '畫質更精美', prompt: '畫質再升級！幫主角加上動畫、圓角大卡片和更好看的漸層背景' },
  { emoji: '💥', label: '加血條特效', prompt: '加上愛心血條、星星粒子特效與復古遊戲音效' },
  { emoji: '🎤', label: '麥克風互動', prompt: '加入麥克風大喊/吹氣互動並顯示即時音量條' },
  { emoji: '🏆', label: '變簡單＋紀錄', prompt: '難度變簡單一點，在結算頁顯示最高分紀錄' },
];

type StudioSubTab = 'ai' | 'history' | 'code';

// 國小學童友善視覺化創作工作台：整合 Vibe 簡單許願、進階 Spec 設計書、手繪角色與自彈音樂工坊
export const KidPromptBuilder: React.FC<KidPromptBuilderProps> = ({
  mode,
  onModeChange,
  generationMode,
  onGenerationModeChange,
  stylePreset,
  onStylePresetChange,
  agentProgress,
  promptText,
  onPromptTextChange,
  onSubmitPrompt,
  isGenerating,
  generationStage,
  currentCode,
  onManualCodeChange,
  lintResult,
  lastSummary,
  versions,
  currentVersionId,
  onRestoreVersion,
  scannedDrawings,
  onOpenMagicDrawing,
  onToggleDrawingSelected,
  activeBgm,
  onOpenMagicMusic,
  onClearActiveBgm,
  recordings = [],
  onOpenMagicRecorder,
}) => {
  const [subTab, setSubTab] = React.useState<StudioSubTab>('ai');
  const [createStyle, setCreateStyle] = React.useState<CreatePromptStyle>('simple');
  const [specDraft, setSpecDraft] = React.useState<GameSpecDraft>(EMPTY_GAME_SPEC);
  const [showSpecPreview, setShowSpecPreview] = React.useState(false);

  const [showButtonHints, setShowButtonHints] = React.useState(false);
  const [upHint, setUpHint] = React.useState('');
  const [downHint, setDownHint] = React.useState('');
  const [okHint, setOkHint] = React.useState('');

  // 共用語音辨識狀態，記錄目前正收音寫入的欄位 targetId（'main' 或 GameSpecDraft key）
  const [listeningTarget, setListeningTarget] = React.useState<string | null>(null);
  const recognitionRef = React.useRef<{ stop: () => void } | null>(null);
  const speechSupported =
    typeof window !== 'undefined' &&
    ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);

  const appendSpecField = React.useCallback((field: keyof GameSpecDraft, text: string) => {
    setSpecDraft((prev) => {
      const cur = prev[field].trim();
      const next = cur ? `${cur}、${text}` : text;
      return { ...prev, [field]: next };
    });
  }, []);

  const toggleVoiceFor = (targetId: string, onTranscript: (txt: string) => void) => {
    if (listeningTarget && recognitionRef.current) {
      recognitionRef.current.stop();
      if (listeningTarget === targetId) {
        setListeningTarget(null);
        return;
      }
    }
    const Ctor =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;
    if (!Ctor) return;

    const rec = new Ctor() as {
      lang: string;
      interimResults: boolean;
      onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
      onerror: () => void;
      onend: () => void;
      start: () => void;
      stop: () => void;
    };
    rec.lang = 'zh-TW';
    rec.interimResults = false;
    rec.onresult = (e) => {
      const txt = e.results?.[0]?.[0]?.transcript || '';
      if (txt) onTranscript(txt);
    };
    rec.onerror = () => setListeningTarget(null);
    rec.onend = () => setListeningTarget(null);
    recognitionRef.current = rec;
    setListeningTarget(targetId);
    rec.start();
  };

  const compiledSpec = React.useMemo(() => compileGameSpecToPrompt(specDraft), [specDraft]);
  const isSpecCreate = mode === 'create' && createStyle === 'spec';
  const canSubmit = isSpecCreate ? hasAnySpecContent(specDraft) : Boolean(promptText.trim());

  const handlePrimaryGenerate = () => {
    triggerHaptic(15);
    if (isSpecCreate) {
      onSubmitPrompt(compiledSpec.buttonHints, compiledSpec.promptText);
    } else {
      onSubmitPrompt({ up: upHint, down: downHint, ok: okHint });
    }
  };

  const selectedDrawings = scannedDrawings.filter((d) => d.selected);

  return (
    <div className="flex h-full flex-col overflow-hidden bg-slate-50/70">
      {/* 頂部原生 Segmented Control 分段切換（創作 / 時光機 / 程式碼） */}
      <div className="shrink-0 border-b border-slate-200/80 bg-white px-3 py-2.5 sm:px-5">
        <div className="grid grid-cols-3 gap-1 rounded-2xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => {
              triggerHaptic(8);
              setSubTab('ai');
            }}
            data-testid="studio-subtab-ai"
            className={`flex h-9 items-center justify-center gap-1.5 rounded-xl text-xs font-black transition ${
              subTab === 'ai' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Wand2 className="h-3.5 w-3.5" />
            <span>魔法創作</span>
          </button>
          <button
            type="button"
            onClick={() => {
              triggerHaptic(8);
              setSubTab('history');
            }}
            data-testid="studio-subtab-history"
            className={`flex h-9 items-center justify-center gap-1.5 rounded-xl text-xs font-black transition ${
              subTab === 'history' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            <span>時光機 ({versions.length})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              triggerHaptic(8);
              setSubTab('code');
            }}
            data-testid="studio-subtab-code"
            className={`flex h-9 items-center justify-center gap-1.5 rounded-xl text-xs font-black transition ${
              subTab === 'code' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
            <span>程式碼</span>
          </button>
        </div>
      </div>

      {subTab === 'ai' && (
        <div className="app-scroll animate-app-in flex-1 space-y-3 p-3 sm:p-5">
          {/* 1. 兩顆大圖文目標切換：改這個作品 vs 做新遊戲 */}
          <div className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-2xs">
            <button
              type="button"
              data-testid="mode-iterate-btn"
              onClick={() => onModeChange('iterate')}
              className={`min-h-11 rounded-xl text-sm font-black transition ${
                mode === 'iterate' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              🎨 改這個作品
            </button>
            <button
              type="button"
              data-testid="mode-create-btn"
              onClick={() => onModeChange('create')}
              className={`min-h-11 rounded-xl text-sm font-black transition ${
                mode === 'create' ? 'bg-pink-600 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              ✨ 做新遊戲
            </button>
          </div>

          {lastSummary && mode === 'iterate' && (
            <div className="rounded-2xl border border-indigo-100 bg-indigo-50/80 px-3.5 py-2 text-xs font-bold text-indigo-950">
              <span>🤖 AI：</span>
              {lastSummary}
            </div>
          )}

          {/* 2. 減字視覺化工具列：引擎 + 四種魔法畫風膠囊 */}
          <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-3 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex gap-1.5 overflow-x-auto">
                {ART_STYLE_PRESETS.map((st) => {
                  const active = stylePreset === st.id;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      title={st.desc}
                      onClick={() => {
                        triggerHaptic(8);
                        onStylePresetChange(st.id);
                      }}
                      className={`flex shrink-0 items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-black transition ${
                        active
                          ? 'border-indigo-500 bg-indigo-50 text-indigo-900 ring-1 ring-indigo-300'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-200'
                      }`}
                    >
                      <span>{st.emoji}</span>
                      <span>{st.name}</span>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => onGenerationModeChange('fast')}
                  data-testid="gen-mode-fast"
                  className={`flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-black transition ${
                    generationMode === 'fast' ? 'bg-slate-900 text-white' : 'text-slate-600'
                  }`}
                >
                  <Zap className="h-3 w-3" />
                  <span>快速</span>
                </button>
                <button
                  type="button"
                  onClick={() => onGenerationModeChange('agent')}
                  data-testid="gen-mode-agent"
                  className={`flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-black transition ${
                    generationMode === 'agent'
                      ? 'bg-gradient-to-r from-indigo-600 to-violet-600 text-white'
                      : 'text-slate-600'
                  }`}
                >
                  <Sparkles className="h-3 w-3" />
                  <span>精品 Agent</span>
                </button>
              </div>
            </div>

            {/* 魔法素材工具方塊：🖍️ 畫角色 + 🎹 彈音樂 + 🎙️ 錄聲音 */}
            <div className={`grid gap-2 ${onOpenMagicRecorder ? 'grid-cols-3' : 'grid-cols-2'}`}>
              <button
                type="button"
                data-testid="open-magic-drawing-btn"
                onClick={() => {
                  triggerHaptic(10);
                  onOpenMagicDrawing();
                }}
                className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-pink-200 bg-pink-50/70 px-3 py-2 text-left transition hover:bg-pink-100/70 active:scale-98"
              >
                <div className="flex items-center gap-2">
                  <span className="text-lg">🖍️</span>
                  <div>
                    <div className="text-xs font-black text-pink-950">畫角色素材</div>
                    <div className="text-[10px] font-bold text-pink-600">
                      {selectedDrawings.length > 0 ? `已帶 ${selectedDrawings.length} 個角色` : '拍紙掃描'}
                    </div>
                  </div>
                </div>
                <Camera className="h-4 w-4 shrink-0 text-pink-500" />
              </button>

              <button
                type="button"
                data-testid="open-magic-music-btn"
                onClick={() => {
                  triggerHaptic(10);
                  onOpenMagicMusic();
                }}
                className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-violet-200 bg-violet-50/70 px-3 py-2 text-left transition hover:bg-violet-100/70 active:scale-98"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-lg">🎹</span>
                  <div className="min-w-0">
                    <div className="text-xs font-black text-violet-950">彈背景音樂</div>
                    <div className="truncate text-[10px] font-bold text-violet-600">
                      {activeBgm ? `♪ ${activeBgm.name}` : '彩虹琴鍵＋旋律庫'}
                    </div>
                  </div>
                </div>
                <Music className="h-4 w-4 shrink-0 text-violet-500" />
              </button>

              {onOpenMagicRecorder && (
                <button
                  type="button"
                  data-testid="open-magic-recorder-btn"
                  onClick={() => {
                    triggerHaptic(10);
                    onOpenMagicRecorder();
                  }}
                  className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50/70 px-3 py-2 text-left transition hover:bg-rose-100/70 active:scale-98"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="text-lg">🎙️</span>
                    <div className="min-w-0">
                      <div className="text-xs font-black text-rose-950">錄遊戲音效</div>
                      <div className="truncate text-[10px] font-bold text-rose-600">
                        {recordings.length > 0 ? `已錄 ${recordings.length} 段` : '最長 3 秒'}
                      </div>
                    </div>
                  </div>
                  <Mic className="h-4 w-4 shrink-0 text-rose-500" />
                </button>
              )}
            </div>

            {/* 已選中的手繪圖 & 自彈音樂狀態膠囊列 */}
            {(selectedDrawings.length > 0 || activeBgm || recordings.length > 0) && (
              <div
                data-testid="attached-drawings-strip"
                className="flex items-center gap-2 overflow-x-auto pb-0.5"
              >
                {selectedDrawings.map((d) => (
                  <div
                    key={d.id}
                    data-testid={`attached-drawing-chip-${d.assetKey}`}
                    className="flex shrink-0 items-center gap-1.5 rounded-xl border border-pink-200 bg-white px-2 py-1 shadow-2xs"
                  >
                    <img
                      src={`data:image/svg+xml;utf8,${encodeURIComponent(d.pixelSvg)}`}
                      alt={d.name}
                      className="passport-pixelated h-7 w-7 rounded-md border border-slate-700 bg-slate-900 object-contain"
                    />
                    <span className="text-[11px] font-black text-slate-900">{d.name}</span>
                    <button
                      type="button"
                      onClick={() => onToggleDrawingSelected(d.id)}
                      className="rounded-full p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}

                {activeBgm && (
                  <div
                    data-testid="attached-bgm-chip"
                    className="flex shrink-0 items-center gap-1.5 rounded-xl border border-violet-300 bg-violet-50 px-2.5 py-1.5 text-[11px] font-black text-violet-900"
                  >
                    <span>🎵</span>
                    <span>{activeBgm.name}</span>
                    <button
                      type="button"
                      onClick={onClearActiveBgm}
                      className="rounded-full p-0.5 text-violet-500 hover:bg-violet-200/70"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                )}

                {recordings.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    data-testid={`attached-recording-chip-${r.slot}`}
                    onClick={onOpenMagicRecorder}
                    className="flex shrink-0 items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] font-black text-rose-900"
                  >
                    <span>🎙️</span>
                    <span>{r.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 3. 做新遊戲時專屬切換：🌱 簡單許願 (Vibe) vs 📐 遊戲設計書 (進階 Spec) */}
          {mode === 'create' && (
            <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-2xs">
              <button
                type="button"
                data-testid="create-style-simple"
                onClick={() => setCreateStyle('simple')}
                className={`flex min-h-10 items-center justify-center gap-1.5 rounded-xl text-xs font-black transition ${
                  createStyle === 'simple'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                <span>🌱 簡單許願</span>
                <span className="rounded bg-black/15 px-1.5 py-0.5 text-[10px]">Vibe</span>
              </button>
              <button
                type="button"
                data-testid="create-style-spec"
                onClick={() => setCreateStyle('spec')}
                className={`flex min-h-10 items-center justify-center gap-1.5 rounded-xl text-xs font-black transition ${
                  createStyle === 'spec'
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                <span>📐 遊戲設計書</span>
                <span className="rounded bg-black/15 px-1.5 py-0.5 text-[10px]">進階 Spec</span>
              </button>
            </div>
          )}

          {/* 4A. 簡單許願 / 修改模式介面（精簡高視覺） */}
          {!isSpecCreate && (
            <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
              <div className="flex items-center justify-between gap-2">
                <label className="text-sm font-black text-slate-900">
                  {mode === 'iterate' ? '🔧 想怎麼改？' : '💭 想做什麼好玩的？'}
                </label>
                {speechSupported && (
                  <button
                    type="button"
                    onClick={() =>
                      toggleVoiceFor('main', (txt) =>
                        onPromptTextChange(promptText ? `${promptText} ${txt}` : txt)
                      )
                    }
                    className={`flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-black transition ${
                      listeningTarget === 'main'
                        ? 'animate-pulse bg-rose-500 text-white'
                        : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                    }`}
                  >
                    {listeningTarget === 'main' ? (
                      <MicOff className="h-3.5 w-3.5" />
                    ) : (
                      <Mic className="h-3.5 w-3.5" />
                    )}
                    <span>{listeningTarget === 'main' ? '收音中' : '用說的'}</span>
                  </button>
                )}
              </div>

              <textarea
                value={promptText}
                onChange={(e) => onPromptTextChange(e.target.value)}
                rows={3}
                placeholder={
                  mode === 'iterate'
                    ? '點下面貼紙，或輸入想加的功能／想修的地方...'
                    : '一句話許願，例如：小貓在太空閃躲隕石吃星星！'
                }
                className="w-full rounded-2xl border-2 border-slate-200 bg-slate-50 p-3 text-sm font-bold text-slate-900 placeholder:text-slate-400 focus:border-indigo-400 focus:bg-white focus:outline-none"
              />

              {/* 圖文貼紙靈感卡 */}
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {(mode === 'create' ? SIMPLE_IDEA_STICKERS : ITERATE_IDEA_STICKERS).map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => onPromptTextChange(item.prompt)}
                    className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-left text-xs font-black text-slate-800 transition hover:border-indigo-300 hover:bg-indigo-50"
                  >
                    <span className="text-base">{item.emoji}</span>
                    <span className="truncate">{item.label}</span>
                  </button>
                ))}
              </div>

              {/* 選填三顆按鍵 */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70">
                <button
                  type="button"
                  onClick={() => setShowButtonHints((v) => !v)}
                  className="flex min-h-9 w-full items-center justify-between px-3 py-1 text-xs font-black text-slate-700"
                >
                  <span>🕹️ 自訂三顆按鍵（選填）</span>
                  {showButtonHints ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </button>
                {showButtonHints && (
                  <div className="grid grid-cols-1 gap-2 border-t border-slate-200 p-2.5 sm:grid-cols-3">
                    <input
                      value={upHint}
                      onChange={(e) => setUpHint(e.target.value)}
                      placeholder="▲ UP 做什麼"
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold"
                    />
                    <input
                      value={okHint}
                      onChange={(e) => setOkHint(e.target.value)}
                      placeholder="● OK 做什麼"
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold"
                    />
                    <input
                      value={downHint}
                      onChange={(e) => setDownHint(e.target.value)}
                      placeholder="▼ DOWN 做什麼"
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 4B. 進階 Spec 結構化遊戲設計書（6 大維度 ＋ 每個問題皆有提示詞膠囊與獨立語音輸入） */}
          {isSpecCreate && (
            <div data-testid="spec-builder-panel" className="space-y-2.5">
              <div className="flex items-center justify-between rounded-2xl border border-indigo-200 bg-indigo-50/80 px-3.5 py-2 text-xs font-black text-indigo-950">
                <span>📐 跟著 6 張設計卡思考，組合你的超強遊戲規格書！</span>
                <button
                  type="button"
                  onClick={() => setSpecDraft(EMPTY_GAME_SPEC)}
                  className="flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-[11px] text-slate-600 shadow-2xs hover:text-rose-600"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>清空</span>
                </button>
              </div>

              {SPEC_TEXT_SECTIONS.slice(0, 2).map((sec) => (
                <div
                  key={sec.id}
                  data-testid={`spec-section-${sec.id}`}
                  className="space-y-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-2xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-black text-slate-900">
                      <span className="text-base">{sec.emoji}</span>
                      <span>{sec.title}：</span>
                      <span className="font-bold text-indigo-700">{sec.shortQuestion}</span>
                    </div>
                    {speechSupported && (
                      <button
                        type="button"
                        data-testid={`spec-voice-${sec.id}`}
                        onClick={() =>
                          toggleVoiceFor(sec.id, (txt) => appendSpecField(sec.id, txt))
                        }
                        className={`flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-black transition ${
                          listeningTarget === sec.id
                            ? 'animate-pulse bg-rose-500 text-white'
                            : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                        }`}
                      >
                        {listeningTarget === sec.id ? <MicOff className="h-3 w-3" /> : <Mic className="h-3 w-3" />}
                        <span>語音</span>
                      </button>
                    )}
                  </div>
                  <input
                    data-testid={`spec-input-${sec.id}`}
                    value={specDraft[sec.id]}
                    onChange={(e) => setSpecDraft((p) => ({ ...p, [sec.id]: e.target.value }))}
                    placeholder={sec.placeholder}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-900 focus:border-indigo-400 focus:bg-white focus:outline-none"
                  />
                  <div className="flex flex-wrap gap-1">
                    {sec.chips.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => appendSpecField(sec.id, chip)}
                        className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-bold text-slate-700 hover:border-indigo-300 hover:bg-indigo-50"
                      >
                        + {chip}
                      </button>
                    ))}
                  </div>
                </div>
              ))}

              {/* 維度 3：三顆按鍵結構化規格卡 */}
              <div
                data-testid="spec-section-controls"
                className="space-y-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-2xs"
              >
                <div className="flex items-center gap-1.5 text-xs font-black text-slate-900">
                  <span className="text-base">🕹️</span>
                  <span>三顆按鍵設計：</span>
                  <span className="font-bold text-indigo-700">每顆按鍵做什麼？</span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {(
                    [
                      { key: 'controlsUp', label: '▲ UP', chips: SPEC_CONTROLS_CHIPS.up },
                      { key: 'controlsOk', label: '● OK', chips: SPEC_CONTROLS_CHIPS.ok },
                      { key: 'controlsDown', label: '▼ DOWN', chips: SPEC_CONTROLS_CHIPS.down },
                    ] as const
                  ).map((ctrl) => (
                    <div key={ctrl.key} className="space-y-1 rounded-xl border border-slate-100 bg-slate-50/70 p-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-black text-slate-800">{ctrl.label}</span>
                        {speechSupported && (
                          <button
                            type="button"
                            onClick={() =>
                              toggleVoiceFor(ctrl.key, (txt) => appendSpecField(ctrl.key, txt))
                            }
                            className={`flex h-6 items-center gap-0.5 rounded px-1.5 text-[10px] font-black ${
                              listeningTarget === ctrl.key
                                ? 'animate-pulse bg-rose-500 text-white'
                                : 'bg-white text-indigo-700'
                            }`}
                          >
                            <Mic className="h-2.5 w-2.5" />
                            <span>說</span>
                          </button>
                        )}
                      </div>
                      <input
                        data-testid={`spec-input-${ctrl.key}`}
                        value={specDraft[ctrl.key]}
                        onChange={(e) => setSpecDraft((p) => ({ ...p, [ctrl.key]: e.target.value }))}
                        placeholder="點擊下方或輸入"
                        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-bold"
                      />
                      <div className="flex flex-wrap gap-1">
                        {ctrl.chips.map((chip) => (
                          <button
                            key={chip}
                            type="button"
                            onClick={() => appendSpecField(ctrl.key, chip)}
                            className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-600 hover:border-indigo-300"
                          >
                            +{chip}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* 維度 4~6：規則、場景、特別機關 */}
              {SPEC_TEXT_SECTIONS.slice(2).map((sec) => (
                <div
                  key={sec.id}
                  data-testid={`spec-section-${sec.id}`}
                  className="space-y-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-2xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-black text-slate-900">
                      <span className="text-base">{sec.emoji}</span>
                      <span>{sec.title}：</span>
                      <span className="font-bold text-indigo-700">{sec.shortQuestion}</span>
                    </div>
                    {speechSupported && (
                      <button
                        type="button"
                        data-testid={`spec-voice-${sec.id}`}
                        onClick={() =>
                          toggleVoiceFor(sec.id, (txt) => appendSpecField(sec.id, txt))
                        }
                        className={`flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-black transition ${
                          listeningTarget === sec.id
                            ? 'animate-pulse bg-rose-500 text-white'
                            : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                        }`}
                      >
                        {listeningTarget === sec.id ? <MicOff className="h-3 w-3" /> : <Mic className="h-3 w-3" />}
                        <span>語音</span>
                      </button>
                    )}
                  </div>
                  <input
                    data-testid={`spec-input-${sec.id}`}
                    value={specDraft[sec.id]}
                    onChange={(e) => setSpecDraft((p) => ({ ...p, [sec.id]: e.target.value }))}
                    placeholder={sec.placeholder}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-900 focus:border-indigo-400 focus:bg-white focus:outline-none"
                  />
                  <div className="flex flex-wrap gap-1">
                    {sec.chips.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => appendSpecField(sec.id, chip)}
                        className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-bold text-slate-700 hover:border-indigo-300 hover:bg-indigo-50"
                      >
                        + {chip}
                      </button>
                    ))}
                  </div>
                </div>
              ))}

              {/* 即時組合成的結構化 Spec 預覽區 */}
              <div className="rounded-2xl border border-slate-200 bg-white">
                <button
                  type="button"
                  data-testid="toggle-spec-preview-btn"
                  onClick={() => setShowSpecPreview((v) => !v)}
                  className="flex min-h-9 w-full items-center justify-between px-3.5 py-2 text-xs font-black text-indigo-700"
                >
                  <span className="flex items-center gap-1.5">
                    <Eye className="h-3.5 w-3.5" />
                    <span>👀 看看組好的 Spec 設計書（交給 AI 的完整指令）</span>
                  </span>
                  {showSpecPreview ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </button>
                {showSpecPreview && (
                  <pre
                    data-testid="spec-compiled-preview"
                    className="max-h-48 overflow-auto border-t border-slate-100 bg-slate-950 p-3 text-[11px] whitespace-pre-wrap text-emerald-300"
                  >
                    {hasAnySpecContent(specDraft)
                      ? compiledSpec.promptText
                      : '（先在上方任一設計卡點貼紙或輸入內容，這裡就會即時組合成專業 Spec 提示詞！）'}
                  </pre>
                )}
              </div>
            </div>
          )}

          {isGenerating && agentProgress && (
            <div className="rounded-2xl border border-indigo-200 bg-indigo-50 p-3">
              <div className="mb-1.5 flex items-center justify-between text-xs font-black text-indigo-800">
                <span>{agentProgress.label}</span>
                <span>
                  步驟 {agentProgress.step}/{agentProgress.totalSteps}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {[1, 2, 3].map((stepIdx) => (
                  <div
                    key={stepIdx}
                    className={`h-2 rounded-full transition-all ${
                      stepIdx < agentProgress.step
                        ? 'bg-emerald-500'
                        : stepIdx === agentProgress.step
                          ? 'animate-pulse bg-indigo-600'
                          : 'bg-indigo-200'
                    }`}
                  />
                ))}
              </div>
            </div>
          )}

          {/* 主生成動作鈕 */}
          <button
            type="button"
            data-testid="submit-prompt-btn"
            disabled={isGenerating || !canSubmit}
            onClick={handlePrimaryGenerate}
            className="flex min-h-13 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-indigo-600 via-violet-600 to-pink-500 px-5 py-3 text-sm font-black text-white shadow-lg shadow-indigo-200 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 active:scale-98 sm:text-base"
          >
            {isGenerating ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" />
                <span>{generationStage || 'AI 魔法師正在創作與檢查...'}</span>
              </>
            ) : (
              <>
                {mode === 'create' ? <Sparkles className="h-5 w-5" /> : <Wand2 className="h-5 w-5" />}
                <span>
                  {isSpecCreate
                    ? '📐 照我的設計書製作遊戲！'
                    : generationMode === 'agent'
                      ? mode === 'create'
                        ? '🎨 啟動精品 Agent 變出新遊戲！'
                        : '🎨 啟動精品 Agent 升級作品！'
                      : mode === 'create'
                        ? '⚡ 快速變出新遊戲並試玩！'
                        : '⚡ 快速改好並馬上試玩！'}
                </span>
              </>
            )}
          </button>
        </div>
      )}

      {subTab === 'history' && (
        <div className="app-scroll animate-app-in flex-1 p-3 sm:p-5">
          <TimeMachinePanel
            versions={versions}
            currentVersionId={currentVersionId}
            onRestoreVersion={onRestoreVersion}
          />
        </div>
      )}

      {subTab === 'code' && (
        <div className="app-scroll animate-app-in flex flex-1 flex-col gap-3 p-3 sm:p-5">
          <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-2.5">
            <span className="text-xs font-black text-slate-700">main.py（即時編輯後會自動重新啟動模擬器）</span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-black ${
                lintResult.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
              }`}
            >
              {lintResult.ok ? '✓ 安全檢查通過' : `⚠ ${lintResult.issues.length} 項提醒`}
            </span>
          </div>

          {!lintResult.ok && (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700">
              {lintResult.issues.map((iss, idx) => (
                <div key={idx}>
                  第 {iss.line} 行：{iss.message}
                </div>
              ))}
            </div>
          )}

          <textarea
            value={currentCode}
            onChange={(e) => onManualCodeChange(e.target.value)}
            spellCheck={false}
            className="min-h-[380px] flex-1 rounded-2xl border border-slate-300 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-emerald-300 focus:outline-none"
          />
        </div>
      )}
    </div>
  );
};
