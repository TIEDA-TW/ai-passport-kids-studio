import { describe, expect, it } from 'vitest';
import { STRINGS } from '../src/ui-next/i18n/strings';
import { initialStack, stackReducer } from '../src/ui-next/nav/stack';

const base = Object.keys(STRINGS['zh-Hant']).sort();

describe('ui-next 字串表', () => {
  for (const loc of ['zh-Hans', 'en', 'ja'] as const) {
    it(`${loc} 與繁體中文鍵值完全一致`, () => {
      expect(Object.keys(STRINGS[loc]).sort()).toEqual(base);
    });
    it(`${loc} 沒有空字串，且插入值 {x} 與繁體中文一致`, () => {
      for (const k of base) {
        const v = (STRINGS[loc] as Record<string, string>)[k];
        expect(v.trim().length, `${loc}:${k}`).toBeGreaterThan(0);
        const ph = (s: string) => (s.match(/\{[a-zA-Z]+\}/g) ?? []).sort().join(',');
        expect(ph(v), `${loc}:${k}`).toBe(ph((STRINGS['zh-Hant'] as Record<string, string>)[k]));
      }
    });
  }
});

describe('畫面堆疊', () => {
  it('生成完成後 settle 不會讓「再改一下」越疊越深', () => {
    let s = initialStack('create');
    s = stackReducer(s, { type: 'push', id: 'vibe' });
    s = stackReducer(s, { type: 'push', id: 'generating' });
    s = stackReducer(s, { type: 'settle', id: 'play' });
    expect(s.entries.map((e) => e.id)).toEqual(['create', 'play']);
    // 從試玩再改一下
    s = stackReducer(s, { type: 'push', id: 'vibe' });
    s = stackReducer(s, { type: 'push', id: 'generating' });
    s = stackReducer(s, { type: 'settle', id: 'play' });
    expect(s.entries.map((e) => e.id)).toEqual(['create', 'play']);
  });

  it('從「做一個新的」或「改我的作品」完成後，返回不會回到選擇畫面', () => {
    for (const mid of ['createNew', 'pickProject'] as const) {
      let s = initialStack('create');
      s = stackReducer(s, { type: 'push', id: mid });
      s = stackReducer(s, { type: 'push', id: 'vibe', param: 'new' });
      s = stackReducer(s, { type: 'push', id: 'generating' });
      s = stackReducer(s, { type: 'settle', id: 'play' });
      expect(s.entries.map((e) => e.id)).toEqual(['create', 'play']);
    }
  });
});
