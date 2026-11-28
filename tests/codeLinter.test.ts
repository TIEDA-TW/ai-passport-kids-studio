import { describe, expect, it } from 'vitest';
import { BUILTIN_TEMPLATES } from '../src/data/templates';
import { lintPassportCode } from '../src/services/codeLinter';

describe('codeLinter', () => {
  it('所有 6 個高畫質掌機內建示範範本必須 100% 通過靜態安全檢查', () => {
    expect(BUILTIN_TEMPLATES.length).toBe(6);
    for (const tpl of BUILTIN_TEMPLATES) {
      const res = lintPassportCode(tpl.code);
      expect(res.ok, `範本 ${tpl.name} 應該通過檢查：${res.issues.map((i) => i.message).join(';')}`).toBe(true);
    }
  });

  it('攔截不支援的 CPython 模組與危險語法', () => {
    const badCode = `
import numpy as np
import passport
eval("1+1")
buf = bytearray(200000)
passport.start(None, None)
`;
    const res = lintPassportCode(badCode);
    expect(res.ok).toBe(false);
    expect(res.issues.some((i) => i.message.includes('numpy'))).toBe(true);
    expect(res.issues.some((i) => i.message.includes('eval'))).toBe(true);
    expect(res.issues.some((i) => i.message.includes('PSRAM'))).toBe(true);
  });

  it('檢查未配對括號與缺少 passport 匯入', () => {
    const unclosed = `print("hello"\n`;
    const res = lintPassportCode(unclosed);
    expect(res.ok).toBe(false);
    expect(res.issues.some((i) => i.message.includes('import passport'))).toBe(true);
    expect(res.issues.some((i) => i.message.includes('括號'))).toBe(true);
  });

  it('預先攔截函式內遺漏 global 宣告造成之 UnboundLocalError', () => {
    const buggy = `import passport
spawn_interval = 60
def update():
    if 10 >= spawn_interval:
        spawn_interval = 40
passport.start(None, None)
`;
    const res = lintPassportCode(buggy);
    expect(res.ok).toBe(false);
    expect(res.issues.some((i) => i.message.includes('UnboundLocalError'))).toBe(true);
  });

  it('預先攔截解包賦值遺漏 global 與 range(浮點數) 常見 MicroPython TypeError', () => {
    const unpackAndFloatRange = `import passport
px, py = 10, 20
def on_frame(dt):
    for i in range(0, 10, 0.5):
        pass
    nx = px + 1
    px, py = nx, py + 1
passport.start(on_frame, None)
`;
    const res = lintPassportCode(unpackAndFloatRange);
    expect(res.ok).toBe(false);
    expect(res.issues.some((i) => i.message.includes('range()'))).toBe(true);
    expect(res.issues.some((i) => i.message.includes('global px'))).toBe(true);
  });
});
