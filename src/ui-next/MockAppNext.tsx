import React from 'react';
import type { AgentProgressEvent, SimStatus } from '../types/app';
import { AppNext } from './AppNext';
import { t } from './i18n/locale';
import { makeMockState, mockSimError } from './mock';
import type { ScreenId } from './nav/stack';
import type { AppNextActions, AppNextState } from './types';

const stages = (): AgentProgressEvent[] => [
  { step: 1, totalSteps: 3, label: t('magic.stage1'), detail: t('magic.stage1.doing') },
  { step: 2, totalSteps: 3, label: t('magic.stage2'), detail: t('magic.stage2.doing') },
  { step: 3, totalSteps: 3, label: t('magic.stage3'), detail: t('magic.stage3.doing') },
];
const VALID: ScreenId[] = ['home', 'create', 'createNew', 'pickProject', 'vibe', 'spec', 'generating', 'play', 'backpack', 'music', 'recorder'];

// 第一階段 mock 外殼：用 useState 假裝 App.tsx 的狀態，驅動所有畫面
// 測試網址參數：?next=1&screen=create,vibe（預先堆疊）&sim=error|booting|idle（模擬器狀態）
export function MockAppNext() {
  const params = React.useMemo(() => new URLSearchParams(window.location.search), []);
  const screens = (params.get('screen') ?? '').split(',').filter((s): s is ScreenId => VALID.includes(s as ScreenId));
  const simParam = params.get('sim') as SimStatus | null;

  const [state, setState] = React.useState<AppNextState>(() =>
    makeMockState(simParam ? { simStatus: simParam, simError: simParam === 'error' ? mockSimError : null } : {})
  );
  const patch = (p: Partial<AppNextState>) => setState((s) => ({ ...s, ...p }));
  const timers = React.useRef<Array<ReturnType<typeof setTimeout>>>([]);
  React.useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const after = (ms: number, fn: () => void) => timers.current.push(setTimeout(fn, ms));

  const startGeneration = () => {
    const st = stages();
    setState((s) => ({ ...s, simStatus: 'idle', simError: null, generation: { isGenerating: true, progress: st[0] } }));
    after(1800, () => setState((s) => ({ ...s, generation: { isGenerating: true, progress: st[1] } })));
    after(3600, () => setState((s) => ({ ...s, generation: { isGenerating: true, progress: st[2] } })));
    after(5200, () => setState((s) => ({ ...s, simStatus: 'running', generation: { isGenerating: false, progress: null } })));
  };

  const actions: AppNextActions = {
    onDraftChange: (target, text) =>
      setState((s) => ({
        ...s,
        wishDrafts:
          target.kind === 'new' ? { ...s.wishDrafts, new: text } : { ...s.wishDrafts, edit: { ...s.wishDrafts.edit, [target.projectId]: text } },
      })),
    onSelectProject: (id) => setState((s) => ({ ...s, currentProject: s.projects.find((p) => p.id === id) ?? s.currentProject })),
    onSpecChange: (specDraft) => patch({ specDraft }),
    onCast: startGeneration,
    onCancelGeneration: () => {
      timers.current.forEach(clearTimeout);
      timers.current = [];
      patch({ generation: { isGenerating: false, progress: null, errorMessage: 'cancelled' } });
      after(50, () => patch({ generation: { isGenerating: false, progress: null } }));
    },
    onPickTemplate: () => patch({ simStatus: 'running', simError: null }),
    onButton: () => undefined,
    onToggleMute: () => setState((s) => ({ ...s, muted: !s.muted })),
    onRestart: () => patch({ simStatus: 'running', simError: null }),
    onFixWithAi: () => {
      patch({ simError: null, simStatus: 'booting' });
      startGeneration();
    },
    onOpenTimeMachine: () => undefined,
    onFlashToDevice: () => undefined,
    onToggleDrawing: (id) => setState((s) => ({ ...s, scannedDrawings: s.scannedDrawings.map((x) => (x.id === id ? { ...x, selected: !x.selected } : x)) })),
    onScanDrawing: () => undefined,
    onSetBgmTrack: (track) => patch({ activeTrack: track }),
    onSaveMusic: (track, isNew) =>
      setState((s) => ({ ...s, customBgmTracks: isNew ? [...s.customBgmTracks, track] : s.customBgmTracks.map((x) => (x.id === track.id ? track : x)) })),
    onSaveRecording: (payload) =>
      setState((s) => ({
        ...s,
        recordings: [
          ...s.recordings,
          { id: `r${Date.now()}`, projectId: 'p1', slot: s.recordings.length + 1, name: payload.name, tag: payload.tag, pcm: payload.pcm, sampleRate: 16000, durationMs: payload.durationMs, createdAt: Date.now() },
        ],
      })),
    onRemoveRecording: (id) => setState((s) => ({ ...s, recordings: s.recordings.filter((r) => r.id !== id) })),
    onVoiceInput: () => undefined,
    // mock：鎖頭＝直接視為驗證通過（真實 App 會跳出既有的家長驗證）
    onOpenParentSettings: () => patch({ parentUnlocked: true }),
    onDownloadBin: () => undefined,
    onDownloadPy: () => undefined,
    onInstallApp: () => undefined,
  };

  return <AppNext state={state} actions={actions} initialScreens={screens.slice(1)} initialRoot={screens[0]} />;
}
