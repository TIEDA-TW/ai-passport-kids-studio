import type { LlmConfig, LlmGenerationResult, LlmProvider } from '../types/app';
import { sanitizeSvg } from './bitmapCompiler';
import { PASSPORT_SYSTEM_PROMPT } from './promptTemplates';

// 本機直連 LLM API 客戶端（支援 Gemini / DeepSeek / OpenAI / OpenRouter / 自訂相容端點與多模態圖片自審）

export const PROVIDER_PRESETS: Record<
  LlmProvider,
  { label: string; defaultModel: string; models: string[]; baseUrl: string; supportsVision: boolean }
> = {
  gemini: {
    label: 'Google Gemini',
    defaultModel: 'gemini-3.8-flash',
    models: [
      'gemini-3.8-flash',
      'gemini-flash-latest',
      'gemini-3.5-flash',
      'gemini-pro-latest',
      'gemini-3.1-pro-preview',
      'gemini-2.5-pro',
    ],
    baseUrl: 'https://generativelanguage.googleapis.com',
    supportsVision: true,
  },
  deepseek: {
    label: 'DeepSeek',
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-flash', 'deepseek-reasoner'],
    baseUrl: 'https://api.deepseek.com',
    supportsVision: false,
  },
  openai: {
    label: 'OpenAI',
    defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o-mini', 'gpt-4o'],
    baseUrl: 'https://api.openai.com/v1',
    supportsVision: true,
  },
  openrouter: {
    label: 'OpenRouter',
    defaultModel: 'google/gemini-2.5-flash',
    models: ['google/gemini-2.5-flash', 'deepseek/deepseek-chat'],
    baseUrl: 'https://openrouter.ai/api/v1',
    supportsVision: true,
  },
  custom: {
    label: '自訂 OpenAI 相容端點',
    defaultModel: 'gpt-4o-mini',
    models: [],
    baseUrl: '',
    supportsVision: false,
  },
};

export function providerSupportsVision(provider: LlmProvider, model?: string): boolean {
  const m = (model || '').toLowerCase();
  if (provider === 'gemini' || provider === 'openai') {
    return true;
  }
  if (provider === 'deepseek') {
    return m.includes('flash') || m.includes('vl') || m.includes('vision');
  }
  if (provider === 'openrouter') {
    if (m.includes('deepseek')) {
      return m.includes('flash') || m.includes('vl') || m.includes('vision');
    }
    return true;
  }
  if (provider === 'custom') {
    return m.includes('vision') || m.includes('vl') || m.includes('4o') || m.includes('flash') || m.includes('gemini');
  }
  return false;
}

export function extractJsonText(rawText: string): string {
  const trimmed = rawText.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenceMatch && fenceMatch[1]) {
    return fenceMatch[1].trim();
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

export function parseLlmJsonResponse(rawText: string): LlmGenerationResult {
  const jsonCandidate = extractJsonText(rawText);

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(jsonCandidate) as Record<string, unknown>;
  } catch (err) {
    throw new Error(`AI 回傳格式解析失敗：${(err as Error).message}`);
  }

  const rawCode = typeof parsed.code === 'string' ? parsed.code : '';
  if (!rawCode.trim()) {
    throw new Error('AI 回傳結果中缺少可執行的 code 程式碼');
  }

  const controls = (parsed.controls_guide as Record<string, unknown> | undefined) ?? {};
  // 解析選填的自訂 SVG 貼圖並進行 XSS/外部網址淨化
  let svgAssets: Record<string, string> | undefined;
  const rawSvgObj = parsed.svg_assets;
  if (rawSvgObj && typeof rawSvgObj === 'object' && !Array.isArray(rawSvgObj)) {
    const cleaned: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawSvgObj as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) {
        cleaned[String(k).trim()] = sanitizeSvg(v);
      }
    }
    if (Object.keys(cleaned).length > 0) {
      svgAssets = cleaned;
    }
  }

  return {
    appName: String(parsed.app_name || '我的新作品').slice(0, 24),
    kidSummary: String(parsed.kid_summary || '已經幫你完成這次的作品更新囉！'),
    controlsGuide: {
      up: String(controls.up || '向上／切換'),
      down: String(controls.down || '向下／切換'),
      ok: String(controls.ok || '確認／開始'),
    },
    code: rawCode.replace(/\r\n/g, '\n'),
    svgAssets,
  };
}

export interface LlmCallOptions {
  systemPrompt?: string;
  imagesBase64?: string[];
  temperature?: number;
}

async function callGemini(
  config: LlmConfig,
  userPrompt: string,
  options?: LlmCallOptions
): Promise<string> {
  const model = config.model || PROVIDER_PRESETS.gemini.defaultModel;
  const base = (config.baseUrl || PROVIDER_PRESETS.gemini.baseUrl).replace(/\/+$/, '');
  const url = `${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const userParts: Array<Record<string, unknown>> = [{ text: userPrompt }];
  if (options?.imagesBase64 && options.imagesBase64.length > 0) {
    for (const rawB64 of options.imagesBase64) {
      const cleanB64 = rawB64.replace(/^data:image\/\w+;base64,/, '');
      if (cleanB64) {
        userParts.push({
          inlineData: {
            mimeType: 'image/png',
            data: cleanB64,
          },
        });
      }
    }
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': config.apiKey,
    },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: options?.systemPrompt || PASSPORT_SYSTEM_PROMPT }],
      },
      contents: [
        {
          role: 'user',
          parts: userParts,
        },
      ],
      generationConfig: {
        temperature: options?.temperature ?? 0.4,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    if (res.status === 404) {
      throw new Error(`找不到模型「${model}」或已下線，請到「家長設定」切換為 gemini-3.8-flash 或按「偵測可用模型」`);
    }
    throw new Error(`Gemini API 錯誤 (${res.status})：${errText.slice(0, 220)}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  if (!text) {
    throw new Error('Gemini API 沒有回傳內容');
  }
  return text;
}

async function callOpenAiCompatible(
  config: LlmConfig,
  userPrompt: string,
  options?: LlmCallOptions
): Promise<string> {
  const preset = PROVIDER_PRESETS[config.provider];
  const base = (config.baseUrl || preset.baseUrl).replace(/\/+$/, '');
  if (!base) {
    throw new Error('請先填寫自訂端點網址 (Base URL)');
  }
  const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  const model = config.model || preset.defaultModel;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${config.apiKey}`,
  };
  if (config.provider === 'openrouter') {
    headers['X-Title'] = 'AI Passport Kids Studio';
  }

  const canAttachVision =
    providerSupportsVision(config.provider, model) &&
    Boolean(options?.imagesBase64 && options.imagesBase64.length > 0);

  const userContent: unknown = canAttachVision
    ? [
        { type: 'text', text: userPrompt },
        ...(options?.imagesBase64 || []).map((rawB64) => ({
          type: 'image_url',
          image_url: {
            url: rawB64.startsWith('data:') ? rawB64 : `data:image/png;base64,${rawB64}`,
          },
        })),
      ]
    : userPrompt;

  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: 'system', content: options?.systemPrompt || PASSPORT_SYSTEM_PROMPT },
      { role: 'user', content: userContent },
    ],
  };
  // deepseek-reasoner 不支援部分參數，僅對一般對話模型啟用 temperature 與 json format
  if (!model.includes('reasoner')) {
    body.temperature = options?.temperature ?? 0.4;
    if (config.provider === 'deepseek' || config.provider === 'openai') {
      body.response_format = { type: 'json_object' };
    }
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`${preset.label} API 錯誤 (${res.status})：${errText.slice(0, 220)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = data.choices?.[0]?.message?.content || '';
  if (!text) {
    throw new Error(`${preset.label} 沒有回傳內容`);
  }
  return text;
}

// 取得 LLM 原始文字回應（供 Agent 第 1 步企劃階段使用）
export async function callLlmRawText(
  config: LlmConfig,
  userPrompt: string,
  options?: LlmCallOptions
): Promise<string> {
  if (!config.apiKey.trim()) {
    throw new Error('請先請爸爸媽媽到右上角「家長設定」填入 API Key！');
  }
  return config.provider === 'gemini'
    ? await callGemini(config, userPrompt, options)
    : await callOpenAiCompatible(config, userPrompt, options);
}

export async function generatePassportCode(
  config: LlmConfig,
  userPrompt: string,
  options?: LlmCallOptions
): Promise<LlmGenerationResult> {
  const rawText = await callLlmRawText(config, userPrompt, options);
  return parseLlmJsonResponse(rawText);
}

export async function fetchAvailableGeminiModels(apiKey: string, baseUrl?: string): Promise<string[]> {
  if (!apiKey.trim()) {
    throw new Error('請先輸入 Gemini API Key');
  }
  const base = (baseUrl || PROVIDER_PRESETS.gemini.baseUrl).replace(/\/+$/, '');
  const res = await fetch(`${base}/v1beta/models`, {
    method: 'GET',
    headers: {
      'x-goog-api-key': apiKey.trim(),
    },
  });
  if (!res.ok) {
    throw new Error(`無法取得模型列表 (${res.status})，請確認 API Key 是否正確`);
  }
  const data = (await res.json()) as {
    models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
  };
  const models = (data.models || [])
    .filter(
      (m) =>
        m.name &&
        m.name.includes('gemini') &&
        !m.name.includes('tts') &&
        !m.name.includes('image') &&
        (m.supportedGenerationMethods || []).includes('generateContent')
    )
    .map((m) => (m.name || '').replace(/^models\//, ''));
  return models;
}

export async function testLlmConnection(config: LlmConfig): Promise<string> {
  if (!config.apiKey.trim()) {
    throw new Error('請先輸入 API Key');
  }
  if (config.provider === 'gemini') {
    const model = config.model || PROVIDER_PRESETS.gemini.defaultModel;
    const base = (config.baseUrl || PROVIDER_PRESETS.gemini.baseUrl).replace(/\/+$/, '');
    const res = await fetch(`${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': config.apiKey.trim(),
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Reply with OK only.' }] }],
        generationConfig: { maxOutputTokens: 10 },
      }),
    });
    if (!res.ok) {
      if (res.status === 404) {
        throw new Error(`模型「${model}」已不可用 (404)，請點「偵測可用模型」或改選 gemini-3.8-flash`);
      }
      throw new Error(`連線失敗 (${res.status})，請確認 API Key 或模型名稱`);
    }
    return `Gemini (${model}) 連線成功！`;
  }

  const preset = PROVIDER_PRESETS[config.provider];
  const base = (config.baseUrl || preset.baseUrl).replace(/\/+$/, '');
  const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey.trim()}`,
    },
    body: JSON.stringify({
      model: config.model || preset.defaultModel,
      messages: [{ role: 'user', content: 'Reply OK' }],
      max_tokens: 10,
    }),
  });
  if (!res.ok) {
    throw new Error(`連線失敗 (${res.status})，請確認 API Key 與端點設定`);
  }
  return `${preset.label} 連線成功！`;
}
