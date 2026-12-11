# 時分居酒屋細節文件

## 啟動器檢查

`start-mac.command` 與 `start-win.bat` 的共同流程：

- 切到專案根目錄。
- 根目錄缺少 `.env` 時，先從 `data/environment.env` 還原。
- 從 `.env` 讀取 `PORT`，沒有就用 `3234`。
- 檢查系統 `node` 是否至少為 18.17 且有 npm；不符合時從 Node.js 官方下載最新 24.x LTS 到 `.runtime/node/`。
- 下載的專案 Node.js 會比對官方 `SHASUMS256.txt`，不符合時停止啟動；不需要管理員權限，也不修改系統 Node.js。
- 檢查 `node_modules/discord.js` 與 `node_modules/opencc-js` 等必要執行依賴，缺少時執行 `npm install`。
- 打開 `http://localhost:<PORT>`。
- 執行 `npm start`。

第一次啟動是否套用預設：

- 主功能：會。後端先把 `defaults/app-defaults.json` 複製到 `data/app-defaults.json`；沒有 `data/app-state.json` 時，`createDefaultState()` 會讀取本機預設。
- NovelAI：會。後端先建立 `data/novelai-defaults.json`；`src/public/novelai.js` 在沒有 localStorage draft 時，會呼叫 `/api/novelai/defaults` 讀取本機預設。
- 啟動器本身不需要呼叫「匯入全局設定」API；預設由 server 與 NovelAI 頁面自動讀取。
- 缺少可用 Node.js 時，第一次啟動需要連線至 `nodejs.org`；缺少 npm 套件時也需要連線至 npm registry。之後可重用 `.runtime/node/` 與 `node_modules/`。
- 目前發布預設包含 22 張角色卡、2 個助手及 5 種 Prompt 模式。

## 環境變數

常用設定可在主頁「環境設定」按分類編輯；切換分類會保留未保存的輸入，自訂環境變數在「進階」。底部「保存 .env」一次寫入所有分類，並同步備份到 `data/environment.env`。若新版本缺少根目錄 `.env`，啟動時會自動從備份還原。

| 變數 | 預設 | 說明 |
| --- | --- | --- |
| `PORT` | `3234` | 本地 HTTP server port。 |
| `TIME_TAVERN_AUTO_UPDATE` | `1` | 每次 `npm start` 啟動時檢查 GitHub；`0`、`false`、`off` 關閉。 |
| `CHAT_API_PROVIDER` | `deepseek` | 選單提供 `deepseek`、`openai`、`gemini`、`zhipu`、`openrouter`、`custom`。 |
| `CHAT_API_RETRY_COUNT` | `3` | 連線及暫時性 HTTP 失敗的額外重試次數，0–20；20 表示首次加上重試最多 21 次。 |
| `CHAT_API_OPENROUTER_PROVIDER` | 空白 | OpenRouter 推理供應商 slug，例如 `deepinfra`；可選精確端點如 `deepinfra/fp8`。空白自動路由。 |
| `CHAT_API_KEY` | 空 | 正文、補寫、角色卡助手、壓縮、大模型處理與所有故事共用的對話 Key。舊版主 Key 直接沿用。 |
| `API_PROXY_ENABLED` | `1` | API Proxy 開關；設為 `0` 時保留 Proxy 內容但所有 API 改用直連。舊設定沒有此欄位時視為啟用。 |
| `API_PROXY_URL` | 空 | HTTP／HTTPS 網路代理網址，亦接受 `主機:連接埠`，未指定協定時使用 HTTP；留空直接連線。 |
| `API_PROXY_USERNAME` | 空 | Proxy Basic 認證使用者名稱。 |
| `API_PROXY_PASSWORD` | 空 | Proxy 密碼；無認證代理可留空。 |
| `CHAT_API_BASE_URL` | 依 provider | 只有 `custom` 讀取此值；可填 Base URL 或完整 Chat Completions 路線。其他 provider 固定使用官方網址。 |
| `CHAT_API_MODEL` | `deepseek-v4-pro` | 主對話模型；Base URL 是完整 deployment URL 時可留空。 |
| 各供應商的保存欄位 | 空 | 網頁以 `CHAT_API_<PROVIDER>_*` 保存各供應商的路由、思考、逾時、重試、Token 與溫度；Key、模型和 Base URL 繼續相容原有供應商欄位。切換供應商會整組還原，不讀取其他供應商的值。 |
| `CHAT_API_REASONING_EFFORT` | DeepSeek 為 `high`，其他為 API 預設 | 依供應商和模型選擇思考強度，或只開啟／關閉。手動填寫時只採用該組合支援的值。關閉時不附帶使用者自訂補充。舊版 DeepSeek 與 GLM 變數仍可讀取。 |
| `CHAT_API_REQUEST_TIMEOUT_MS` | `600000` | 對話 API 逾時，毫秒。 |
| `CHAT_API_TEST_TIMEOUT_MS` | 沿用對話 API 逾時 | 選填，只覆寫對話連接測試的上限；不再固定限制為 30 秒。 |
| `CHAT_API_MAX_TOKENS` | `32000` | 輸出 token 上限。 |
| `CHAT_API_MAX_TOKENS_PARAM` | `max_tokens` | OpenAI 官方供應商固定使用 `max_completion_tokens`；其他相容 API 可在兩種參數間切換。 |
| `CHAT_API_TEMPERATURE` | `0.5` | 一般對話的溫度；`0` 是有效值，留空才使用預設。可用範圍依供應商和模型而定，不可調整時不送出參數。獨立大模型溫度留空時使用模型預設。 |
| `CHAT_IMAGE_ATTACHMENT_MAX_COUNT` | `4` | 網頁與 Discord 每次最多附加圖片數。 |
| `CHAT_IMAGE_ATTACHMENT_MAX_BYTES` | `5242880` | 每張聊天圖片大小上限，單位 bytes。 |
| `AI_MIN_REPLY_CHARS` | `600` | 回覆達 200 字但低於此值時嘗試補寫；錯誤訊息及不足 200 字的回覆不補寫。字數不計空白字元。 |
| `DISCORD_BOT_TOKEN` | 空 | Discord Bot Token。 |
| `DISCORD_CLIENT_ID` | 從 token 推斷 | 產生 Bot 邀請連結用。 |
| `DISCORD_ALLOWED_USER_ID` | 空 | 設定後只接受該 Discord User ID 的指令、訊息、編輯與反應。 |
| `DISCORD_PUBLIC_KEY` | 自動取得 | 驗證 Discord Application Authorized Webhook；Bot 未連線時可填 Developer Portal Public Key 作備援。 |
| `DISCORD_TEXT_ATTACHMENT_MAX_BYTES` | `1048576` | Discord `.txt` 附件輸入大小上限。 |
| `DISCORD_ERROR_AUTO_DELETE_SECONDS` | `15` | 頻道一般對話及編輯重算的錯誤回覆保留秒數，範圍 1 至 300；訊息末尾顯示相同秒數。不套用到 Slash 隱藏回覆或私聊。 |
| `DISCORD_LOGIN_RETRY_INITIAL_MS` | `15000` | Discord 登入第一次重試等待時間。 |
| `DISCORD_LOGIN_RETRY_MAX_MS` | `300000` | Discord 登入退避上限。 |
| `DISCORD_LOGIN_RETRY_MAX_ATTEMPTS` | `0` | `0` 代表不限次數。 |
| `QQ_BOT_APP_ID` | 空 | QQ 開放平台官方機器人的 AppID；必須與 AppSecret 同時填寫。 |
| `QQ_BOT_APP_SECRET` | 空 | QQ 開放平台官方機器人的 AppSecret。 |
| `QQ_ALLOWED_USER_OPENID` | 空 | 選填；設定後只回應此 QQ `user_openid` 的 C2C 私聊。 |
| `WEB_USER_NAME_TEMPLATE` | `{{user}}` | 網頁使用者名字模板。 |
| `WEB_AI_NAME_TEMPLATE` | `{{chur}}` | 網頁 AI 名字模板。 |
| `WEB_USER_AVATAR_IMAGE` | 空 | 使用者頭像。 |
| `WEB_AI_AVATAR_IMAGE` | 角色卡封面 | AI 頭像。 |
| `WEB_BACKGROUND_IMAGE` | 空 | 網頁背景圖片。 |
| `WEB_DAILY_WELCOME_AUDIO` | `/assets/audio/welcome-back.mp3` | 每天第一次開頁播放。 |
| `NOVELAI_API_TOKEN` | 空 | NovelAI Persistent API Token。 |
| `NOVELAI_IMAGE_API_BASE_URL` | `https://image.novelai.net` | NovelAI 圖片 API base URL。 |
| `NOVELAI_PRIMARY_API_BASE_URL` | `https://api.novelai.net` | NovelAI 主 API base URL。 |
| `NOVELAI_REQUEST_TIMEOUT_MS` | `600000` | NovelAI 請求逾時，毫秒。 |

Provider 固定 Base URL（對話與大模型共用此對照）：

| Provider | Base URL |
| --- | --- |
| `deepseek` | `https://api.deepseek.com` |
| `openai` | `https://api.openai.com/v1` |
| `gemini` | `https://generativelanguage.googleapis.com/v1beta/openai` |
| `zhipu` | `https://open.bigmodel.cn/api/paas/v4` |
| `openrouter` | `https://openrouter.ai/api/v1` |
| `custom` | 必須自行設定 `CHAT_API_BASE_URL` |

一般 Base URL 使用 `{base}/chat/completions` 與 Bearer Token。自訂 Base URL 若已是完整的 `/deployments/{deployment}/chat/completions?...` 路線，系統會原樣使用、改用 `api-key` header，並省略 request body 的 `model`；API 輸出模型可留空。系統不會推測 deployment 名稱或自動加入 API version。

已從選單移除的供應商仍可讀取既有 `.env` 設定；網頁顯示「既有設定（舊供應商）」，不自動換 Key、模型或端點。切換並保存後無法從選單重新選回；新增其他相容服務請用 `custom`。

舊設定若在官方 provider 填了代理、不同區域或 deployment 網址，請改選 `custom`，填回原網址及該服務的 Key／模型；不會自動搬移或混用不同供應商的 Key。

對話與大模型的模型清單會在開啟環境設定、變更供應商／Key／網址／Proxy 或啟用獨立大模型 API 後自動載入，也可按「取得模型清單」重試。各組各用自己的 Key，本地服務使用尚未保存的設定，不呼叫生成或寫入對話紀錄。可手動填寫模型，更新清單不會覆蓋選擇，也不會將舊供應商的結果套到新設定上。

候選清單以能接收對話並回傳文字為主，排除已知的向量、重排序、語音、生圖及影片模型。模型可接受圖片輸入不代表它是生圖模型；能讀圖並以文字作答的模型會保留。OpenRouter 依對話端點及輸入／輸出模態篩選；OpenAI、Gemini 或相容服務未提供完整能力資料時，依已知模型系列及用途過濾，未列出的型號仍可自行填寫。

只有 DeepSeek 保留舊版未填模型時的預設；其他供應商模型留空時，連接測試與生成會先提示設定模型，不會退回 DeepSeek 模型。模型清單仍可在模型尚未填寫時取得；完整 deployment URL 內含模型的例外維持原狀。Gemini 若在不支援的地區直連，模型清單也可能回傳 HTTP 400；需要 Proxy 時應先填好 Proxy，再取得清單。

Gemini 透過 Google 原生 `/v1beta/models` 分頁取得支援 `generateContent` 的模型；去除 ID 前綴 `models/`，並使用 `displayName` 顯示名稱。網頁對話使用原生 `streamGenerateContent`，非串流呼叫與連接測試使用 `generateContent`。四類可調整安全過濾設定為 `OFF`，Google 不可調整的保護仍會生效。詳見 [Google 安全設定](https://ai.google.dev/gemini-api/docs/safety-settings?authuser=7&hl=en)。

Gemini 不會自動加入額外的酒館預設提示詞；正文、助手、壓縮及圖片辨識使用各自現有的提示設定。

[DeepSeek](https://api-docs.deepseek.com/api/list-models)、[OpenAI](https://developers.openai.com/api/reference/resources/models/methods/list)、[Gemini](https://ai.google.dev/api/models) 與 [OpenRouter](https://openrouter.ai/docs/api/api-reference/models/get-models) 使用各自的官方模型列表格式。智譜使用隨附公開目錄；平台若未提供相容的清單介面，仍可手動輸入。自訂服務使用標準 `/models`；完整 deployment 網址不猜測清單路線。清單不保證帳戶權限或圖片能力。

思考及溫度的能力由所選供應商與模型決定，對話與大模型使用相同規則。切換供應商時分別保留設定；暫時不可用的溫度停用但不清空。沒有明確支援的模型或路由保留「使用 API 預設」，不猜測思考參數。

| 供應商 | 思考與溫度 |
| --- | --- |
| [DeepSeek](https://api-docs.deepseek.com/guides/thinking_mode)、[OpenAI](https://developers.openai.com/api/docs/guides/reasoning?api-mode=chat) | 依模型提供開關及強度；DeepSeek 預設高，兩家的已知思考模式不送溫度。 |
| [Gemini](https://ai.google.dev/gemini-api/docs/thinking)、[智譜 GLM](https://docs.bigmodel.cn/cn/guide/models/text/glm-5.3) | 依模型提供開關或強度；Gemini 使用原生 `thinkingBudget`／`thinkingLevel`，GLM 溫度上限為 1。 |
| [OpenRouter](https://openrouter.ai/docs/guides/best-practices/reasoning-tokens)、自訂 | OpenRouter 只對已知相容的模型送思考選項，仍受實際路由限制；自訂不依模型名稱猜測思考參數。 |

OpenRouter 的模型作者與實際推理供應商不同。兩組 API 都可由[供應商 API](https://openrouter.ai/docs/api/api-reference/providers/list-all-providers)取得清單，再用 `/models?providers=<slug>` 篩選模型；圖片清單另加 `input_modalities=image`。選模型後只查該模型的[端點 API](https://openrouter.ai/docs/api/api-reference/endpoints/list-all-endpoints-for-a-model)，不逐一查詢全部模型，避免延遲。選單保留原模型／端點，清單缺項時警告，不自動替換。

端點表列出輸入、輸出、快取及其他已提供費率、上下文與輸出上限。token 費率由 USD/token 換算為 USD/百萬 tokens；圖片、請求、搜尋按次／張列出。缺少價格顯示「未提供」，只有明確的 0 才是免費。模型總清單的價格是跨供應商起價，不能當作指定端點價格；實際收費、長上下文與帳號限制以 OpenRouter 為準。

### 獨立大模型 API

環境設定的「大模型 API」可選擇沿用對話 API，或設定獨立的供應商、Base URL、模型、Key、OpenRouter 路由、思考強度、逾時、重試、Token 上限／參數及溫度。標準壓縮、自訂大模型與跑圖提示詞大模型共用該設定；正文、補寫與助手不受影響。既有設定預設沿用對話 API，啟用獨立設定後若缺少必要資料會報錯，不會改用其他 Key。Key 只保存在本機環境設定及備份，不包含在作者預設或全局設定匯出中。

### 費用與估算

對話、壓縮與助手共用以下計價規則；AI 紀錄的「實際費用」及「估算費用」按幣種分開加總，未知顯示筆數並排除於總金額，明確回傳的 0 仍保留。

展開的 AI 紀錄只顯示送出內容、思考過程與輸出，費用和快取數據仍在摘要列。Gemini 支援的思考模型會請求思考摘要；供應商未回傳摘要或快取命中數時不推測，舊紀錄也無法補回未保存的內容。

Gemini 呼叫紀錄會標示用量資料中的 `cachedContentTokenCount` 是否曾出現；單獨回傳快取數字的串流事件也會合併保存。欄位未出現不會自動記為 0；沒有收到用量資料時會另外標示，舊紀錄不會補造標記。串流中斷前尚未完成的用量資料未必能保存。

- 實際費用優先：OpenRouter 回傳的 `usage.cost` 按 USD 記錄；所有平台亦可使用 `usage.cost: { "amount": 0.01, "currency": "USD" }`、`usage.cost_usd`／`costUsd`、`cost_cny`／`costCny` 或帶 `currency` 的數值 `cost` 明確回報金額與幣種。未知格式或沒有幣種的非 OpenRouter 數值不猜測。串流最後只回傳 cost 的事件也會保留，不覆蓋先前 Token 數。
- 官方牌價估算：只限供應商與模型 ID 同時精確匹配的已核對項目，沒有匹配就顯示「價格未知」。不以名稱子字串配對，也不讓自訂服務或 OpenRouter 借用直連平台價格。估算記錄來源網址、核對日期、費率及限制；聊天圖片與正文使用同一個主要模型設定。
- OpenRouter 端點估算：已選路由的端點價格會在需要時背景更新，最多快取 50 個模型、一小時。沒有實際費用時，只有完整端點 tag 精確匹配、Token 及費率足夠、且沒有另外的非零圖片／請求／搜尋／思考／快取寫入費率，才估算；自動路由或過期價格不套用估算。
- 牌價快照於 2026-10-28 更新：[DeepSeek](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)、[Gemini](https://ai.google.dev/gemini-api/docs/pricing)、[智譜](https://open.bigmodel.cn/pricing)、[OpenAI](https://developers.openai.com/api/docs/pricing)。新增 Argon、Gemini 3.8／3.6／3.5／3.1、GLM 5.3／Flash／FlashX、已核對的免費 Flash、GPT-4.1／4o 與部分 GPT-6 模型，保留既有項目。Argon 優惠價按請求日期計算，2026-12-01 UTC 起切換已公布的標準價；Gemini 3.8／3.6 於 2027-01-01 UTC 起切換。DeepSeek 使用高峰牌價作保守估算；GLM 使用標準牌價，不猜測限時折扣。其他免費額度、特殊服務層級和額外收費以平台帳單為準。
- Gemini 4 Carbon／Hydrogen 牌價於 2026-11-15 核對。Carbon 依請求時間在 2026-12-01 UTC 切換官方優惠價及標準價；Hydrogen 使用官方標準付費價格。估算不代表免費額度或實際帳單。
- DeepSeek 與智譜的官方 Markdown 牌價在使用時自動刷新，成功快取 24 小時，失敗後隔 5 分鐘再試。刷新不附 API Key、不阻塞對話；離線或文件格式變更時使用上次成功結果或隨附牌價。智譜按輸入／輸出級距估算，不將暫時免費的快取儲存或折扣當成永久費率。OpenAI 和 Gemini 的模型列表不回傳單價，仍使用已核對的快照，不借用 OpenRouter 價格。沒有可信單價或完整用量時顯示未知。
- 歷史紀錄已有金額和價格來源一律保留，不因切換供應商或牌價更新而重算。只有未有金額、已保存供應商與完整用量，且日期落在已核實價格有效期間內的紀錄才補估（例如 Argon）；不套用過期 OpenRouter 快取來倒推舊費用。舊紀錄沒有可確認來源的金額標示為估算，核對日期留空。沒有足夠資料的紀錄不會被填入 0。

指定供應商時，連接測試、正文串流、助手、壓縮與補寫均送出 `provider.only`、`provider.order` 及 `allow_fallbacks:false`；根 slug 包含其區域／量化端點，選表格端點則固定完整 tag。空白使用 OpenRouter 自動路由。詳見[官方路由規則](https://openrouter.ai/docs/guides/routing/provider-selection)。Key 不進入全局匯出或作者預設；清單請求只用目前欄位的 Key，不呼叫付費生成。

環境設定的「測試連線」不傳 `temperature`，由端點使用模型預設值；正式對話只在模型支援時送出溫度。

舊版 `CHAT_API_KEY2`、`CHAT_API_KEY_GROUP2` 及供應商的編號／分組 Key 已停用；原主 Key 與各供應商保存的主 Key 繼續使用，保存環境設定時會移除舊欄位。舊故事的 Key 租用資料不再讀取，頻道、對話與存檔維持原樣。NovelAI 使用自己的憑證，不會接收對話 Key。

快取命中主要取決於模型、相同內容前綴、有效期及實際服務端路由。[DeepSeek](https://api-docs.deepseek.com/guides/kv_cache/) 說明自動前綴快取與 best-effort 命中，未承諾每個故事分配一把 API Key 能提升命中率；[OpenAI](https://developers.openai.com/api/docs/guides/prompt-caching) 說明組織與區域隔離，以及模型相關的快取路由；[OpenRouter](https://openrouter.ai/docs/guides/best-practices/prompt-caching) 則受實際推理供應商與端點影響。因此本程式不再以分 Key 提高命中率，也不保證不同帳戶、組織或代理之間共用快取；`prompt_cache_key` 等快取參數與登入用的 API Key 不同。實際命中仍以 API 回傳的 usage 為準。

「API Proxy」是連線代理，不是 API Base URL。所有供應商（包含使用固定官方網址者）的對話串流、正文、壓縮、大模型、補寫、NovelAI 及模型／供應商清單都會經過它。連接測試與清單查詢使用表單內尚未保存的 Proxy；保存後，下一次正式請求立即生效，原有請求可完成。關閉開關會保留 Proxy 網址與認證內容並改用直連；舊版沒有 `API_PROXY_ENABLED` 時仍視為啟用。Discord／QQ Bot、附件下載、Git、npm 與瀏覽器連線不套用此代理。

例如 `API_PROXY_URL=http://proxy.example.com:8080`，帳號與密碼分別填入其他兩欄；也支援 `http://使用者:密碼@主機:連接埠`，特殊字元需 URL 編碼，兩個獨立認證欄位有值時優先使用。HTTPS 代理與上游 HTTPS 均維持憑證驗證；代理失敗不自動改成直連，生成仍受既有逾時、重試及停止控制。僅支援 HTTP／HTTPS，未支援 SOCKS。三項 Proxy 設定只保存於 `.env` 與 `data/environment.env`，不放入全局設定匯出、作者預設或 AI logs；匯入全局設定仍保留目前本機 Proxy。

環境設定的「API 失敗重試次數」對應 `CHAT_API_RETRY_COUNT`，保存後下一次請求生效。未設定、空白或無效值預設額外重試 3 次；0 關閉重試，整數上限 20，負數視為 0、過大值限制為 20。只重送同一份模型請求，沿用原 Key、模型、路由和訊息，不重跑整個對話工作流，不重複執行已完成的壓縮或跑圖動作。

適用網頁／Discord／QQ 的主對話、助手、大模型處理、補寫及對話 API 連接測試；不影響 NovelAI 生成、模型清單或 Bot 登入重試。重試 `fetch failed`、暫時性網路連線錯誤及 HTTP 408、429、500、502、503、504；400、401、403、404、無效網址、憑證錯誤不重試。已取得成功回應後的 JSON 解析錯誤、回應讀取失敗與串流中斷不重試，避免重複輸出。

等待依序為 1、2、4、8、10 秒，之後維持 10 秒；上游提供有效 `Retry-After` 時至少等待指定時間。整組失敗重試共用該次 API 逾時上限；對話連接測試使用尚未保存的 `CHAT_API_REQUEST_TIMEOUT_MS`（或明確設定的 `CHAT_API_TEST_TIMEOUT_MS`），不再額外截短為 30 秒。逾時包括等待、重試及完整回應讀取，錯誤訊息使用這次請求建立時的上限，不讀取之後變更的全局值。計時器最小 1 秒、最大 2,147,483,647 毫秒，避免溢位立即中斷。`/stop`、網頁停止及逾時都會中止等待，不再發出下一次請求。中間失敗不建立聊天紀錄或重複保存完整 AI log，最終失敗才沿用既有回滾／錯誤顯示。網路斷線無法保證上游尚未處理請求，重試可能重複計費。

Gemini 連接測試允許最多 4096 個輸出 tokens（包含模型思考），仍只要求回答 `OK`；不改動正式對話的模型、思考設定或輸出長度。空白回應不再算測試成功，輸出預算耗盡時會單獨提示。Google 說明思考與輸出共用輸出預算，過小的上限可能只產生思考或空白正文，詳見[官方思考文件](https://ai.google.dev/gemini-api/docs/thinking#token-limits-and-max_output_tokens)。

API 成功但 `content` 空白時，仍維持原有一次空白回應重試；輸出長度重試也維持原規則，與此失敗重試設定分開計算。Discord 一般頻道訊息的最終錯誤回覆原頻道並自動刪除；Slash 指令的錯誤則使用僅自己可見的隱藏回覆。

舊變數如 `DEEPSEEK_API_KEY`、`OPENAI_API_KEY`、`GEMINI_API_KEY`、`ZHIPU_API_KEY`、`BIGMODEL_API_KEY` 與 provider 專用 Base URL 仍會讀取；新設定建議統一用 `CHAT_API_*`。

思考模式：

- DeepSeek 支援關閉及 `low`、`high`、`max`；未指定時維持高強度。
- GLM 5.3／Flash／FlashX／Legal 只能選低／高／最大，不能關閉；舊「關閉」設定會當成低。GLM 5.2 可選關閉／高／最大，舊低或中按官方規則映射為高。已支援的較舊系列可關閉思考，但不傳強度。GLM 可在思考開啟時使用 0–1 的溫度。[智譜思考參數](https://docs.bigmodel.cn/cn/guide/capabilities/thinking-mode)
- Google 對話 API 的 `CHAT_API_REASONING_EFFORT`：Gemini 2.5 轉成原生 `thinkingBudget`，Gemini 3 及以後的支援模型轉成 `thinkingLevel`。前後端共用模型能力判斷，未知模型使用 API 預設，不猜測能力；未選或不支援的值不送出。詳見 [Google 思考設定](https://ai.google.dev/api/generate-content#ThinkingConfig)。
- `gemini-4-carbon`、`gemini-4-argon`、Gemini 3.8 Flash、3.1 Pro 支援低／中／高；Carbon 和 Argon 官方預設為中。`gemini-4-hydrogen` 支援低／中／高／`xhigh`（極高），預設為高，極高可能增加延遲與 token 用量。Gemini 3 Pro 提供低／高。Gemini 3 Flash、3.1 Flash-Lite、3.5 Flash-Lite、3.6 Flash 及 Robotics ER 2 另提供 `minimal`（極低）；3.1 Flash-Lite Image 只提供極低／高。
- Gemini 2.5 Pro／Flash／Flash-Lite 可選低／中／高，其中 Flash／Flash-Lite 可選 `none`；2.5 Pro、Gemini 3 及 Argon 不提供關閉。Google 不提供 `max`；切換供應商留下的 `max` 不會送到 Google。
- OpenAI GPT-5／mini／nano 可選極低／低／中／高，GPT-5.1 可選關閉／低／中／高，GPT-5.4／mini 另有極高。OpenAI 官方請求一律使用 `max_completion_tokens`；GPT-5 系列使用 API 預設或已開啟思考時不傳溫度。自訂 API 仍依環境設定選擇 token 參數。
- 只要目前請求實際解析為 `none`，網頁與 Discord 都不會把「使用者自訂補充」附加到該次模型輸入；使用者原訊息及已存資料不會刪除。

## 介面語言

主頁「設定及其他雜項」中的簡繁切換會保存為全域 `uiLanguage`，啟動時同步套用主頁、NovelAI、Discord 與 QQ。完整雙向轉換使用 OpenCC；繁體為 `zh-Hant`，簡體為 `zh-Hans`。

程式介面、Bot 指令說明、角色卡名稱與預覽、開場、聊天與存檔顯示，以及送往對話 API 的文字都會轉成目前字形；程式碼區塊、圖片及 Base64 不轉換。角色卡編輯欄位、Prompt、使用者輸入與存檔的原始資料不會被批次改寫，因此切換語言或載入對話存檔不會污染原文。

GLM 與圖片輸入：

- `glm-5.3` 是文字模型；`glm-5.3-flash` 原生支援文字與圖片。兩者都使用同一個 `CHAT_API_MODEL` 欄位，程式不會因附件自動切換模型。
- 網頁在對話或大模型 API 切換 provider 時，會保存目前供應商的完整生成設定，再整組載入新供應商先前保存的值；切回原供應商會恢復原本的 Key、模型、Token、溫度等設定。
- 網頁與 Discord 支援 PNG、JPEG、WebP、GIF，可只傳圖片或同時輸入文字。圖片會隨 user 訊息保存，編輯重算與 `/reload` 會保留原附件。
- 圖片固定使用 OpenAI-compatible `messages[].content[]` 的 `image_url` Base64 Data URL 直接交給目前的主要對話模型，不會轉送到另一組圖片 API。
- 若目前模型或供應商拒絕圖片格式，該回合會停止並顯示「請更換支援圖片輸入的主要模型」提示；原圖仍保留於聊天與對話存檔，可在更換模型後重算。
- 智譜參考：[GLM-5.3](https://docs.bigmodel.cn/cn/guide/models/text/glm-5.3)、[GLM-5.3-Flash](https://docs.bigmodel.cn/cn/guide/models/vlm/glm-5.3-flash)。

## 主頁功能細節

### 更新視窗

「設定及其他雜項 → 更新」開啟左側標題列表、右側標題與內容，選中項目以粉色標示；手機仍保留左右分欄。每次進入主頁會讀取最新版列表，以最新項目的 ID 判斷是否自動開啟；提醒記錄保存在該瀏覽器，不影響對話、存檔或全局設定。清除瀏覽器資料或換瀏覽器會再次提醒；停用本機儲存時只能記錄本次頁面已提醒。

更新項目保存在 `src/public/update-notes.json`，新項目放最前面並使用新的唯一 ID。不回填舊更新；從本次開始，新增項目的標題與內容先與作者商討再加入。手動按「更新」可以隨時重看。

聊天區固定在面板寬度內，長文字、網址與時間切換提醒會自動換行；寬表格及程式碼區塊可獨立橫向捲動，不會將輸入列與送出按鈕擠出畫面。

角色卡：

- 角色模式：單角色、多角色、無角色或自訂 Prompt 模式。
- 封面可上傳、裁切、移除。
- 自定義內容支援任意欄位。
- 開場對話支援多分頁；選擇分頁後可修改「開場名稱」，分頁文字即時更新，按角色卡「保存」一起儲存。名稱留空會使用「開場 1、開場 2」等預設名稱。
- 單卡世界書會在關鍵字命中時插入正文 Prompt。
- 角色卡區的「全局世界書」可建立所有角色卡共用的條目；總開關與每條條目均可獨立啟停，觸發規則沿用單卡世界書，助手模式不套用。
- 角色卡編輯器的「加入全局世界書」會立即複製目前編輯中的有效條目，包含尚未保存的修改；角色卡原條目保留。全局已有的同名條目與本批重複名稱會略過（忽略首尾空白、大小寫及繁簡差異），不覆蓋既有內容。新條目使用獨立 ID，保留啟用狀態、關鍵字、永久啟用與機率；全局總開關不變，未完成條目會略過並提示數量。
- 世界書關鍵字只比對本次使用者實際輸入和上一則可見 AI 對話，不掃描附加到模型輸入的世界書、系統補充或其他自動生成內容；全局與角色卡條目不會互相連鎖觸發。AI 在對話中自然說出的文字仍會正常參與下回合的判斷。
- 本輪已套用的條目只在正文開頭顯示。若 AI 正文命中下一輪可觸發的關鍵字，回覆末尾才預告條目。輸入含 `{{保持世界}}` 時，本輪不新套用角色卡或全局世界書（含永久啟用條目），不移除歷史上下文。
- 支援 SillyTavern JSON、PNG、JPG/JPEG 匯入。
- 匯出時有封面輸出帶資料 JPG，沒有封面輸出 JSON。

Prompt 與大模型：

- 側欄「破甲內容」區塊依序放置「編輯破甲內容」、「assistant續寫」與「改詞」。正文及大模型按各自實際使用的 API 供應商選取破甲內容，放在原指令的頭或尾；空白時不加入文字，不另加標題。大模型沿用對話 API 時使用對話供應商設定。
- 啟用「assistant續寫」且內容非空白時，初次正文及大模型請求會在最後附上一則隱藏的 `assistant` 訊息。Gemini 供應商或可識別的 Gemini 模型（例如 OpenRouter 的 `google/gemini-…`）只略過續寫，不改原設定、不移除歷史訊息，破甲內容與改詞仍套用。標準壓縮、自訂大模型、NovelAI 提示詞共用這些設定。續寫開頭不另存為聊天訊息，不套用到助手卡或最低字數補寫。
- 正文 system prompt 依序使用正文主要規則、目前角色卡內容及正文輸出規則，不再自動加入 `【主要規則】`、`【多角色卡列表】`、角色編號、`【輸出規則】`、`【處理要求】` 或額外處理說明。
- 每個 Prompt 模式有一個固定啟用的「標準壓縮模型」。
- 可建立自訂大模型保存事件、玩家資料、跑圖 prompt、配角資料等。
- 觸發條件包含上下文輪數、每回合、指定回合、關鍵字。
- 指定回合按 Prompt 模式保存，留空不等於 `0`；`0` 也會在新故事開始時觸發。若舊全局設定檔未包含 Prompt 設定，匯入不會覆蓋既有模式。
- 觸發動作包含 call api、複製 user 輸入與並行建立圖片。
- 「建立圖片（並行運作），同時繼續正文」會在背景跑圖並照常生成正文。
- 「跑圖不跑正文（完全停止正文）」固定只檢查 user 輸入；命中時仍執行本輪所有大模型與背景跑圖，但不呼叫正文、補寫及 assistant 後觸發。
- 對話觸發的跑圖只放在目前對話暫存，不會加入 NovelAI 收藏。保存對話時會保存該存檔引用的圖片；切卡、重新開始、啟用助手、載入其他存檔或匯入全局設定後，沒有隨存檔保存的舊對話圖片會清除。
- 保存環境設定時，只有 `NOVELAI_API_TOKEN` 從有值變空白或從空白變有值，才會自動停用或啟用所有 Prompt 跑圖觸發組合；Token 狀態未變時保留 Prompt 內的手動選擇。
- 單獨大模型可匯出/匯入；模型內容也可匯出。

時間統計：

- 可自動附加當前天數、日期與早中晚。
- 可把目前天數、年月日及時間段保存為全域起點；之後從網頁啟用角色卡、以及角色卡模式下使用 Discord `/ai_start` 建立的新對話都從該點開始，既有對話不受影響。
- 助手模式完全不套用統計判斷：不附加時間、不偵測時間詞、不重設時間進度，也不從助手對話快照或助手存檔還原時間。
- 支援下一天詞、不改詞、早上詞、中午詞、晚上詞。
- AI 正文段首的「隔天週日上午十點」或「當天傍晚」等明確場景時間可觸發跳轉預告，不一定需要配合詞；不改詞仍會攔截。
- 所有統計判斷詞會自動以繁簡互通方式比對；每個詞只需輸入繁體或簡體其中一種，保存資料仍保留原本輸入字形。
- 「時間段更改詞」只檢查 user 輸入；命中後會在生成前立即前進一段，早上→中午→晚上→翌日早上。
- user 或 AI 指定的時間段只會向未來推進；例如中午指定早上、晚上指定早上或中午，都會進入下一天的對應時間段，不會回到過去。時間實際切換時會在下一段正文前顯示切換結果，待切換回合尾仍會顯示 `{{保持時間}}` 預告。
- 支援 `3天後` / `三天後` / `第3天` / `第三天`，中文天數可使用十、百、千。`三天後` 是相對增加三天，例如第 3 天會進入第 6 天；指定天數小於目前天數時不會倒退，而是前進一天，例如目前第 3 天提到「第二天」會進入第 4 天。
- 自動切換早中晚時，晚上到早上會自動加 1 天。
- `{{保持時間}}`、`{保持時間}`、`｛保持時間｝` 及對應簡體寫法都會延後自動切換。
- Discord `/quick_send` 會按全局語言輸出 `{{保持時間}}`、`{{保持世界}}`、`{{進行清潔後}}`、`｛推進劇情到下一個場景｝`、`｛時間流逝——｝`、`｛繼續｝` 或其簡體版本；括號內補充及另行訊息保留使用者原文。
- Discord 選單的括號統一顯示為半形；實際送出的快捷指令保留原有括號格式。

對話與編輯：

- 開始角色卡會清空 runtime 對話、重置模型內容、加入開場。
- 助手卡可設定開場對白；有值時 API 上下文從 `system → assistant 開場 → user` 開始，空白時維持 `system → user`。
- 建立新助手時依序填寫名稱、簡介、Prompt 與開場對白；Prompt 不會自動帶入寫卡助手內容。
- 助手模式把 `{{user}}` 當作普通字面內容，不會替換成使用者或角色名稱；角色卡模式維持原有模板替換。
- 串流生成會先顯示思考/生成過程，正文出現後替換正式內容。
- `/stop` 或網頁停止按鈕會取消目前故事的生成；閒置時只提示沒有正在生成的對話，不修改 Key、故事或頻道。
- 編輯網頁使用者訊息或 Discord 原始訊息時，會刪除後續分支並重新生成。
- 編輯較早輸入時會回復該回合前的日期、時間段、切換計數、壓縮內容與目前角色劇情狀態；統計判斷的啟用狀態、時間段更改詞、其他關鍵詞、自動切換設定、正文模型、上下文輪數及其他角色卡狀態均保留目前值。
- 網頁輸入列可預覽及移除待上傳圖片；Discord 私訊與已啟用頻道會讀取訊息中的支援圖片附件。

## NovelAI 細節

主頁「亂七八糟 → NovelAI」直接開啟 `/novelai.html`。Storyboard 頁面與 API 已移除；舊版 `data/novelai-storyboards/` 內的資料和圖片保留在本機，但程式不再讀寫該目錄。

獨立 NovelAI 頁與 Prompt 編輯跑圖設定均支援 `nai-diffusion-5-full`、`nai-diffusion-5-curated` 及既有 V4.5／V4／V3 模型。V5 請求使用 `params_version: 4` 與 Karras noise schedule；NovelAI 尚未開放 V5 的 Variety+、Vibe Transfer 與 Precise Reference，因此選用 V5 時會停用 Variety+，並隱藏 Vibe Transfer、Precise Reference 及其拖圖用途選項，後端也不會送出相關參數。切回 V4 後會重新顯示並保留原本的參考圖草稿。

頁面三欄：

- 左欄：模型、prompt、片段庫、角色、參考圖、尺寸與生成參數。
- 中欄：目前圖片、內容、還原設定、下載、收藏、放大檢視。
- 右欄：本地歷史縮圖。

拖入圖片後可選用途：

- Vibe Transfer
- Image2Image
- Precise Reference
- 匯入設定

Fixed Prompt：

- 用 `||名字||` 插入 Base Prompt。
- Generate 時展開為固定內容。

Random Prompt：

- 用 `||名字||` 插入 Base Prompt。
- 每行可作為候選，也可用逗號放一串 prompt。
- 名稱為「畫師抽取」或「画师抽取」時，貼上、完成編輯及載入設定會自動正規化：去除 `[]`／`{}` 包裝與重複的 `artist` 前綴，名字統一小寫、空格轉 `_`，保留原有底線與圓括號；逗號、換行及相連的括號標籤拆成獨立候選，相同畫師只保留第一次出現的一項。其他名稱的規則不套用這項處理。
- 例如 `[artist:kedama milk][artist:ask(askzy)],artist:wanke,[artist:wlop],` 會成為四行：`artist:kedama_milk`、`artist:ask(askzy)`、`artist:wanke`、`artist:wlop`。抽選數量與額外權重仍依規則設定套用。
- 輸入原有的數值權重也會移除：`0.9::kazutake_hazano::,`、`0.9::artist:kazutake_hazano::,` 都整理為 `artist:kazutake_hazano`；一般 Random Prompt 規則保留原有權重，畫師規則自己的抽選權重設定仍正常套用。
- `:kazutake_hazano,` 與 `kazutake hazano` 都會成為 `artist:kazutake_hazano`。新行輸入 `a` 時立即補為 `artist:a`，游標保留在 `a` 後方，可繼續輸入；輸入中的空格轉為底線，空白新行與暫時重複的名字會保留，完成編輯時才去重。刪除、復原與輸入法組字期間不強制補字，組字完成後再正規化。
- 可設定抽選數量、`[]`、`{}`、數值權重與偏向值。
- metadata 會保存最終 prompt、template、片段庫與每個 placeholder 展開結果。

圖片與 metadata：

- 伺服器版與靜態版都有「外部圖片清除 metadata 並下載」，拖入圖片也可選此用途。支援 PNG、JPEG、WebP、GIF，重新編碼為 `原檔名-clean.png`，移除原檔 EXIF／XMP／文字等附加資料及已知 NovelAI Alpha／RGB stealth metadata。保留尺寸，動畫只匯出一幀；不保證清除其他自訂隱寫或可見浮水印。
- 外部清除完全在瀏覽器內執行，不上傳、不加入歷史／收藏，也不改動 Prompt、參考圖或原檔。一次處理一張；拖入多張時按鈕標示僅清除首張。限制 50 MB、4000 萬像素；不支援或解碼失敗時顯示錯誤，不會以原檔冒充清除後下載。

- 匯入圖片時可讀取 PNG 文字 chunks，以及 Alpha／RGB 最低位元中的 NovelAI stealth metadata。
- 只有偵測到可用的圖片設定時，拖放用途選擇才會顯示「匯入設定」。
- 下載 PNG 時優先保留 NovelAI 原生可匯回的 `Comment` metadata。
- 沒有可用 metadata 時會補寫 NovelAI 相容 `Comment`，並附 `TimeTavernNovelAIMetadata`。
- 下載「純圖片」時會移除 `tEXt`、`iTXt`、`zTXt`，並清除 Alpha／RGB 最低位元中的 `stealth_pnginfo`、`stealth_pngcomp`、`stealth_rgbinfo`、`stealth_rgbcomp`。
- 一般歷史存在瀏覽器 IndexedDB，每頁載入 20 張，支援逐張刪除與一鍵清空。新圖片以 Blob 與縮圖保存，避免同時載入大量原圖。
- 收藏存在 server 端 `data/novelai-album/`；右側可切換歷史與收藏，生成、收藏或取消收藏後都保留目前分頁，取消收藏的圖片會回到歷史。使用上下方向鍵到達本頁邊界時會自動載入相鄰分頁並繼續選圖。
- 點擊主圖會開啟圖片檢視器，支援拖曳移動與滾輪縮放。
- Vibe Transfer、Image2Image 與 Precise Reference 圖片會保存在瀏覽器本地草稿，離開頁面後再返回仍會還原。

純靜態版位於 <https://nightsay2002.github.io/novelai-image-static/>。它直接從瀏覽器連線 NovelAI，Token、參考圖草稿、分頁歷史與收藏均保存在該瀏覽器，不依賴本專案 server。

NovelAI 預設：

- 「保存預設」寫入 `data/novelai-defaults.json`。
- 預設保存 prompt、片段庫、角色 prompt、尺寸、AI Settings。
- 預設不保存 Image2Image / Vibe Transfer / Precise Reference 的圖片 data URL。

## Discord 指令

Slash 指令：

| 指令 | 參數 | 說明 |
| --- | --- | --- |
| `/ai_start` | 選填 `num`、選填 `opening` | `num` 未填時等同 `0`，使用該頻道目前角色卡或助手；`1...N` 使用角色卡編號。`opening` 從 `1` 開始，未填時使用角色卡設定的預設開場。 |
| `/ai_status` | `num` | 只接受數字 `1` 或 `2`：`1` 查看目前頻道狀態；`2` 使用四個按鈕分別切換角色卡及其開場預覽。 |
| `/stop` | 無 | 停止目前故事的生成；閒置時提示沒有正在生成的對話。 |
| `/close` | 無 | 關閉並刪除目前 Discord 頻道或私訊的故事；已建立的對話存檔不受影響。 |
| `/player_set` | `number` | 把自己設定為指定玩家。 |
| `/reload` | `num`、`comment` | 直接改寫倒數第 `num` 次使用者輸入並重新生成；`1` 代表最近一次。 |
| `/quick_send` | `template`、`inside`、`message` | 快速發送常用劇情指令；固定指令及選項跟隨全局簡繁設定，括號內補充與另起一行的內容保留原文。 |
| `/archive` | `action`、選填 `name` | `0` 保存目前對話，未填名稱時使用日期時間；`1` 私密瀏覽存檔，1 號是最新存檔。 |
| `/archive_return` | `mode`、`num` | 載入第 `num` 號存檔；`mode:0` 從頭公開回放，`mode:1` 顯示最後五回合並從末端繼續。 |

Discord 行為：

- Bot 每次上線只同步全域 Slash 指令，並清除所有已加入伺服器中的舊 guild 指令，避免全域與伺服器指令重複顯示。全域指令同時支援伺服器安裝與使用者安裝。
- Bot 新加入伺服器時，會優先在系統頻道、否則在第一個有權發言的文字頻道送出私人聊天與 `/ai_start` 使用說明。
- 應用程式安裝到使用者帳號時，`APPLICATION_AUTHORIZED` Webhook 會觸發 Bot 私訊使用說明。
- 每個伺服器頻道與 Bot 私訊各自保存角色、對話、回合、時間、壓縮內容、模型狀態及玩家分配；在不同頻道使用 `/ai_start` 或 `/archive_return` 不會覆蓋其他頻道故事。AI 呼叫紀錄不按頻道拆分，所有故事共用同一份最近 200 筆紀錄。
- 所有故事、正文、助手、壓縮、補寫及大模型處理共用目前對話供應商的一把主 Key。切換供應商後，所有故事的下一次請求立即使用新供應商的 Key；缺少 Key 時要求設定，不讀取其他供應商的 Key。已移除 Key 分組、額外處理 Key 與 24 小時租用限制；供應商自身的限流、餘額及模型權限仍然適用。
- 使用網頁刪除、`/close` 或 Discord `channelDelete` 只移除對應故事，不修改共用 Key。Bot 重啟不會因頻道查詢失敗或暫時不可見而刪除故事。已建立的對話存檔不受影響。
- `/ai_start` 使用目前角色卡及其預設開場；`/ai_start num:22` 使用第 22 張角色卡設定的預設開場；`/ai_start num:22 opening:2` 明確使用開場 2。明確指定的開場只屬於目前頻道，不修改角色卡的全域預設。
- `/ai_status num:2` 顯示 `預覽（目前開場/開場總數）`；上一張／下一張會回到該卡開場 1，另外兩個按鈕只切換目前角色卡的開場。
- 角色卡預覽的四個按鈕各自使用唯一 ID；即使位於第一張、最後一張或角色卡沒有多個開場，Discord 也不會因停用按鈕的 ID 重複而拒絕回覆。
- 模型呼叫失敗與缺少 API Key 時，該次使用者輸入及系統通知會在網頁標示為「無效對話」，不成為正式回合；時間、壓縮及模型狀態回復到輸入前，兩則訊息也不進入正文、壓縮或大模型上下文。下一次對話成功後會自動移除先前所有無效對話；啟動時會把舊版本留在故事尾端的失敗回合補上無效標記。Discord Slash 指令失敗（包含 402 餘額不足、網路錯誤）只以「只有您才能看到」回覆；互動逾期也不改成公開發送。一般聊天及編輯訊息沒有 Discord 隱藏回覆能力，因此錯誤留在原頻道，末尾顯示「此訊息將於 15 秒後自動刪除。」並自動刪除，修改 `DISCORD_ERROR_AUTO_DELETE_SECONDS` 時文字與計時同步；長錯誤分段發送，每段都會刪除。錯誤回覆禁止 mentions，也不轉送私人訊息。Bot 私聊錯誤留在同一個私聊，不加自動刪除提示。成功正文及存檔回放仍公開送到來源頻道。
- 網頁聊天標題列可手動選擇「本地對話」、已使用過的 Discord 頻道／私訊或 QQ 私聊；查看、發言、編輯、重算、停止、保存及載入均作用於目前選擇的故事，外部 Bot 新活動不會自動切換網頁。選擇器旁的刪除按鈕只刪除該故事並切回本地對話，不會刪除對話存檔；本地對話不可刪除。
- `/archive action:1` 每次私密顯示一份存檔的名稱、角色與最後對話，使用左右按鈕翻頁；完整存檔只在顯示時讀取。
- `/archive` 的 `action` 與 `/archive_return` 的 `mode` 選項只顯示純數字 `0`／`1`；「瀏覽存檔」、「從頭回放」等中文只出現在參數說明，不是要輸入的內容。
- 存檔瀏覽會分行顯示完整的 `/archive_return mode:0 num:N` 與 `/archive_return mode:1 num:N`，中文說明不屬於指令內容。
- `/archive_return mode:0` 會先把 runtime 載入到存檔末端，再公開顯示開場白與最初五回合；每按一次「繼續」追加五回合。新對話會終止尚未完成的回放，並直接從存檔末端繼續。
- 存檔回放以一組 user 與下一則可見 assistant 為一回合，不顯示 `model_image` 等模型不可見訊息。載入仍保留目前全域角色卡、助手、Prompt 與設定。
- 已啟用的頻道與 Bot 私訊可以直接輸入對話，不需要文字指令前綴。
- 第一個發言者自動成為 `user1`，第二個成為 `user2`。
- `/player_set 2` 可手動把自己設成 `user2`。
- 使用者編輯 Discord 原訊息時，Bot 會從該訊息建立備份並重新生成後續分支。
- AI 正文過長時會優先在換行或標點後完整分段，不會省略中間內容；`👍` / `👎` 反應只加在最後一段，點擊後會把回饋附到下一則 user 訊息。

Discord Developer Portal 設定：

1. 在 Installation 啟用 `Guild Install` 與 `User Install`，並使用 Discord Provided Link。
2. Guild Install 加入 `bot`、`applications.commands` 與 Bot 所需權限；User Install 加入 `applications.commands`。
3. 將 Webhooks Endpoint 設為可公開連線的 `https://你的網址/api/discord/events`，啟用 Events 並訂閱 `APPLICATION_AUTHORIZED`。
4. Bot 上線後會自動取得驗證用 Public Key；只有 Webhook 可能早於 Bot 連線時，才需要填 `DISCORD_PUBLIC_KEY`。

## QQ 官方 Bot 私聊

- 只訂閱與處理 `C2C_MESSAGE_CREATE`，不處理群聊、QQ 頻道或主動通知。
- 在 QQ 開放平台建立官方機器人後，把 AppID 與 AppSecret 填入環境設定並重啟 server；本地 server 透過 Gateway WebSocket 收訊，不需要公開 webhook。
- 使用者私訊時直接對話，不需要 QQ 指令。該 OpenID 尚未開始故事時，會自動使用網頁目前選中的角色卡或助手；完全未選卡時才提示回網頁選擇。
- 每個 OpenID 使用獨立 `qq:c2c:*` context，分開保存對話、回合、時間、壓縮內容及角色 runtime；AI logs 與對話 Key 共用。網頁的故事選擇器可切換或刪除，已建立存檔不受影響。
- 支援私聊文字與 PNG、JPEG、WebP、GIF 圖片附件；背景跑圖屬於該次私聊回覆。QQ Bot 不支援 Discord Slash 指令、存檔瀏覽按鈕、玩家座位或反應回饋。
- `QQ_ALLOWED_USER_OPENID` 留空時接受所有能私訊 Bot 的使用者；設定後，其他 OpenID 的訊息會直接忽略。

QQ 私聊文字指令同時接受半形 `!` 與全形 `！`；`!開始` 與 `!开始` 均可使用。指令會先被 Bot 攔截，不會保存成對話回合或送進模型，說明與回覆會依全局 `uiLanguage` 統一字形：

| 指令 | 說明 |
| --- | --- |
| `!help` | 顯示全部 QQ 私聊指令。 |
| `!開始` | 使用目前角色卡的第一個開場開始，等同 `!ai_start 0 1`；簡體 `!开始` 亦可。 |
| `!ai_start [角色卡編號] [開場編號]` | 開始或重新開始故事；未填角色卡編號時使用目前角色或助手。 |
| `!ai_status 1` | 查看目前角色、故事狀態與回合。 |
| `!ai_status 2 [頁數]` | 每頁列出 10 張角色卡及開場數量。 |
| `!stop` | 停止目前 QQ 故事的生成；閒置時提示沒有正在生成的對話。 |
| `!close` | 刪除目前 QQ 故事；已建立存檔及共用 Key 保留。 |
| `!archive 0 [名稱]` | 保存目前 QQ 對話。 |
| `!archive 1 [存檔編號]` | 查看指定存檔的資料及最後五回合；未填編號時查看最新一份。 |
| `!archive_return <0\|1> <存檔編號>` | 載入存檔末端；`0` 顯示開頭五回合，`1` 顯示最後五回合，之後都可直接繼續。 |

## 預設與發佈

Git 追蹤的 `defaults/app-defaults.json` 與 `defaults/novelai-defaults.json` 是隨程式發布的預設。第一次啟動會複製到 `data/`；之後 Git 自動更新不會修改使用者的本機預設。

主頁「匯出當前全局設定」會產生 JSON 檔，支援時由瀏覽器選擇儲存位置，否則使用瀏覽器下載功能。檔案保存：

- 使用者設定
- 角色卡
- 角色卡 runtime state
- 目前角色卡 / 助手模式
- Prompt 模式與大模型設定
- 模型內容設定
- 時間統計設定
- 非機密環境顯示設定
- 頭像、背景等非 secret UI 資料

不保存：

- AI 呼叫紀錄
- Discord 與 QQ Bot 憑證
- 對話 API key
- NovelAI API token
- 目前對話正文

三個按鈕的差異：

- 「匯出當前全局設定」：自行選擇位置保存一個 JSON 檔；瀏覽器不支援位置選擇 API 時，改用一般下載。
- 「匯入全局設定」：自行選擇 JSON 檔，覆蓋目前使用者設定、角色卡、Prompt 與非機密環境設定。
- 「使用作者預設」：直接套用目前程式版本隨附的作者預設，不建立匯入用中介檔。

匯入或使用作者預設會清空目前對話及 AI 呼叫紀錄，但保留所有對話存檔，以及這台裝置原有的 Discord Token、NovelAI Token、Client ID 與對話 API Key。

Prompt 模式與助手 Prompt 都包含在全局設定 JSON，不再分散寫入 `prompts/`。目前正在使用的 Prompt 同時保存在 `data/app-state.json`；按下「使用作者預設」後會立即套用作者版本。

各供應商的破甲內容、assistant續寫與改詞規則包含在全局設定匯入、匯出及作者預設中；舊版單一破甲內容會自動複製到所有既有供應商，升級後不會消失。沒有破甲內容時視為空白，沒有 assistant續寫或改詞欄位時保留現有設定。首次啟動使用隨附作者預設。

改詞視窗將 Prompt 與替換規則分區編輯。手機預設收合 Prompt，並把同一條規則的原詞、替換詞上下排列；下方一直保留新增與保存按鈕。Prompt 可編輯完整說明文字；每次送出時只在其後列出本次完整模型請求中實際命中的替換規則，未命中時不附加 Prompt 或規則。原詞及替換詞會自動辨識繁體、簡體字形；實際替換值保留規則中設定的文字。編輯器會即時標示重複的原詞或替換詞，繁簡字形視為重複，停用的規則亦須避免重複。

可提交的發布內容：

- `defaults/app-defaults.json`
- `defaults/novelai-defaults.json`
- `src/public/assets/img/cover.png`
- `src/public/assets/img/image1.png` 至 `image4.png`

自動更新只處理 Git 追蹤的程式與發布預設。`data/`、`.env`、角色卡與目前對話不會被 Git 更新；舊版追蹤檔中的使用者預設或 Prompt 改動會先遷移到 `data/`。

自動更新只在 `npm start` 啟動時檢查一次；工作區乾淨且分支可 fast-forward 時更新，離線、本機程式檔改動或分支分岔時保留現有版本。直接執行 `node src/index.js` 不會檢查更新；設定 `TIME_TAVERN_AUTO_UPDATE=0` 可關閉啟動時檢查。後端更新後需重啟服務，只刷新網頁不足以載入新後端。

自動更新因本機程式檔改動而跳過時，可停止服務、備份整個 `data/`、取得乾淨的新版本，再只把 `data/` 放回新版本。啟動器會用 `data/environment.env` 還原缺少的 `.env`。備份包含 Token 與 API Key，不可公開。

NovelAI 圖片歷史與參考圖草稿保存在瀏覽器，不包含在 `data/` 備份中；NovelAI 收藏則保存在 `data/novelai-album/`。

## HTTP API

| Method | Path | 說明 |
| --- | --- | --- |
| `GET` | `/api/state` | 取得主 UI state。 |
| `GET` / `PUT` | `/api/ui-language` | 讀取或保存全域介面語言。 |
| `GET` / `PUT` | `/api/env` | 讀取或保存 `.env`。 |
| `POST` | `/api/chat-api/test` | 測試對話 API。 |
| `POST` | `/api/restart` | 排程重啟 server。 |
| `GET` / `PUT` | `/api/time-tracking` | 讀取或保存時間統計。 |
| `GET` / `PUT` | `/api/global-lorebook` | 讀取或保存所有角色卡共用的全局世界書。 |
| `GET` / `PUT` | `/api/jailbreak-content` | 讀取或保存各 API 供應商的破甲內容及頭／尾位置。 |
| `GET` / `PUT` | `/api/assistant-continuation` | 讀取或保存正文與大模型共用的隱藏 assistant 續寫開頭。 |
| `POST` | `/api/global-lorebook/entries` | 將條目追加到全局世界書，只加入不重名的有效條目。 |
| `GET` / `PUT` | `/api/context-compression` | 讀取或保存模型內容。 |
| `GET` | `/api/defaults/export` | 取得不含密鑰與對話的全局設定 JSON。 |
| `POST` | `/api/defaults/import` | 匯入選定的全局設定並保留本機密鑰與對話存檔。 |
| `POST` | `/api/defaults/author` | 直接套用目前版本隨附的作者預設。 |
| `GET` / `POST` | `/api/novelai/defaults` | 讀取或保存 NovelAI 預設。 |
| `GET` | `/api/novelai/status` | 讀取 NovelAI token 狀態與 Anlas。 |
| `POST` | `/api/novelai/generate` | 生成 NovelAI 圖片。 |
| `GET` / `POST` | `/api/novelai/album` | 列出或收藏 NovelAI 圖片。 |
| `GET` | `/api/novelai/album/:id/image` | 讀取收藏圖片。 |
| `DELETE` | `/api/novelai/album/:id` | 刪除收藏圖片。 |
| `GET` / `POST` | `/api/role-cards` | 列出或建立角色卡。 |
| `PUT` / `DELETE` | `/api/role-cards/:id` | 更新或刪除角色卡。 |
| `POST` | `/api/role-cards/:id/start` | 開始角色卡。 |
| `GET` / `POST` | `/api/assistant-cards` | 列出或建立助手卡。 |
| `PUT` / `DELETE` | `/api/assistant-cards/:id` | 更新或刪除助手卡。 |
| `POST` | `/api/assistant-cards/:id/start` | 啟用助手卡。 |
| `PUT` | `/api/messages/:id` | 編輯 assistant 訊息。 |
| `POST` | `/api/messages/:id/replay-edit` | 編輯 user 訊息並重跑。 |
| `POST` | `/api/messages/:id/feedback` | 喜歡 / 不喜歡 / 取消回饋。 |
| `POST` | `/api/chat/send-stream` | 網頁串流送出一輪對話。 |
| `POST` | `/api/chat/stop` | 停止目前故事的生成；閒置時不修改 Key 或故事。 |
| `POST` | `/api/chat/reload` | 依 `num`、`comment` 改寫較早的使用者輸入並重算。 |
| `GET` / `POST` | `/api/conversation-contexts` | 列出頻道，或傳入 `name`（1 至 40 字）建立並切換到新的本地頻道。 |
| `PUT` / `DELETE` | `/api/conversation-context` | 以 `contextId` 切換或刪除頻道故事；預設本地對話不可刪除。 |
| `GET` / `POST` | `/api/sessions`、`/api/sessions/save` | 列出或建立網頁對話存檔。 |
| `GET` / `DELETE` | `/api/sessions/:id` | 預覽或刪除網頁對話存檔。 |
| `POST` | `/api/sessions/:id/load` | 載入存檔的對話專屬狀態；不覆蓋全域角色卡、助手、Prompt 或設定。 |
| `GET` | `/api/conversation-images/:file` | 讀取目前對話的暫存跑圖。 |
| `GET` | `/api/sessions/:id/images/:file` | 讀取對話存檔保存的跑圖。 |
| `POST` | `/api/modular-prompts/:mode/preview` | 預覽 Prompt 模式。 |
| `PUT` / `DELETE` | `/api/modular-prompts/:mode` | 保存或刪除 Prompt 模式。 |

## 資料檔

| 檔案或目錄 | 說明 |
| --- | --- |
| `data/app-state.json` | 全域 runtime 設定、目前網頁故事 ID、本地／Discord／QQ 頻道索引、目前 Prompt 與對話存檔摘要；不保存完整對話、AI logs、角色卡或完整存檔。 |
| `data/ai-logs.json` | 所有本地、Discord 與 QQ 故事共用的最近 200 筆 AI 呼叫紀錄；使用分塊去重格式保存。 |
| `data/app-defaults.json` | 使用者本機主功能、角色卡與 Prompt 預設。 |
| `data/novelai-defaults.json` | 使用者本機 NovelAI 預設。 |
| `data/environment.env` | 根目錄 `.env` 的完整本機備份，包含 Token 與 API Key。 |
| `data/cardstate.json` | 角色卡、助手與全局世界書的獨立資料檔；內容未變更時不重複寫入。 |
| `data/saved-sessions/` | 每個網頁對話存檔各自一份對話專屬快照；只保存對話、回合、時間進度、壓縮內容、該角色 runtime 與 AI logs，不保存角色卡、助手、Prompt 或全域設定。 |
| `data/conversation-contexts/` | 每個本地頻道、Discord 頻道／私訊及 QQ C2C OpenID 各自一份 runtime；保存對話、角色／助手、回合、時間進度、壓縮內容、角色 runtime 與玩家分配，不保存全局 AI logs。舊共享對話首次升級時會移入原 `lastDiscordChannelId`。QQ 檔名只使用 OpenID 雜湊。 |
| `data/operation-logs.jsonl` | 本機操作紀錄：啟動／重啟、保存或刪除 Prompt、環境設定、套用預設、匯入全局設定、開始角色或助手對話。記錄供應商、變動欄位名稱、標準壓縮的指定回合與壓縮進度，不記錄憑證、網址、Prompt 或對話內容。啟動時和每小時清除超過 72 小時的紀錄。 |
| `data/conversation-images/` | 目前對話跑圖暫存；未被目前對話引用時自動清除。 |
| `data/saved-session-images/` | 各對話存檔引用的跑圖；刪除該存檔時一併刪除。 |
| `data/novelai-album/` | NovelAI 收藏圖片與 index。 |
| `defaults/app-defaults.json` | 可提交的主功能與 Prompt 發布預設。 |
| `defaults/novelai-defaults.json` | 可提交的 NovelAI 發布預設。 |

`data/` 可能包含完整對話、角色設定與模型內容，不建議公開。

舊版對話存檔會在首次啟動新版時轉成對話專屬的分離式格式。主狀態只保留名稱、角色、訊息數等清單資料，因此角色卡與存檔增加時，打開存檔清單不會逐一解析所有完整存檔。每份新存檔的分離檔也保存一份輕量摘要；若主狀態的存檔或故事索引遺失，啟動時會從仍存在的分離檔重建，正常啟動則不會重讀所有大型存檔。主狀態或角色卡狀態 JSON 損壞時會停止啟動，不會以空白狀態覆寫原檔。AI 呼叫紀錄最多保留最近 200 筆，會把完全相同的長文字或重複的 4 KB 文字區塊保存一次，再由各筆紀錄引用；舊存檔首次升級會自動改寫成分塊格式。網頁只在展開單筆紀錄時建立完整內容。載入時會依保存的角色卡或助手 ID 連接目前全域版本；若該 ID 已不存在，仍載入對話，但不自動啟用角色或助手。時間位置與自動切換進度會恢復，時間功能開關、輪數與關鍵字設定則保留載入前的全域值。

每個故事與對話存檔的完整訊息都會保留，程式不設回合數上限，也不會於 500 或 1000 回合時裁掉舊內容；實際容量只受本機磁碟與可用記憶體限制。主聊天預設顯示現在，點擊一本對話存檔後則由開場及第 1 則訊息開始預覽。兩者都使用固定 20 則訊息的 DOM 視窗，到達上方或下方邊界時會移動 10 則並保留另外 10 則作定位；在最新區段時可用 `⇈` 直達開場，到達最早區段後按鈕會變成 `⇊` 並可跳回現在。向兩個方向捲動都能恢復全部歷史，但 DOM 不會隨回合數累積。只供後端重算使用的回合 checkpoint 不會送到瀏覽器。暫存對話圖片的引用會在啟動時建立輕量索引，之後保存單一故事不會重新解析其他所有 context。以 4 個故事、每個 1000 回合、每則 user／assistant 約 1000 字及 200 筆 AI logs 的隔離測試計算，總 context 檔約 56.9 MiB，單一故事讀取及 JSON 解析約 41 至 45 ms；這只是效能範例而非保存上限，實際大小會依正文、模型內容與圖片引用而變化。

## 開發檢查

首頁與重新整理使用 `/api/state?aiLogs=summary`，保留每筆 AI 紀錄的模型、時間、Token、費用及狀態，展開後以 `/api/ai-logs/:id` 取得完整請求、思考與輸出；未指定查詢參數的 `/api/state` 維持完整回應。詳細內容讀取失敗可重新展開重試，紀錄已離開原有清單時明確回報，不把缺少的資料當空白輸出。此調整只減少首次傳輸，不改變紀錄保存規則。HTML、CSS、JavaScript 與 JSON 支援串流 gzip 及 ETag 重新驗證，OpenCC 模組同樣適用；圖片與字型維持原樣，不建立磁碟快取檔。

效能與資料保護：聊天串流保留既有訊息 DOM，只更新可見的生成中內容；AI 紀錄在每次壓縮中重用相同文字區塊的雜湊，儲存格式不變。NovelAI 收藏索引以檔案狀態快取，新增、刪除或外部修改後重新讀取，超過 16 MiB 的索引不留在快取；索引使用暫存檔替換，讀取損壞時停止操作並保留原檔。Vibe 編碼快取最多 64 筆、8 MiB 編碼文字，超出時淘汰最久未用的資料。一般請求本文仍限制 32 MiB，超限回傳 HTTP 413 並立即釋放已累積的本文。NovelAI 輸入草稿延後 200 ms 合併保存，欄位確認、頁面隱藏及離開時立即補存；圖片參考草稿仍使用原有 IndexedDB 儲存。

```bash
npm start
npm test
node --check src/index.js
node --check src/qq-bot.js
node --check src/public/app.js
node --check src/public/novelai.js
```

專案沒有 build step，前端修改後刷新瀏覽器即可。
