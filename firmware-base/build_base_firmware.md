# AI Passport 底座韌體說明與自訂建置指南

## 1. 目前使用的預編譯底座

本平台預設直接採用官方 [`FoloToy/ai-passport-micropython`](https://github.com/FoloToy/ai-passport-micropython) Release `v0.1.1` 所發布之 `build-FOLOTOY_AI_PASSPORT-merged.bin`（已預置於 `public/firmware/base_passport_mp.bin`）。

- **優點**：使用者完全不需要安裝 ESP-IDF 5.5.3 或任何編譯工具鏈，網頁會自動將 `boot.py`、`passport_sdk.py`、`captive_portal.py`、`font_cache.py` 與學生的 `main.py` 寫入 `0x300000` FAT12 分區，並拼裝為單一可刷寫的 `.bin` 檔案。

## 2. 分區偏移規範 (`partitions-8MiB-ai-passport.csv`)

| 分區名稱 | 類型 | 起始位址 | 大小 |
| :--- | :--- | :--- | :--- |
| `nvs` | data/nvs | `0x9000` | `0x6000` (24 KiB) |
| `phy_init` | data/phy | `0xF000` | `0x1000` (4 KiB) |
| `factory` | app/factory | `0x10000` | `0x2F0000` (約 2.94 MiB) |
| `vfs` | data/fat | `0x300000` | `0x500000` (5 MiB) |

## 3. 更新底座韌體步驟

1. 從官方 Releases 下載最新版 `build-FOLOTOY_AI_PASSPORT-merged.bin` 與 `.sha256`。
2. 覆蓋至 `public/firmware/base_passport_mp.bin`。
3. 更新 `public/firmware/manifest.json` 內的版本號後重新執行 `npm run build`。
