# AI Passport 兒童友善零伺服器 PWA 創作平台 — 系統設計與實作規格書

> **文件用途**：本文件為交付給 AI 程式開發代理（如 Claude Code）執行的完整設計與實作規格書。
> **核心目標**：建置一個 100% 運行於使用者設備端（零後端伺服器）的行動網頁平台（PWA），讓國小、國中學生無論使用手機、平板或電腦，只需填入 DeepSeek 或 Gemini API Key，即可透過自然語言／語音／積木卡反覆開發、實測、修改專屬應用，並產出 `軟體名稱.bin`（或快速更新腳本）直接刷入 FoloToy AI Passport 實體設備或下載保存。

---

## 0. 給 Claude Code 的執行前強制指令（Phase 0：多專家獨立審查）

**在撰寫任何一行專案程式碼之前，Claude Code 必須先執行本階段。**

請勿盲目照單全收本文件的所有假設。你必須先以以下五位專家的角色，重新獨立檢視本規劃的可行性、邊界條件與潛在風險，並檢查最新的上游專案 API 與檔案結構：

1. **嵌入式與韌體專家**：檢視 [FoloToy/ai-passport-micropython](https://github.com/FoloToy/ai-passport-micropython) 的實際分區表（Partition Table）、FATFS 偏移位址、ESP32-C3（8 MB Flash、無 PSRAM）的可用記憶體上限，以及「防變磚安全模式（Safe Mode）」與 Captive Portal 的實作可行性。
2. **前端與 PWA 架構師**：驗證純靜態託管（GitHub Pages / Cloudflare Pages）下的 CORS 行為（Gemini API 與 DeepSeek API 瀏覽器直連）、HTTPS 混合內容（Mixed Content）限制、Service Worker 離線快取容量（快取基礎 `.bin` 與 Pyodide 資源）、以及在純瀏覽器端透過 JS/WASM 將 `main.py` 注入 FATFS 並重新拼裝成 `0x0` 完整 `.bin` 的技術細節與套件選擇。
3. **兒童教育與 UX 設計師**：從國小三年級至國中三年級學生的操作習慣出發，檢視互動流程是否過於複雜、錯誤訊息是否完全去技術化、平板橫豎螢幕與觸控目標尺寸是否合宜，以及「事前模擬＋事後實體試玩再修改」的疊代迴圈是否直覺。
4. **跨裝置硬體傳輸專家**：檢視電腦（Windows/macOS/Linux Chrome & Edge）、Android 手機／平板（USB-C OTG + WebUSB）與 iOS/iPadOS（Safari 無 Web Serial/WebUSB）的真實刷機／傳檔流程，確認是否存在更順暢的替代技術（例如針對 Android/PC 的 BLE 或 WebREPL 優化）。
5. **資安與家長管理專家**：檢視 API Key 僅存於本機的加密方式、家長 QR Code 匯入流程的安全性、防兒童誤觸高費用模型或無限迴圈呼叫 API 的保護機制，以及針對兒童的內容安全提示詞護欄。

### Phase 0 交付物要求

完成上述審查後，請在專案根目錄建立 `REVIEW_AND_DECISIONS.md`，內容須包含：
- **審查發現清單**：逐項列出本規格中可行、需修正或有更佳替代方案的項目。
- **架構定案（ADR）**：明確記錄最終採用的技術方案（特別是前端 `.bin` FAT 分區寫入方式、模擬器實作方式與 iPad 傳檔路徑）。
- **待確認事項**：若存在無法自動驗證的硬體細節（例如實機特定腳位或最新分區表偏移），清楚標記並提供可配置參數檔，再開始進入 Phase 1 實作。

---

## 1. 專案願景、目標對象與核心約束

### 1.1 背景與參考基準

本平台參考 [AI Passport 官方用 AI Agent 創造專屬玩法教學](https://ai-passport.folotoy.cn/guides/create-a-play-with-agent/) 與 [FoloToy AI Passport 建置與測試文件](https://github.com/FoloToy/ai-passport/blob/main/docs/development/engineering/build-and-test.md) 的核心精神，但將原本需要本機安裝 IDE、ESP-IDF 5.5.3 工具鏈與命令列操作的門檻，完全簡化為「打開網頁就能用」。

### 1.2 硬體目標規格

依據 [FoloToy/ai-passport-micropython](https://github.com/FoloToy/ai-passport-micropython) 官方硬體規格：

| 硬體元件 | 規格與能力 | 平台設計限制 |
| :--- | :--- | :--- |
| **主控晶片 (MCU)** | ESP32-C3，8 MB Flash，無 PSRAM | SRAM 有限，嚴禁載入過大圖片或未壓縮資源，需有記憶體安全規範 |
| **顯示螢幕** | 240×320 ST7789，RGB565，80 MHz SPI | 模擬器與前端畫面嚴格鎖定 240×320 比例，中文需使用底座內建字體 |
| **音訊系統** | ES8311 Codec，支援 I²S MCLK | 底座預載基礎音效與蜂鳴 API，模擬器以 Web Audio API 對應模擬 |
| **實體按鍵** | UP、DOWN、OK 三鍵（ADC 分壓梯形電路）＋ POWER | UI 互動設計與積木需求卡皆圍繞三按鍵（短按／長按）展開 |
| **電池與無線** | CW2017 電量計、2.4 GHz Wi-Fi、BLE | 支援透過 Wi-Fi SoftAP 提供無需安裝 App 的跨平台傳檔能力 |
| **儲存與開機** | FAT 分區，開機優先執行 `/main.py` | 允許免重編譯 C/C++，直接替換 `/main.py` 或拼裝完整 `0x0` 固件 |

### 1.3 不可妥協的核心約束

- **100% 零後端伺服器**：整個平台必須為純靜態 PWA（HTML / CSS / JS / WASM），可部署於 GitHub Pages、Cloudflare Pages 或任何靜態空間，不依賴自建後端編譯伺服器、資料庫或 API 代理。
- **全運算於使用者裝置本機執行**：API Key 儲存、專案版本庫、AI API 請求、模擬器運行、`.bin` 固件打包與 USB 燒錄全部在使用者的手機、平板或電腦瀏覽器中完成。
- **支援反覆疊代（事前＋事後皆可改）**：使用者必須能先在網頁虛擬機試玩除錯，刷入實體機試玩後發現問題或有新點子，回到網頁能基於現有程式碼持續微調，且可隨時還原歷史版本。
- **支援雙產出格式**：能匯出並下載標準 `軟體名稱.bin`（可從 `0x0` 完整刷寫的合併固件）到電腦或裝置，同時支援快速傳送輕量 `軟體名稱.py`（針對已刷過底座的裝置，特別是 iPad/iPhone）。
- **兒童友善設計**：針對國小與國中生，隱藏複雜程式碼與英文錯誤堆疊（可選「進階檢視模式」開啟），支援語音輸入與引導式介面。

---

## 2. 系統總體架構

### 2.1 零伺服器四層架構

1. **PWA 互動層（Client UI & Kid UX）**：響應式版面（手機單欄分頁、平板／電腦雙欄工作台），整合 Service Worker 離線快取、語音輸入（Web Speech API）、積木式需求引導卡與家長設定模式。
2. **本機 AI 疊代引擎（Direct LLM Engine）**：瀏覽器直接透過 `fetch` 呼叫使用者所選的 **Gemini API** 或 **DeepSeek API**，搭配硬體 API System Prompt、增量修改（Iterative Patch）與靜態語法／安全檢查器（Linter）。
3. **雙層本機模擬器（Dual-Layer Local Simulator）**：
   - **第一層（預設／全裝置極速實測）**：基於 [Pyodide](https://www.online-python.com/pyodide)（CPython WebAssembly）＋ HTML5 Canvas 240×320 硬體墊片（Hardware Shim），模擬螢幕、三按鍵與音效，手機與舊平板也能秒開不閃退，並精準攔截 Python 報錯行號供一鍵修復。
   - **第二層（選用／電腦端完整驗證）**：整合 [FoloToy-Passport-Simulator](https://github.com/VOID001/FoloToy-Passport-Simulator)（ESP-EMU + QEMU WASM），在靜態託管環境透過 [coi-serviceworker](https://github.com/gzuidhof/coi-serviceworker) 啟用 `SharedArrayBuffer`，直接載入拼裝完成的 `軟體名稱.bin` 做最終硬體級驗證。
4. **打包與跨裝置寫入層（Packager & Multi-Device Flasher）**：在瀏覽器記憶體中將 `/main.py` 寫入預載的 MicroPython 底座 FAT 分區，產生完整 `軟體名稱.bin`，並依使用者裝置自動切換最合適的寫入通道。

### 2.2 跨裝置相容與傳輸矩陣

| 使用裝置與瀏覽器 | 模擬實測層 | 實體機寫入方式 | 下載檔案 | 備註與體驗設計 |
| :--- | :--- | :--- | :--- | :--- |
| **電腦 (Win/Mac/Linux)**<br>Chrome / Edge 89+ | 輕量層＋完整 WASM 層 | USB-C 有線直刷（[esptool-js](https://github.com/espressif/esptool-js) Web Serial） | `軟體名稱.bin` 與 `.py` | 支援直接寫入 `0x0` 完整固件，也支援透過串口快速更新 `/main.py` |
| **Android 手機／平板**<br>Chrome | 輕量層（Pyodide Canvas） | USB-C OTG 有線直刷（[esptool-js](https://github.com/espressif/esptool-js) WebUSB）或 Wi-Fi 熱點 | `軟體名稱.bin` 與 `.py` | 自動偵測 WebUSB 權限，失敗時無縫引導改用 Wi-Fi 熱點上傳 |
| **iPhone / iPad**<br>Safari / Chrome (WebKit) | 輕量層（Pyodide Canvas） | **底座內建 Wi-Fi 熱點上傳頁（Captive Portal）** | `軟體名稱.py` 與 `.bin` | 繞過 iOS 不支援 Web Serial 與 HTTPS 混合內容封鎖；PWA 匯出檔案後，連上裝置熱點自動跳出 `http://192.168.4.1` 選檔 3 秒完成 |

---

## 3. 核心模組詳細規格

### 3.1 共用底座固件與「防變磚安全模式」（Base Firmware Spec）

本專案需提供一份基於 [FoloToy/ai-passport-micropython](https://github.com/FoloToy/ai-passport-micropython) 的標準底座固件 `base_passport_mp.bin`（可透過 GitHub Actions 預先編譯一次並隨靜態網頁發布），並在其 `boot.py` 與內建模組中加入以下關鍵機制：

- **防變磚安全模式（Safe Mode）**：
  - **開機實體鍵觸發**：開機時按住 `OK` 鍵（或 `UP` 鍵）超過 2 秒，強制跳過 `/main.py`，直接進入救援模式。
  - **連續崩潰自動熔斷**：在 NVS／RTC 記錄啟動計數；若 `/main.py` 在開機後 5 秒內異常退出或觸發硬體 Watchdog 重啟累計達 3 次，系統自動切換為 Safe Mode，絕不陷入無限重啟。
  - **錯誤畫面回報**：進入 Safe Mode 時，在 240×320 螢幕顯示友善圖示與精簡錯誤摘要（同時透過 USB 串口輸出完整 Traceback），方便孩子或網頁讀取修復。
- **內建極簡 Wi-Fi 傳檔頁（Captive Portal）**：
  - 進入 Safe Mode 或在應用中長按組合鍵，ESP32-C3 開啟 SoftAP 熱點（如 `AI-Passport-XXXX`）與 DNS 強制導向。
  - 手機或 iPad 連上熱點後自動彈出內建輕量 HTTP 頁面（`http://192.168.4.1`），提供單一「選擇 `軟體名稱.py` 並安裝」大按鈕，上傳覆寫 `/main.py` 後自動重啟執行，完全避開 HTTPS 網站呼叫本機 HTTP IP 被瀏覽器封鎖的問題。
- **統一硬體抽象層（`passport_sdk.py`）**：
  - 封裝 `Display`（含預載繁體／簡體常用中文字體、基本幾何繪圖、雙緩衝防閃爍）、`Buttons`（事件回呼：短按／長按／連按）、`Audio`（內建提示音與簡易旋律播放）、`Storage`（簡易鍵值存檔，用於遊戲最高分）與 `System`（電量、時間）。
  - **核心原則**：讓 AI 只呼叫 `passport_sdk` 的高階安全 API，大幅降低產生記憶體溢位與硬體驅動錯誤的機率，同時讓網頁端 Pyodide 模擬器只需 1:1 實作同一份 `passport_sdk` 墊片即可完美對齊實體機行為。

### 3.2 本機直連 LLM 與反覆疊代引擎

- **多模型供應商支援（BYOK）**：
  - **Gemini**：直連 Google Generative Language API（如 `gemini-2.5-flash` / `gemini-2.5-pro`，支援瀏覽器 CORS）。
  - **DeepSeek**：直連 DeepSeek OpenAI-Compatible API（如 `deepseek-chat` / `deepseek-reasoner`）。
  - 預留自訂 Base URL 進階選項（供學校或進階用戶使用相容端點）。
- **System Prompt 與安全護欄**：
  - 完整注入 `passport_sdk` 的 API 簽章、240×320 座標系、三按鍵規範與 ESP32-C3 記憶體禁忌（禁止使用未內建的第三方函式庫、禁止無窮阻塞迴圈未讓出控制權、繪圖前須清除緩衝區）。
  - 要求模型回傳結構化 JSON（或明確分隔區塊），包含：`app_name`（建議軟體名稱）、`kid_summary`（用國小生看得懂的 2 句話說明做了什麼改動）、`controls_guide`（三個按鍵各自功能）、`code`（完整可執行的 `main.py`）。
  - 加入兒童友善內容護欄，過濾不當主題。
- **前端靜態安全檢查器（Pre-Run Linter）**：
  - 在交給模擬器或打包前，以正則／AST 檢查是否引入不支援的模組、是否有語法錯誤或過大靜態陣列；若未通過，直接自動觸發一次靜默修正請求（最多自動重試 2 次）。
- **雙向疊代與「一鍵修 Bug」**：
  - **事前模擬修錯**：模擬器執行若拋出 Python Exception，前端自動捕獲錯誤行號與訊息，不直接甩出一堆英文，而是跳出友善提示卡與一顆大按鈕**「🔧 讓 AI 幫我修好它」**，點擊後自動將「現行 `main.py` + 錯誤訊息」送給 LLM 修復並重新運行。
  - **事後實機優化**：孩子在實體機試玩後，回到網頁點選「我想改進這個作品」，可用語音或文字輸入（例如：「字太小看不到」、「按上鍵要跳更高一點」、「加上最高分紀錄」），前端將「目前版本程式碼 + 歷史摘要 + 新修改需求」送出進行增量修改。
- **時光機版本庫（IndexedDB）**：
  - 在瀏覽器本機 `IndexedDB` 儲存所有專案與每一次疊代快照（`v1`, `v2`, `v3`...），包含時間戳、修改描述、`main.py` 原始碼與預覽縮圖（Canvas 截圖）。
  - 孩子隨時可點選任一舊版本「試玩此版本」或「⏪ 還原成這個版本」，徹底消除「改壞了回不去」的焦慮。

### 3.3 雙層本機模擬器規格

- **Layer 1：輕量極速模擬器（預設，適用手機／平板／電腦）**
  - 使用 Web Worker 載入 [Pyodide](https://www.online-python.com/pyodide)，避免阻塞主執行緒 UI。
  - 實作與實體機 1:1 介面一致的 `passport_sdk` Python/JS 橋接層：
    - 繪圖指令即時繪製於 240×320 HTML5 `<canvas>`（高 DPI 縮放清晰呈現，外框繪製擬真 AI Passport 外型）。
    - 畫面下方／側邊配置大面積觸控虛擬按鍵（UP / DOWN / OK，電腦端同步綁定鍵盤 `↑` / `↓` / `Enter`）。
    - 音效指令轉由 Web Audio API 合成播放。
    - 模擬執行逾時保護（若偵測無窮迴圈卡死 Worker，3 秒自動終止並提示可一鍵讓 AI 修正）。
- **Layer 2：完整固件模擬器（選用，適用電腦端最終檢視）**
  - 整合 [FoloToy-Passport-Simulator](https://github.com/VOID001/FoloToy-Passport-Simulator) 靜態資源，搭配 [coi-serviceworker](https://github.com/gzuidhof/coi-serviceworker) 讓靜態網站也能啟用跨源隔離。
  - 僅在偵測為桌面裝置且使用者點擊「啟動硬體級深度預覽」時才延遲載入，將打包好的 `軟體名稱.bin` 直接載入驗證。

### 3.4 瀏覽器端 `.bin` 拼裝與多裝置燒錄

- **零伺服器 `.bin` 動態組裝引擎**：
  - 網頁首次啟動時從靜態資源下載並快取 `base_passport_mp.bin`（官方 MicroPython 合併固件，含 bootloader、partition table、MicroPython runtime 與空白／預設 FAT 資料分區）。
  - 當使用者點擊「下載 `軟體名稱.bin`」或「直接刷入裝置」時：
    1. 在瀏覽器記憶體複製一份 `base_passport_mp.bin` 的 `Uint8Array`。
    2. 透過純前端 FATFS 映像檔操作模組（由 Claude Code 於 Phase 0 評估選用最適合的輕量 JS/WASM FAT 庫，並驗證與 ESP-IDF `wear_levelling` / FAT 分區格式相容），將使用者當前的 `main.py` 寫入對應分區偏移位址。
    3. 驗證總大小不超過 8 MiB，產生 Blob 檔案命名為 `{軟體名稱}.bin`（自動過濾檔名非法字元）。
- **燒錄與匯出介面**：
  - **下載按鈕**：一鍵將 `{軟體名稱}.bin`（完整 `0x0` 固件，亦可用於 [FOLOTOY Flash Tool](https://tool.folotoy.com/) 刷入）或 `{軟體名稱}.py` 保存到本機。
  - **USB 一鍵直刷（PC / Android）**：整合 [esptool-js](https://github.com/espressif/esptool-js)，自動連線偵測 ESP32-C3，將 `{軟體名稱}.bin` 寫入位址 `0x0`，提供兒童看得懂的動畫進度條（「正在把你的遊戲裝進 AI Passport... 65%」）與防拔線提醒。
  - **iPad / iPhone 無線引導模式**：圖文步驟卡引導 3 步驟：（1）下載 `.py` 檔 → （2）AI Passport 開啟傳檔模式並連上 Wi-Fi → （3）在彈出頁面選檔上傳完成。

### 3.5 兒童友善 UX 與家長管理模式

- **靈感積木卡＋語音輸入**：
  - 首頁提供 4–6 個孩子一看就懂的範本卡片（例如：「反應力小遊戲」、「番茄鐘計時器」、「電子小寵物」、「抽籤決定器」、「英文單字卡」），點擊即可直接試玩或改編。
  - 創作區提供「我要做什麼（語音麥克風按鈕＋大字輸入框）」與「三個按鍵想做什麼（選填引導）」，大幅降低輸入門檻。
- **家長設定鎖（Parent Gate）**：
  - 進入 API Key 設定頁前，需通過簡易家長驗證（例如兩位數乘法或長按解鎖，可選設 4 位數 PIN 碼）。
  - **QR Code 離線匯入**：家長可在自己手機輸入 API Key 並設定「每日最大呼叫次數（例如 30 次）」，本機生成 QR Code 讓孩子的平板掃描匯入，全程無伺服器參與。
  - 明確標示隱私聲明：API Key 僅保存在本裝置瀏覽器中，直接與使用者選擇的 AI 服務商通訊。

---

## 4. 建議技術棧與專案目錄結構

為維持「零後端、易維護、手機流暢、可一鍵部署 GitHub Pages」，建議技術棧如下（Claude Code 可於 Phase 0 視審查結果微調）：

- **前端框架**：Vite + TypeScript + React（或 Preact，體積更輕）+ Tailwind CSS + `vite-plugin-pwa`
- **本機儲存**：`idb`（封裝 IndexedDB，管理專案、版本時光機與快取）
- **語音輸入**：瀏覽器原生 Web Speech API（附文字輸入回退）
- **模擬器層**：Pyodide（Web Worker）+ HTML5 Canvas 2D + Web Audio API；選配 `FoloToy-Passport-Simulator` WASM
- **燒錄與打包**：`esptool-js`（Web Serial / WebUSB）+ 瀏覽器端 FATFS 打包模組
- **QR Code**：`qrcode`（產生）+ `html5-qrcode`（掃描，供家長快速匯入 Key）

### 建議目錄結構

```text
ai-passport-kids-pwa/
├── REVIEW_AND_DECISIONS.md        # Phase 0 多專家審查報告與架構定案
├── firmware-base/                 # 共用底座固件與安全模式腳本
│   ├── boot.py                    # 防變磚安全模式與崩潰熔斷邏輯
│   ├── passport_sdk.py            # 統一硬體抽象層（螢幕/按鍵/音效/存檔）
│   ├── captive_portal.py          # iOS/平板 Wi-Fi 熱點極簡上傳網頁
│   └── build_base_firmware.md     # 透過 GitHub Actions 建置 base_passport_mp.bin 的說明
├── public/
│   ├── coi-serviceworker.js       # 靜態託管跨源隔離支援（供完整 WASM 模擬器選用）
│   ├── firmware/                  # 放置預編譯底座 base_passport_mp.bin 與 partition metadata
│   └── manifest.webmanifest       # PWA 設定檔與圖示
├── src/
│   ├── components/
│   │   ├── KidPromptBuilder.tsx   # 積木卡 + 語音輸入 + 按鍵設定引導
│   │   ├── VirtualPassport.tsx    # 240x320 擬真模擬器外框與觸控按鍵
│   │   ├── TimeMachinePanel.tsx   # 版本歷史、一鍵還原與差異摘要
│   │   ├── FlashModal.tsx         # 跨裝置偵測（USB直刷 / 下載.bin / iPad熱點引導）
│   │   └── ParentSettingsModal.tsx# 家長鎖、API Key 管理、QR Code 掃描與每日額度
│   ├── services/
│   │   ├── llmClient.ts           # Gemini / DeepSeek 統一瀏覽器直連客戶端
│   │   ├── promptTemplates.ts     # System Prompt、增量修改 Prompt、自動修錯 Prompt
│   │   ├── codeLinter.ts          # 執行前靜態語法與安全規則檢查
│   │   ├── pyodideWorker.ts       # Web Worker 執行 Pyodide 與 passport_sdk 模擬墊片
│   │   ├── binPackager.ts         # 瀏覽器端將 main.py 寫入底座 FAT 分區產出 .bin
│   │   ├── espFlasher.ts          # esptool-js Web Serial / WebUSB 封裝
│   │   └── db.ts                  # IndexedDB 專案與版本庫管理
│   └── App.tsx
└── tests/                         # 單元測試與端對端驗證腳本
```

---

## 5. 分階段實作路線圖（供 Claude Code 依序執行）

- **Phase 0：多專家審查與技術驗證**
  - 完成第 0 節所述五位專家審查，產出 `REVIEW_AND_DECISIONS.md`。
  - 特別驗證：瀏覽器端修改 MicroPython FAT 分區映像檔（含 ESP32 wear levelling 標頭相容性）是否可靠；若存在風險，須提出明確替代方案（例如使用無 wear-levelling 的原生 FAT/LittleFS 分區配置於自訂底座中）並記錄。
- **Phase 1：PWA 骨架、兒童 UX 與本機資料庫**
  - 建立 Vite + PWA 專案架構、響應式介面（支援手機豎屏、平板橫屏與桌面端）、IndexedDB 時光機與家長設定鎖（含 QR Code 匯入與離線儲存）。
- **Phase 2：Gemini / DeepSeek 直連與疊代引擎**
  - 實作雙模型 API 串接、System Prompt、結構化輸出解析、靜態 Linter、增量修改與每日呼叫次數軟上限。
- **Phase 3：輕量模擬器與一鍵自動修 Bug 閉環**
  - 實作 `pyodideWorker.ts` 與 `passport_sdk` 240×320 Canvas／按鍵／音效模擬墊片，打通「執行報錯 → 捕獲 Traceback → 一鍵 AI 修復 → 自動重跑」完整迴圈，並內建 3 個可直接試玩的示範小應用。
- **Phase 4：`.bin` 動態拼裝與全裝置刷機／下載**
  - 實作 `binPackager.ts` 產出 `軟體名稱.bin` 並驗證檔案下載、整合 `esptool-js`（Web Serial + WebUSB）直刷流程，以及 iPad/iPhone 熱點傳檔圖文引導。
- **Phase 5：底座防變磚安全模式與 Captive Portal**
  - 撰寫 `firmware-base/` 下的 `boot.py`、`passport_sdk.py` 與 `captive_portal.py`，並提供清楚的打包與刷入底座指南。
- **Phase 6：全面測試與靜態部署驗證**
  - 執行單元測試（Linter、`.bin` 偏移與大小驗證、IndexedDB 版本還原、Prompt 解析）與建置檢查（`npm run build`），確認產物可直接部署於 GitHub Pages 無任何後端依賴。

---

## 6. 驗收標準與參考來源

### 6.1 關鍵驗收指標

- **零伺服器驗證**：將 `dist/` 靜態目錄部署於純靜態環境後，斷開任何自建後端仍可完整操作所有功能。
- **疊代體驗驗證**：能成功完成「建立 v1 → 模擬器試玩 → 故意注入語法錯誤觸發一鍵 AI 修復產生 v2 → 輸入新需求優化產生 v3 → 透過時光機一鍵切回 v1」。
- **產出物驗證**：能正確下載命名為 `{軟體名稱}.bin` 的檔案（大小符合目標 Flash 限制且包含更新後的 `main.py`）以及 `{軟體名稱}.py`，並能正常觸發 `esptool-js` 串口連線流程。
- **跨裝置介面驗證**：在手機（375px 寬）、平板（768px–1024px 寬）與電腦（1280px+ 寬）視窗下，模擬螢幕、三顆虛擬按鍵與語音／修改區皆無破版或難以點擊的問題。

### 6.2 參考資料與上游專案

- [AI Passport 官方教學：用 AI Agent 創造專屬玩法](https://ai-passport.folotoy.cn/guides/create-a-play-with-agent/)
- [FoloToy/ai-passport 官方建置與測試規範](https://github.com/FoloToy/ai-passport/blob/main/docs/development/engineering/build-and-test.md)
- [FoloToy/ai-passport-micropython 官方 MicroPython 專案](https://github.com/FoloToy/ai-passport-micropython)
- [FoloToy-Passport-Simulator（WASM / QEMU 瀏覽器模擬器）](https://github.com/VOID001/FoloToy-Passport-Simulator)
- [Espressif esptool-js（瀏覽器 Web Serial / WebUSB 燒錄庫）](https://github.com/espressif/esptool-js)
- [FOLOTOY 官方網頁刷機工具](https://tool.folotoy.com/)
- [Pyodide（瀏覽器端 WebAssembly Python 執行環境）](https://www.online-python.com/pyodide)
- [coi-serviceworker（靜態網站啟用 Cross-Origin Isolation 工具）](https://github.com/gzuidhof/coi-serviceworker)
