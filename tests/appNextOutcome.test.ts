// AppNext 生成結果處理：verified=false 不可顯示成功慶祝；取消不可跳到試玩或顯示「魔法完成」
import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AppNext } from '../src/ui-next/AppNext';
import { t } from '../src/ui-next/i18n/locale';
import { makeMockState } from '../src/ui-next/mock';
import type { AppNextActions, AppNextState } from '../src/ui-next/types';

const noop = () => undefined;
const actions: AppNextActions = {
  onPromptChange: noop,
  onSpecChange: noop,
  onCast: noop,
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
};

let root: Root | null = null;
let container: HTMLDivElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom 沒有 scrollTo／matchMedia：補上（matchMedia 一律回傳「手機直式」）
  Element.prototype.scrollTo = Element.prototype.scrollTo || (() => undefined);
  window.matchMedia =
    window.matchMedia ||
    ((q: string) =>
      ({ matches: false, media: q, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop, onchange: null, dispatchEvent: () => false }) as unknown as MediaQueryList);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
});

async function renderWith(state: AppNextState) {
  await act(async () => {
    root!.render(React.createElement(AppNext, { state, actions, initialRoot: 'create', initialScreens: ['vibe'] }));
  });
}

async function runScenario(final: Partial<AppNextState['generation']>) {
  container = document.createElement('div');
  container.id = 'root';
  document.body.appendChild(container);
  root = createRoot(container);
  const base = makeMockState();
  await renderWith({ ...base, generation: { isGenerating: false, progress: null } });
  await renderWith({ ...base, generation: { isGenerating: true, progress: null } });
  await renderWith({ ...base, generation: { isGenerating: false, progress: null, ...final } });
  const toast = document.querySelector('[role=status][aria-live=polite]')?.textContent ?? '';
  const heading = document.querySelector('h1, h2')?.textContent ?? '';
  return { toast, heading, text: document.body.textContent ?? '' };
}

describe('AppNext 生成結果', () => {
  it('success：回到試玩並顯示「魔法完成」', async () => {
    const r = await runScenario({ outcome: 'success' });
    expect(r.toast).toContain(t('toast.done'));
    expect(r.text).not.toContain(t('gen.unverified'));
  });

  it('unverified：回到試玩，不慶祝，顯示「讓 AI 幫我修好它」提示卡', async () => {
    const r = await runScenario({ outcome: 'unverified', unverified: true });
    expect(r.toast).not.toContain(t('toast.done'));
    expect(r.toast).toContain(t('toast.unverified'));
    expect(r.text).toContain(t('gen.unverified'));
    expect(r.text).toContain(t('error.fix'));
  });

  it('cancelled：不跳到試玩、不顯示「魔法完成」', async () => {
    const r = await runScenario({ outcome: 'cancelled' });
    expect(r.toast).not.toContain(t('toast.done'));
    expect(r.heading).toBe(t('gen.title'));
  });
});
