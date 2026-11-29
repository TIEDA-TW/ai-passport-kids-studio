// 整合接線測試：useStudioController（新舊介面共用的控制器）
// 驗證「每一個執行或匯出點都帶作品媒體」、生成流程的語言／取消／驗證旗標、資料庫失敗可重試。
// 不呼叫真的 AI：精品／快速／修 Bug 管線以 spy 取代（llmClient 的 fetch／signal 由 llmClient 測試涵蓋）。
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CustomBgmTrack } from '../src/types/app';

const h = vi.hoisted(() => ({
  runSpy: vi.fn(),
  pipelineSpy: vi.fn(),
  fastSpy: vi.fn(),
  fixSpy: vi.fn(),
  binSpy: vi.fn(),
  pySpy: vi.fn(),
  downloadSpy: vi.fn(),
  failListOnce: { value: false },
}));

vi.mock('../src/services/simulatorClient', () => ({
  PassportSimulatorClient: class {
    onStatusChange?: (s: string) => void;
    onError?: (e: unknown) => void;
    attachCanvas() {}
    setMuted() {}
    setMicLevel() {}
    unlockAudio() {}
    sendButton() {}
    captureThumbnail() {
      return undefined;
    }
    stop() {}
    run(...args: unknown[]) {
      h.runSpy(...args);
      this.onStatusChange?.('running');
    }
  },
}));

vi.mock('../src/services/bitmapCompiler', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/bitmapCompiler')>()),
  compileBitmapsForApp: async () => ({}),
}));
vi.mock('../src/services/assetCatalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/assetCatalog')>()),
  searchRecommendedAssets: async () => [],
}));

vi.mock('../src/services/agentPipeline', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/agentPipeline')>();
  return {
    ...actual,
    runClientAgentPipeline: (params: unknown) => h.pipelineSpy(params),
    runFastGeneration: (params: unknown) => h.fastSpy(params),
    runFixBugGeneration: (params: unknown) => h.fixSpy(params),
  };
});

vi.mock('../src/services/binPackager', () => ({
  packageAppBin: (...args: unknown[]) => {
    h.binSpy(...args);
    return Promise.resolve({ fileName: 'game.bin', mergedBin: new Uint8Array(1024) });
  },
  packageStandalonePyWithAssets: (...args: unknown[]) => {
    h.pySpy(...args);
    return Promise.resolve({ fileName: 'game.py', content: 'print(1)', warnings: ['警告一'] });
  },
  triggerBrowserDownload: (...args: unknown[]) => h.downloadSpy(...args),
  sanitizeFileName: (s: string) => s,
}));

vi.mock('../src/services/cryptoStorage', () => ({
  loadLlmConfig: async () => ({ provider: 'gemini', apiKey: 'test-key-0000', model: 'gemini-test', dailyLimit: 40 }),
  saveLlmConfig: async () => undefined,
  getDailyUsage: async () => ({ date: 'x', count: 0 }),
  incrementDailyUsage: async () => 1,
  canMakeAiCall: async () => ({ allowed: true, used: 0, limit: 40 }),
}));

vi.mock('../src/services/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/db')>();
  return {
    ...actual,
    listProjects: async () => {
      if (h.failListOnce.value) {
        h.failListOnce.value = false;
        throw new Error('IndexedDB 打不開（測試）');
      }
      return actual.listProjects();
    },
  };
});

import { useStudioController, type StudioController, type StudioNotice } from '../src/hooks/useStudioController';

const VALID_CODE = `import passport
def on_frame(dt):
    passport.display.clear(passport.CREAM)
    passport.display.text_center("Hello", 120, passport.BROWN, size=2)
    passport.display.show()
passport.start(on_frame, None, fps=20)
`;

let ctl: StudioController;
const notices: StudioNotice[] = [];
let locale: 'zh-Hant' | 'en' = 'en';
function Harness() {
  ctl = useStudioController({ notify: (n) => notices.push(n), getOutputLocale: () => locale });
  return null;
}

async function waitFor(cond: () => boolean, ms = 4000) {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error('waitFor timeout: ' + JSON.stringify({ gen: ctl?.generation, notices: notices.slice(-3) }));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
  }
}

let root: Root;
let container: HTMLDivElement;

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  h.failListOnce.value = true; // 第一次啟動：資料庫打不開
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(Harness));
  });
});

afterAll(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

vi.setConfig({ testTimeout: 20000 });

describe('useStudioController 接線', () => {
  it('資料庫初始化失敗 → initState=error；按重試後成功並建立範本作品、模擬器開始跑', async () => {
    await waitFor(() => ctl.initState !== 'loading');
    expect(ctl.initState).toBe('error');
    expect(ctl.initError).toContain('IndexedDB');
    await act(async () => {
      await ctl.retryInit();
    });
    await waitFor(() => ctl.initState === 'ready' && h.runSpy.mock.calls.length > 0);
    expect(ctl.projects.length).toBeGreaterThan(0);
    // sim.run(code, bitmaps, media)：第三個參數是平台媒體注入
    const last = h.runSpy.mock.calls.at(-1)!;
    expect(typeof last[0]).toBe('string');
    expect(last[2]).toBeTruthy();
    expect(typeof (last[2] as { mediaPy?: string }).mediaPy).toBe('string');
  });

  it('套用背景音樂後：模擬器重跑並注入 BGM；下載 .bin／.py 都帶同一份媒體', async () => {
    const track: CustomBgmTrack = {
      id: 'trk1',
      name: '測試曲',
      tempoBpm: 120,
      steps: [261.63, null, 329.63, null, 392, null, 329.63, null, 261.63, 293.66, 329.63, null, 392, 440, 392, null],
      selected: false,
      createdAt: Date.now(),
    };
    const before = h.runSpy.mock.calls.length;
    await act(async () => {
      ctl.applyBgmTrack(track);
    });
    await waitFor(() => h.runSpy.mock.calls.length > before);
    const media = h.runSpy.mock.calls.at(-1)![2] as { mediaPy: string };
    expect(media.mediaPy).toMatch(/BGM/);

    await act(async () => {
      ctl.downloadCurrentBin();
    });
    await waitFor(() => h.binSpy.mock.calls.length > 0);
    const binBundle = h.binSpy.mock.calls[0][3] as { bgm?: unknown; clips: unknown[] };
    expect(binBundle).toBeTruthy();
    expect(binBundle.bgm).toBeTruthy();
    expect(Array.isArray(binBundle.clips)).toBe(true);

    await act(async () => {
      ctl.downloadCurrentPy();
    });
    await waitFor(() => h.pySpy.mock.calls.length > 0);
    expect((h.pySpy.mock.calls[0][3] as { bgm?: unknown }).bgm).toBeTruthy();
    // .py 的 warnings 會變成提示
    await waitFor(() => notices.some((n) => n.kind === 'pyDownloaded'));
    const py = notices.find((n) => n.kind === 'pyDownloaded') as Extract<StudioNotice, { kind: 'pyDownloaded' }>;
    expect(py.warnings).toEqual(['警告一']);
    expect(h.downloadSpy).toHaveBeenCalled();
  });

  it('快速模式：呼叫 runFastGeneration，帶 outputLocale／signal／canContinue／token 回報／媒體；新版本寫入並重跑模擬器', async () => {
    h.fastSpy.mockImplementation(async (p: { onUsage?: (u: unknown) => void }) => {
      p.onUsage?.({ provider: 'gemini', model: 'x', totalTokens: 123 });
      return { appName: 'Cat Game', kidSummary: 'A cat game', controlsGuide: { up: 'Up', down: 'Down', ok: 'Jump' }, code: VALID_CODE, verified: true };
    });
    await act(async () => {
      ctl.setGenerationMode('fast');
      ctl.setPromptText('a cat that jumps');
    });
    const versionsBefore = ctl.versions.length;
    const runsBefore = h.runSpy.mock.calls.length;
    await act(async () => {
      ctl.submitPrompt('iterate');
    });
    await waitFor(() => ctl.generation.outcome === 'success', 6000);
    const p = h.fastSpy.mock.calls[0][0];
    expect(p.mode).toBe('iterate');
    expect(p.outputLocale).toBe('en');
    expect(p.signal).toBeInstanceOf(AbortSignal);
    expect(typeof p.canContinue).toBe('function');
    expect(typeof p.mediaForCode).toBe('function');
    expect(p.attachedBgm).toBeTruthy();
    expect(ctl.versions.length).toBe(versionsBefore + 1);
    expect(ctl.currentCode).toBe(VALID_CODE);
    expect(ctl.tokensToday).toBeGreaterThanOrEqual(123);
    await waitFor(() => h.runSpy.mock.calls.length > runsBefore);
    expect(h.runSpy.mock.calls.at(-1)![0]).toBe(VALID_CODE);
  });

  it('一鍵修 Bug：呼叫 runFixBugGeneration 並帶錯誤訊息與取消訊號', async () => {
    h.fixSpy.mockImplementation(async () => ({ appName: 'Cat Game', kidSummary: 'fixed', controlsGuide: { up: 'Up', down: 'Down', ok: 'Jump' }, code: VALID_CODE, verified: true }));
    await act(async () => {
      ctl.fixBug('Traceback: NameError x');
    });
    await waitFor(() => h.fixSpy.mock.calls.length > 0 && !ctl.generation.isGenerating);
    expect(h.fixSpy.mock.calls[0][0].errorTraceback).toBe('Traceback: NameError x');
    expect(h.fixSpy.mock.calls[0][0].signal).toBeInstanceOf(AbortSignal);
  });

  it('精品模式：傳入 outputLocale／signal／canContinue／媒體；verified=false → outcome=unverified 並記下版本', async () => {
    h.pipelineSpy.mockImplementation(async () => ({
      appName: 'Dino',
      kidSummary: 'dino',
      controlsGuide: { up: 'a', down: 'b', ok: 'c' },
      code: VALID_CODE.replace('Hello', 'Dino'),
      verified: false,
      warnings: ['第 3 行可能出錯'],
    }));
    await act(async () => {
      ctl.setGenerationMode('agent');
      ctl.setPromptText('a dinosaur game');
    });
    await act(async () => {
      ctl.submitPrompt('iterate');
    });
    await waitFor(() => ctl.generation.outcome === 'unverified', 6000);
    const params = h.pipelineSpy.mock.calls.at(-1)![0];
    expect(params.outputLocale).toBe('en');
    expect(params.signal).toBeInstanceOf(AbortSignal);
    expect(typeof params.canContinue).toBe('function');
    expect(typeof params.mediaForCode).toBe('function');
    expect(Array.isArray(params.attachedClips)).toBe(true);
    expect(params.attachedBgm).toBeTruthy(); // 作品音樂提供給 LLM
    expect(ctl.generation.unverifiedVersionId).toBe(ctl.currentVersion?.id);
    expect(ctl.generation.unverifiedIssue).toBe('第 3 行可能出錯');
    expect(notices.some((n) => n.kind === 'generatedUnverified')).toBe(true);
  });

  it('取消生成：outcome=cancelled、signal 被中止、不會新增版本', async () => {
    let seenSignal: AbortSignal | undefined;
    h.pipelineSpy.mockImplementation(
      (p: { signal?: AbortSignal }) =>
        new Promise((_, reject) => {
          seenSignal = p.signal;
          p.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        })
    );
    await act(async () => {
      ctl.setPromptText('slow idea');
    });
    const versionsBefore = ctl.versions.length;
    await act(async () => {
      ctl.submitPrompt('iterate');
    });
    await waitFor(() => ctl.generation.isGenerating);
    await act(async () => {
      ctl.cancelGeneration();
    });
    await waitFor(() => !ctl.generation.isGenerating);
    expect(ctl.generation.outcome).toBe('cancelled');
    expect(seenSignal?.aborted).toBe(true);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(ctl.versions.length).toBe(versionsBefore);
  });

  it('孩子輸入個資（電話）：contentGuard 擋下，不呼叫任何 AI 管線', async () => {
    const before = { pipe: h.pipelineSpy.mock.calls.length, fast: h.fastSpy.mock.calls.length, n: notices.length };
    await act(async () => {
      ctl.setPromptText('我的電話是 0912-345-678，做一個打電話的遊戲');
    });
    await act(async () => {
      ctl.submitPrompt('create');
    });
    await waitFor(() => notices.length > before.n);
    const n = notices.slice(before.n).find((x) => x.kind === 'contentBlocked') as Extract<StudioNotice, { kind: 'contentBlocked' }> | undefined;
    expect(n).toBeTruthy();
    expect(n!.message.length).toBeGreaterThan(0); // 依介面語言（en）的孩子訊息
    expect(h.pipelineSpy.mock.calls.length).toBe(before.pipe);
    expect(h.fastSpy.mock.calls.length).toBe(before.fast);
    expect(ctl.generation.isGenerating).toBe(false);
  });
});
