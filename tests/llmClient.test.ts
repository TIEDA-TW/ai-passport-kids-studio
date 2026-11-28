import { describe, expect, it, vi } from 'vitest';
import {
  PROVIDER_PRESETS,
  callLlmRawText,
  parseLlmJsonResponse,
  providerSupportsVision,
} from '../src/services/llmClient';

describe('llmClient parser & presets', () => {
  it('Gemini 預設模型為最新可用的 gemini-3.8-flash', () => {
    expect(PROVIDER_PRESETS.gemini.defaultModel).toBe('gemini-3.8-flash');
    expect(PROVIDER_PRESETS.gemini.models).toContain('gemini-3.8-flash');
  });

  it('能從 Markdown code fence 與前後雜訊中正確抽出結構化 JSON', () => {
    const raw = `好的！這是幫你做好的遊戲：
\`\`\`json
{
  "app_name": "恐龍跳一跳",
  "kid_summary": "按 OK 可以讓小恐龍跳起來閃過仙人掌！",
  "controls_guide": {
    "up": "查看最高分",
    "down": "切換白天黑夜",
    "ok": "跳躍"
  },
  "code": "import passport\\npassport.start(None, None)"
}
\`\`\`
祝你玩得開心！`;

    const parsed = parseLlmJsonResponse(raw);
    expect(parsed.appName).toBe('恐龍跳一跳');
    expect(parsed.kidSummary).toContain('小恐龍');
    expect(parsed.controlsGuide.ok).toBe('跳躍');
    expect(parsed.code).toContain('import passport');
  });

  it('缺少 code 欄位時會拋出清楚錯誤；若含 svg_assets 會自動淨化並回傳', () => {
    expect(() => parseLlmJsonResponse('{"app_name": "空"}')).toThrow(/code/);

    const withSvg = parseLlmJsonResponse(
      JSON.stringify({
        app_name: '自訂貓',
        kid_summary: '完成',
        controls_guide: { up: 'u', down: 'd', ok: 'o' },
        svg_assets: {
          boss: '<svg viewBox="0 0 32 32"><script>alert(1)</script><circle cx="16" cy="16" r="10" fill="#f00"/></svg>',
        },
        code: 'import passport\npassport.start(None, None)',
      })
    );
    expect(withSvg.svgAssets?.boss).toBeDefined();
    expect(withSvg.svgAssets?.boss).not.toContain('<script');
  });

  it('正確判斷 DeepSeek 多模態支援：deepseek-flash 支援視覺、deepseek-chat 為純文字並安全傳送圖文', async () => {
    expect(PROVIDER_PRESETS.deepseek.models).toContain('deepseek-flash');
    expect(providerSupportsVision('deepseek', 'deepseek-flash')).toBe(true);
    expect(providerSupportsVision('deepseek', 'deepseek-chat')).toBe(false);
    expect(providerSupportsVision('gemini', 'gemini-3.8-flash')).toBe(true);

    const capturedBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
        capturedBodies.push(JSON.parse(String(init.body)));
        return {
          ok: true,
          json: async () => ({ choices: [{ message: { content: 'OK' } }] }),
        };
      })
    );

    await callLlmRawText(
      {
        provider: 'deepseek',
        apiKey: 'sk-test',
        model: 'deepseek-flash',
        dailyLimit: 40,
      },
      '請看小朋友畫的金魚',
      { imagesBase64: ['iVBORw0KGgoAAAANS'] }
    );

    const userMsgContent = (capturedBodies[0].messages as Array<{ content: unknown }>)[1].content;
    expect(Array.isArray(userMsgContent)).toBe(true);
    expect((userMsgContent as Array<{ type: string }>).some((p) => p.type === 'image_url')).toBe(true);

    vi.unstubAllGlobals();
  });
});
