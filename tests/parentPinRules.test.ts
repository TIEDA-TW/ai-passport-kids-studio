// 家長設定頁：新密碼規則（6–8 位數字、擋全部相同與連號）在介面上即時說明，且不符合時不會儲存
import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ setPin: vi.fn(async () => undefined) }));
vi.mock('../src/services/cryptoStorage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/cryptoStorage')>();
  return {
    ...actual,
    hasParentPin: async () => false,
    getParentPinStrength: async () => 'none',
    setParentPin: h.setPin,
  };
});

import { ParentSettingsModal } from '../src/components/ParentSettingsModal';
import { t } from '../src/ui-next/i18n/locale';

let root: Root | null = null;
let container: HTMLDivElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

function setInput(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('家長密碼規則（介面）', () => {
  it('連號密碼：即時說明原因，按儲存不會設定密碼也不會關閉', async () => {
    const onSave = vi.fn(async () => undefined);
    const onClose = vi.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        React.createElement(ParentSettingsModal, {
          isOpen: true,
          preUnlocked: true,
          onClose,
          config: { provider: 'gemini', apiKey: 'k', model: 'm', dailyLimit: 40 },
          dailyUsed: 0,
          onSaveConfig: onSave,
        })
      );
    });
    const pin = document.getElementById('ps-pin') as HTMLInputElement;
    expect(document.getElementById('ps-pin-rule')?.textContent).toContain(t('ps.pinRule'));
    await act(async () => setInput(pin, '123456'));
    expect(document.getElementById('ps-pin-rule')?.textContent).toContain(t('ps.pinIssue.sequence'));
    // 非數字會被濾掉
    await act(async () => setInput(pin, '12ab'));
    expect(pin.value).toBe('12');
    expect(document.getElementById('ps-pin-rule')?.textContent).toContain(t('ps.pinIssue.length'));
    const save = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes(t('ps.save')))!;
    await act(async () => save.click());
    expect(onSave).not.toHaveBeenCalled();
    expect(h.setPin).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    // 合格的密碼：可以儲存
    await act(async () => setInput(pin, '482915'));
    expect(document.getElementById('ps-pin-rule')?.textContent).toContain(t('ps.pinOk'));
    await act(async () => save.click());
    expect(onSave).toHaveBeenCalled();
    expect(h.setPin).toHaveBeenCalledWith('482915');
  });
});
