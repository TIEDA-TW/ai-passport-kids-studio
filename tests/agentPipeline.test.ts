import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PipelineCancelledError,
  QuotaExhaustedError,
  rescueCodeFromRawText,
  runClientAgentPipeline,
  runFastGeneration,
  runFixBugGeneration,
  verifyAndAutoRepairCode,
  type HeadlessSimReport,
} from '../src/services/agentPipeline';
import { LlmError } from '../src/services/llmClient';
import { buildFixBugPrompt } from '../src/services/promptTemplates';
import type { LlmConfig } from '../src/types/app';

// ---- 測試工具：可程式化的假 LLM（Gemini／OpenAI 相容格式）與假模擬器 ----

const GEMINI: LlmConfig = { provider: 'gemini', apiKey: 'fake-test-key', model: 'gemini-3.8-flash', dailyLimit: 40 };
const DEEPSEEK: LlmConfig = { provider: 'deepseek', apiKey: 'fake-test-key', model: 'deepseek-chat', dailyLimit: 40 };

const GOOD = `import passport
d = passport.display
def on_frame(dt):
    d.clear(passport.CREAM)
    d.text_center("Hi", 120)
    d.show()
passport.start(on_frame, None, fps=20)
`;
const POLISHED = `import passport
d = passport.display
def on_frame(dt):
    d.gradient_v(0, 0, 240, 320, passport.SKY, passport.CREAM)
    d.text_center("精修版", 120, passport.BROWN, size=2)
    d.show()
passport.start(on_frame, None, fps=20)
`;
const CRASH = `import passport
d = passport.display
def on_frame(dt):
    d.clear(passport.CREAM)
    x = 1 / 0
passport.start(on_frame, None, fps=20)
`;

function fenced(meta: Record<string, unknown>, code: string): string {
  return `\`\`\`json\n${JSON.stringify(meta)}\n\`\`\`\n\`\`\`python\n${code}\`\`\``;
}
const meta = (name: string) => ({ app_name: name, kid_summary: `${name}好好玩`, controls_guide: { up: '上', down: '下', ok: '跳' } });

type Reply = string | Error;
interface FakeLlm {
  fetch: ReturnType<typeof vi.fn>;
  bodies: Array<Record<string, unknown>>;
  prompts: string[];
}

function installFakeLlm(provider: 'gemini' | 'openai', replies: Reply[]): FakeLlm {
  const bodies: Array<Record<string, unknown>> = [];
  const prompts: string[] = [];
  let i = 0;
  const fetchFn = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    bodies.push(body);
    if (provider === 'gemini') {
      const c = body.contents as Array<{ parts: Array<{ text?: string }> }>;
      prompts.push(c[0].parts[0].text || '');
    } else {
      const m = body.messages as Array<{ content: unknown }>;
      const content = m[1].content;
      prompts.push(typeof content === 'string' ? content : JSON.stringify(content));
    }
    const reply = replies[Math.min(i, replies.length - 1)];
    i++;
    if (reply instanceof Error) throw reply;
    const json =
      provider === 'gemini'
        ? { candidates: [{ content: { parts: [{ text: reply }] }, finishReason: 'STOP' }] }
        : { choices: [{ message: { content: reply }, finish_reason: 'stop' }] };
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => json, text: async () => '' };
  });
  vi.stubGlobal('fetch', fetchFn);
  return { fetch: fetchFn, bodies, prompts };
}

const healthySim = async (): Promise<HeadlessSimReport> => ({ titlePngBase64: 'AA', playPngBase64: 'BB', canvasStats: '正常', ran: true });
const crashOn = (marker: string) => async (code: string): Promise<HeadlessSimReport> =>
  code.includes(marker)
    ? { runtimeError: 'File "<stdin>", line 5, in on_frame\nZeroDivisionError: divide by zero', canvasStats: '崩潰', ran: true }
    : { titlePngBase64: 'AA', playPngBase64: 'BB', canvasStats: '正常', ran: true };

function counter() {
  let n = 0;
  return { inc: async () => ++n, get: () => n };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('agentPipeline：呼叫次數與條件式精修', () => {
  it('Gemini（看得懂圖）全新創作：企劃＋實作合併 1 次 + 截圖精修 1 次 = 2 次，並回報 verified', async () => {
    const llm = installFakeLlm('gemini', [fenced(meta('跳跳貓初版'), GOOD), fenced(meta('像素跳跳貓'), POLISHED)]);
    const usage = counter();
    const steps: number[] = [];
    const result = await runClientAgentPipeline({
      config: GEMINI,
      mode: 'create',
      userIdea: '做一個可愛的跳跳貓遊戲',
      stylePreset: 'cream-pixel',
      onProgress: (ev) => steps.push(ev.step),
      onUsageIncrement: usage.inc,
      simRunner: healthySim,
    });
    expect(llm.fetch).toHaveBeenCalledTimes(2);
    expect(usage.get()).toBe(2);
    expect([...new Set(steps)]).toEqual([1, 2, 3]);
    expect(result.appName).toBe('像素跳跳貓');
    expect(result.code).toContain('gradient_v');
    expect(result.verified).toBe(true);
  });

  it('DeepSeek（純文字模型）且草稿健康：略過精修，只要 1 次呼叫', async () => {
    const llm = installFakeLlm('openai', [fenced(meta('貓咪'), GOOD), fenced(meta('不該被呼叫'), POLISHED)]);
    const result = await runClientAgentPipeline({ config: DEEPSEEK, mode: 'create', userIdea: '貓咪', stylePreset: 'retro-gb', simRunner: healthySim });
    expect(llm.fetch).toHaveBeenCalledTimes(1);
    expect(result.verified).toBe(true);
    expect(result.appName).toBe('貓咪');
    // 文字模式：不送 response_format=json_object
    expect(llm.bodies[0].response_format).toBeUndefined();
  });

  it('iterate 修改：不做獨立企劃也不精修，Gemini 也只要 1 次', async () => {
    const llm = installFakeLlm('gemini', [fenced(meta('改好了'), POLISHED)]);
    const result = await runClientAgentPipeline({
      config: GEMINI,
      mode: 'iterate',
      userIdea: '背景改成漸層',
      currentCode: GOOD,
      currentName: '貓咪',
      stylePreset: 'cream-pixel',
      simRunner: healthySim,
    });
    expect(llm.fetch).toHaveBeenCalledTimes(1);
    expect(result.verified).toBe(true);
  });

  it('精修版在模擬器爆錯：補丁修一次失敗後安全退回已驗證的草稿（verified=true 並附提醒）', async () => {
    const brokenPolish = POLISHED.replace('d.show()', 'x = 1 / 0\n    d.show()');
    const llm = installFakeLlm('gemini', [
      fenced(meta('初版'), GOOD),
      fenced(meta('壞精修'), brokenPolish),
      '```json\n{"kid_summary":"修好了"}\n```\n<<<<<<< SEARCH\n不存在的行\n=======\nx = 1\n>>>>>>> REPLACE',
      fenced(meta('仍然壞'), brokenPolish),
    ]);
    const result = await runClientAgentPipeline({ config: GEMINI, mode: 'create', userIdea: '測試退回', stylePreset: 'cream-pixel', simRunner: crashOn('1 / 0') });
    expect(llm.fetch).toHaveBeenCalledTimes(4);
    expect(result.appName).toBe('初版');
    expect(result.code.trimEnd()).toBe(GOOD.trimEnd());
    expect(result.verified).toBe(true);
    expect(result.warnings?.some((w) => w.includes('精修版沒有通過'))).toBe(true);
  });

  it('草稿有執行期錯誤：用 SEARCH/REPLACE 補丁修好（只改一行），verified=true', async () => {
    const llm = installFakeLlm('openai', [
      fenced(meta('會當機'), CRASH),
      '```json\n{"kid_summary":"把除以零的地方修好了"}\n```\n<<<<<<< SEARCH\n    x = 1 / 0\n=======\n    x = 1\n>>>>>>> REPLACE',
    ]);
    const result = await runClientAgentPipeline({ config: DEEPSEEK, mode: 'create', userIdea: '測試', stylePreset: 'cream-pixel', simRunner: crashOn('1 / 0') });
    expect(llm.fetch).toHaveBeenCalledTimes(2);
    expect(result.verified).toBe(true);
    expect(result.code).toContain('    x = 1\n');
    expect(result.code).not.toContain('1 / 0');
    expect(result.kidSummary).toBe('把除以零的地方修好了');
    expect(llm.prompts[1]).toContain('SEARCH');
  });

  it('修復一直失敗：回傳已知有問題的草稿但 verified=false 並附 warnings（不再假裝成功）', async () => {
    installFakeLlm('openai', [fenced(meta('會當機'), CRASH)]);
    const result = await runClientAgentPipeline({ config: DEEPSEEK, mode: 'create', userIdea: '測試', stylePreset: 'cream-pixel', simRunner: crashOn('1 / 0') });
    expect(result.verified).toBe(false);
    expect(result.warnings && result.warnings.length).toBeGreaterThan(0);
    expect(result.code).toContain('def on_frame');
  });

  it('本地自動修復能處理的問題（缺 global）不呼叫 LLM', async () => {
    const missingGlobal = `import passport
score = 0
def on_frame(dt):
    score += 1
    passport.display.show()
passport.start(on_frame, None, fps=20)
`;
    const llm = installFakeLlm('openai', [fenced(meta('計分'), missingGlobal)]);
    const result = await runClientAgentPipeline({ config: DEEPSEEK, mode: 'create', userIdea: '計分', stylePreset: 'cream-pixel', simRunner: healthySim });
    expect(llm.fetch).toHaveBeenCalledTimes(1);
    expect(result.verified).toBe(true);
    expect(result.code).toContain('    global score\n    score += 1');
  });

  it('模擬器沒有真的跑起來（ran=false）：不花 API 修，但 verified=false', async () => {
    const llm = installFakeLlm('openai', [fenced(meta('貓'), GOOD)]);
    const result = await runClientAgentPipeline({
      config: DEEPSEEK,
      mode: 'create',
      userIdea: '貓',
      stylePreset: 'cream-pixel',
      simRunner: async () => ({ canvasStats: '非瀏覽器環境', ran: false }),
    });
    expect(llm.fetch).toHaveBeenCalledTimes(1);
    expect(result.verified).toBe(false);
  });
});

describe('agentPipeline：錯誤、額度與取消', () => {
  it('精修階段連線失敗：不丟棄已付費的草稿（舊版會直接丟出「連線失敗」）', async () => {
    const llm = installFakeLlm('gemini', [fenced(meta('初版'), GOOD), new TypeError('Failed to fetch')]);
    const result = await runClientAgentPipeline({ config: GEMINI, mode: 'create', userIdea: '貓', stylePreset: 'cream-pixel', simRunner: healthySim });
    // 第 2 次呼叫在 llmClient 內重試 2 次（共 3 次 fetch），管線本身不再疊加重試
    expect(llm.fetch).toHaveBeenCalledTimes(4);
    expect(result.appName).toBe('初版');
    expect(result.verified).toBe(true);
    expect(result.warnings?.some((w) => w.includes('連線問題'))).toBe(true);
  }, 15000);

  it('第一次呼叫就連線失敗、沒有草稿：拋出原本的 LlmError（kind=network），不改成泛用訊息', async () => {
    installFakeLlm('openai', [new TypeError('Failed to fetch')]);
    const err = await runClientAgentPipeline({ config: DEEPSEEK, mode: 'create', userIdea: '貓', stylePreset: 'cream-pixel', simRunner: healthySim }).catch((e) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).kind).toBe('network');
  }, 15000);

  it('額度在中途用完：每次呼叫前檢查 canContinue，用完就以目前最好的版本收尾', async () => {
    const llm = installFakeLlm('openai', [fenced(meta('會當機'), CRASH), fenced(meta('不會被呼叫'), GOOD)]);
    let allowed = 1;
    const result = await runClientAgentPipeline({
      config: DEEPSEEK,
      mode: 'create',
      userIdea: '貓',
      stylePreset: 'cream-pixel',
      simRunner: crashOn('1 / 0'),
      canContinue: async () => allowed-- > 0,
    });
    expect(llm.fetch).toHaveBeenCalledTimes(1);
    expect(result.verified).toBe(false);
    expect(result.code).toContain('1 / 0');
    expect(result.warnings?.some((w) => w.includes('額度'))).toBe(true);
  });

  it('一開始就沒有額度：拋出 QuotaExhaustedError，且不發出任何請求', async () => {
    const llm = installFakeLlm('openai', [fenced(meta('x'), GOOD)]);
    const err = await runClientAgentPipeline({
      config: DEEPSEEK,
      mode: 'create',
      userIdea: '貓',
      stylePreset: 'cream-pixel',
      simRunner: healthySim,
      canContinue: async () => false,
    }).catch((e) => e);
    expect(err).toBeInstanceOf(QuotaExhaustedError);
    expect(llm.fetch).not.toHaveBeenCalled();
  });

  it('以「實際發出的請求」計次：解析失敗的回答也算一次，並自動重問一次', async () => {
    const llm = installFakeLlm('openai', ['我不太懂你的意思，可以再說一次嗎？', fenced(meta('貓'), GOOD)]);
    const usage = counter();
    const result = await runClientAgentPipeline({ config: DEEPSEEK, mode: 'create', userIdea: '貓', stylePreset: 'cream-pixel', simRunner: healthySim, onUsageIncrement: usage.inc });
    expect(llm.fetch).toHaveBeenCalledTimes(2);
    expect(usage.get()).toBe(2);
    expect(result.verified).toBe(true);
  });

  it('單次管線呼叫上限 maxCalls 生效', async () => {
    const llm = installFakeLlm('openai', [fenced(meta('會當機'), CRASH)]);
    const result = await runClientAgentPipeline({ config: DEEPSEEK, mode: 'create', userIdea: '貓', stylePreset: 'cream-pixel', simRunner: crashOn('1 / 0'), maxCalls: 2 });
    expect(llm.fetch).toHaveBeenCalledTimes(2);
    expect(result.verified).toBe(false);
  });

  it('取消：已有草稿時回傳草稿（cancelled=true、verified=false），不再發出請求', async () => {
    const llm = installFakeLlm('gemini', [fenced(meta('初版'), CRASH), fenced(meta('x'), GOOD)]);
    const controller = new AbortController();
    const result = await runClientAgentPipeline({
      config: GEMINI,
      mode: 'create',
      userIdea: '貓',
      stylePreset: 'cream-pixel',
      signal: controller.signal,
      simRunner: async (code) => {
        controller.abort();
        return crashOn('1 / 0')(code);
      },
    });
    expect(llm.fetch).toHaveBeenCalledTimes(1);
    expect(result.cancelled).toBe(true);
    expect(result.verified).toBe(false);
    expect(result.appName).toBe('初版');
  });

  it('取消：還沒有草稿時拋出可辨識的 PipelineCancelledError', async () => {
    const llm = installFakeLlm('gemini', [fenced(meta('x'), GOOD)]);
    const controller = new AbortController();
    controller.abort();
    const err = await runClientAgentPipeline({ config: GEMINI, mode: 'create', userIdea: '貓', stylePreset: 'cream-pixel', signal: controller.signal, simRunner: healthySim }).catch((e) => e);
    expect(err).toBeInstanceOf(PipelineCancelledError);
    expect(llm.fetch).not.toHaveBeenCalled();
  });

  it('signal 會傳到 fetch（llmClient 的取消支援）', async () => {
    const llm = installFakeLlm('openai', [fenced(meta('x'), GOOD)]);
    const controller = new AbortController();
    await runClientAgentPipeline({ config: DEEPSEEK, mode: 'create', userIdea: '貓', stylePreset: 'cream-pixel', signal: controller.signal, simRunner: healthySim });
    const init = llm.fetch.mock.calls[0][1] as RequestInit;
    expect(init.signal).toBeDefined();
  });
});

describe('agentPipeline：語言、護欄與輸出格式', () => {
  it('outputLocale=en 進到提示詞；系統提示改用「小 JSON + python 區塊」並以文字模式請求；Gemini 帶 safetySettings', async () => {
    const llm = installFakeLlm('gemini', [fenced(meta('Cat Jump'), GOOD)]);
    await runClientAgentPipeline({ config: GEMINI, mode: 'create', userIdea: 'a jumping cat', stylePreset: 'cream-pixel', outputLocale: 'en', simRunner: healthySim, polishStage: 'never' });
    expect(llm.prompts[0]).toContain('English');
    expect(llm.prompts[0]).toContain('<kid_data label="遊戲願望">\na jumping cat\n</kid_data>');
    const body = llm.bodies[0];
    const sys = (body.systemInstruction as { parts: Array<{ text: string }> }).parts[0].text;
    expect(sys.indexOf('最優先：兒童安全規則')).toBeLessThan(sys.indexOf('硬體與執行環境規格'));
    expect(sys).toContain('```python');
    expect((body.generationConfig as Record<string, unknown>).responseMimeType).toBeUndefined();
    expect(Array.isArray(body.safetySettings)).toBe(true);
  });

  it('預設語言為繁體中文', async () => {
    const llm = installFakeLlm('openai', [fenced(meta('貓'), GOOD)]);
    await runClientAgentPipeline({ config: DEEPSEEK, mode: 'create', userIdea: '貓', stylePreset: 'cream-pixel', simRunner: healthySim });
    expect(llm.prompts[0]).toContain('【輸出語言：繁體中文】');
  });

  it('LLM 回傳不適合兒童的 app_name：換成中性名稱並加 warnings', async () => {
    installFakeLlm('openai', [fenced({ ...meta('x'), app_name: '血腥屠殺王' }, GOOD)]);
    const result = await runClientAgentPipeline({ config: DEEPSEEK, mode: 'create', userIdea: '打怪獸', stylePreset: 'cream-pixel', simRunner: healthySim });
    expect(result.appName).toBe('我的新遊戲');
    expect(result.warnings?.some((w) => w.includes('作品名稱'))).toBe(true);
  });

  it('解析失敗時的本地容錯：從被跳脫的 code 字串救回程式', () => {
    const raw = '{"app_name": "x", "code": "import passport\\nd = passport.display\\nd.show()\\n"';
    expect(rescueCodeFromRawText(raw)).toContain('import passport\nd = passport.display');
    expect(rescueCodeFromRawText('沒有程式')).toBeNull();
  });
});

describe('快速模式與修 Bug', () => {
  it('verifyAndAutoRepairCode：健康程式 0 次呼叫、verified=true；回傳結果也帶 verified', async () => {
    const llm = installFakeLlm('openai', [fenced(meta('x'), GOOD)]);
    const outcome = await verifyAndAutoRepairCode({
      config: DEEPSEEK,
      initialResult: { appName: '貓', kidSummary: 's', controlsGuide: { up: 'u', down: 'd', ok: 'o' }, code: GOOD },
      simRunner: healthySim,
    });
    expect(llm.fetch).not.toHaveBeenCalled();
    expect(outcome.verified).toBe(true);
    expect(outcome.result.verified).toBe(true);
  });

  it('verifyAndAutoRepairCode：修復請求連線失敗時保留原版本（verified=false），不拋錯', async () => {
    installFakeLlm('openai', [new TypeError('Failed to fetch')]);
    const outcome = await verifyAndAutoRepairCode({
      config: DEEPSEEK,
      initialResult: { appName: '貓', kidSummary: 's', controlsGuide: { up: 'u', down: 'd', ok: 'o' }, code: CRASH },
      simRunner: crashOn('1 / 0'),
      maxRetries: 1,
    });
    expect(outcome.verified).toBe(false);
    expect(outcome.result.code).toBe(CRASH);
    expect(outcome.result.warnings?.length).toBeGreaterThan(0);
  }, 15000);

  it('runFastGeneration（create）：1 次呼叫，outputLocale 進到提示詞', async () => {
    const llm = installFakeLlm('openai', [fenced(meta('ねこ'), GOOD)]);
    const result = await runFastGeneration({ config: DEEPSEEK, mode: 'create', userIdea: 'ねこのゲーム', stylePreset: 'cream-pixel', outputLocale: 'ja', simRunner: healthySim });
    expect(llm.fetch).toHaveBeenCalledTimes(1);
    expect(llm.prompts[0]).toContain('日本語');
    expect(result.verified).toBe(true);
  });

  it('runFastGeneration（iterate 小修改）走補丁：保留其他程式與舊的按鍵說明', async () => {
    const llm = installFakeLlm('openai', [
      '```json\n{"kid_summary":"字變大了"}\n```\n<<<<<<< SEARCH\n    d.text_center("Hi", 120)\n=======\n    d.text_center("Hi", 120, size=2)\n>>>>>>> REPLACE',
    ]);
    const result = await runFastGeneration({
      config: DEEPSEEK,
      mode: 'iterate',
      userIdea: '字變大一點',
      currentCode: GOOD,
      currentName: '貓',
      currentControlsGuide: { up: '飛', down: '蹲', ok: '跳' },
      stylePreset: 'cream-pixel',
      simRunner: healthySim,
    });
    expect(llm.fetch).toHaveBeenCalledTimes(1);
    expect(llm.prompts[0]).toContain('SEARCH');
    expect(result.code).toContain('size=2');
    expect(result.code).toContain('passport.start(on_frame');
    expect(result.controlsGuide.up).toBe('飛');
    expect(result.verified).toBe(true);
  });

  it('runFixBugGeneration：補丁套用失敗時改要求完整檔案（共 2 次），最後 verified=true', async () => {
    const llm = installFakeLlm('openai', [
      '<<<<<<< SEARCH\n這行不存在\n=======\nx\n>>>>>>> REPLACE',
      fenced(meta('修好了'), GOOD),
    ]);
    const result = await runFixBugGeneration({
      config: DEEPSEEK,
      currentCode: CRASH,
      currentName: '貓',
      errorTraceback: 'File "<stdin>", line 5, in on_frame\nZeroDivisionError: divide by zero',
      simRunner: crashOn('1 / 0'),
    });
    expect(llm.fetch).toHaveBeenCalledTimes(2);
    expect(result.verified).toBe(true);
    expect(result.code.trimEnd()).toBe(GOOD.trimEnd());
  });

  it('buildFixBugPrompt 會加上精準行號標記 >>> 與 SDK 速查表；patch 模式附上 SEARCH/REPLACE 格式', () => {
    const code = ['import passport', 'score = 0', 'def on_frame(dt):', '    d.fx_burst(10, 20)', 'passport.start(on_frame, None)'].join('\n');
    const base = {
      currentCode: code,
      currentName: '小金魚',
      errorTraceback: 'File "<stdin>", line 1, in <module>\nFile "<stdin>", line 4, in on_frame\nTypeError: missing argument',
      existingSvgKeys: ['shark_boss'],
    };
    const prompt = buildFixBugPrompt(base);
    expect(prompt).toContain('>>> 004 |     d.fx_burst(10, 20)  # <-- 錯誤發生行！');
    expect(prompt).toContain('001 | import passport');
    expect(prompt).toContain('SDK 正確呼叫簽章速查表');
    expect(prompt).toContain('"shark_boss"');
    expect(prompt).not.toContain('<<<<<<< SEARCH');
    expect(buildFixBugPrompt({ ...base, responseMode: 'patch' })).toContain('<<<<<<< SEARCH');
  });
});
