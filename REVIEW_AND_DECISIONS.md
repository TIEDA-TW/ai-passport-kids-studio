# AI Passport 兒童友善零伺服器 PWA 創作平台 — Phase 0 多專家審查報告與架構定案

> **審查日期**：2026-11-28  
> **目標工作區**：`ai passport tool`  
> **上游基準**：[`FoloToy/ai-passport-micropython`](https://github.com/FoloToy/ai-passport-micropython)（Release `v0.1.1`）

---

## 1. 五位專家獨立審查發現清單

### 1.1 嵌入式與韌體專家（ESP32-C3 / MicroPython / FATFS）
- **實測上游分區表（`partitions-8MiB-ai-passport.csv`）**：
  - `nvs`: `0x9000`, size `0x6000` (24 KiB)
  - `phy_init`: `0xF000`, size `0x1000` (4 KiB)
  - `factory`: `0x10000`, size `0x2F0000` (3,014,656 B)
  - `vfs`: `0x300000`, size `0x500000` (5,242,880 B = 5 MiB)
- **重要修正（超越原規格書）**：
  1. **無 ESP-IDF Wear Levelling 標頭**：上游 `esp32_partition.c` 與 `ai_passport_boot.py` 直接以 `NATIVE_BLOCK_SIZE_BYTES = 4096` 掛載 `vfs` 分區，並透過 `mp_vfs_autodetect` 自動偵測 LittleFS2 或 FatFs（`MICROPY_FATFS_MAX_SS = 4096`, `MICROPY_FATFS_ENABLE_LFN = 1`）。因此瀏覽器端直接寫入 **4096-byte sector 的標準 FAT12 映像檔** 至 `0x300000` 即可原生開機掛載，不需處理複雜的 WL sector header。
  2. **零自編譯底座**：官方 Release `v0.1.1` 已提供 `build-FOLOTOY_AI_PASSPORT-merged.bin`（2,490,608 bytes ≈ 2.38 MiB，MIT License），內含 bootloader + partition table + MicroPython 韌體，可直接作為 `public/firmware/base_passport_mp.bin`。
  3. **ESP32-C3 記憶體安全紅線**：8 MB Flash、**無 PSRAM**，SRAM 寶貴。禁止配置 `240×320×2 = 153,600` bytes 全螢幕幀緩衝；`passport_sdk.py` 採用 ST7789 SPI 視窗局部繪圖與單行像素緩衝。
  4. **中文點陣自動子集化編譯**：上游 `st7789.py` 僅含 5×7 大寫英數。我們在瀏覽器端透過離屏 Canvas 將 `main.py` 實際用到的非 ASCII 字元光柵化為 16×16 1-bit 點陣（每字僅 32 bytes），打包成極小的 `font_cache.py`（約 1–3 KB），完美解決 ESP32-C3 放不下完整中文字庫的痛點。
  5. **防變磚安全模式與 Captive Portal**：`boot.py` 支援開機長按 `OK`（GPIO0 ADC 447–1899 mV）2 秒或連續崩潰熔斷（`/crash_state.json` 記錄 5 秒內崩潰達 3 次），自動啟動 `captive_portal.py`（SoftAP + DNS 劫持 `192.168.4.1`），且透過純文字 `POST /upload` 寫入 `/main.py`，避免 Multipart 解析耗盡 RAM。

### 1.2 前端與 PWA 架構師
- **實測 LLM API CORS 行為**：
  - 已對各服務商端點實測 `OPTIONS` Preflight：
    - **Gemini API**（`generativelanguage.googleapis.com`）：支援瀏覽器 CORS 直連（`Access-Control-Allow-Origin` 放行）。
    - **DeepSeek API**（`api.deepseek.com`）：實測 `OPTIONS` 回應 HTTP 200 且回傳 `Access-Control-Allow-Origin` 與 `Access-Control-Allow-Headers: authorization,content-type`，可純前端直連。
    - **OpenAI / OpenRouter**：同樣支援 CORS，並預留自訂相容端點設定。
- **模擬器架構升級（MicroPython WASM 取代 Pyodide）**：
  - 原規格書建議 25MB+ 的 Pyodide（CPython），在手機與離線 PWA 上載入緩慢且容易讓 AI 寫出 ESP32-C3 不支援的 CPython 語法。
  - **定案改用 `@micropython/micropython-webassembly-pyscript`**（體積約 2.3 MB 未壓縮 / WASM 數百 KB，毫秒級啟動，可 100% 離線快取，執行真正的 MicroPython 語意），置於 Web Worker 中透過 `passport` JS/Python 橋接層繪製 240×320 `<canvas>`，不依賴 `SharedArrayBuffer` / COOP-COEP（確保 iOS Safari 與 GitHub Pages 零障礙運行）。
- **Service Worker 離線快取容量**：`vite-plugin-pwa` 預設僅快取 2 MiB 以下檔案，需將 `workbox.maximumFileSizeToCacheInBytes` 調整至 `6 * 1024 * 1024`（6 MiB）以完整快取 `base_passport_mp.bin` 與 WASM。

### 1.3 兒童教育與 UX 設計師
- 針對國小至國中生設計雙模式佈局：手機豎屏分頁切換（模擬器 / 創作 / 時光機），平板與電腦雙欄工作台。
- **去技術化錯誤體驗**：模擬器或實機 Traceback 不直接暴露英文堆疊給兒童，自動顯示卡通友善卡片與**「🔧 讓 AI 幫我修好它」**大按鈕；進階程式碼檢視區可一鍵折疊展開。
- **觸控與鍵盤友善**：模擬機身三鍵（`▲ UP`、`▼ DOWN`、`● OK`）觸控區域 ≥ 48px，支援短按與長按手勢，電腦端同步綁定 `↑` / `↓` / `Enter`。

### 1.4 跨裝置硬體傳輸專家
- 整合三通道寫入架構：
  1. **⚡ USB 1 秒極速同步（MicroPython Raw REPL）**：對已裝底座的裝置，透過 Web Serial API（電腦）或 `web-serial-polyfill` + WebUSB（Android Chrome）直接以 Raw REPL 寫入 `/main.py` 與字型快取並軟重啟，還能即時捕捉實機 `===PASSPORT_TRACEBACK_BEGIN===` 回傳網頁除錯。
  2. **🔥 USB 完整固件燒錄（`esptool-js`）**：首次安裝或救磚時，以 `esptool-js` 分段寫入 `0x0` 底座與 `0x300000` FAT12 VFS（或合併 `.bin`）。
  3. **📱 iPad / iPhone 無線熱點傳檔 + 檔案下載**：一鍵匯出 `{軟體名稱}.bin`（完整 `0x0` 固件）與內嵌 `_FONT_16` 的單檔 `{軟體名稱}.py`，搭配裝置 SoftAP `AI-Passport-XXXX`（`http://192.168.4.1`）繞過 iOS WebKit 不支援 Web Serial 與 HTTPS 混合內容限制。

### 1.5 資安與家長管理專家
- **本機加密儲存**：使用瀏覽器原生 Web Crypto API（`AES-GCM`）配合隨機產生的裝置主金鑰（儲存於 IndexedDB）加密保護 API Key 與家長 PIN，避免明文暴露於 `localStorage`。
- **家長門鎖與額度控制**：設定頁進入前須通過兩位數算術驗證或 4 位數自訂 PIN；支援每日 API 呼叫次數軟上限與免費/低成本模型預設選項。
- **QR Code 離線傳鑰**：家長在自己手機輸入 Key 與額度後於本機產生 QR Code，孩子平板離線掃描匯入，全程零伺服器接觸。
- **兒童內容護欄**：System Prompt 內建兒童友善內容規則，拒絕暴力、色情、自殘與危險系統指令；Linter 額外封鎖 `eval`、`exec`、`os.system` 等不安全呼叫。

---

## 2. 架構定案（ADR）

| 編號 | 決策主題 | 最終定案 | 理由摘要 |
| :--- | :--- | :--- | :--- |
| **ADR-01** | 底座韌體來源 | 官方 `v0.1.1` `build-FOLOTOY_AI_PASSPORT-merged.bin` + 軟體層 VFS 注入 | 零自編譯 ESP-IDF 門檻，與官方 8MB 分區表 100% 相容 |
| **ADR-02** | 前端 `.bin` 打包技術 | 自研純 TypeScript `fat12Builder.ts`（4096B sector, VFAT LFN） | 零外部 C/WASM FAT 庫相容風險，完整控制 `0x300000` 磁區結構並可單元測試反解析驗證 |
| **ADR-03** | 瀏覽器模擬器引擎 | `@micropython/micropython-webassembly-pyscript`（Web Worker） | 真正 MicroPython 語意、體積輕量、免 `SharedArrayBuffer`、3 秒看門狗可強制終止死迴圈 |
| **ADR-04** | 中文字型顯示方案 | 瀏覽器端自動子集化 16×16 1-bit 點陣編譯器（`fontCompiler.ts`） | 解決官方 `st7789.py` 無中文與 ESP32-C3 無 PSRAM 記憶體限制 |
| **ADR-05** | 實體機寫入通道 | USB Raw REPL（1秒同步） + `esptool-js`（全刷） + SoftAP Captive Portal（iPad） | 兼顧開發速度、首次安裝與全平台（含 iOS/iPadOS）可達性 |

---

## 3. 可配置硬體參數清單

所有硬體與分區參數集中於 `public/firmware/manifest.json` 與 `firmware-base/passport_sdk.py`，若未來官方硬體改版可直接調整：
- **Flash 分區**：`vfsOffset = 0x300000`、`vfsSize = 0x500000`、`blockSize = 4096`、`flashSize = 0x800000`
- **LCD ST7789P3（`SPI(1)` 80 MHz）**：`SCK=GPIO8`, `MOSI=GPIO9`, `CS=GPIO1`, `DC=GPIO20`, `BL=GPIO21`（240×320 RGB565）
- **三鍵電阻梯（`BUTTON_ADC = GPIO0`）**：UP `< 150 mV`、DOWN `150–446 mV`、OK `447–1899 mV`、Idle `>= 1900 mV`
- **I2C0 共用匯流排**：`SCL=GPIO7`, `SDA=GPIO10` → ES8311 (`0x18`)、CW2017 (`0x63`)
- **I2S0 音訊**：`BCLK=GPIO5`, `WS=GPIO3`, `DOUT=GPIO2`, `DIN=GPIO4`, `MCLK=GPIO6`
