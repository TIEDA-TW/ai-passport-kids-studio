import { afterEach, describe, expect, it, vi } from 'vitest';
import { runClientAgentPipeline } from '../src/services/agentPipeline';
import { buildFixBugPrompt } from '../src/services/promptTemplates';
import type { LlmConfig } from '../src/types/app';

describe('agentPipeline (3-step zero-server Mini AI Agent)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('依序執行 1/3 企劃 -> 2/3 程式實作 -> 3/3 模擬試玩自審精修並累計配額', async () => {
    const validStage2Code = `import passport
def on_frame(dt):
    passport.display.clear(passport.CREAM)
    passport.display.show()
passport.start(on_frame, None, fps=20)
`;
    const validStage3Code = `import passport
def on_frame(dt):
    passport.display.gradient_v(0, 0, 240, 320, passport.SKY, passport.CREAM)
    passport.display.text_center("精修版貓咪", 120, passport.BROWN, size=2)
    passport.display.show()
passport.start(on_frame, None, fps=20)
`;

    let callIdx = 0;
    const mockFetch = vi.fn().mockImplementation(async () => {
      callIdx++;
      let payloadText = '';
      if (callIdx === 1) {
        payloadText = JSON.stringify({ title: '跳跳貓', palette_plan: 'SKY+CREAM' });
      } else if (callIdx === 2) {
        payloadText = JSON.stringify({
          app_name: '跳跳貓初版',
          kid_summary: '完成初版程式',
          controls_guide: { up: '調高', down: '調低', ok: '跳' },
          code: validStage2Code,
        });
      } else {
        payloadText = JSON.stringify({
          app_name: '像素跳跳貓',
          kid_summary: '已加上漸層背景與大字體精修！',
          controls_guide: { up: '調高', down: '調低', ok: '跳' },
          code: validStage3Code,
        });
      }
      return {
        ok: true,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: payloadText }] } }],
        }),
      };
    });
    vi.stubGlobal('fetch', mockFetch);

    const cfg: LlmConfig = {
      provider: 'gemini',
      apiKey: 'fake-test-key',
      model: 'gemini-3.8-flash',
      dailyLimit: 40,
    };

    const stepsSeen: number[] = [];
    let usageCount = 0;

    const result = await runClientAgentPipeline({
      config: cfg,
      mode: 'create',
      userIdea: '做一個可愛的跳跳貓遊戲',
      stylePreset: 'cream-pixel',
      onProgress: (ev) => stepsSeen.push(ev.step),
      onUsageIncrement: async () => ++usageCount,
      simRunner: async () => ({
        titlePngBase64: 'AAAA',
        playPngBase64: 'BBBB',
        canvasStats: '覆蓋率 45%',
      }),
    });

    expect(callIdx).toBe(3);
    expect(usageCount).toBe(3);
    expect(stepsSeen).toEqual([1, 2, 3]);
    expect(result.appName).toBe('像素跳跳貓');
    expect(result.code).toContain('gradient_v');
  });

  it('當第 3 步精修意外引入語法/相容性錯誤時，安全退回第 2 步驗證版本', async () => {
    const validStage2Code = `import passport
def on_frame(dt):
    passport.display.clear(passport.CREAM)
    passport.display.show()
passport.start(on_frame, None, fps=20)
`;
    const brokenStage3Code = `import numpy as np\nprint("bad")\n`;

    let callIdx = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => {
        callIdx++;
        const text =
          callIdx === 1
            ? JSON.stringify({ title: '安全測試' })
            : callIdx === 2
              ? JSON.stringify({
                  app_name: '穩健初版',
                  kid_summary: '初版可正常運行',
                  controls_guide: { up: '上', down: '下', ok: '確認' },
                  code: validStage2Code,
                })
              : JSON.stringify({
                  app_name: '壞掉精修版',
                  kid_summary: 'bad',
                  controls_guide: { up: '上', down: '下', ok: '確認' },
                  code: brokenStage3Code,
                });
        return {
          ok: true,
          json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }),
        };
      })
    );

    const result = await runClientAgentPipeline({
      config: {
        provider: 'gemini',
        apiKey: 'fake-test-key',
        model: 'gemini-3.8-flash',
        dailyLimit: 40,
      },
      mode: 'create',
      userIdea: '測試回退保護',
      stylePreset: 'retro-gb',
      simRunner: async () => ({ canvasStats: '覆蓋率 20%' }),
    });

    expect(result.appName).toBe('穩健初版');
    expect(result.code).toBe(validStage2Code);
  });

  it('當第 3 步精修通過 lint 卻在模擬器執行期爆出 TypeError、且自動搶修仍失敗時，退回第 2 步健康版', async () => {
    const validStage2Code = `import passport
def on_frame(dt):
    passport.display.clear(passport.CREAM)
    passport.display.show()
passport.start(on_frame, None, fps=20)
`;
    const crashStage3Code = `import passport
def on_frame(dt):
    passport.display.clear(passport.CREAM)
    x = 1 / 0
passport.start(on_frame, None, fps=20)
`;

    let callIdx = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => {
        callIdx++;
        const text =
          callIdx === 1
            ? JSON.stringify({ title: '執行期護欄測試' })
            : callIdx === 2
              ? JSON.stringify({
                  app_name: '穩健初版',
                  kid_summary: 'ok',
                  controls_guide: { up: '上', down: '下', ok: '確認' },
                  code: validStage2Code,
                })
              : JSON.stringify({
                  app_name: '精修錯行版',
                  kid_summary: 'bad runtime',
                  controls_guide: { up: '上', down: '下', ok: '確認' },
                  code: crashStage3Code,
                });
        return {
          ok: true,
          json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }),
        };
      })
    );

    const result = await runClientAgentPipeline({
      config: {
        provider: 'gemini',
        apiKey: 'fake-test-key',
        model: 'gemini-3.8-flash',
        dailyLimit: 40,
      },
      mode: 'create',
      userIdea: '測試執行期退回保護',
      stylePreset: 'cream-pixel',
      simRunner: async (code) => {
        if (code.includes('1 / 0')) {
          return {
            runtimeError: 'File "<stdin>", line 4, in on_frame\nZeroDivisionError: divide by zero',
            canvasStats: '崩潰',
          };
        }
        return { titlePngBase64: 'AA', playPngBase64: 'BB', canvasStats: '正常' };
      },
    });

    expect(callIdx).toBe(4);
    expect(result.appName).toBe('穩健初版');
    expect(result.code).toBe(validStage2Code);
  });

  it('當第 3 步精修出現執行期錯誤，透過帶行號修復一次即通過模擬器驗證並採用修復版', async () => {
    const validStage2Code = `import passport
def on_frame(dt):
    passport.display.clear(passport.CREAM)
passport.start(on_frame, None, fps=20)
`;
    const brokenStage3Code = `import passport
def on_frame(dt):
    passport.display.clear(passport.CREAM)
    x = 1 / 0
passport.start(on_frame, None, fps=20)
`;
    const repairedCode = `import passport
def on_frame(dt):
    passport.display.scene("ocean", 5)
    passport.display.show()
passport.start(on_frame, None, fps=20)
`;

    let callIdx = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => {
        callIdx++;
        const text =
          callIdx === 1
            ? JSON.stringify({ title: '搶修成功測試' })
            : callIdx === 2
              ? JSON.stringify({
                  app_name: '初版',
                  kid_summary: 'ok',
                  controls_guide: { up: '上', down: '下', ok: '確認' },
                  code: validStage2Code,
                })
              : callIdx === 3
                ? JSON.stringify({
                    app_name: '壞精修版',
                    kid_summary: 'bad',
                    controls_guide: { up: '上', down: '下', ok: '確認' },
                    code: brokenStage3Code,
                  })
                : JSON.stringify({
                    app_name: '搶修完好版',
                    kid_summary: '已修好零錯誤！',
                    controls_guide: { up: '上', down: '下', ok: '確認' },
                    code: repairedCode,
                  });
        return {
          ok: true,
          json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }),
        };
      })
    );

    const result = await runClientAgentPipeline({
      config: {
        provider: 'gemini',
        apiKey: 'fake-test-key',
        model: 'gemini-3.8-flash',
        dailyLimit: 40,
      },
      mode: 'create',
      userIdea: '測試搶修成功',
      stylePreset: 'cream-pixel',
      simRunner: async (code) => {
        if (code.includes('1 / 0')) {
          return {
            runtimeError: 'File "<stdin>", line 4, in on_frame\nZeroDivisionError: divide by zero',
            canvasStats: '崩潰',
          };
        }
        return { titlePngBase64: 'AA', playPngBase64: 'BB', canvasStats: '正常' };
      },
    });

    expect(callIdx).toBe(4);
    expect(result.appName).toBe('搶修完好版');
    expect(result.code).toContain('scene("ocean"');
  });

  it('buildFixBugPrompt 會加上精準行號標記 >>> 與 SDK 速查表', () => {
    const code = ['import passport', 'score = 0', 'def on_frame(dt):', '    d.fx_burst(10, 20)', 'passport.start(on_frame, None)'].join('\n');
    const prompt = buildFixBugPrompt({
      currentCode: code,
      currentName: '小金魚',
      errorTraceback: 'File "<stdin>", line 1, in <module>\nFile "<stdin>", line 4, in on_frame\nTypeError: missing argument',
      existingSvgKeys: ['shark_boss'],
    });
    expect(prompt).toContain('>>> 004 |     d.fx_burst(10, 20)  # <-- 錯誤發生行！');
    expect(prompt).toContain('001 | import passport');
    expect(prompt).toContain('SDK 正確呼叫簽章速查表');
    expect(prompt).toContain('"shark_boss"');
  });
});
