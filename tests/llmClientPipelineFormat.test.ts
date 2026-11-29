import { afterEach, describe, expect, it, vi } from 'vitest';
import { callLlmRawTextDetailed, GEMINI_SAFETY_SETTINGS, parseLlmJsonResponse } from '../src/services/llmClient';
import type { LlmConfig } from '../src/types/app';

// AI 管線工程師對 llmClient 的最小修改：responseFormat 選項、Gemini safetySettings、「小 JSON + python 區塊」解析

function stubFetch(provider: 'gemini' | 'openai') {
  const bodies: Array<Record<string, unknown>> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(async (_u: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      const json =
        provider === 'gemini'
          ? { candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] }
          : { choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] };
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => json, text: async () => '' };
    })
  );
  return bodies;
}

afterEach(() => vi.unstubAllGlobals());

const gemini: LlmConfig = { provider: 'gemini', apiKey: 'k', model: 'gemini-3.8-flash', dailyLimit: 10 };
const deepseek: LlmConfig = { provider: 'deepseek', apiKey: 'k', model: 'deepseek-chat', dailyLimit: 10 };

describe('responseFormat 與 safetySettings', () => {
  it('Gemini 預設仍用 JSON 模式，並帶上四類 BLOCK_MEDIUM_AND_ABOVE 安全設定', async () => {
    const bodies = stubFetch('gemini');
    await callLlmRawTextDetailed(gemini, 'hi');
    expect((bodies[0].generationConfig as Record<string, unknown>).responseMimeType).toBe('application/json');
    expect(bodies[0].safetySettings).toEqual(GEMINI_SAFETY_SETTINGS);
    expect(GEMINI_SAFETY_SETTINGS.map((s) => s.category)).toEqual([
      'HARM_CATEGORY_HARASSMENT',
      'HARM_CATEGORY_HATE_SPEECH',
      'HARM_CATEGORY_SEXUALLY_EXPLICIT',
      'HARM_CATEGORY_DANGEROUS_CONTENT',
    ]);
    expect(GEMINI_SAFETY_SETTINGS.every((s) => s.threshold === 'BLOCK_MEDIUM_AND_ABOVE')).toBe(true);
  });

  it("responseFormat: 'text' 不強制 JSON（Gemini 與 DeepSeek）", async () => {
    const g = stubFetch('gemini');
    await callLlmRawTextDetailed(gemini, 'hi', { responseFormat: 'text' });
    expect((g[0].generationConfig as Record<string, unknown>).responseMimeType).toBeUndefined();
    vi.unstubAllGlobals();
    const d = stubFetch('openai');
    await callLlmRawTextDetailed(deepseek, 'hi', { responseFormat: 'text' });
    expect(d[0].response_format).toBeUndefined();
    await callLlmRawTextDetailed(deepseek, 'hi');
    expect(d[1].response_format).toEqual({ type: 'json_object' });
  });
});

describe('小 JSON 中繼資料 + 獨立 python 區塊', () => {
  it('中繼資料取自 JSON、程式取自 python 區塊（程式內的 dict 不會被誤認為中繼資料）', () => {
    const raw = [
      '```json',
      '{"app_name": "跳跳貓", "kid_summary": "按 OK 跳", "controls_guide": {"up": "上", "down": "下", "ok": "跳"}}',
      '```',
      '```python',
      'import passport',
      'CFG = {"app_name": "錯的", "speed": 3}',
      'msg = "他說：\\"你好\\""',
      'passport.start(None, None)',
      '```',
    ].join('\n');
    const r = parseLlmJsonResponse(raw);
    expect(r.appName).toBe('跳跳貓');
    expect(r.controlsGuide.ok).toBe('跳');
    expect(r.code).toContain('CFG = {"app_name": "錯的", "speed": 3}');
    expect(r.code).toContain('msg = "他說：\\"你好\\""');
  });

  it('程式區塊在 JSON 之前也可以', () => {
    const raw = '```python\nimport passport\nX = {"a": 1}\n```\n```json\n{"app_name": "B"}\n```';
    const r = parseLlmJsonResponse(raw);
    expect(r.appName).toBe('B');
    expect(r.code).toContain('X = {"a": 1}');
  });

  it('舊格式（code 在 JSON 內）仍以 JSON 為準', () => {
    const r = parseLlmJsonResponse(JSON.stringify({ app_name: 'A', kid_summary: 's', controls_guide: {}, code: 'import passport\n' }));
    expect(r.appName).toBe('A');
    expect(r.code).toBe('import passport\n');
  });
});
