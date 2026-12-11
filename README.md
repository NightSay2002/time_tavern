# 時分居酒屋

![時分居酒屋封面](src/public/assets/img/cover.png)

本地長篇角色對話工具，自帶破甲（deepseek,gemini,glm,chatgpt），提供角色卡、Prompt 與對話存檔，並支援 Discord、QQ 私聊及 NovelAI 跑圖。

## 功能

- **長篇對話**：串流回覆、圖片輸入、訊息編輯、按 Prompt 模式設定的上下文壓縮與存檔。
- **角色與劇情**：角色卡、助手、多開場、世界書與時間跳轉預告；支援自訂 Prompt、assistant 續寫與改詞。
- **多頻道**：可新增本地頻道，Discord 頻道與 QQ 私聊也各自保存進度。
- **NovelAI**：圖片生成、參考圖、歷史與收藏。
- **API**：支援 DeepSeek、OpenAI、Gemini、智譜 GLM、OpenRouter 和自訂端點。大模型可用獨立 API，亦套用破甲內容、改詞與 assistant 續寫；Gemini 自動略過續寫。

本機操作紀錄保留三天，詳見[資料檔](docs/DETAILS.md#資料檔)。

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
