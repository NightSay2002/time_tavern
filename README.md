# 時分居酒屋

![時分居酒屋封面](src/public/assets/img/cover.png)

本地長篇角色對話工具，自帶破甲（deepseek,gemini,glm,chatgpt），提供角色卡、Prompt 與對話存檔，並支援 Discord、QQ 私聊及 NovelAI 跑圖。

## 功能

- 角色卡與助手：多開場、世界書、匯入與匯出。回覆末尾會預告下一輪可能觸發的世界書；送出時加入 `{{保持世界}}` 可略過本輪套用。
- 對話：串流生成、圖片輸入、訊息編輯、上下文壓縮、存檔與錯誤提示；統計時間可辨識中文天數且不會倒退，並顯示切換提示；錯誤或不足 200 字的回覆不會自動補寫。
- 破甲、assistant續寫與改詞：可按 API 供應商設定正文 Prompt 頭尾內容、加入隱藏的 assistant 續寫開頭，以及套用全局改詞與回覆還原；改詞 Prompt 與替換規則分區編輯。
- 故事：可從網頁聊天選單旁的 `＋` 新增本地頻道，各頻道及 Discord／QQ 私聊獨立保存對話進度。
- Discord 支援快捷劇情指令；長回覆會完整分段，回饋表情只顯示在最後一段；生成結果會更新原本的回覆，錯誤詳情僅指令使用者可見。
- 桌面聊天置中留白；招牌與功能面板可滑入和固定。首次操作時，時分會跳進聊天畫面打招呼，再跑出畫面。NovelAI 跑圖頁支援參考圖、歷史、收藏與圖片檢視。
- API 選單提供 DeepSeek、OpenAI、Gemini、智譜 GLM、OpenRouter 和自訂相容端點，支援自動取得模型清單。既有舊供應商設定保留。
- 對話與大模型 API 分別按供應商保存設定，並依所選模型顯示可用的思考與溫度選項；未啟用獨立大模型 API 時沿用對話 API。聊天圖片由主要對話模型直接處理。
- API Proxy 可在環境設定中獨立開關；停用時保留網址與認證資料，所有 API 暫時改用直連。
- AI 呼叫紀錄包含正文與大模型，並記錄 Gemini 快取欄位是否回傳；費用區分供應商實際回報與官方／OpenRouter 端點估算，沒有可靠牌價時顯示未知。
- Gemini 使用原生 API 串流輸出並請求思考摘要，支援 Gemini 4 Carbon／Hydrogen 的思考強度與費用估算；摘要及快取命中率依供應商回傳資料顯示。四類可調整安全過濾設定為 `OFF`，Google 的不可調整保護仍會生效。

## 快速啟動

在專案資料夾中啟動：

macOS：

```bash
./start-mac.command
```

Windows：開啟 `start-win.bat`。

啟動器會檢查 Node.js 與 npm；缺少時會下載專案專用的 Node.js，並安裝必要套件。第一次安裝需要連線至 Node.js 官網與 npm registry。

手動啟動需要 Node.js `>=18.17` 與 npm：

```bash
npm install
npm start
```

啟動後開啟 [主頁](http://localhost:3234) 或 [NovelAI 頁面](http://localhost:3234/novelai.html)。第一次使用時，前往「環境設定 → 對話 API」，選擇供應商、模型並填入 API Key，按底部「保存 .env」，再選擇角色卡或助手開始對話。

作者預設包含正文 Prompt、改詞 Prompt 與詞表、各供應商的內容設定和助手續寫設定，不含 API Key 或 Proxy 憑證。預設使用獨立的 DeepSeek 大模型 API，需另填 Key 或改為沿用對話 API。

NovelAI Token、Discord Bot 與 QQ Bot 均為選配；各平台的設定方式與指令見[詳細文件](docs/DETAILS.md)。

## 資料與更新

- `data/` 保存本機設定、角色卡、故事、存檔及 NovelAI 收藏；`.env` 會備份至 `data/environment.env`。兩者含個人資料與憑證，請勿分享。
- 備份或更換版本前請先停止服務並備份整個 `data/`。NovelAI 圖片歷史與參考圖草稿存在瀏覽器，**不包含在 `data/` 備份中**。
- 使用 Git 下載的專案在 `npm start` 時會檢查更新；有本機程式改動時不會搬移或還原發布預設。分支分岔或無法連線時也會保留現有版本。
- 匯入全局設定或使用作者預設會清空目前對話及 AI 呼叫紀錄；請先保存需要保留的對話存檔。

## 預覽

<details>
<summary>查看四張截圖</summary>

![主頁截圖](src/public/assets/img/image1.png)

![Prompt 編輯截圖](src/public/assets/img/image2.png)

![NovelAI 跑圖頁截圖](src/public/assets/img/image3.png)

![NovelAI 圖片檢視截圖](src/public/assets/img/image4.png)

</details>

NovelAI 也有[純靜態版本](https://nightsay2002.github.io/novelai-image-static/)。

## 詳細文件

[環境設定、API、Discord／QQ 指令、資料格式與開發檢查](docs/DETAILS.md)
