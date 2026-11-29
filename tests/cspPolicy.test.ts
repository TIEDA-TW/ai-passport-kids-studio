// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { PROVIDER_PRESETS } from '../src/services/llmClient';
import { DEFAULT_SIM_HEAP_LIMIT } from '../src/services/simulatorClient';
import { buildContentSecurityPolicy } from '../vite.config';

const directive = (csp: string, name: string) =>
  csp
    .split(';')
    .map((d) => d.trim())
    .find((d) => d.startsWith(`${name} `)) ?? '';

describe('Content-Security-Policy（正式建置注入）', () => {
  const csp = buildContentSecurityPolicy();

  it('各 AI 服務商網域都在 connect-src（從 PROVIDER_PRESETS 自動讀出）', () => {
    const connect = directive(csp, 'connect-src');
    for (const p of Object.values(PROVIDER_PRESETS)) {
      if (!p.baseUrl) continue;
      expect(connect).toContain(new URL(p.baseUrl).origin);
    }
    expect(connect).toContain("'self'");
  });

  it("script-src 只允許 'self' 與 'wasm-unsafe-eval'（沒有 'unsafe-eval'／'unsafe-inline'）", () => {
    const script = directive(csp, 'script-src');
    expect(script).toBe("script-src 'self' 'wasm-unsafe-eval'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(directive(csp, 'default-src')).toBe("default-src 'self'");
    expect(directive(csp, 'worker-src')).toBe("worker-src 'self' blob:");
    expect(directive(csp, 'object-src')).toBe("object-src 'none'");
  });

  it('自訂端點：預設允許 https: 與本機 http，不允許任意 http；嚴格模式只留內建服務商', () => {
    const connect = directive(csp, 'connect-src');
    expect(connect).toContain(' https:');
    expect(connect).not.toMatch(/\shttp:(\s|$)/);
    expect(connect).not.toContain('[::1]'); // 瀏覽器判為無效來源
    const strict = directive(buildContentSecurityPolicy({ strictConnect: true }), 'connect-src');
    expect(strict.split(/\s+/)).not.toContain('https:');
    expect(strict).toContain('https://api.deepseek.com');
  });

  it('模擬器記憶體上限常數在主執行緒與 Worker 兩邊一致', async () => {
    (globalThis as unknown as { self: unknown }).self = globalThis;
    const worker = await import('../src/services/micropythonWorker');
    expect(DEFAULT_SIM_HEAP_LIMIT).toBe(worker.DEFAULT_SIM_HEAP_LIMIT_BYTES);
  });
});
