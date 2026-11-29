import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

// ===== Content-Security-Policy（AI 管線工程師）=====
// 只在正式建置（apply: 'build'）注入 <meta http-equiv="Content-Security-Policy">：
// 開發模式的 React Refresh 行內前導腳本與 HMR WebSocket 需要的例外不會出現在正式版。
// AI 服務商網域直接從 src/services/llmClient.ts 的 PROVIDER_PRESETS（baseUrl 欄位）讀出，新增服務商時自動跟上。
// 自訂端點（custom provider）：正式版 connect-src 允許任何 https:（以及本機 http://localhost 等，對應
// validateLlmBaseUrl 的規則），非 https 一律擋下；設定環境變數 VITE_CSP_STRICT_CONNECT=1 可改為只允許內建服務商。
// 注意：meta 宣告的 CSP 不會套用到 Worker（Worker 以自己的回應標頭為準），模擬器 Worker 的第一層防護仍是沙箱。
function readProviderOrigins(): string[] {
  try {
    const src = readFileSync(new URL('./src/services/llmClient.ts', import.meta.url), 'utf8');
    const block = src.slice(src.indexOf('PROVIDER_PRESETS'), src.indexOf('export function providerSupportsVision'));
    const origins = new Set<string>();
    for (const m of block.matchAll(/baseUrl:\s*'(https:\/\/[^']+)'/g)) origins.add(new URL(m[1]).origin);
    return [...origins];
  } catch {
    return [];
  }
}

export function buildContentSecurityPolicy(opts: { strictConnect?: boolean } = {}): string {
  const connect = ["'self'", ...readProviderOrigins()];
  // 註：CSP 來源語法不接受 IPv6 字面位址（http://[::1]:* 會被瀏覽器判為無效並報錯），因此只列 localhost 與 127.0.0.1
  if (!opts.strictConnect) connect.push('https:', 'http://localhost:*', 'http://127.0.0.1:*');
  return [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "worker-src 'self' blob:",
    "img-src 'self' data: blob:",
    "media-src 'self' blob: data:",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    `connect-src ${connect.join(' ')}`,
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

function contentSecurityPolicyPlugin(): Plugin {
  return {
    name: 'ai-passport-csp',
    apply: 'build',
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: {
            'http-equiv': 'Content-Security-Policy',
            content: buildContentSecurityPolicy({ strictConnect: process.env.VITE_CSP_STRICT_CONNECT === '1' }),
          },
          injectTo: 'head-prepend',
        },
      ];
    },
  };
}

// Vite 與 Vitest 統一設定，採純靜態相對路徑以支援獨立單機 PWA 安裝與完全離線執行
export default defineConfig({
  base: './',
  plugins: [
    contentSecurityPolicyPlugin(),
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: [
        'icons/icon.svg',
        'icons/icon-192.png',
        'icons/icon-512.png',
        'icons/icon-maskable-512.png',
        'icons/apple-touch-icon.png',
        'assets/catalog.v1.json',
        'firmware/base_passport_mp.bin',
        'firmware/manifest.json',
        'wasm/micropython.wasm',
        'wasm/micropython.mjs',
      ],
      manifest: {
        id: './',
        name: 'AI Passport 魔法創作工坊',
        short_name: 'Passport工坊',
        description: '專為學生與老師打造的零伺服器單機創作與掌機燒錄應用程式',
        theme_color: '#0f172a',
        background_color: '#0f172a',
        display: 'standalone',
        display_override: ['window-controls-overlay', 'standalone'],
        orientation: 'any',
        start_url: './',
        scope: './',
        icons: [
          {
            src: './icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: './icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: './icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: './icons/icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
        ],
        shortcuts: [
          {
            name: '打開掌機試玩',
            short_name: '試玩',
            url: './?tab=play',
            icons: [{ src: './icons/icon-192.png', sizes: '192x192' }],
          },
          {
            name: '創作新遊戲',
            short_name: '創作',
            url: './?tab=create',
            icons: [{ src: './icons/icon-192.png', sizes: '192x192' }],
          },
        ],
      },
      workbox: {
        // 必須大於 2.49 MiB 的底座固件與 WASM 檔，確保全離線單機運行
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        // woff2：新介面本地打包的 Noto Sans TC／Fredoka 字體，需預先快取才能離線顯示
        globPatterns: ['**/*.{js,css,html,svg,png,wasm,mjs,bin,json,woff2}'],
      },
    }),
  ],
  build: {
    target: 'es2022',
    sourcemap: false,
  },
  worker: {
    format: 'es',
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./tests/setup.ts'],
  },
});
