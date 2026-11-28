import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

// Vite 與 Vitest 統一設定，採純靜態相對路徑以支援獨立單機 PWA 安裝與完全離線執行
export default defineConfig({
  base: './',
  plugins: [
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
        globPatterns: ['**/*.{js,css,html,svg,png,wasm,mjs,bin,json}'],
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
