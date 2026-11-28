# AI Passport 魔法創作工坊 (AI Passport Kids Studio)

專為國中小學童與老師打造的 **100% 零伺服器純前端 PWA** 遊戲創作與硬體燒錄學習平台！

- **線上立刻使用**：[https://tieda-tw.github.io/ai-passport-kids-studio/](https://tieda-tw.github.io/ai-passport-kids-studio/)

## ✨ 核心功能

- **🌱 Vibe 簡單許願 × 📐 進階結構化 Spec 雙模式**：學生可用一句話自由創作，也能練習填寫 6 大維度結構化遊戲設計書（含獨立語音輸入與圖文提示詞貼紙）。
- **🖥️ 真實 MicroPython WASM 240×320 掌機模擬器**：免接硬體直接試玩，內建 31 色全彩 RLE 貼圖、多層視差動態場景、麥克風吹氣音量偵測與 Web Audio 音效。
- **🖍️ 魔法紙上畫作掃描 (A4 ArUco)**：下載列印單格或四格 A4 ArUco 畫紙，拍照後於瀏覽器自動透視歸正與紙色去背，支援「100% 真跡直匯」與多模態 AI 看圖臨摹（Gemini / OpenAI / `deepseek-flash`）。
- **🎹 魔法音樂工坊 (BGM)**：10 鍵彩虹鋼琴＋16 拍音樂積木編曲器，並支援模擬器與 ESP32-C3 實機雙端非阻塞背景配樂播放。
- **🔒 零後端 BYOK 隱私架構**：API Key 以瀏覽器 Web Crypto AES-GCM 加密儲存在本機，直接連線 AI 服務商，絕不經過第三方中繼伺服器。
- **🚀 一鍵匯出與實體燒錄**：匯出整合中文字型與全彩貼圖的獨立 `.py` 檔案、FAT12 合併韌體 `.bin`，或直接透過 Web Serial 燒錄至 FoloToy AI Passport 掌機。

## 🛠️ 本機開發指令

```bash
npm install
npm test
npm run build
npm run preview
```
