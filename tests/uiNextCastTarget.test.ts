// ui-next：從各入口送出的施展目標正確（做新的／改舊的／複製再改）、模式標示、寬版試玩以玩為主；
// 學生端額度用完卡片與「從相片選擇 QR 圖片」退路（html5-qrcode 以 mock 取代）。
import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const qr = vi.hoisted(() => ({ text: 'RAW-QR' as string | null }));
vi.mock('html5-qrcode', () => ({
  Html5Qrcode: class {
    constructor(public id: string) {}
    async scanFile() {
      if (qr.text === null) throw new Error('no code');
      return qr.text;
    }
    async start() {
      throw new Error('no camera');
    }
    async stop() {}
    clear() {}
  },
}));

import { AppNext } from '../src/ui-next/AppNext';
import { t } from '../src/ui-next/i18n/locale';
import { makeMockState, mockProjects } from '../src/ui-next/mock';
import type { ScreenId } from '../src/ui-next/nav/stack';
import type { AppNextActions, AppNextState, CastTarget, TeacherQrOutcome } from '../src/ui-next/types';

const noop = () => undefined;
let wideMode = false;

function makeActions(over: Partial<AppNextActions> = {}): AppNextActions & { onCast: ReturnType<typeof vi.fn> } {
  return {
    onDraftChange: vi.fn(),
    onSpecChange: noop,
    onCast: vi.fn(),
    onCancelGeneration: noop,
    onPickTemplate: noop,
    onButton: noop,
    onToggleMute: noop,
    onRestart: noop,
    onFixWithAi: noop,
    onOpenTimeMachine: noop,
    onFlashToDevice: noop,
    onToggleDrawing: noop,
    onScanDrawing: noop,
    onSetBgmTrack: noop,
    onSaveMusic: noop,
    onSaveRecording: noop,
    onRemoveRecording: noop,
    onOpenParentSettings: noop,
    onDownloadBin: noop,
    onDownloadPy: noop,
    onInstallApp: noop,
    onSelectProject: vi.fn(async () => undefined),
    ...over,
  } as AppNextActions & { onCast: ReturnType<typeof vi.fn> };
}

let root: Root | null = null;
let container: HTMLDivElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollTo = Element.prototype.scrollTo || (() => undefined);
  window.matchMedia = ((q: string) =>
    ({
      matches: wideMode && q.includes('min-width'),
      media: q,
      addEventListener: noop,
      removeEventListener: noop,
      addListener: noop,
      removeListener: noop,
      onchange: null,
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList) as typeof window.matchMedia;
});

beforeEach(() => {
  wideMode = false;
  qr.text = 'RAW-QR';
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
});

async function render(state: AppNextState, actions: AppNextActions, initialRoot: ScreenId = 'create', initialScreens: ScreenId[] = []) {
  container = document.createElement('div');
  container.id = 'root';
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(React.createElement(AppNext, { state, actions, initialRoot, initialScreens }));
  });
}

function byText(text: string, sel = 'button'): HTMLElement {
  const el = Array.from(document.querySelectorAll<HTMLElement>(sel)).find((b) => (b.textContent ?? '').includes(text));
  if (!el) throw new Error(`找不到「${text}」：${document.body.textContent?.slice(0, 400)}`);
  return el;
}
const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);

async function click(el: Element | null) {
  if (!el) throw new Error('element missing');
  await act(async () => {
    (el as HTMLElement).click();
    await new Promise((r) => setTimeout(r, 0));
  });
}

const base = (over: Partial<AppNextState> = {}) =>
  makeMockState({ wishDrafts: { new: '新的點子', edit: { p1: '改 p1', p2: '改 p2' } }, ...over });

describe('創作入口：先選「做一個新的」或「改我的作品」', () => {
  it('做一個新的 → 許願模式：標示「做新遊戲」、按鈕「變出新遊戲」，送出 { kind: new }', async () => {
    const actions = makeActions();
    await render(base(), actions);
    await click(q('[data-choice=new]'));
    await click(byText(t('create.vibe')));
    expect(q('[data-mode=new]')?.textContent).toContain(t('mode.newBadge'));
    // 新作品畫面沒有「我想做全新的」反向按鈕，也沒有舊作品的音樂／錄音格
    expect(q('[data-switch-new]')).toBeNull();
    const slotTexts = Array.from(document.querySelectorAll('[aria-labelledby=vibe-assets] button')).map((b) => b.textContent);
    expect(slotTexts.some((s) => s === t('slots.music') || s === t('slots.recording'))).toBe(false);
    expect(slotTexts.some((s) => s?.includes(mockProjects[0].name))).toBe(false);
    const btn = q<HTMLButtonElement>('[data-cast=new]')!;
    expect(btn.textContent).toContain(t('cast.new'));
    await click(btn);
    expect(actions.onCast).toHaveBeenCalledWith('vibe', { kind: 'new' } satisfies CastTarget);
  });

  it('改我的作品 → 選 p2（先切換作品）→ 標示「正在修改：《p2》」，送出 { kind: edit, projectId: p2 }', async () => {
    const actions = makeActions();
    await render(base(), actions);
    await click(q('[data-choice=edit]'));
    // 預設選目前的作品
    expect(q('[data-project-id=p1]')?.getAttribute('aria-checked')).toBe('true');
    await click(q('[data-project-id=p2]'));
    await click(byText(t('pick.go', { name: mockProjects[1].name })));
    expect(actions.onSelectProject).toHaveBeenCalledWith('p2');
    expect(q('[data-mode=edit]')?.textContent).toContain(t('mode.editBadge', { name: mockProjects[1].name }));
    const btn = q<HTMLButtonElement>('[data-cast=edit]')!;
    expect(btn.textContent).toContain(t('cast.edit'));
    await click(btn);
    expect(actions.onCast).toHaveBeenLastCalledWith('vibe', { kind: 'edit', projectId: 'p2' });
  });

  it('修改畫面：「複製一份再改」送出 { kind: copy }；「我想做全新的」切到新作品流程', async () => {
    const actions = makeActions();
    await render(base(), actions, 'play');
    await click(byText(t('play.iterate')));
    expect(q('[data-mode=edit]')).not.toBeNull();
    await click(byText(t('mode.copyToggle')));
    expect(q('[data-mode=copy]')).not.toBeNull();
    await click(q('[data-cast=copy]'));
    expect(actions.onCast).toHaveBeenLastCalledWith('vibe', { kind: 'copy', projectId: 'p1' });
    await click(q('[data-switch-new]'));
    expect(q('[data-mode=new]')).not.toBeNull();
    expect(document.body.textContent).toContain(t('create.title'));
  });

  it('沒有任何作品：「改我的作品」停用並說明', async () => {
    await render(base({ projects: [], currentProject: null, currentVersion: null }), makeActions());
    const edit = q<HTMLButtonElement>('[data-choice=edit]')!;
    expect(edit.disabled).toBe(true);
    expect(edit.textContent).toContain(t('choose.editNone'));
  });

  it('草稿各自獨立：新作品顯示新的草稿、修改 p1 顯示 p1 的草稿', async () => {
    await render(base(), makeActions(), 'create', ['createNew', 'vibe']);
    expect(q<HTMLTextAreaElement>('textarea')!.value).toBe('新的點子');
    act(() => root?.unmount());
    container.remove();
    await render(base(), makeActions(), 'play');
    await click(byText(t('play.iterate')));
    expect(q<HTMLTextAreaElement>('textarea')!.value).toBe('改 p1');
  });

  it('生成畫面依「控制器記下的目標」標示，而不是目前選到的作品', async () => {
    await render(
      base({ generation: { isGenerating: true, progress: null, target: { kind: 'edit', projectId: 'p3' }, targetName: '小魚冒險' } }),
      makeActions(),
      'create',
      ['generating']
    );
    expect(q('[data-mode=edit]')?.textContent).toContain('小魚冒險');
  });

  it('設計師模式也標示「做新遊戲」', async () => {
    await render(base(), makeActions(), 'create', ['createNew', 'spec']);
    expect(q('[data-mode=new]')).not.toBeNull();
  });
});

describe('完成提示依模式換顏色與圖示', () => {
  async function finish(lastResult: NonNullable<AppNextState['generation']['lastResult']>) {
    const actions = makeActions();
    await render(base({ generation: { isGenerating: false, progress: null } }), actions, 'create', ['createNew', 'vibe']);
    for (const g of [
      { isGenerating: true, progress: null },
      { isGenerating: false, progress: null, outcome: 'success' as const, lastResult },
    ]) {
      await act(async () => {
        root!.render(React.createElement(AppNext, { state: base({ generation: g }), actions, initialRoot: 'create', initialScreens: ['createNew', 'vibe'] }));
      });
    }
    return q('[data-toast-mode]');
  }

  it('修改：橘色扳手＋「已存成《名稱》第 N 版」', async () => {
    const el = await finish({ kind: 'edit', projectId: 'p1', projectName: '接金幣大作戰', versionNumber: 4 });
    expect(el?.getAttribute('data-toast-mode')).toBe('edit');
    expect(el?.textContent).toContain(t('toast.doneEdit', { name: '接金幣大作戰', n: 4 }));
    expect(el?.querySelector('svg')).not.toBeNull();
  });

  it('做新的：綠色星星＋「新作品《名稱》已放進遊戲櫃」', async () => {
    const el = await finish({ kind: 'new', projectId: 'p9', projectName: '海底探險', versionNumber: 1 });
    expect(el?.getAttribute('data-toast-mode')).toBe('new');
    expect(el?.textContent).toContain(t('toast.doneNew', { name: '海底探險' }));
  });
});

describe('寬版（平板橫式／桌機）', () => {
  it('寬版首頁剩 0 次也顯示「今天的魔法用完了」卡片', async () => {
    wideMode = true;
    await render(base({ dailyUsed: 30 }), makeActions({ onRedeemTeacherQr: async () => ({ ok: false, reason: 'expired' }) }), 'home');
    expect(q('#out-of-magic')?.textContent).toBe(t('quota.outTitle'));
  });

  it('試玩分頁以玩為主：沒有輸入框；按「改這個作品」才展開修改畫面並送出 edit', async () => {
    wideMode = true;
    const actions = makeActions();
    await render(base(), actions, 'play');
    expect(q('textarea')).toBeNull();
    expect(q('[data-cast]')).toBeNull();
    await click(q('[data-hub=edit]'));
    expect(q('[data-mode=edit]')?.textContent).toContain(mockProjects[0].name);
    await click(q('[data-cast=edit]'));
    expect(actions.onCast).toHaveBeenLastCalledWith('vibe', { kind: 'edit', projectId: 'p1' });
  });

  it('寬版做新遊戲：標題不顯示舊作品名', async () => {
    wideMode = true;
    await render(base(), makeActions(), 'create', ['createNew', 'vibe']);
    expect(q('h1')?.textContent).toBe(t('app.name'));
    expect(q('[data-mode=new]')).not.toBeNull();
  });
});

describe('學生端：額度用完與老師的 QR', () => {
  const redeemOk = vi.fn(async (): Promise<TeacherQrOutcome> => ({ ok: true, remaining: 30, applied: { reset: true, dailyLimit: false, config: false } }));

  it('首頁剩 0 次：顯示「今天的魔法用完了」→ 掃描 → 沒有相機改用相片 → 補充成功', async () => {
    const actions = makeActions({ onCheckTeacherQr: async () => 'ready', onRedeemTeacherQr: redeemOk });
    await render(base({ dailyUsed: 30 }), actions, 'home');
    expect(document.body.textContent).toContain(t('quota.outTitle'));
    await click(byText(t('quota.scan')));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(document.body.textContent).toContain(t('quota.noCamera'));
    const input = q<HTMLInputElement>('input[data-teacher-qr-file]')!;
    const file = new File(['x'], 'qr.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(redeemOk).toHaveBeenCalledWith('RAW-QR');
    expect(q('[data-qr-result=ok]')?.textContent).toContain(t('quota.ok', { n: 30 }));
  });

  it('過期的 QR：用孩子的話說明', async () => {
    const actions = makeActions({
      onCheckTeacherQr: async () => 'ready',
      onRedeemTeacherQr: async () => ({ ok: false, reason: 'expired' }),
    });
    await render(base(), actions, 'home');
    await click(q('[data-quota-pill]'));
    await click(byText(t('quota.scan')));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    const input = q<HTMLInputElement>('input[data-teacher-qr-file]')!;
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'a.png')], configurable: true });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(q('[data-qr-result=warn]')?.textContent).toContain(t('quota.fail.expired'));
  });

  it('這台沒有家長密碼：不開相機，直接說明', async () => {
    const actions = makeActions({ onCheckTeacherQr: async () => 'no-pin', onRedeemTeacherQr: redeemOk });
    await render(base(), actions, 'home');
    await click(q('[data-quota-pill]'));
    await click(byText(t('quota.scan')));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(q('[data-qr-result=warn]')?.textContent).toContain(t('quota.fail.noPin'));
    expect(q('input[data-teacher-qr-file]')).not.toBeNull();
  });

  it('許願畫面剩 0 次：不顯示施展按鈕，改顯示用完卡片', async () => {
    await render(base({ dailyUsed: 30 }), makeActions({ onRedeemTeacherQr: redeemOk }), 'create', ['createNew', 'vibe']);
    expect(q('[data-cast]')).toBeNull();
    expect(document.body.textContent).toContain(t('quota.outTitle'));
  });
});
