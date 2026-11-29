import { describe, expect, it } from 'vitest';
import { applyPatchText, applySearchReplaceBlocks, parseSearchReplaceBlocks } from '../src/services/patchApply';

const CODE = `import passport
d = passport.display
score = 0
def on_frame(dt):
    global score
    d.clear(passport.BLACK)
    d.text("分數", 0, 0)
    d.show()
def on_button(btn, ev):
    global score
    d.show()
passport.start(on_frame, on_button)`;

const block = (s: string, r: string) => `<<<<<<< SEARCH\n${s}\n=======\n${r}\n>>>>>>> REPLACE`;

describe('patchApply', () => {
  it('解析多個區塊（含 ```json 中繼資料與說明文字）', () => {
    const text = `\`\`\`json\n{"kid_summary":"ok"}\n\`\`\`\n說明\n${block('a', 'b')}\n中間文字\n${block('c', 'd\ne')}`;
    expect(parseSearchReplaceBlocks(text)).toEqual([
      { search: 'a', replace: 'b' },
      { search: 'c', replace: 'd\ne' },
    ]);
  });

  it('完全相同的唯一片段：只改那幾行', () => {
    const r = applyPatchText(CODE, block('    d.clear(passport.BLACK)', '    d.clear(passport.CREAM)'));
    expect(r.ok).toBe(true);
    expect(r.code).toContain('d.clear(passport.CREAM)');
    expect(r.code.split('\n').length).toBe(CODE.split('\n').length);
  });

  it('容忍行尾空白差異', () => {
    const r = applyPatchText(CODE, block('    d.text("分數", 0, 0)   ', '    d.text("得分", 0, 0)'));
    expect(r.ok).toBe(true);
    expect(r.code).toContain('d.text("得分", 0, 0)');
  });

  it('容忍縮排差異並依實際縮排平移新程式', () => {
    const r = applyPatchText(CODE, block('d.clear(passport.BLACK)\nd.text("分數", 0, 0)', 'd.clear(passport.SKY)\nif score > 3:\n    d.text("厲害", 0, 0)'));
    expect(r.ok).toBe(true);
    expect(r.code).toContain('    d.clear(passport.SKY)\n    if score > 3:\n        d.text("厲害", 0, 0)');
  });

  it('容忍 LLM 把提示詞的行號前綴與錯行標記一起抄進來', () => {
    const r = applyPatchText(CODE, block('>>> 006 |     d.clear(passport.BLACK)  # <-- 錯誤發生行！', '    006 |     d.clear(passport.MINT)'));
    expect(r.ok).toBe(true);
    expect(r.code).toContain('    d.clear(passport.MINT)');
  });

  it('多處相符（不唯一）視為失敗，不亂改', () => {
    const r = applyPatchText(CODE, block('    d.show()', '    d.show()\n    pass'));
    expect(r.ok).toBe(false);
    expect(r.error).toContain('不只一次');
    expect(r.code).toBe(CODE);
  });

  it('找不到片段視為失敗；任一區塊失敗就整體不套用', () => {
    const r = applySearchReplaceBlocks(CODE, [
      { search: '    d.clear(passport.BLACK)', replace: '    d.clear(passport.RED)' },
      { search: 'not here', replace: 'x' },
    ]);
    expect(r.ok).toBe(false);
    expect(r.failedIndex).toBe(1);
    expect(r.code).toBe(CODE);
  });

  it('空的 SEARCH 或沒有區塊都失敗', () => {
    expect(applyPatchText(CODE, block('', 'x')).ok).toBe(false);
    expect(applyPatchText(CODE, '沒有補丁').ok).toBe(false);
  });

  it('可以刪除程式（REPLACE 為空）', () => {
    const r = applyPatchText(CODE, block('    d.text("分數", 0, 0)', ''));
    expect(r.ok).toBe(true);
    expect(r.code).not.toContain('分數');
  });
});
