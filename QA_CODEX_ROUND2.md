# 《第二輪回歸測試與實產應用報告》

**整體結果：韌體與程式檔深度驗證通過。** 有一項生成後的狀態文字未確認；畫布實際為 240×320、可見非黑像素，且按鍵能操作。

| 驗證項目 | 結果 | 實測 |
|---|---|---|
| 反應力大挑戰 UP／DOWN／OK | PASS | 三鍵點擊後 Canvas 像素皆有變化 |
| Gemini 設定與連線 | PASS | 預設 `gemini-3.8-flash`；取得 28 項模型；連線成功；今日已用 1 次 |
| 金鑰儲存檢查 | PASS | `localStorage`、`sessionStorage` 均未發現明文金鑰 |
| 新遊戲生成與靜態檢查 | PASS | 生成「接金幣大作戰」；安全檢查通過；未出現錯誤覆蓋層，因此不需 AI 修復 |
| 生成後模擬器狀態文字 | **FAIL／未確認** | 未讀到精確的「運行中 (240×320)」字串；但畫布為 240×320、非黑像素 76,654，UP／DOWN／OK 均造成畫面變化 |
| 時光機與修改介面 | PASS* | 手機寬度下可點擊並切換面板；此補測顯示的是新載入頁面的 v1 紀錄，未確認生成後版本歷史 |
| 瀏覽器下載 | PASS | 透過「裝進 Passport」下載 `.bin` 與 `.py` |
| 韌體與 Python 驗證 | PASS | `.bin` 大小、底座前綴、FAT12 檔案及 AST 檢查皆通過 |
| 清理 | PASS | `vite preview` 已關閉，臨時腳本已刪除 |

## 生成作品與操作

遊戲會隨機掉落金幣與炸彈。**UP 左移籃子、DOWN 右移；接到金幣加 10 分並發出音效，碰到炸彈則結束並顯示分數；遊戲結束後按 OK 重新開始。**畫面顯示「分數」與「最高」紀錄。生成程式也包含最高分儲存與音效呼叫。

## 產物

`generated-demo/` 內共三個檔案：

- [接金幣大作戰.bin](<C:/Users/LENOVO/Downloads/消耗token專題/ai passport tool/generated-demo/接金幣大作戰.bin>) — **3,215,360 bytes**
- [接金幣大作戰.py](<C:/Users/LENOVO/Downloads/消耗token專題/ai passport tool/generated-demo/接金幣大作戰.py>) — **12,230 bytes**
- [preview.png](<C:/Users/LENOVO/Downloads/消耗token專題/ai passport tool/generated-demo/preview.png>) — **7,115 bytes**

`.bin` 小於 8 MiB；前 2,490,608 bytes 與 `base_passport_mp.bin` 完全一致。從 `0x300000` 的 FAT12 區段成功抽出五個必要檔案；`main.py` 通過 AST 並含 `import passport`、`passport.start(...)`。無線傳檔 `.py` 含 `_FONT_16` 中文點陣字典且通過 AST；指定的三個 `firmware-base` 檔案也通過 AST。

本次完成檔案層級與模擬器驗證，**未實際刷入實體機**；生成後的狀態文字與版本歷史仍需在同一生成工作階段確認。

