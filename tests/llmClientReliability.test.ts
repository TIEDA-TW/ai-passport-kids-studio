import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LlmConfig } from '../src/types/app';
import {
  LlmError,
  LlmResponseParseError,
  PROVIDER_PRESETS,
  callLlmRawText,
  callLlmRawTextDetailed,
  extractJsonText,
  generatePassportCode,
  getLastLlmUsage,
  parseLlmJsonResponse,
  parseRetryAfterMs,
  providerSupportsVision,
  testLlmConnection,
  validateLlmBaseUrl,
} from '../src/services/llmClient';

// 可靠性測試：逾時／取消／重試、finishReason、token 用量、JSON 容錯與端點守門

function jsonResponse(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}) {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
}

const GEMINI: LlmConfig = { provider: 'gemini', apiKey: 'g-key', model: 'gemini-3.8-flash', dailyLimit: 40 };
const OPENAI: LlmConfig = { provider: 'openai', apiKey: 'sk-test', model: 'gpt-4o-mini', dailyLimit: 40 };

const GOOD_JSON = JSON.stringify({
  app_name: '測試',
  kid_summary: '好',
  controls_guide: { up: 'u', down: 'd', ok: 'o' },
  code: 'import passport\npassport.start(None, None)',
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('重試與 Retry-After', () => {
  it('429 → 依 Retry-After 重試後成功', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'busy' }, { status: 429, headers: { 'Retry-After': '0' } }))
      .mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] }));
    vi.stubGlobal('fetch', fetchMock);
    const text = await callLlmRawText(OPENAI, 'hi', { retryBaseDelayMs: 0 });
    expect(text).toBe('OK');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('503 連續失敗超過重試次數 → 回傳友善錯誤', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse({}, { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(callLlmRawText(OPENAI, 'hi', { retryBaseDelayMs: 0, maxRetries: 2 })).rejects.toThrow(/503/);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('400 不重試', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse({}, { status: 400 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(callLlmRawText(OPENAI, 'hi', { retryBaseDelayMs: 0 })).rejects.toThrow(/400/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('網路錯誤（TypeError）會重試', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: 'OK' } }] }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await callLlmRawText(OPENAI, 'hi', { retryBaseDelayMs: 0 })).toBe('OK');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('parseRetryAfterMs 支援秒數與 HTTP 日期', () => {
    expect(parseRetryAfterMs('3')).toBe(3000);
    const now = Date.parse('2026-01-01T00:00:00Z');
    expect(parseRetryAfterMs('Thu, 01 Jan 2026 00:00:05 GMT', now)).toBe(5000);
    expect(parseRetryAfterMs('garbage')).toBeNull();
    expect(parseRetryAfterMs(null)).toBeNull();
  });
});

describe('逾時與取消', () => {
  function hangingFetch() {
    return vi.fn().mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        })
    );
  }

  it('逾時拋出 timeout 且不重試', async () => {
    const fetchMock = hangingFetch();
    vi.stubGlobal('fetch', fetchMock);
    const err = await callLlmRawText(OPENAI, 'hi', { timeoutMs: 20 }).catch((e) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).kind).toBe('timeout');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('外部 AbortSignal 可取消，且不重試', async () => {
    const fetchMock = hangingFetch();
    vi.stubGlobal('fetch', fetchMock);
    const ctrl = new AbortController();
    const p = callLlmRawText(OPENAI, 'hi', { signal: ctrl.signal });
    setTimeout(() => ctrl.abort(), 10);
    const err = await p.catch((e) => e);
    expect((err as LlmError).kind).toBe('aborted');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('已取消的 signal 直接拒絕、不送出請求', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(callLlmRawText(OPENAI, 'hi', { signal: ctrl.signal })).rejects.toMatchObject({ kind: 'aborted' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('finishReason 與 token 用量', () => {
  it('Gemini MAX_TOKENS → 明確的截斷訊息並保留原文', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse({ candidates: [{ content: { parts: [{ text: '{"code": "imp' }] }, finishReason: 'MAX_TOKENS' }] })
      )
    );
    const err = (await callLlmRawText(GEMINI, 'hi').catch((e) => e)) as LlmError;
    expect(err.kind).toBe('max_tokens');
    expect(err.message).toMatch(/太長/);
    expect(err.rawText).toContain('"code"');
  });

  it('Gemini SAFETY 與 promptFeedback.blockReason → 安全過濾訊息', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({ candidates: [{ finishReason: 'SAFETY' }] }))
        .mockResolvedValueOnce(jsonResponse({ promptFeedback: { blockReason: 'SAFETY' } }))
    );
    await expect(callLlmRawText(GEMINI, 'hi')).rejects.toMatchObject({ kind: 'safety' });
    await expect(callLlmRawText(GEMINI, 'hi')).rejects.toMatchObject({ kind: 'safety' });
  });

  it('OpenAI length / content_filter', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: '{"a":' }, finish_reason: 'length' }] }))
        .mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: '' }, finish_reason: 'content_filter' }] }))
    );
    await expect(callLlmRawText(OPENAI, 'hi')).rejects.toMatchObject({ kind: 'max_tokens' });
    await expect(callLlmRawText(OPENAI, 'hi')).rejects.toMatchObject({ kind: 'safety' });
  });

  it('讀取 Gemini usageMetadata，透過回呼、getLastLlmUsage 與 generatePassportCode 回報', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () =>
        jsonResponse({
          candidates: [{ content: { parts: [{ text: GOOD_JSON }] }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50, thoughtsTokenCount: 20, totalTokenCount: 170 },
        })
      )
    );
    const onUsage = vi.fn();
    const res = await callLlmRawTextDetailed(GEMINI, 'hi', { onUsage });
    expect(res.finishReason).toBe('stop');
    expect(onUsage).toHaveBeenCalledWith(expect.objectContaining({ promptTokens: 100, outputTokens: 50, reasoningTokens: 20, totalTokens: 170 }));
    expect(getLastLlmUsage()?.totalTokens).toBe(170);
    const gen = await generatePassportCode(GEMINI, 'hi');
    expect(gen.code).toContain('import passport');
    expect(gen.usage?.totalTokens).toBe(170);
  });

  it('讀取 OpenAI usage（含 reasoning_tokens）', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse({
          choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10, completion_tokens_details: { reasoning_tokens: 1 } },
        })
      )
    );
    const res = await callLlmRawTextDetailed(OPENAI, 'hi');
    expect(res.usage).toMatchObject({ provider: 'openai', promptTokens: 7, outputTokens: 3, reasoningTokens: 1, totalTokens: 10 });
  });
});

describe('請求參數相容性', () => {
  function captureBodies() {
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return jsonResponse({
          choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }],
          candidates: [{ content: { parts: [{ text: 'OK' }] }, finishReason: 'STOP' }],
        });
      })
    );
    return bodies;
  }

  it('OpenAI 使用 max_completion_tokens；推理模型不送 temperature', async () => {
    const bodies = captureBodies();
    await callLlmRawText(OPENAI, 'hi');
    await callLlmRawText({ ...OPENAI, model: 'gpt-5-mini' }, 'hi');
    expect(bodies[0].max_completion_tokens).toBeGreaterThan(1000);
    expect(bodies[0].max_tokens).toBeUndefined();
    expect(bodies[0].temperature).toBe(0.4);
    expect(bodies[1].temperature).toBeUndefined();
    expect(bodies[1].max_completion_tokens).toBeGreaterThan(1000);
  });

  it('DeepSeek 使用 max_tokens；Gemini 設定 maxOutputTokens；可自訂上限', async () => {
    const bodies = captureBodies();
    await callLlmRawText({ provider: 'deepseek', apiKey: 'k', model: 'deepseek-chat', dailyLimit: 1 }, 'hi');
    await callLlmRawText(GEMINI, 'hi', { maxOutputTokens: 1234 });
    expect(bodies[0].max_tokens).toBe(8192);
    expect((bodies[1].generationConfig as Record<string, unknown>).maxOutputTokens).toBe(1234);
  });

  it('testLlmConnection：OpenAI 用 max_completion_tokens', async () => {
    const bodies = captureBodies();
    await testLlmConnection(OPENAI);
    expect(bodies[0].max_completion_tokens).toBe(10);
    expect(bodies[0].max_tokens).toBeUndefined();
  });
});

describe('端點守門', () => {
  it('custom 且 baseUrl 空白時 testLlmConnection 不可送出金鑰', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      testLlmConnection({ provider: 'custom', apiKey: 'secret', model: 'x', baseUrl: '', dailyLimit: 1 })
    ).rejects.toThrow(/Base URL/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('非 https 的自訂端點被拒絕（localhost 例外）', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ choices: [{ message: { content: 'OK' } }] }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      callLlmRawText({ provider: 'custom', apiKey: 'secret', model: 'x', baseUrl: 'http://evil.example.com/v1', dailyLimit: 1 }, 'hi')
    ).rejects.toThrow(/https/);
    await expect(
      testLlmConnection({ provider: 'openai', apiKey: 'secret', model: 'x', baseUrl: 'http://api.openai.com/v1', dailyLimit: 1 })
    ).rejects.toThrow(/https/);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(validateLlmBaseUrl('http://localhost:11434/v1').ok).toBe(true);
    expect(validateLlmBaseUrl('http://127.0.0.1:8080').ok).toBe(true);
    expect(validateLlmBaseUrl('https://user:pw@x.com').ok).toBe(false);
    expect(validateLlmBaseUrl('javascript:alert(1)').ok).toBe(false);
  });

  it('providerSupportsVision 與 PROVIDER_PRESETS 一致', () => {
    for (const [p, preset] of Object.entries(PROVIDER_PRESETS)) {
      // 未命中模型提示時，看圖能力必須等於服務商預設旗標（custom 的預設模型 gpt-4o-mini 命中 4o 提示）
      if (p === 'custom') continue;
      expect(providerSupportsVision(p as LlmConfig['provider'], preset.defaultModel)).toBe(preset.supportsVision);
    }
    expect(providerSupportsVision('deepseek', 'deepseek-flash')).toBe(true);
    expect(providerSupportsVision('openrouter', 'deepseek/deepseek-chat')).toBe(false);
    expect(providerSupportsVision('openrouter', 'google/gemini-2.5-flash')).toBe(true);
    expect(providerSupportsVision('custom', 'my-text-model')).toBe(PROVIDER_PRESETS.custom.supportsVision);
    expect(providerSupportsVision('custom', 'gpt-4o-mini')).toBe(true);
  });
});

describe('JSON 抽取容錯', () => {
  it('code 欄位內含 ``` 時不會被截斷', () => {
    const inner = {
      app_name: '含 fence',
      kid_summary: 'ok',
      controls_guide: { up: 'u', down: 'd', ok: 'o' },
      code: 'import passport\n# 範例：```python\nprint(1)\n# ```\npassport.start(None, None)',
    };
    const raw = '好的：\n```json\n' + JSON.stringify(inner, null, 2) + '\n```\n祝你玩得開心';
    const parsed = parseLlmJsonResponse(raw);
    expect(parsed.code).toContain('passport.start(None, None)');
    expect(JSON.parse(extractJsonText(raw)).code).toBe(inner.code);
  });

  it('字串內未跳脫的換行會被修補', () => {
    const raw = '{"app_name":"x","controls_guide":{},"code":"import passport\npassport.start(None, None)"}';
    expect(parseLlmJsonResponse(raw).code).toBe('import passport\npassport.start(None, None)');
  });

  it('前面有含大括號的說明文字也能找到真正的 JSON', () => {
    const raw = '這是 {好玩} 的遊戲：' + GOOD_JSON;
    expect(parseLlmJsonResponse(raw).appName).toBe('測試');
  });

  it('說明文字中的小範例物件不會蓋過真正含 code 的回答', () => {
    const raw = '格式像這樣 {"up": "跳"}，以下是完整作品：\n```json\n' + GOOD_JSON + '\n```';
    expect(parseLlmJsonResponse(raw).appName).toBe('測試');
    // 企劃 JSON（沒有 code 欄位）仍回傳第一個可解析物件
    expect(JSON.parse(extractJsonText('企劃：{"title": "x"}')).title).toBe('x');
  });

  it('沒有 JSON 但有獨立 ```python 區塊 → 容錯取出程式碼', () => {
    const raw = '抱歉格式跑掉了\n```python\nimport passport\npassport.start(None, None)\n```';
    const parsed = parseLlmJsonResponse(raw);
    expect(parsed.code).toBe('import passport\npassport.start(None, None)');
    expect(parsed.appName).toBe('我的新作品');
  });

  it('完全無法解析時拋出 LlmResponseParseError 並保留原始文字', () => {
    const raw = '我不會寫這個 {壞掉';
    let caught: unknown;
    try {
      parseLlmJsonResponse(raw);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(LlmResponseParseError);
    expect((caught as LlmResponseParseError).message).toMatch(/解析失敗/);
    expect((caught as LlmResponseParseError).rawText).toBe(raw);
  });

  it('extractJsonText 找不到 JSON 時仍回傳字串', () => {
    expect(extractJsonText('  純文字  ')).toBe('純文字');
  });
});
