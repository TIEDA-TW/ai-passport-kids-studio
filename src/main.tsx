import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';

// 註冊 PWA Service Worker 支援離線快取底座韌體與 WASM
if ('serviceWorker' in navigator) {
  void import('virtual:pwa-register').then(({ registerSW }) => {
    registerSW({ immediate: true });
  }).catch(() => {
    // 開發或測試環境忽略
  });
}

const rootEl = document.getElementById('root')!;
const params = new URLSearchParams(window.location.search);

// 預設：遊戲化新介面（真實功能）。?classic=1 保留舊介面作為過渡退路；?next=mock 是設計檢視用的假資料外殼。
// 兩套介面都以動態 import 分包：舊介面不會拖慢新介面首屏，反之亦然。
if (params.get('classic') === '1') {
  void import('./App').then(({ App }) => {
    ReactDOM.createRoot(rootEl).render(
      <React.StrictMode>
        <App />
      </React.StrictMode>
    );
  });
} else {
  const mock = params.get('next') === 'mock';
  void import('./ui-next').then(({ NextEntry }) => {
    ReactDOM.createRoot(rootEl).render(
      <React.StrictMode>
        <NextEntry mock={mock} />
      </React.StrictMode>
    );
  });
}
