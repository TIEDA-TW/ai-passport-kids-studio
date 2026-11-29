// 只給 scripts/asset-demo 截圖工具使用的建置設定（不影響正式的 vite.config.ts，也不含 PWA 外掛）
import path from 'node:path';
import { defineConfig } from 'vite';

const root = path.resolve(__dirname, '../..');
export default defineConfig({
  root,
  base: '/',
  publicDir: path.resolve(root, 'public'),
  build: { target: 'es2022', rollupOptions: { input: path.resolve(__dirname, 'index.html') } },
  worker: { format: 'es' },
});
