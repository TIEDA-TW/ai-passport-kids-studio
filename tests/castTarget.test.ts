// 「做新的」與「改舊的」在控制器層的明確目標：
// new 不帶任何既有作品的程式碼／素材／名稱／媒體並建立新作品；edit 一定寫回指定作品並新增版本；
// 生成途中切換作品（競態）結果仍寫回發起時的作品；copy 另存新作品不動原作品；草稿各自獨立。
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ fastSpy: vi.fn(), runSpy: vi.fn() }));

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
    }
  },
}));
vi.mock('../src/services/bitmapCompiler', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/bitmapCompiler')>()),
  compileBitmapsForApp: async () => ({}),
}));
vi.mock('../src/services/agentPipeline', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/agentPipeline')>();
  return {
    ...actual,
    runClientAgentPipeline: (params: unknown) => h.fastSpy(params),
    runFastGeneration: (params: unknown) => h.fastSpy(params),
    runFixBugGeneration: (params: unknown) => h.fastSpy(params),
  };
});
vi.mock('../src/services/cryptoStorage', () => ({
  loadLlmConfig: async () => ({ provider: 'gemini', apiKey: 'test-key-0000', model: 'gemini-test', dailyLimit: 40 }),
  saveLlmConfig: async () => undefined,
  getDailyUsage: async () => ({ date: 'x', count: 0 }),
  incrementDailyUsage: async () => 1,
  canMakeAiCall: async () => ({ allowed: true, used: 0, limit: 40 }),
  getTeacherQrStatus: async () => 'no-pin',
  redeemTeacherQr: async () => ({ ok: false, reason: 'no-pin' }),
}));

import { BUILTIN_TEMPLATES } from '../src/data/templates';
import { useStudioController, type StudioController, type StudioNotice } from '../src/hooks/useStudioController';
import { listProjects, listVersions } from '../src/services/db';
import type { CustomBgmTrack } from '../src/types/app';

const codeFor = (word: string) => `import passport
def on_frame(dt):
    passport.display.clear(passport.CREAM)
    passport.display.text_center("${word}", 120, passport.BROWN, size=2)
    passport.display.show()
passport.start(on_frame, None, fps=20)
`;
const result = (name: string) => ({
  appName: name,
  kidSummary: name,
  controlsGuide: { up: 'u', down: 'd', ok: 'o' },
  code: codeFor(name),
  svgAssets: { new_png: '<svg/>' },
  verified: true,
});

let ctl: StudioController;
const notices: StudioNotice[] = [];
function Harness() {
  ctl = useStudioController({ notify: (n) => notices.push(n), getOutputLocale: () => 'zh-Hant' });
  return null;
}

async function waitFor(cond: () => boolean, ms = 5000) {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error('waitFor timeout: ' + JSON.stringify({ gen: ctl?.generation, n: notices.slice(-3) }));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });
  }
}

let root: Root;
let projA = '';
let projB = '';

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(Harness));
  });
  await waitFor(() => ctl.initState === 'ready' && !!ctl.currentProject);
  await act(async () => ctl.setGenerationMode('fast'));
  projA = ctl.currentProject!.id;
  // A 帶一首音樂（確認 new 不會沾到）
  const track: CustomBgmTrack = { id: 'tA', name: 'A 的歌', tempoBpm: 120, steps: [261.63, null, 329.63, null], selected: false, createdAt: 1 };
  await act(async () => ctl.applyBgmTrack(track));
  await waitFor(() => ctl.projectMedia.activeTrack?.id === 'tA');
  await act(async () => {
    await ctl.createFromTemplate(BUILTIN_TEMPLATES[1]);
  });
  projB = ctl.currentProject!.id;
  await act(async () => {
    await ctl.selectProject(projA);
  });
  await waitFor(() => ctl.currentProject?.id === projA && ctl.projectMedia.loadedProjectId === projA);
});

afterAll(() => {
  act(() => root.unmount());
});

beforeEach(async () => {
  h.fastSpy.mockReset();
  await act(async () => ctl.clearGenerationOutcome());
});

vi.setConfig({ testTimeout: 20000 });

describe('明確的施展目標', () => {
  it("'new'：不帶舊作品的程式碼、圖片、名稱、按鍵說明、摘要與音樂，建立新作品，舊作品版本不變", async () => {
    h.fastSpy.mockImplementation(async () => result('Brand New'));
    const before = (await listProjects()).length;
    const aVersions = (await listVersions(projA)).length;
    await act(async () => ctl.setWishDraft({ kind: 'new' }, '做一個太空遊戲'));
    await act(async () => ctl.castWish({ kind: 'new' }));
    await waitFor(() => ctl.generation.outcome === 'success');
    const p = h.fastSpy.mock.calls[0][0];
    expect(p.mode).toBe('create');
    expect(p.currentCode).toBeUndefined();
    expect(p.currentSvgAssets).toBeUndefined();
    expect(p.currentControlsGuide).toBeUndefined();
    expect(p.currentSummary).toBeUndefined();
    expect(p.currentName).toBe('我的作品');
    expect(p.attachedBgm).toBeNull();
    expect(p.attachedClips).toEqual([]);
    expect(p.mediaForCode(p.userIdea).mediaPy ?? '').not.toMatch(/261/);
    expect((await listProjects()).length).toBe(before + 1);
    expect((await listVersions(projA)).length).toBe(aVersions);
    expect(ctl.currentProject?.name).toBe('Brand New');
    expect(ctl.currentProject?.id).not.toBe(projA);
    expect(ctl.generation.lastResult).toMatchObject({ kind: 'new', projectName: 'Brand New', versionNumber: 1 });
    expect(ctl.getWishDraft({ kind: 'new' })).toBe('');
    // 新作品沒有沾到 A 的音樂
    await waitFor(() => ctl.projectMedia.loadedProjectId === ctl.currentProject?.id);
    expect(ctl.projectMedia.activeTrack).toBeNull();
  });

  it("'edit'：寫回指定作品並新增版本（即使目前畫面在別的作品，也讀取該作品自己的程式）", async () => {
    h.fastSpy.mockImplementation(async () => result('A edited'));
    const aBefore = await listVersions(projA);
    const aCode = aBefore.at(-1)!.code;
    const bBefore = (await listVersions(projB)).length;
    expect(ctl.currentProject?.id).not.toBe(projA); // 上一題建立的新作品正在顯示
    await act(async () => ctl.castWish({ kind: 'edit', projectId: projA }, { text: '金幣掉快一點' }));
    await waitFor(() => ctl.generation.outcome === 'success');
    const p = h.fastSpy.mock.calls[0][0];
    expect(p.mode).toBe('iterate');
    expect(p.currentCode).toBe(aCode);
    expect(p.attachedBgm?.id).toBe('tA'); // A 自己的音樂
    const aAfter = await listVersions(projA);
    expect(aAfter.length).toBe(aBefore.length + 1);
    expect((await listVersions(projB)).length).toBe(bBefore);
    expect(ctl.currentProject?.id).toBe(projA);
    expect(ctl.generation.lastResult).toMatchObject({ kind: 'edit', projectId: projA, versionNumber: aAfter.at(-1)!.versionNumber });
  });

  it('競態：生成途中切換到別的作品，結果仍寫回發起時的作品', async () => {
    let release!: (v: unknown) => void;
    h.fastSpy.mockImplementation(() => new Promise((r) => (release = r)));
    await act(async () => {
      await ctl.selectProject(projA);
    });
    const aBefore = await listVersions(projA);
    const bBefore = (await listVersions(projB)).length;
    await act(async () => ctl.castWish({ kind: 'edit', projectId: projA }, { text: '加一隻狗' }));
    await waitFor(() => h.fastSpy.mock.calls.length > 0);
    expect(h.fastSpy.mock.calls[0][0].currentCode).toBe(aBefore.at(-1)!.code);
    expect(ctl.generation.target).toEqual({ kind: 'edit', projectId: projA });
    // 孩子在生成中跑去選了 B
    await act(async () => {
      await ctl.selectProject(projB);
    });
    expect(ctl.currentProject?.id).toBe(projB);
    await act(async () => {
      release(result('A race'));
    });
    await waitFor(() => ctl.generation.outcome === 'success');
    expect((await listVersions(projA)).length).toBe(aBefore.length + 1);
    expect((await listVersions(projB)).length).toBe(bBefore);
    // 畫面切回被修改的 A（完成提示也說的是 A）
    expect(ctl.currentProject?.id).toBe(projA);
    expect(ctl.generation.lastResult?.projectId).toBe(projA);
  });

  it("'copy'：以 A 為底另存新作品，A 不變", async () => {
    h.fastSpy.mockImplementation(async (p: { currentCode?: string }) => ({ ...result('Copy'), appName: ctl.currentProject!.name, code: p.currentCode! }));
    const aName = ctl.currentProject!.name;
    const aBefore = (await listVersions(projA)).length;
    const before = (await listProjects()).length;
    await act(async () => ctl.castWish({ kind: 'copy', projectId: projA }, { text: '換成冬天' }));
    await waitFor(() => ctl.generation.outcome === 'success');
    expect(h.fastSpy.mock.calls[0][0].mode).toBe('iterate');
    expect((await listVersions(projA)).length).toBe(aBefore);
    expect((await listProjects()).length).toBe(before + 1);
    expect(ctl.currentProject?.id).not.toBe(projA);
    expect(ctl.currentProject?.name).toBe(`${aName} 2`);
    expect(ctl.generation.lastResult).toMatchObject({ kind: 'copy', sourceName: aName });
  });

  it('草稿：新作品與每個作品各自一份，送出成功只清掉該目標的草稿', async () => {
    h.fastSpy.mockImplementation(async () => result('Draft test'));
    await act(async () => {
      ctl.setWishDraft({ kind: 'new' }, '新點子');
      ctl.setWishDraft({ kind: 'edit', projectId: projA }, 'A 的修改');
      ctl.setWishDraft({ kind: 'edit', projectId: projB }, 'B 的修改');
    });
    expect(ctl.getWishDraft({ kind: 'new' })).toBe('新點子');
    expect(ctl.getWishDraft({ kind: 'edit', projectId: projA })).toBe('A 的修改');
    await act(async () => ctl.castWish({ kind: 'edit', projectId: projB }));
    await waitFor(() => ctl.generation.outcome === 'success');
    expect(h.fastSpy.mock.calls[0][0].userIdea).toBe('B 的修改');
    expect(ctl.getWishDraft({ kind: 'edit', projectId: projB })).toBe('');
    expect(ctl.getWishDraft({ kind: 'edit', projectId: projA })).toBe('A 的修改');
    expect(ctl.getWishDraft({ kind: 'new' })).toBe('新點子');
  });

  it('要修改的作品不存在 → targetMissing，不呼叫 AI', async () => {
    const n = notices.length;
    await act(async () => ctl.castWish({ kind: 'edit', projectId: 'proj-nope' }, { text: '改一下' }));
    await waitFor(() => notices.length > n);
    expect(notices.at(-1)!.kind).toBe('targetMissing');
    expect(h.fastSpy).not.toHaveBeenCalled();
  });
});
