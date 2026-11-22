# 時分居酒屋

![時分居酒屋封面](src/public/assets/img/cover.png)

本地長篇角色對話工具，自帶破甲（deepseek＋gemini，其他不知道行不，我沒玩過），提供角色卡、Prompt 與對話存檔，並支援 Discord、QQ 私聊及 NovelAI 跑圖。

## 功能

- 角色卡與助手：多開場、世界書、匯入與匯出。角色卡世界書可一鍵加入全局，同名略過；觸發時會列出條目，`{{保持世界}}` 可停用本回合所有世界書。
- 對話：串流生成、圖片輸入、訊息編輯、上下文壓縮、存檔與錯誤提示；統計時間可辨識中文天數且不會倒退，並顯示切換提示；錯誤或不足 200 字的回覆不會自動補寫。
- 改詞：全局套用於正文、大模型和圖片理解，自動辨識繁簡字形，僅附上本次命中的規則並還原回覆；編輯時標示重複詞，規則包含於全局設定和作者預設。
- 故事：本地、Discord 頻道及 QQ 私聊各自保存對話進度。
- Discord 支援快捷劇情指令；生成結果會更新原本的回覆，錯誤詳情僅指令使用者可見。
- NovelAI：圖片生成、參考圖、歷史、收藏與圖片檢視。
- 支援 DeepSeek、OpenAI、Gemini、智譜 GLM、OpenRouter 及自訂對話 API。
- 大模型和圖片理解可各自設定獨立 API；未啟用時沿用正文 API。
- AI 呼叫紀錄包含正文與大模型，並記錄 Gemini 快取欄位是否回傳；費用區分實際扣款與估算，未知模型可在環境設定的「API 計價」填入單價。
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

啟動後開啟 [主頁](http://localhost:3234) 或 [NovelAI 頁面](http://localhost:3234/novelai.html)。第一次使用時，在主頁「環境設定」選擇對話 API 供應商、模型並填入 API Key，保存後選擇角色卡或助手開始對話。

隨附作者預設啟用了獨立的 DeepSeek 大模型 API，需另外設定大模型 API Key，或在環境設定中改為沿用對話 API。

NovelAI Token、Discord Bot 與 QQ Bot 均為選配；各平台的設定方式與指令見[詳細文件](docs/DETAILS.md)。

## 資料與更新

- `data/` 保存本機設定、角色卡、故事、存檔及 NovelAI 收藏；`.env` 會備份至 `data/environment.env`。兩者含個人資料與憑證，請勿分享。
- 備份或更換版本前請先停止服務並備份整個 `data/`。NovelAI 圖片歷史與參考圖草稿存在瀏覽器，**不包含在 `data/` 備份中**。
- 使用 Git 下載的專案在 `npm start` 時會檢查更新；有本機程式改動、分支分岔或無法連線時會保留現有版本。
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
