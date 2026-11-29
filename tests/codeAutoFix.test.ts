import { describe, expect, it } from 'vitest';
import { BUILTIN_TEMPLATES } from '../src/data/templates';
import { autoFixPassportCode } from '../src/services/codeAutoFix';

describe('codeAutoFix：確定安全的本地修復', () => {
  it('補上 global（含 class 方法），且修完 lint 通過', () => {
    const code = `import passport
score = 0
lives = 3
def on_frame(dt):
    if score > 10:
        lives -= 1
    score += 1
class Boss:
    def hit(self):
        score += 5
passport.start(on_frame, None)
`;
    const r = autoFixPassportCode(code);
    expect(r.lint.ok).toBe(true);
    expect(r.code).toContain('def on_frame(dt):\n    global lives, score\n    if score > 10:');
    expect(r.code).toContain('    def hit(self):\n        global score\n        score += 5');
    expect(r.applied.length).toBeGreaterThan(0);
  });

  it('range／randint 的除法參數包 int()，保留註解與其他參數', () => {
    const code = `import passport
import random
n = 9
for i in range(0, n / 3):  # 每三個一組
    pass
x = random.randint(0, 240 / 2)
passport.start(None, None)
`;
    const r = autoFixPassportCode(code);
    expect(r.lint.ok).toBe(true);
    expect(r.code).toContain('for i in range(0, int(n / 3)):  # 每三個一組');
    expect(r.code).toContain('x = random.randint(0, int(240 / 2))');
  });

  it('整數值的浮點常值包 int()', () => {
    const r = autoFixPassportCode('import passport\nfor i in range(10.0):\n    pass\npassport.start(None, None)\n');
    expect(r.code).toContain('range(int(10.0))');
    expect(r.lint.ok).toBe(true);
  });

  it('補 import random 與 d = passport.display', () => {
    const r = autoFixPassportCode('import passport\nx = random.randint(1, 3)\nd.clear()\npassport.start(None, None)\n');
    expect(r.lint.ok).toBe(true);
    expect(r.code.startsWith('import passport\nimport random\nd = passport.display\n')).toBe(true);
  });

  it('補 import passport', () => {
    const r = autoFixPassportCode('passport.display.clear()\npassport.start(None, None)\n');
    expect(r.code.startsWith('import passport\n')).toBe(true);
    expect(r.lint.ok).toBe(true);
  });
});

describe('codeAutoFix：不應修改的反例', () => {
  it('健康程式（含 6 個內建範本）原封不動', () => {
    for (const tpl of BUILTIN_TEMPLATES) {
      const r = autoFixPassportCode(tpl.code);
      expect(r.changed, tpl.name).toBe(false);
    }
  });

  it('非整數的浮點常值步長（range(0, 10, 0.5)）不修：int(0.5)=0 只會變成另一種錯誤', () => {
    const code = 'import passport\nfor i in range(0, 10, 0.5):\n    pass\npassport.start(None, None)\n';
    const r = autoFixPassportCode(code);
    expect(r.code).toBe(code);
    expect(r.lint.ok).toBe(false);
  });

  it('只賦值不讀取（可能是刻意的區域變數）不自動加 global', () => {
    const code = 'import passport\nstate = "title"\ndef on_button(b, e):\n    state = "play"\npassport.start(None, on_button)\n';
    const r = autoFixPassportCode(code);
    expect(r.code).toBe(code);
    expect(r.lint.ok).toBe(true);
    expect(r.lint.issues.some((i) => i.rule === 'shadow-global')).toBe(true);
  });

  it('字串裡的 range(n / 2) 不會被改', () => {
    const code = 'import passport\nd = passport.display\nd.text("range(n / 2)", 0, 0)\npassport.start(None, None)\n';
    expect(autoFixPassportCode(code).changed).toBe(false);
  });

  it('同一行含字串時不改寫該行（交給 LLM，避免動到字串內容）', () => {
    const code = 'import passport\nn = 4\nfor i in range(n / 2): print("x")\npassport.start(None, None)\n';
    const r = autoFixPassportCode(code);
    expect(r.code).toBe(code);
  });

  it('單行函式主體（def f(): x += 1）不插入 global', () => {
    const code = 'import passport\nx = 0\ndef f(): x += 1\npassport.start(None, None)\n';
    expect(autoFixPassportCode(code).code).toBe(code);
  });

  it('不支援的模組（import numpy）不會被自動刪掉', () => {
    const code = 'import passport\nimport numpy\npassport.start(None, None)\n';
    const r = autoFixPassportCode(code);
    expect(r.code).toBe(code);
    expect(r.lint.ok).toBe(false);
  });
});
