# 第一輪 Codex 多角色 QA 測試報告

## 測試摘要

測試日期：2026-11-28。測試對象為 `dist/`，透過指定的 Vite preview 位址，以 Python Playwright 和 Chromium 操作。專案原始碼未修改；測試用暫存腳本及下載檔已清除，preview 伺服器已關閉。

| 項目 | 結果 | 實測摘要 |
|---|---|---|
| WASM、韌體資源與瀏覽器錯誤 | WARN | 三項資源均回應 200；無 `pageerror` 或其他 HTTP 錯誤。Gemini 預設模型呼叫回應 404，詳見問題清單。 |
| 5 個內建範本 | WARN | 全部進入 `運行中 (240×320)`，Canvas 均有非黑像素；「反應力大挑戰」的 UP、DOWN 未造成像素變化。 |
| Gemini 預設模型 | FAIL | 預設模型及另外兩個內建選項均遇到 404。 |
| Gemini 全閉環 | PASS* | 以可用模型完成新建、修改、故意改壞後修復及還原 v1。該模型目前不能從頁面下拉選單選取；測試只在隔離頁面加入選項。 |
| API Key 儲存與傳送 | PASS | 檢查的 `localStorage`、`sessionStorage`、IndexedDB 未發現明文；實際 Gemini 請求使用 `x-goog-api-key` header，URL 沒有 `?key=`。 |
| 家長鎖與每日上限 | PASS / WARN | 設定 PIN 後，錯誤 PIN 被拒、正確 PIN 可解鎖；達到每日上限後，創作請求遭阻擋。但「測試連線」呼叫不計入上限。 |
| 跨裝置版面 | PASS | 375×812、768×1024、1280×800 均無水平溢出；手機底部分頁可切換。 |
| `.bin`、`.py` 匯出 | PASS | `.bin` 為 3,207,168 bytes，符合 8 MiB 上限並含指定 FAT12 檔案；`.py` 含中文字型資料。 |
| 韌體語法與靜態審查 | WARN | 三個指定 Python 檔均通過 `ast.parse`。發現救援 AP、GPIO0 單位及啟動復原等風險；未進行實機燒錄或硬體測試。 |

`*` Gemini 閉環使用 `gemini-3.8-flash` 完成；此模型是測試時在隔離頁面加入的選項，未修改專案。

## 實測通過項目

### 範本模擬與按鈕

以下比例是 Canvas 中非純黑像素數 ÷ 76,800 像素：

| 範本 | 非黑像素 | UP / DOWN / OK 像素變化 |
|---|---:|---|
| 反應力大挑戰 | 76,642 / 76,800（99.7943%） | 否 / 否 / 是 |
| 番茄專注鐘 | 76,800 / 76,800（100%） | 是 / 是 / 是 |
| 電子小萌寵 | 76,624 / 76,800（99.7708%） | 是 / 是 / 是 |
| 抽籤決定器 | 76,800 / 76,800（100%） | 是 / 是 / 是 |
| 太空閃躲戰 | 2,938 / 76,800（3.8255%） | 是 / 是 / 是 |

每個範本都進入 240×320 運行狀態，沒有錯誤覆蓋層。太空範本非黑像素較少，但仍有可辨識的非黑畫面像素。

### Gemini 閉環與安全檢查

- 預設 `gemini-2.5-flash` 測試連線收到 HTTP 404。Google 回應為：`This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.8-flash for the latest features and improvements. We recommend you to use the Interactions API (https://aistudio.google.com/docs/get-started).`
- 預設下拉選單中的 `gemini-2.5-pro` 和 `gemini-2.0-flash` 也收到 404。模型探索階段共記錄 6 次 Gemini 404；完整流程中只出現預設模型的 404，沒有其他頁面錯誤。
- 使用可用模型完成電子骰子 v1、追加中文標題與音效產生 v2、故意加入錯誤程式碼後觸發「哎呀！小程式打結了」，再由「讓 AI 幫我修好它！」產生 v3 並恢復運行；最後還原 v1，頁面顯示「已還原到 v1」。
- 設定每日上限為 3，完成 3 次成功生成後再送出創作，頁面顯示額度提示，Gemini POST 數沒有增加。
- 首次尚未設定 PIN 時，家長設定頁可直接進入；設定 PIN 後，錯誤與正確 PIN 的鎖定行為符合預期。

### 匯出與韌體語法

- `.bin`：3,207,168 bytes（約 3.06 MiB），小於 8 MiB。於 `0x300000` 偏移解析到 FAT12，並找到 `BOOT.PY`、`main.py`、`passport_sdk.py`、`captive_portal.py`、`font_cache.py`。
- `.py`：12,121 bytes；含 `_FONT_16`、中文字元資料，辨識到 90 筆 16×16 點陣記錄。
- `firmware-base/boot.py`、`passport_sdk.py`、`captive_portal.py` 均通過 Python `ast.parse`。

### 響應式版面

375×812、768×1024、1280×800 的 `scrollWidth` 分別等於 `clientWidth`，沒有水平溢出。手機底部「試玩模擬器」、「AI 創作修改」、「時光機」三個分頁均能切換。

## 發現之問題與建議

### High

1. **預設 Gemini 模型已對新使用者不可用**

   檔案：[llmClient.ts](C:/Users/LENOVO/Downloads/消耗token專題/ai%20passport%20tool/src/services/llmClient.ts:10)、[ParentSettingsModal.tsx](C:/Users/LENOVO/Downloads/消耗token專題/ai%20passport%20tool/src/components/ParentSettingsModal.tsx:227)

   - **重現：**開啟家長設定，使用預設模型按「測試連線」；再測試另外兩個內建模型選項。
   - **結果：**三個選項均遇到 HTTP 404。成功使用的 `gemini-3.8-flash` 不在頁面選單中，創作流程無法直接選到。
   - **建議：**更新預設模型與可選清單，或提供可編輯模型欄位；將 API 錯誤清楚呈現給家長。

2. **開放救援 AP 可上傳未設限的程式檔**

   檔案：[captive_portal.py](C:/Users/LENOVO/Downloads/消耗token專題/ai%20passport%20tool/firmware-base/captive_portal.py:99)、[captive_portal.py](C:/Users/LENOVO/Downloads/消耗token專題/ai%20passport%20tool/firmware-base/captive_portal.py:134)

   - **發現：**救援 AP 使用無密碼模式；`POST /upload` 讀取 `Content-Length` 後將資料累積到記憶體並直接寫入 `/main.py`。程式沒有明確的上傳大小上限、完整收件長度核對或總體上傳期限。單次 socket timeout 不等於整個上傳期限。
   - **風險：**附近可連線者可能覆寫程式；過大或不完整的上傳也可能耗盡 RAM 或留下損壞程式。
   - **建議：**加入配對憑證或隨機 WPA2 密碼、限制檔案大小、核對實收長度與總體期限，先寫暫存檔並驗證成功後再替換 `/main.py`。

### Medium

1. **GPIO0 ADC fallback 讀值與電壓門檻單位不一致**

   檔案：[boot.py](C:/Users/LENOVO/Downloads/消耗token專題/ai%20passport%20tool/firmware-base/boot.py:27)、[passport_sdk.py](C:/Users/LENOVO/Downloads/消耗token%E5%B0%88%E9%A1%8C/ai%20passport%20tool/firmware-base/passport_sdk.py:242)

   - **發現：**程式優先以 `read_uv() // 1000` 取得 mV；fallback 使用 `adc.read()` 原始值，卻仍和 mV 門檻比較。MicroPython ESP32 文件說明 `ADC.read()` 是 0–4095 原始讀值，而 `read_uv()` 回傳微伏特。[MicroPython ESP32 quick reference](https://docs.micropython.org/en/v1.24.0/esp32/quickref.html)
   - **風險：**不支援 `read_uv()` 的版本可能誤判 GPIO0 按鈕或救援模式。
   - **建議：**依韌體版本明確換算成同一單位，並以實際板子的 ADC 校正值驗證門檻。

2. **損壞或型別錯誤的 crash-state JSON 可能繞過復原處理**

   檔案：[boot.py](C:/Users/LENOVO/Downloads/消耗token專題/ai%20passport%20tool/firmware-base/boot.py:39)、[boot.py](C:/Users/LENOVO/Downloads/消耗token專題/ai%20passport%20tool/firmware-base/boot.py:93)

   - **重現方式：**讓狀態檔內容是合法 JSON，但不是預期的物件，例如陣列或 `null`。
   - **發現：**讀取後未確認資料型別，後續對狀態呼叫 `.get()` 可能在救援處理外拋出例外；狀態檔也以覆寫方式儲存。
   - **建議：**載入後驗證欄位與型別；格式不符時使用安全預設值，並採暫存檔加原子替換。

3. **「測試連線」不受每日呼叫上限計數**

   檔案：[llmClient.ts](C:/Users/LENOVO/Downloads/消耗token專題/ai%20passport%20tool/src/services/llmClient.ts:195)、[App.tsx](C:/Users/LENOVO/Downloads/消耗token%E5%B0%88%E9%A1%8C/ai%20passport%20tool/src/App.tsx:230)

   - **重現：**連續按家長設定中的「測試連線」。
   - **發現：**連線測試會送出 Gemini `generateContent` 請求，但不增加每日使用量；上限只在創作流程檢查。
   - **建議：**將連線測試納入計數與上限，或設定專用測試額度並清楚告知家長。

4. **無 WebCrypto 時的 API Key fallback 是可逆編碼**

   檔案：[cryptoStorage.ts](C:/Users/LENOVO/Downloads/消耗token專題/ai%20passport%20tool/src/services/cryptoStorage.ts:55)

   - **發現：**無法使用 WebCrypto 時，程式改用 `plain:` 加 Base64 儲存；這不是加密。正常測試環境有 WebCrypto，因此實測儲存未發現明文。
   - **建議：**無法加密時停止儲存並提示家長，或要求安全來源，不要以可逆編碼作為保護方式。

### Low

1. **反應力範本顯示的 UP 說明沒有對應功能**

   檔案：[templates.ts](C:/Users/LENOVO/Downloads/消耗token專題/ai%20passport%20tool/src/data/templates.ts:59)

   - **重現：**開啟「反應力大挑戰」並按 UP；Canvas 沒有像素變化。範本程式有 DOWN、OK 分支，沒有 UP 分支，但操作說明將 UP 描述為查看最高紀錄。
   - **建議：**補上最高紀錄功能，或調整畫面操作說明。

2. **序列讀取 timeout timer 未在讀取成功時清除**

   檔案：[mpremoteWeb.ts](C:/Users/LENOVO/Downloads/消耗token%E5%B0%88%E9%A1%8C/ai%20passport%20tool/src/services/mpremoteWeb.ts:43)

   - **發現：**每次 `readUntil` 讀取都建立 timeout；若資料先到，計時器仍會保留到期限。
   - **建議：**讀取成功後清除 timer，或改用單一讀取迴圈搭配總期限。

## 驗收界線與清理

韌體部分為語法與靜態程式碼審查，未接實體 Passport、未量測 GPIO0 實際電壓，也未燒錄韌體；模擬器與瀏覽器測試不能代替實機驗收。測試腳本及下載暫存檔已清除，Vite preview 已關閉，未產生專案內報告檔或修改 `src/`、`firmware-base/`、`public/`。

