import "dotenv/config";
import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import os from "node:os";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { pipeline } from "node:stream/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  ApplicationCommandOptionType,
  ApplicationIntegrationType,
  AttachmentBuilder,
  ChannelType,
  Client,
  GatewayIntentBits,
  InteractionContextType,
  MessageFlags,
  Partials,
  PermissionFlagsBits
} from "discord.js";
import {
  hasActiveAssistantTarget,
  hasActiveConversationTarget,
  hasTimePeriodAdvanceWord,
  runConversationTurnWorkflow
} from "./conversation-turn.js";
import {
  ensureAssistantOpeningContext,
  findRecentUserMessageIndex,
  normalizeRecentUserInputNumber
} from "./conversation-history.js";
import { stripLeadingContextRoundLabels } from "./context-rounds.js";
import { normalizeWordReplacements, validateWordReplacements, prepareWordReplacementMessages, restoreReplacedWords, createWordRestorer } from "./word-replacements.js";
import { composeReasonerSystemPrompt, normalizeJailbreakContent, validateJailbreakContent } from "./jailbreak-content.js";
import {
  appendAssistantContinuationMessage,
  normalizeAssistantContinuation,
  validateAssistantContinuation
} from "./assistant-continuation.js";
import {
  composeReasonerRequestMessages,
  hasReachedContextRoundLimit,
  isModelInvisibleMessage,
  isSystemAssistantErrorContent,
  selectReasonerDialogueContextMessages
} from "./dialogue-context.js";
import {
  isLegacyDiscordTextCommand,
  LEGACY_DISCORD_TEXT_COMMAND_NOTICE
} from "./discord-message.js";
import { isAllowedDiscordUser } from "./discord-access.js";
import { createQqBotClient, isAllowedQqUser } from "./qq-bot.js";
import { buildQqHelpText, parseQqTextCommand } from "./qq-command.js";
import {
  buildDiscordArchiveBrowserPayload,
  buildDiscordArchiveContinueComponents,
  buildDiscordArchiveLatestPage,
  buildDiscordArchiveReplayPage,
  buildDiscordArchiveTranscript,
  getDiscordArchiveByNumber,
  getDiscordArchiveSessionsNewestFirst,
  parseDiscordArchiveBrowserCustomId,
  parseDiscordArchiveReplayCustomId
} from "./discord-archive.js";
import {
  buildDiscordRoleCardBrowserPayload,
  getDefaultDiscordOpeningNumber,
  getDiscordRoleCardByNumber,
  getInitialDiscordOpeningNumber,
  getInitialDiscordRoleCardNumber,
  normalizeDiscordRoleCardNumber,
  parseDiscordRoleCardBrowserCustomId
} from "./discord-role-card-browser.js";
import {
  buildDiscordGuildWelcomeMessage,
  buildDiscordInstallUrl,
  DISCORD_USER_INSTALL_WELCOME_MESSAGE,
  getDiscordUserInstallAuthorization,
  verifyDiscordWebhookSignature
} from "./discord-onboarding.js";
import {
  hasKeepTimeDirective,
  hasKeepWorldDirective,
  stripKeepTimeDirective,
  stripKeepWorldDirective
} from "./keep-time.js";
import { buildQuickSendContent, QUICK_SEND_TEMPLATES } from "./quick-send.js";
import {
  shouldSyncPromptImageActionAvailability,
  syncPromptImageActionAvailability
} from "./prompt-image-actions.js";
import {
  buildChatApiRequestBody,
  fetchChatApiWithRetry,
  normalizeChatApiRetryCount,
  resolveChatApiMaxTokensParamName,
  resolveChatApiReasoningEffort,
  shouldIncludeUserCustomSupplement
} from "./chat-api-request.js";
import {
  adaptChatApiRequestBody,
  buildChatApiCompletionsUrl,
  buildChatApiRequestHeaders,
  isDeploymentChatCompletionsUrl,
  listChatApiModels,
  listOpenRouterProviders,
  listOpenRouterModelEndpoints,
  resolveChatApiModelForEndpoint
} from "./chat-api-endpoint.js";
import { resolveChatApiKey } from "./chat-api-key-config.js";
import { fetchModelApi } from "./api-proxy.js";
import { getRefreshedApiPricing, refreshOfficialApiPricing } from "./official-api-pricing.js";
import { fetchGeminiNative } from "./gemini-native.js";
import {
  buildMultimodalMessageContent,
  getMessageChatImages,
  isSupportedChatImageAttachment,
  normalizeChatImageAttachments,
  sanitizeChatApiMessagesForLog
} from "./chat-images.js";
import { syncEnvironmentBackup } from "./environment-backup.js";
import {
  buildResetTimeTrackingProgress,
  mergeActiveRoleRuntimeState,
  mergeTimeTrackingProgress,
  resolveForwardDayNumber,
  shouldAdvanceDayForEarlierTimePeriod
} from "./narrative-state.js";
import {
  localizeChatApiMessages,
  localizeSystemText,
  normalizeChineseTextForMatch,
  normalizeUiLanguage,
  UI_LANGUAGE_SIMPLIFIED,
  UI_LANGUAGE_TRADITIONAL
} from "./ui-language.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PUBLIC_DIR = path.join(__dirname, "public");
const OPENCC_BROWSER_MODULE_FILE = path.join(
  __dirname,
  "..",
  "node_modules",
  "opencc-js",
  "dist",
  "esm",
  "t2cn.js"
);
const OPENCC_BROWSER_TRADITIONAL_MODULE_FILE = path.join(
  __dirname,
  "..",
  "node_modules",
  "opencc-js",
  "dist",
  "esm",
  "cn2t.js"
);
const DATA_DIR = path.join(__dirname, "..", "data");
const DEFAULTS_DIR = path.join(__dirname, "..", "defaults");
const ENV_FILE = path.join(__dirname, "..", ".env");
const BUNDLED_APP_DEFAULTS_FILE = path.join(DEFAULTS_DIR, "app-defaults.json");
const APP_DEFAULTS_FILE = path.join(DATA_DIR, "app-defaults.json");
const STATE_FILE = path.join(DATA_DIR, "app-state.json");
const CARD_STATE_FILE = path.join(DATA_DIR, "cardstate.json");
const AI_LOGS_FILE = path.join(DATA_DIR, "ai-logs.json");
const OPERATION_LOG_FILE = path.join(DATA_DIR, "operation-logs.jsonl");
const OPERATION_LOG_RETENTION_MS = 3 * 24 * 60 * 60 * 1000;
const SAVED_SESSIONS_DIR = path.join(DATA_DIR, "saved-sessions");
const CONVERSATION_CONTEXTS_DIR = path.join(DATA_DIR, "conversation-contexts");
const CURRENT_CONVERSATION_IMAGES_DIR = path.join(DATA_DIR, "conversation-images");
const SAVED_SESSION_IMAGES_DIR = path.join(DATA_DIR, "saved-session-images");
const SAVED_SESSION_STORAGE_VERSION = 5;
const CONVERSATION_CONTEXT_STORAGE_VERSION = 1;
const SHARED_AI_LOG_STORAGE_VERSION = 1;
const LOCAL_CONVERSATION_CONTEXT_ID = "local";
const AI_LOG_CONTENT_REFERENCE_MIN_CHARS = 120;
const AI_LOG_CONTENT_CHUNK_CHARS = 4096;
const conversationImageReferencesByContext = new Map();
let conversationImageReferenceIndexInitialized = false;
const NOVELAI_ALBUM_DIR = path.join(DATA_DIR, "novelai-album");
const NOVELAI_ALBUM_INDEX_FILE = path.join(NOVELAI_ALBUM_DIR, "index.json");
const BUNDLED_NOVELAI_DEFAULTS_FILE = path.join(DEFAULTS_DIR, "novelai-defaults.json");
const NOVELAI_DEFAULTS_FILE = path.join(DATA_DIR, "novelai-defaults.json");
const DEFAULT_ENV_SECRET_KEY_PATTERN = /(?:^|_)(?:SECRET|PASSWORD|PRIVATE_KEY)(?:$|_|\d)|(?:^|_)TOKEN(?:$|\d)|(?:^|_)API_KEY(?:$|\d)/iu;
const DEFAULT_ENV_EXCLUDED_KEYS = new Set([
  "DISCORD_BOT_TOKEN",
  "DISCORD_CLIENT_ID",
  "DISCORD_ALLOWED_USER_ID",
  "QQ_BOT_APP_ID",
  "QQ_BOT_APP_SECRET",
  "QQ_ALLOWED_USER_OPENID",
  "CHAT_API_KEY",
  "CONVERSATION_API_KEY",
  "DEEPSEEK_API_KEY",
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "ZHIPU_API_KEY",
  "BIGMODEL_API_KEY",
  "API_PROXY_ENABLED",
  "API_PROXY_URL",
  "API_PROXY_USERNAME",
  "API_PROXY_PASSWORD"
]);
let lastPersistedCardStateContent = "";
let lastPersistedAiLogsFingerprint = "";
let savedSessionStorageMigrated = false;
let conversationContextStorageMigrated = false;
let state = null;
let activeConversationExecutionContextId = "";
let displacedWebConversationContext = null;
const CHARACTER_CARD_CREATION_ASSISTANT_MODE = "CharacterCardCreationAssistant";
let appDefaultEnvironmentValuesCache = null;
const environmentBackup = syncEnvironmentBackup({ envFile: ENV_FILE, dataDir: DATA_DIR });
if (environmentBackup.action === "restored") {
  console.log("[設定] 已從 data/environment.env 還原 .env。");
}
dotenv.config({ path: ENV_FILE });
ensureLocalDefaultsFiles();
applyDefaultEnvToProcess();
const PORT = Number(process.env.PORT || 3234);
const DISCORD_BOT_TOKEN = safeText(process.env.DISCORD_BOT_TOKEN);
const DISCORD_PUBLIC_KEY = safeText(process.env.DISCORD_PUBLIC_KEY);
const DISCORD_ALLOWED_USER_ID = safeText(process.env.DISCORD_ALLOWED_USER_ID);
const QQ_BOT_APP_ID = safeText(process.env.QQ_BOT_APP_ID);
const QQ_BOT_APP_SECRET = safeText(process.env.QQ_BOT_APP_SECRET);
const QQ_ALLOWED_USER_OPENID = safeText(process.env.QQ_ALLOWED_USER_OPENID);
const DEFAULT_CHAT_API_PROVIDER = "deepseek";
const DEFAULT_CHAT_API_MODEL = "deepseek-v4-pro";
const DEFAULT_MIN_REPLY_CHARS = 600;
const CHAT_API_LENGTH_RETRY_LIMIT = 1;
const CHAT_API_EMPTY_RESPONSE_RETRY_LIMIT = 1;
const CHAT_API_TEMPERATURE = 0.5;
const CHARACTER_CARD_CREATION_ASSISTANT_TEMPERATURE = 0.9;
const DEFAULT_DIALOGUE_CONTEXT_ROUNDS = 20;
const DEFAULT_ASSISTANT_CARD_NAME = "寫卡助手";
const DEFAULT_ASSISTANT_CARD_DESCRIPTION = "專門協助建立角色卡、角色群組與無角色模式設定包。";
const DISCORD_TEXT_ATTACHMENT_MAX_BYTES = envNumber("DISCORD_TEXT_ATTACHMENT_MAX_BYTES", 1024 * 1024);
const DEFAULT_CHAT_IMAGE_ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;
const DEFAULT_CHAT_IMAGE_ATTACHMENT_MAX_COUNT = 4;
const DEFAULT_IMAGE_ONLY_USER_CONTENT = "請查看附加圖片。";
const DISCORD_LOGIN_RETRY_INITIAL_MS = envNumber("DISCORD_LOGIN_RETRY_INITIAL_MS", 15_000);
const DISCORD_LOGIN_RETRY_MAX_MS = envNumber("DISCORD_LOGIN_RETRY_MAX_MS", 300_000);
const DISCORD_LOGIN_RETRY_MAX_ATTEMPTS = envNumber("DISCORD_LOGIN_RETRY_MAX_ATTEMPTS", 0);
const NOVELAI_IMAGE_API_DEFAULT_BASE_URL = "https://image.novelai.net";
const NOVELAI_PRIMARY_API_DEFAULT_BASE_URL = "https://api.novelai.net";
const NOVELAI_REQUEST_TIMEOUT_MS = envNumber("NOVELAI_REQUEST_TIMEOUT_MS", 600000);
const MODEL_IMAGE_PROMPT_CONTEXT_ROUNDS = envNumber("MODEL_IMAGE_PROMPT_CONTEXT_ROUNDS", 5);
const DEFAULT_ROLE_CARD_MODE = "multi";
const STANDARD_COMPRESSION_PROFILE_ID = "standard";
const MODEL_TRIGGER_ACTION_CALL_API = "call_api";
const MODEL_TRIGGER_ACTION_COPY_USER_INPUT = "copy_user_input";
const COMPRESSION_CONTEXT_SCOPE_TEXT_ONLY = "text_only";
const COMPRESSION_CONTEXT_SCOPE_ROLE_AND_TEXT = "role_and_text";
const KEYWORD_FOLLOWUP_CONTINUE_REASONER = "continue_reasoner";
const KEYWORD_FOLLOWUP_STOP_AFTER_MODEL = "stop_after_model";
const KEYWORD_FOLLOWUP_IMAGE_PARALLEL_REASONER = "image_parallel_reasoner";
const KEYWORD_FOLLOWUP_IMAGE_ONLY = "image_only";
const MODEL_APPEND_PLAYER_OTHER = "userx";
const KEYWORD_PROXIMITY_CHARS = 10;
const TIME_TRACKING_CONNECTOR_PROXIMITY_CHARS = 5;
const TIME_PERIOD_MORNING = "morning";
const TIME_PERIOD_NOON = "noon";
const TIME_PERIOD_EVENING = "evening";
const TIME_PERIOD_LABELS = {
  [TIME_PERIOD_MORNING]: "早上",
  [TIME_PERIOD_NOON]: "中午",
  [TIME_PERIOD_EVENING]: "晚上"
};
const DEFAULT_AUTO_TIME_PERIOD_ROUNDS = 3;
const ASSISTANT_FEEDBACK_LIKE = "like";
const ASSISTANT_FEEDBACK_DISLIKE = "dislike";
const ASSISTANT_FEEDBACK_EMOJIS = {
  [ASSISTANT_FEEDBACK_LIKE]: "👍",
  [ASSISTANT_FEEDBACK_DISLIKE]: "👎"
};
const ASSISTANT_FEEDBACK_PROMPT_PREFIXES = {
  [ASSISTANT_FEEDBACK_LIKE]: "【user 喜歡你這次的正文輸出】",
  [ASSISTANT_FEEDBACK_DISLIKE]: "【user 不喜歡你這次的正文輸出】"
};
const CHAT_API_COST_PRICING = [
  { provider: "gemini", label: "Gemini 4 Carbon (introductory)", aliases: ["gemini-4-carbon"], currency: "USD", updatedAt: "2026-11-15", effectiveFrom: "2026-11-11T00:00:00Z", effectiveBefore: "2026-12-01T00:00:00Z", inputCacheHitPerMillion: 0.10, inputCacheMissPerMillion: 2, outputPerMillion: 10 },
  { provider: "gemini", label: "Gemini 4 Carbon", aliases: ["gemini-4-carbon"], currency: "USD", updatedAt: "2026-11-15", effectiveFrom: "2026-12-01T00:00:00Z", inputCacheHitPerMillion: 0.20, inputCacheMissPerMillion: 4, outputPerMillion: 20 },
  { provider: "gemini", label: "Gemini 4 Hydrogen", aliases: ["gemini-4-hydrogen"], currency: "USD", updatedAt: "2026-11-15", effectiveFrom: "2026-11-13T00:00:00Z", inputCacheHitPerMillion: 0.075, inputCacheMissPerMillion: 1.50, outputPerMillion: 7.50 },
  { provider: "gemini", label: "Gemini 4 Argon (introductory)", aliases: ["gemini-4-argon"], currency: "USD", effectiveFrom: "2026-10-27T00:00:00Z", effectiveBefore: "2026-12-01T00:00:00Z", inputCacheHitPerMillion: 0.10, inputCacheMissPerMillion: 2, outputPerMillion: 10 },
  { provider: "gemini", label: "Gemini 4 Argon", aliases: ["gemini-4-argon"], currency: "USD", effectiveFrom: "2026-12-01T00:00:00Z", inputCacheHitPerMillion: 0.20, inputCacheMissPerMillion: 4, outputPerMillion: 20 },
  ...["gemini-3.8-flash", "gemini-3.6-flash"].flatMap(model => [
    { provider: "gemini", label: `${model} (introductory)`, aliases: [model], currency: "USD", effectiveBefore: "2027-01-01T00:00:00Z", inputCacheHitPerMillion: 0.075, inputCacheMissPerMillion: 0.75, outputPerMillion: 3.75 },
    { provider: "gemini", label: model, aliases: [model], currency: "USD", effectiveFrom: "2027-01-01T00:00:00Z", inputCacheHitPerMillion: 0.15, inputCacheMissPerMillion: 1.5, outputPerMillion: 7.5 }
  ]),
  { provider: "gemini", label: "Gemini 3.5 Flash-Lite", aliases: ["gemini-3.5-flash-lite"], currency: "USD", inputCacheHitPerMillion: 0.03, inputCacheMissPerMillion: 0.30, outputPerMillion: 2.50 },
  { provider: "gemini", label: "Gemini 3.1 Flash-Lite", aliases: ["gemini-3.1-flash-lite"], currency: "USD", inputCacheHitPerMillion: 0.025, inputCacheMissPerMillion: 0.25, outputPerMillion: 1.50 },
  { provider: "gemini", label: "Gemini 3.1 Pro <=200k", aliases: ["gemini-3.1-pro-preview", "gemini-3.1-pro-preview-customtools"], currency: "USD", maxPromptTokens: 200000, inputCacheHitPerMillion: 0.20, inputCacheMissPerMillion: 2, outputPerMillion: 12 },
  { provider: "gemini", label: "Gemini 3.1 Pro >200k", aliases: ["gemini-3.1-pro-preview", "gemini-3.1-pro-preview-customtools"], currency: "USD", minPromptTokens: 200001, inputCacheHitPerMillion: 0.40, inputCacheMissPerMillion: 4, outputPerMillion: 18 },
  { provider: "zhipu", label: "GLM-5.3 / GLM-5.2", aliases: ["glm-5.3", "glm-5.2"], currency: "CNY", inputCacheHitPerMillion: 2, inputCacheMissPerMillion: 8, outputPerMillion: 28 },
  { provider: "zhipu", label: "GLM-5.3-Flash", aliases: ["glm-5.3-flash"], currency: "CNY", inputCacheHitPerMillion: 0.23, inputCacheMissPerMillion: 0.8, outputPerMillion: 2.8 },
  { provider: "zhipu", label: "GLM-5.3-FlashX / Legal", aliases: ["glm-5.3-flashx", "glm-5.3-flashx-legal"], currency: "CNY", inputCacheHitPerMillion: 0.57, inputCacheMissPerMillion: 2, outputPerMillion: 7 },
  ...[
    ["GLM-5.1", ["glm-5.1"], [1.3, 6, 24], [2, 8, 28]],
    ["GLM-5 Turbo / 5V Turbo", ["glm-5-turbo", "glm-5v-turbo"], [1.2, 5, 22], [1.8, 7, 26]],
    ["GLM-5", ["glm-5"], [1, 4, 18], [1.5, 6, 22]],
    ["GLM-4.6V", ["glm-4.6v"], [0.2, 1, 3], [0.4, 2, 6]],
    ["GLM-4.6V-FlashX", ["glm-4.6v-flashx"], [0.03, 0.15, 1.5], [0.03, 0.3, 3]]
  ].flatMap(([label, aliases, short, long]) => [short, long].map(([hit, miss, output], index) => ({
    provider: "zhipu", currency: "CNY", label, aliases,
    ...(index ? { minPromptTokens: 32000 } : { maxPromptTokens: 31999 }),
    inputCacheHitPerMillion: hit, inputCacheMissPerMillion: miss, outputPerMillion: output
  }))),
  { provider: "zhipu", label: "GLM-4.7-FlashX", aliases: ["glm-4.7-flashx"], currency: "CNY", inputCacheHitPerMillion: 0.1, inputCacheMissPerMillion: 0.5, outputPerMillion: 3 },
  { provider: "zhipu", label: "GLM free Flash", aliases: ["glm-4.7-flash", "glm-4.6v-flash"], currency: "CNY", inputCacheHitPerMillion: 0, inputCacheMissPerMillion: 0, outputPerMillion: 0 },
  { provider: "openai", label: "GPT-4.1", aliases: ["gpt-4.1", "gpt-4.1-2025-04-14"], currency: "USD", inputCacheHitPerMillion: 0.5, inputCacheMissPerMillion: 2, outputPerMillion: 8 },
  { provider: "openai", label: "GPT-4.1 mini", aliases: ["gpt-4.1-mini", "gpt-4.1-mini-2025-04-14"], currency: "USD", inputCacheHitPerMillion: 0.1, inputCacheMissPerMillion: 0.4, outputPerMillion: 1.6 },
  { provider: "openai", label: "GPT-4o", aliases: ["gpt-4o", "gpt-4o-2024-08-06", "gpt-4o-2024-11-20"], currency: "USD", inputCacheHitPerMillion: 1.25, inputCacheMissPerMillion: 2.5, outputPerMillion: 10 },
  { provider: "openai", label: "GPT-4o mini", aliases: ["gpt-4o-mini", "gpt-4o-mini-2024-07-18"], currency: "USD", inputCacheHitPerMillion: 0.075, inputCacheMissPerMillion: 0.15, outputPerMillion: 0.6 },
  ...[{ model: "gpt-6-astra", input: 10, cached: 1, output: 50 }, { model: "gpt-6.1-sol", input: 2, cached: 0.1, output: 10 }, { model: "gpt-6-luna", input: 0.1, cached: 0.01, output: 0.5 }].flatMap(rate => [
    { provider: "openai", label: `${rate.model} <=272k`, aliases: [rate.model], currency: "USD", maxPromptTokens: 272000, inputCacheHitPerMillion: rate.cached, inputCacheMissPerMillion: rate.input, outputPerMillion: rate.output },
    { provider: "openai", label: `${rate.model} >272k`, aliases: [rate.model], currency: "USD", minPromptTokens: 272001, inputCacheHitPerMillion: rate.cached * 2, inputCacheMissPerMillion: rate.input * 2, outputPerMillion: rate.output * 1.5 }
  ]),
  { provider: "deepseek", label: "DeepSeek-V4-Pro", aliases: ["deepseek-v4-pro"], currency: "CNY", inputCacheHitPerMillion: 0.30, inputCacheMissPerMillion: 9, outputPerMillion: 27 },
  { provider: "deepseek", label: "DeepSeek Flash", aliases: ["deepseek-flash", "deepseek-v4-flash", "deepseek-v4-flash-vision-exp"], currency: "CNY", inputCacheHitPerMillion: 0.04, inputCacheMissPerMillion: 2, outputPerMillion: 8 },
  { label: "Gemini 2.5 Flash-Lite", aliases: ["gemini-2.5-flash-lite", "gemini 2.5 flash-lite"], currency: "USD", inputCacheHitPerMillion: 0.01, inputCacheMissPerMillion: 0.10, outputPerMillion: 0.40 },
  { label: "Gemini 2.5 Flash", aliases: ["gemini-2.5-flash", "gemini 2.5 flash"], currency: "USD", inputCacheHitPerMillion: 0.03, inputCacheMissPerMillion: 0.30, outputPerMillion: 2.50 },
  { label: "Gemini 3 Flash Preview", aliases: ["gemini-3-flash-preview", "gemini 3 flash preview"], currency: "USD", inputCacheHitPerMillion: 0.05, inputCacheMissPerMillion: 0.50, outputPerMillion: 3.00 },
  { label: "Gemini 2.5 Pro >200k prompt", aliases: ["gemini-2.5-pro", "gemini 2.5 pro"], currency: "USD", minPromptTokens: 200001, inputCacheHitPerMillion: 0.25, inputCacheMissPerMillion: 2.50, outputPerMillion: 15.00 },
  { label: "Gemini 2.5 Pro <=200k prompt", aliases: ["gemini-2.5-pro", "gemini 2.5 pro"], currency: "USD", maxPromptTokens: 200000, inputCacheHitPerMillion: 0.125, inputCacheMissPerMillion: 1.25, outputPerMillion: 10.00 },
  { label: "GPT-5.4 mini", aliases: ["gpt-5.4-mini", "gpt-5.4 mini", "gpt-5.4-mini-2026-03-17"], currency: "USD", inputCacheHitPerMillion: 0.075, inputCacheMissPerMillion: 0.75, outputPerMillion: 4.50 },
  { label: "GPT-5.4 >272k prompt", aliases: ["gpt-5.4", "gpt-5.4-2026-03-05"], currency: "USD", minPromptTokens: 272001, inputCacheHitPerMillion: 0.50, inputCacheMissPerMillion: 5, outputPerMillion: 22.50 },
  { label: "GPT-5.4 <=272k prompt", aliases: ["gpt-5.4", "gpt-5.4-2026-03-05"], currency: "USD", maxPromptTokens: 272000, inputCacheHitPerMillion: 0.25, inputCacheMissPerMillion: 2.50, outputPerMillion: 15.00 },
  { label: "GPT-5.5 >272k prompt", aliases: ["gpt-5.5", "gpt-5.5-2026-04-23"], currency: "USD", minPromptTokens: 272001, inputCacheHitPerMillion: 1, inputCacheMissPerMillion: 10, outputPerMillion: 45 },
  { label: "GPT-5.5 <=272k prompt", aliases: ["gpt-5.5", "gpt-5.5-2026-04-23"], currency: "USD", maxPromptTokens: 272000, inputCacheHitPerMillion: 0.50, inputCacheMissPerMillion: 5.00, outputPerMillion: 30.00 }
].map((pricing) => {
  const provider = pricing.provider || (pricing.aliases[0].startsWith("gemini") ? "gemini" : "openai");
  return {
    ...pricing, provider, source: "official_pricing", updatedAt: pricing.updatedAt || "2026-10-28",
    sourceUrl: provider === "deepseek" ? "https://api-docs.deepseek.com/zh-cn/quick_start/pricing/"
      : provider === "gemini" ? "https://ai.google.dev/gemini-api/docs/pricing"
        : provider === "zhipu" ? "https://docs.bigmodel.cn/cn/guide/start/pricing.md"
        : `https://developers.openai.com/api/docs/models/${pricing.aliases[0]}`,
    note: provider === "deepseek"
      ? "按高峰時段牌價作保守估算；空閒時段及中國法定假日實扣可能減半。"
      : "按官方標準付費方案估算；免費額度、折扣、特殊服務層級及額外費用以平台帳單為準。"
  };
});
const openRouterEndpointPricing = new Map();
const openRouterPricingAttempts = new Map();
const DEFAULT_TIME_TRACKING_CONFIG = {
  periodAdvanceWords: [],
  nextDayWords: ["下一天", "第二天", "隔天", "翌日", "次日", "明天", "明日"],
  connectorWords: ["來到", "已經", "現在", "到了", "變成", "已是"],
  noChangeWords: ["等到", "等一下", "的時候"],
  morningWords: ["早上", "早晨", "清晨", "早餐", "早飯", "上午", "天亮"],
  noonWords: ["中午", "下午", "午餐", "午飯", "正午"],
  eveningWords: ["晚上", "夜晚", "晚餐", "晚飯", "傍晚", "深夜", "夜裡"]
};

function envText(key, fallback) {
  const raw = Object.prototype.hasOwnProperty.call(process.env, key)
    ? safeText(process.env[key])
    : getAppDefaultEnvText(key);
  if (typeof raw !== "string" || raw.trim() === "") {
    return fallback;
  }
  return raw.replace(/\\n/g, "\n");
}

function readJsonFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) {
      return null;
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeJsonFile(filePath, payload) {
  const directory = path.dirname(filePath);
  if (!fs.existsSync(directory)) {
    fs.mkdirSync(directory, { recursive: true });
  }
  const temporaryFile = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(temporaryFile, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    fs.renameSync(temporaryFile, filePath);
  } finally {
    if (fs.existsSync(temporaryFile)) {
      fs.unlinkSync(temporaryFile);
    }
  }
}

function recordOperation(action, details = {}) {
  try {
    fs.appendFileSync(OPERATION_LOG_FILE, `${JSON.stringify({ at: nowIso(), action, ...details })}\n`, {
      encoding: "utf8",
      mode: 0o600
    });
  } catch (error) {
    console.warn("操作紀錄寫入失敗：", error.code || error.name);
  }
}

function pruneOperationLog() {
  try {
    const contents = fs.readFileSync(OPERATION_LOG_FILE, "utf8");
    const cutoff = Date.now() - OPERATION_LOG_RETENTION_MS;
    const retained = contents.split("\n").filter((line) => {
      try {
        return Date.parse(JSON.parse(line)?.at) >= cutoff;
      } catch {
        return false;
      }
    });
    const next = retained.length ? `${retained.join("\n")}\n` : "";
    if (next !== contents) {
      fs.writeFileSync(OPERATION_LOG_FILE, next, { encoding: "utf8", mode: 0o600 });
    }
  } catch (error) {
    if (error.code !== "ENOENT") {
      console.warn("操作紀錄清理失敗：", error.code || error.name);
    }
  }
}

function mergeLegacyPromptFilesIntoDefaults(input = {}) {
  const defaults = cloneData(input, {});
  const legacyPromptsDir = path.join(__dirname, "..", "prompts");
  const legacyModularPromptsDir = path.join(legacyPromptsDir, "modular");
  const modularPromptConfigs = defaults.modularPromptConfigs &&
    typeof defaults.modularPromptConfigs === "object" &&
    !Array.isArray(defaults.modularPromptConfigs)
    ? cloneData(defaults.modularPromptConfigs, {})
    : {};

  try {
    if (fs.existsSync(legacyModularPromptsDir)) {
      fs.readdirSync(legacyModularPromptsDir)
        .filter((fileName) => fileName.endsWith(".json"))
        .forEach((fileName) => {
          const config = readJsonFile(path.join(legacyModularPromptsDir, fileName));
          const mode = safeText(config?.mode || path.basename(fileName, ".json"));
          if (mode && config) {
            modularPromptConfigs[mode] = config;
          }
        });
    }
  } catch {
    // Legacy Prompt files are optional migration inputs.
  }

  if (Object.keys(modularPromptConfigs).length > 0) {
    defaults.modularPromptConfigs = modularPromptConfigs;
  }

  const assistantPromptFile = path.join(legacyPromptsDir, "CharacterCardCreationAssistant.txt");
  try {
    const prompt = fs.existsSync(assistantPromptFile)
      ? fs.readFileSync(assistantPromptFile, "utf8").trim()
      : "";
    if (prompt && Array.isArray(defaults.assistantCards)) {
      defaults.assistantCards = defaults.assistantCards.map((card) =>
        safeText(card?.id) === CHARACTER_CARD_CREATION_ASSISTANT_MODE
          ? { ...card, prompt }
          : card
      );
    }
  } catch {
    // Keep the bundled assistant Prompt when legacy migration cannot read the file.
  }

  const compressionPromptFile = path.join(legacyPromptsDir, "Context_compression.txt");
  try {
    const prompt = fs.existsSync(compressionPromptFile)
      ? fs.readFileSync(compressionPromptFile, "utf8").trim()
      : "";
    if (prompt) {
      defaults.contextCompressionPrompt = prompt;
    }
  } catch {
    // Keep the bundled compression Prompt when legacy migration cannot read the file.
  }

  return defaults;
}

function ensureLocalDefaultsFiles() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(APP_DEFAULTS_FILE)) {
    const bundled = readJsonFile(BUNDLED_APP_DEFAULTS_FILE);
    if (bundled) {
      writeJsonFile(APP_DEFAULTS_FILE, mergeLegacyPromptFilesIntoDefaults(bundled));
    }
  }
  if (!fs.existsSync(NOVELAI_DEFAULTS_FILE)) {
    const bundled = readJsonFile(BUNDLED_NOVELAI_DEFAULTS_FILE);
    if (bundled) {
      writeJsonFile(NOVELAI_DEFAULTS_FILE, bundled);
    }
  }
}

function readEnvFileContent() {
  try {
    if (!fs.existsSync(ENV_FILE)) {
      return "";
    }
    return fs.readFileSync(ENV_FILE, "utf8");
  } catch {
    return "";
  }
}

function parseEnvContent(content = "") {
  try {
    return dotenv.parse(safeText(content));
  } catch {
    return {};
  }
}

function isDefaultEnvSecretKey(key = "") {
  const normalizedKey = safeText(key).trim();
  if (!normalizedKey) {
    return true;
  }
  if (/^CHAT_API_KEY[1-9]\d*$/iu.test(normalizedKey)) {
    return true;
  }
  if (/^CHAT_(?:API|MODEL_API|IMAGE_API)_[A-Z0-9]+_KEY$/iu.test(normalizedKey)) {
    return true;
  }
  if (/^(?:CONVERSATION_API_KEY|DEEPSEEK_API_KEY|DEEPSEEK_KEY)[1-9]\d*$/iu.test(normalizedKey)) {
    return true;
  }
  if (/^(?:CHAT_API_KEY|CONVERSATION_API_KEY|DEEPSEEK_(?:API_)?KEY|OPENAI_API_KEY|GEMINI_API_KEY|ZHIPU_API_KEY|BIGMODEL_API_KEY|OPENROUTER_API_KEY|CUSTOM_API_KEY)_GROUP[1-9]\d*(?:_[1-9]\d*)?$/iu.test(normalizedKey)) {
    return true;
  }
  if (DEFAULT_ENV_EXCLUDED_KEYS.has(normalizedKey.toUpperCase())) {
    return true;
  }
  return DEFAULT_ENV_SECRET_KEY_PATTERN.test(normalizedKey);
}

function normalizeDefaultEnvironmentValues(values = {}) {
  const source = values && typeof values === "object" && !Array.isArray(values) ? values : {};
  return Object.entries(source).reduce((acc, [key, value]) => {
    const normalizedKey = safeText(key).trim();
    const text = safeText(value);
    if (!normalizedKey || normalizedKey === "API_PRICING_OVERRIDES" || normalizedKey === "CHAT_IMAGE_INPUT_MODE" || normalizedKey.startsWith("CHAT_IMAGE_API_") || !text || isDefaultEnvSecretKey(normalizedKey)) {
      return acc;
    }
    acc[normalizedKey] = text;
    return acc;
  }, {});
}

function readRawAppDefaults() {
  return readJsonFile(APP_DEFAULTS_FILE) || readJsonFile(BUNDLED_APP_DEFAULTS_FILE);
}

function readBundledAppDefaults() {
  return readJsonFile(BUNDLED_APP_DEFAULTS_FILE);
}

function updateLocalAppDefaults(update) {
  const current = readRawAppDefaults() || {};
  const next = typeof update === "function" ? update(cloneData(current, {})) : update;
  if (!next || typeof next !== "object" || Array.isArray(next)) {
    throw new Error("本機預設格式無效。");
  }
  writeJsonFile(APP_DEFAULTS_FILE, {
    ...next,
    updatedAt: nowIso()
  });
  return readJsonFile(APP_DEFAULTS_FILE);
}

function normalizeDefaultEnvironment(source = {}) {
  const raw = source && typeof source === "object" ? source : {};
  const values = raw.values && typeof raw.values === "object"
    ? raw.values
    : raw.env && typeof raw.env === "object"
      ? raw.env
      : raw;
  return {
    values: normalizeDefaultEnvironmentValues(values),
    updatedAt: safeText(raw.updatedAt)
  };
}

function loadAppDefaultEnvironmentValues() {
  if (appDefaultEnvironmentValuesCache) {
    return appDefaultEnvironmentValuesCache;
  }
  const parsed = readRawAppDefaults();
  const environment = normalizeDefaultEnvironment(parsed?.environment || parsed?.envDefaults || parsed?.env);
  appDefaultEnvironmentValuesCache = environment.values;
  return appDefaultEnvironmentValuesCache;
}

function getAppDefaultEnvText(key = "") {
  const normalizedKey = safeText(key).trim();
  if (!normalizedKey) {
    return "";
  }
  return safeText(loadAppDefaultEnvironmentValues()[normalizedKey]);
}

function applyDefaultEnvToProcess() {
  const values = loadAppDefaultEnvironmentValues();
  Object.entries(values).forEach(([key, value]) => {
    if (!Object.prototype.hasOwnProperty.call(process.env, key)) {
      process.env[key] = value;
    }
  });
}

function createDefaultEnvironmentPayload(content = "") {
  const parsedEnv = parseEnvContent(content);
  const mergedValues = {
    ...loadAppDefaultEnvironmentValues(),
    ...parsedEnv
  };
  return {
    values: normalizeDefaultEnvironmentValues(mergedValues),
    updatedAt: nowIso()
  };
}

function formatDefaultEnvValue(value = "") {
  const text = safeText(value);
  if (!text) {
    return "";
  }
  if (/^[^\s#"'`\\]+$/u.test(text)) {
    return text;
  }
  return JSON.stringify(text.replace(/\n/g, "\\n"));
}

function buildEnvContentFromDefaultEnvironment(values = {}) {
  const entries = Object.entries(normalizeDefaultEnvironmentValues(values))
    .sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) {
    return "";
  }
  return [
    "# 由本機預設載入的環境設定。",
    "# Discord、QQ Bot 憑證與對話 API Key 不會寫入預設。",
    ...entries.map(([key, value]) => `${key}=${formatDefaultEnvValue(value)}`)
  ].join("\n") + "\n";
}

function buildImportedEnvironmentContent(values = {}, currentContent = "") {
  const importedValues = normalizeDefaultEnvironmentValues(values);
  const preservedSecrets = Object.fromEntries(
    Object.entries(parseEnvContent(currentContent)).filter(([key, value]) =>
      isDefaultEnvSecretKey(key) && safeText(value)
    )
  );
  const entries = Object.entries({
    ...importedValues,
    ...preservedSecrets
  }).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) {
    return "";
  }
  return [
    "# 由匯入的全局設定產生。",
    "# 這台裝置原有的 Discord、QQ Bot 憑證與 API Key 已保留。",
    ...entries.map(([key, value]) => `${key}=${formatDefaultEnvValue(value)}`)
  ].join("\n") + "\n";
}

function readEnvFileContentForEditor() {
  const content = readEnvFileContent();
  if (safeText(content)) {
    return content;
  }
  return buildEnvContentFromDefaultEnvironment(loadAppDefaultEnvironmentValues());
}

function saveEnvFileContent(content = "", source = "web") {
  const previousEnv = parseEnvContent(readEnvFileContent());
  const nextContent = safeText(content);
  const nextEnv = parseEnvContent(nextContent);
  const previousApiSettings = getOperationApiSettings();
  fs.writeFileSync(ENV_FILE, nextContent.endsWith("\n") ? nextContent : `${nextContent}\n`, "utf8");
  syncEnvironmentBackup({ envFile: ENV_FILE, dataDir: DATA_DIR });

  Object.keys(previousEnv).forEach((key) => {
    if (!Object.prototype.hasOwnProperty.call(nextEnv, key)) {
      delete process.env[key];
    }
  });
  Object.entries(nextEnv).forEach(([key, value]) => {
    process.env[key] = value;
  });

  recordOperation("environment.save", {
    source,
    changedApiFields: [...new Set([...Object.keys(previousEnv), ...Object.keys(nextEnv)])]
      .filter((key) => /^(?:CHAT_API|CHAT_MODEL_API|CONVERSATION_API|API_PROXY)_[A-Z0-9_]+$/u.test(key) &&
        previousEnv[key] !== nextEnv[key]).sort(),
    before: previousApiSettings,
    after: getOperationApiSettings()
  });
  return nextContent;
}

function getContextCompressionPrompt() {
  return safeText(contextCompressionPrompt) ||
    "你是長篇角色互動的上下文壓縮器。請輸出可供後續正文模型承接的精簡上下文。";
}

function getCharacterCardCreationAssistantPrompt() {
  return safeText(characterCardCreationAssistantPrompt) ||
    "你是角色卡建立助手，請直接輸出正式正文。";
}

function createDefaultAssistantCard() {
  const now = nowIso();
  return {
    id: CHARACTER_CARD_CREATION_ASSISTANT_MODE,
    name: DEFAULT_ASSISTANT_CARD_NAME,
    description: DEFAULT_ASSISTANT_CARD_DESCRIPTION,
    prompt: getCharacterCardCreationAssistantPrompt(),
    locked: true,
    createdAt: now,
    updatedAt: now
  };
}

function normalizeAssistantCard(input = {}, index = 0) {
  const source = input && typeof input === "object" ? input : {};
  const isDefault = safeText(source.id) === CHARACTER_CARD_CREATION_ASSISTANT_MODE || index === 0;
  const id = safeText(source.id) || (isDefault ? CHARACTER_CARD_CREATION_ASSISTANT_MODE : newId("assistant"));
  const fallback = createDefaultAssistantCard();
  return {
    id,
    name: safeText(source.name || source.title || source.label) || (id === CHARACTER_CARD_CREATION_ASSISTANT_MODE ? DEFAULT_ASSISTANT_CARD_NAME : `新助手 ${index + 1}`),
    description: safeText(source.description || source.intro) || (id === CHARACTER_CARD_CREATION_ASSISTANT_MODE ? DEFAULT_ASSISTANT_CARD_DESCRIPTION : "自訂助手卡。"),
    prompt: safeText(source.prompt || source.systemPrompt || source.system_prompt) || (id === CHARACTER_CARD_CREATION_ASSISTANT_MODE ? fallback.prompt : getCharacterCardCreationAssistantPrompt()),
    openingDialogue: safeText(source.openingDialogue || source.opening_dialogue || source.firstMessage || source.first_message),
    locked: id === CHARACTER_CARD_CREATION_ASSISTANT_MODE || source.locked === true,
    createdAt: safeText(source.createdAt) || nowIso(),
    updatedAt: safeText(source.updatedAt) || nowIso()
  };
}

function normalizeAssistantCards(value = []) {
  const cards = (Array.isArray(value) ? value : [])
    .map((item, index) => normalizeAssistantCard(item, index))
    .filter((card) => card.id);
  const byId = new Map(cards.map((card) => [card.id, card]));
  const defaultCard = normalizeAssistantCard({
    ...createDefaultAssistantCard(),
    ...(byId.get(CHARACTER_CARD_CREATION_ASSISTANT_MODE) || {})
  });
  byId.set(CHARACTER_CARD_CREATION_ASSISTANT_MODE, defaultCard);
  return [
    byId.get(CHARACTER_CARD_CREATION_ASSISTANT_MODE),
    ...Array.from(byId.values()).filter((card) => card.id !== CHARACTER_CARD_CREATION_ASSISTANT_MODE)
  ];
}

function getAssistantCards(currentState = state) {
  return normalizeAssistantCards(currentState?.assistantCards);
}

function getAssistantCardById(currentState = state, assistantId = "") {
  const normalizedId = normalizeAssistantMode(assistantId);
  if (!normalizedId) {
    return null;
  }
  return getAssistantCards(currentState).find((card) => card.id === normalizedId) || null;
}

function getActiveAssistantCard(currentState = state) {
  return getAssistantCardById(currentState, currentState?.activeAssistantMode);
}

function getActiveAssistantName(currentState = state) {
  return safeText(getActiveAssistantCard(currentState)?.name) || DEFAULT_ASSISTANT_CARD_NAME;
}

function saveCharacterCardCreationAssistantPrompt(content = "", options = {}) {
  const nextPrompt = safeText(content) || getCharacterCardCreationAssistantPrompt();
  const hasOpeningDialogue = Object.prototype.hasOwnProperty.call(options, "openingDialogue");
  characterCardCreationAssistantPrompt = nextPrompt;
  updateLocalAppDefaults((defaults) => ({
    ...defaults,
    version: Math.max(3, Number(defaults.version || 0)),
    assistantCards: normalizeAssistantCards(defaults.assistantCards).map((card) =>
      card.id === CHARACTER_CARD_CREATION_ASSISTANT_MODE
        ? {
            ...card,
            prompt: nextPrompt,
            ...(hasOpeningDialogue ? { openingDialogue: safeText(options.openingDialogue) } : {}),
            updatedAt: nowIso()
          }
        : card
    )
  }));
  return characterCardCreationAssistantPrompt;
}

function renderPromptTemplate(template, variables) {
  return Object.entries(variables).reduce((output, [key, value]) => {
    const pattern = new RegExp(`{{\\s*${key}\\s*}}`, "gi");
    return output.replace(pattern, String(value ?? ""));
  }, template);
}

function envNumber(key, fallback) {
  const raw = Number(
    Object.prototype.hasOwnProperty.call(process.env, key)
      ? safeText(process.env[key])
      : getAppDefaultEnvText(key) || ""
  );
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}

function envFirstText(keys = [], fallback = "") {
  let hasExplicitValue = false;
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(process.env, key)) {
      continue;
    }
    hasExplicitValue = true;
    const value = safeText(process.env[key]);
    if (value) {
      return value;
    }
  }
  if (!hasExplicitValue) {
    for (const key of keys) {
      const value = getAppDefaultEnvText(key);
      if (value) {
        return value;
      }
    }
  }
  return fallback;
}

function envFirstNumber(keys = [], fallback) {
  let hasExplicitValue = false;
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(process.env, key)) {
      continue;
    }
    hasExplicitValue = true;
    const raw = Number(process.env[key] || "");
    if (Number.isFinite(raw) && raw > 0) {
      return raw;
    }
  }
  if (!hasExplicitValue) {
    for (const key of keys) {
      const raw = Number(getAppDefaultEnvText(key) || "");
      if (Number.isFinite(raw) && raw > 0) {
        return raw;
      }
    }
  }
  return fallback;
}

function envObjectFirstText(source = {}, keys = [], fallback = "") {
  const envSource = source && typeof source === "object" ? source : {};
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(envSource, key)) {
      continue;
    }
    const value = safeText(envSource[key]);
    if (value) {
      return value;
    }
  }
  return fallback;
}

function envObjectFirstNumber(source = {}, keys = [], fallback) {
  const envSource = source && typeof source === "object" ? source : {};
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(envSource, key)) {
      continue;
    }
    const raw = Number(envSource[key] || "");
    if (Number.isFinite(raw) && raw > 0) {
      return raw;
    }
  }
  return fallback;
}

function decodeDiscordClientIdFromToken(token = "") {
  const firstSegment = safeText(token).split(".")[0] || "";
  if (!firstSegment) {
    return "";
  }

  try {
    const decoded = Buffer.from(firstSegment, "base64url").toString("utf8");
    return /^\d{15,25}$/.test(decoded) ? decoded : "";
  } catch {
    return "";
  }
}

function getDiscordClientId() {
  return safeText(process.env.DISCORD_CLIENT_ID) ||
    safeText(activeDiscordClient?.application?.id) ||
    safeText(activeDiscordClient?.user?.id) ||
    decodeDiscordClientIdFromToken(process.env.DISCORD_BOT_TOKEN);
}

function getDiscordPublicKey() {
  return DISCORD_PUBLIC_KEY || safeText(activeDiscordClient?.application?.verifyKey);
}

function getDiscordAuthorizeUrl() {
  return buildDiscordInstallUrl(getDiscordClientId());
}

function hasUnresolvedTemplatePlaceholder(line, preservedKeys = ["user", "chur"]) {
  const matches = String(line).match(/{{\s*([^}]+?)\s*}}/g);
  if (!matches) {
    return false;
  }

  return matches.some((token) => {
    const key = token.replace(/[{}]/g, "").trim().toLowerCase();
    return !preservedKeys.includes(key);
  });
}

function finalizePromptTemplate(template, variables) {
  return renderPromptTemplate(template, variables)
    .split("\n")
    .filter((line) => !hasUnresolvedTemplatePlaceholder(line))
    .join("\n")
    .trim();
}

function readStoredAssistantPrompt(defaults = readRawAppDefaults()) {
  const cards = Array.isArray(defaults?.assistantCards) ? defaults.assistantCards : [];
  return safeText(cards.find((card) => safeText(card?.id) === CHARACTER_CARD_CREATION_ASSISTANT_MODE)?.prompt);
}

function readStoredContextCompressionPrompt(defaults = readRawAppDefaults()) {
  const configs = defaults?.modularPromptConfigs &&
    typeof defaults.modularPromptConfigs === "object" &&
    !Array.isArray(defaults.modularPromptConfigs)
    ? defaults.modularPromptConfigs
    : {};
  const preferredConfig = configs.multi || configs.single || Object.values(configs)[0];
  return safeText(
    defaults?.contextCompressionPrompt ||
    preferredConfig?.contextCompression?.mainRules ||
    preferredConfig?.contextCompressionPrompt
  );
}

let characterCardCreationAssistantPrompt =
  readStoredAssistantPrompt() ||
  "你是角色卡建立助手，請直接輸出正式正文。";

const COMPRESSION_USER_NOTICE_TEXT = "【─=≡Σ((( つ•ω•)つ模型內容已更新】";
let contextCompressionPrompt =
  readStoredContextCompressionPrompt() ||
  "你是長篇角色互動的上下文壓縮器。請輸出可供後續正文模型承接的精簡上下文。";
const GENERATION_STOPPED_MESSAGE = "已停止正在生成的對話。";
let activeGenerationRequest = null;

const DISCORD_SLASH_COMMANDS = [
  {
    name: "ai_start",
    description: "開始目前或指定編號的角色卡對話",
    options: [
      {
        name: "num",
        description: "0 使用目前角色卡；其他數字使用角色卡瀏覽器中的編號",
        type: ApplicationCommandOptionType.Integer,
        required: false,
        minValue: 0
      },
      {
        name: "opening",
        description: "開場編號；未填時使用角色卡設定的預設開場",
        type: ApplicationCommandOptionType.Integer,
        required: false,
        minValue: 1
      }
    ]
  },
  {
    name: "ai_status",
    description: "查看目前狀態或瀏覽角色卡",
    options: [
      {
        name: "num",
        description: "1 查看狀態；2 瀏覽角色卡",
        type: ApplicationCommandOptionType.Integer,
        required: true,
        minValue: 1,
        maxValue: 2
      }
    ]
  },
  {
    name: "stop",
    description: "停止目前生成"
  },
  {
    name: "close",
    description: "關閉並刪除目前頻道的故事；對話存檔不受影響"
  },
  {
    name: "player_set",
    description: "把自己設定為指定玩家座位",
    options: [
      {
        name: "number",
        description: "玩家編號，例如 1 或 2",
        type: ApplicationCommandOptionType.Integer,
        required: true
      }
    ]
  },
  {
    name: "reload",
    description: "直接改寫倒數第幾次使用者輸入並重新生成",
    options: [
      {
        name: "num",
        description: "1 是最近一次、2 是倒數第二次使用者輸入",
        type: ApplicationCommandOptionType.Integer,
        required: true
      },
      {
        name: "comment",
        description: "用來取代該次使用者輸入的新內容",
        type: ApplicationCommandOptionType.String,
        required: true
      }
    ]
  },
  {
    name: "quick_send",
    description: "快速發送常用劇情指令",
    options: [
      {
        name: "template",
        description: "選擇要發送的快捷指令",
        type: ApplicationCommandOptionType.String,
        required: true,
        choices: QUICK_SEND_TEMPLATES.map((template) => ({
          name: template.label.replaceAll("｛", "{").replaceAll("｝", "}"),
          value: template.id
        }))
      },
      {
        name: "inside",
        description: "填入括號內，例如 xxxx",
        type: ApplicationCommandOptionType.String,
        required: false
      },
      {
        name: "message",
        description: "另起一行追加內容，例如 zzzzz",
        type: ApplicationCommandOptionType.String,
        required: false
      }
    ]
  },
  {
    name: "archive",
    description: "保存或瀏覽對話存檔",
    options: [
      {
        name: "action",
        description: "0 保存目前對話；1 瀏覽存檔",
        type: ApplicationCommandOptionType.Integer,
        required: true,
        choices: [
          { name: "0", value: 0 },
          { name: "1", value: 1 }
        ]
      },
      {
        name: "name",
        description: "保存名稱；未填時使用目前日期時間",
        type: ApplicationCommandOptionType.String,
        required: false
      }
    ]
  },
  {
    name: "archive_return",
    description: "載入並回放指定的對話存檔",
    options: [
      {
        name: "mode",
        description: "0 從頭回放；1 從最後對話繼續",
        type: ApplicationCommandOptionType.Integer,
        required: true,
        choices: [
          { name: "0", value: 0 },
          { name: "1", value: 1 }
        ]
      },
      {
        name: "num",
        description: "存檔編號；1 是最新存檔",
        type: ApplicationCommandOptionType.Integer,
        required: true,
        minValue: 1
      }
    ]
  }
];
const DISCORD_GLOBAL_SLASH_COMMANDS = DISCORD_SLASH_COMMANDS.map((command) => ({
  ...command,
  integrationTypes: [
    ApplicationIntegrationType.GuildInstall,
    ApplicationIntegrationType.UserInstall
  ],
  contexts: [
    InteractionContextType.Guild,
    InteractionContextType.BotDM
  ]
}));

function localizeDiscordSlashCommands(commands, language = UI_LANGUAGE_TRADITIONAL) {
  return commands.map((command) => ({
    ...command,
    description: localizeSystemText(command.description, language),
    options: Array.isArray(command.options)
      ? command.options.map((option) => ({
        ...option,
        description: localizeSystemText(option.description, language),
        choices: Array.isArray(option.choices)
          ? option.choices.map((choice) => ({
            ...choice,
            name: localizeSystemText(choice.name, language)
          }))
          : option.choices
      }))
      : command.options
  }));
}

function nowIso() {
  return new Date().toISOString();
}

function newId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function createDefaultTurnState() {
  return {
    totalUserTurns: 0,
    updatedAt: nowIso()
  };
}

function createDefaultContextCompressionState() {
  return {
    enabled: true,
    summary: "",
    compressedThroughTurnNumber: 0,
    profiles: {},
    updatedAt: ""
  };
}

function createDefaultDiscordPlayerState(channelId = "") {
  return {
    channelId: safeText(channelId),
    assignments: {},
    updatedAt: ""
  };
}

function getCurrentCalendarYear() {
  const year = new Date().getFullYear();
  return Number.isFinite(year) && year > 0 ? year : 2026;
}

function isLeapYear(year = getCurrentCalendarYear()) {
  const normalizedYear = Math.floor(Number(year));
  return normalizedYear % 4 === 0 && (normalizedYear % 100 !== 0 || normalizedYear % 400 === 0);
}

function normalizeTimeTrackingYear(value, fallback = getCurrentCalendarYear()) {
  const normalized = Math.floor(Number(value));
  const fallbackYear = Math.floor(Number(fallback));
  if (Number.isFinite(normalized) && normalized >= 1 && normalized <= 9999) {
    return normalized;
  }
  return Number.isFinite(fallbackYear) && fallbackYear >= 1 && fallbackYear <= 9999
    ? fallbackYear
    : getCurrentCalendarYear();
}

function getMonthDayCount(month, year = getCurrentCalendarYear()) {
  const normalizedMonth = Math.floor(Number(month));
  if (![1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].includes(normalizedMonth)) {
    return 31;
  }
  if (normalizedMonth === 2 && isLeapYear(year)) {
    return 29;
  }
  return [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][normalizedMonth - 1];
}

function isValidMonthDate(month, date, year = getCurrentCalendarYear()) {
  const normalizedMonth = Math.floor(Number(month));
  const normalizedDate = Math.floor(Number(date));
  const normalizedYear = normalizeTimeTrackingYear(year);
  return normalizedMonth >= 1 &&
    normalizedMonth <= 12 &&
    normalizedDate >= 1 &&
    normalizedDate <= getMonthDayCount(normalizedMonth, normalizedYear);
}

function createRandomValidMonthDate(year = getCurrentCalendarYear()) {
  const normalizedYear = normalizeTimeTrackingYear(year);
  const month = Math.floor(Math.random() * 12) + 1;
  const date = Math.floor(Math.random() * getMonthDayCount(month, normalizedYear)) + 1;
  return { month, date };
}

function createDefaultTimeTrackingState() {
  const currentYear = getCurrentCalendarYear();
  const { month, date } = createRandomValidMonthDate(currentYear);
  return {
    enabled: true,
    currentDayNumber: 1,
    currentPeriod: TIME_PERIOD_MORNING,
    currentYear,
    currentMonth: month,
    currentDate: date,
    startPoint: null,
    autoPeriod: {
      enabled: false,
      roundsPerPeriod: DEFAULT_AUTO_TIME_PERIOD_ROUNDS,
      turnsSinceChange: 0
    },
    config: cloneData(DEFAULT_TIME_TRACKING_CONFIG, DEFAULT_TIME_TRACKING_CONFIG),
    updatedAt: nowIso()
  };
}

function loadAppDefaults() {
  const parsed = readRawAppDefaults();
  if (!parsed || typeof parsed !== "object") {
    return null;
  }
  return {
    userProfile: normalizeUserProfile(parsed.userProfile),
    wordReplacements: normalizeWordReplacements(parsed.wordReplacements),
    jailbreakContent: normalizeJailbreakContent(parsed.jailbreakContent),
    assistantContinuation: normalizeAssistantContinuation(parsed.assistantContinuation),
    roleCards: Array.isArray(parsed.roleCards) ? parsed.roleCards.map((card) => normalizeRoleCard(card)) : [],
    assistantCards: normalizeAssistantCards(parsed.assistantCards),
    globalLorebook: normalizeGlobalLorebook(parsed.globalLorebook),
    roleCardRuntimeState: normalizeRoleCardRuntimeStateMap(parsed.roleCardRuntimeState),
    activeRoleCardId: safeText(parsed.activeRoleCardId) || null,
    activeAssistantMode: normalizeAssistantMode(parsed.activeAssistantMode),
    conversationSettings: normalizeConversationSettings(parsed.conversationSettings),
    contextCompression: normalizeContextCompressionState(parsed.contextCompression),
    timeTracking: normalizeTimeTrackingState(parsed.timeTracking),
    modularPromptConfigs: normalizeModularPromptConfigs(parsed.modularPromptConfigs),
    environment: normalizeDefaultEnvironment(parsed.environment || parsed.envDefaults || parsed.env),
    updatedAt: safeText(parsed.updatedAt)
  };
}

function createDefaultState() {
  const appDefaults = loadAppDefaults();
  const defaultRoleCards = appDefaults?.roleCards || [];
  const defaultAssistantCards = normalizeAssistantCards(appDefaults?.assistantCards);
  const validDefaultRoleCardIds = new Set(defaultRoleCards.map((card) => card.id));
  const defaultActiveRoleCardId = defaultRoleCards.some((card) => card.id === appDefaults?.activeRoleCardId)
    ? appDefaults.activeRoleCardId
    : null;
  const defaultActiveAssistantMode = appDefaults?.activeAssistantMode || null;
  const defaultRoleCardRuntimeState = Object.fromEntries(
    Object.entries(appDefaults?.roleCardRuntimeState || {}).filter(([cardId]) => validDefaultRoleCardIds.has(cardId))
  );
  return {
    uiLanguage: normalizeUiLanguage(appDefaults?.uiLanguage),
    wordReplacements: normalizeWordReplacements(appDefaults?.wordReplacements),
    jailbreakContent: normalizeJailbreakContent(appDefaults?.jailbreakContent),
    assistantContinuation: normalizeAssistantContinuation(appDefaults?.assistantContinuation),
    userProfile: appDefaults?.userProfile || {
      identityText: "",
      displayName: ""
    },
    roleCards: defaultRoleCards,
    assistantCards: defaultAssistantCards,
    globalLorebook: normalizeGlobalLorebook(appDefaults?.globalLorebook),
    roleCardRuntimeState: defaultRoleCardRuntimeState,
    activeRoleCardId: defaultActiveAssistantMode ? null : defaultActiveRoleCardId,
    activeAssistantMode: defaultActiveAssistantMode,
    conversationSettings: appDefaults?.conversationSettings || {
      chatOutputModel: DEFAULT_CHAT_API_MODEL,
      dialogueContextRounds: DEFAULT_DIALOGUE_CONTEXT_ROUNDS
    },
    contextCompression: appDefaults?.contextCompression || createDefaultContextCompressionState(),
    aiSessionStarted: false,
    pendingOpeningBroadcast: false,
    lastDiscordChannelId: "",
    discordPlayers: createDefaultDiscordPlayerState(),
    turnState: createDefaultTurnState(),
    timeTracking: appDefaults?.timeTracking || createDefaultTimeTrackingState(),
    modularPromptConfigs: cloneData(appDefaults?.modularPromptConfigs, normalizeModularPromptConfigs()),
    conversation: [],
    aiLogs: [],
    savedSessions: [],
    activeSavedSessionId: null,
    selectedConversationContextId: LOCAL_CONVERSATION_CONTEXT_ID,
    conversationContextIndex: {},
    conversationContextStorageVersion: 0,
    sharedAiLogStorageVersion: 0,
    selectedOpeningDialogueId: "",
    updatedAt: nowIso()
  };
}

function normalizeChatApiModelOption(value, fallback = DEFAULT_CHAT_API_MODEL) {
  return safeText(value) || fallback;
}

function normalizeConversationSettings(input) {
  const source = input && typeof input === "object" ? input : {};
  const dialogueContextRounds = Number(source.dialogueContextRounds);
  return {
    chatOutputModel: normalizeChatApiModelOption(source.chatOutputModel, DEFAULT_CHAT_API_MODEL),
    dialogueContextRounds:
      Number.isFinite(dialogueContextRounds) && dialogueContextRounds > 0
        ? Math.floor(dialogueContextRounds)
        : DEFAULT_DIALOGUE_CONTEXT_ROUNDS
  };
}

function normalizeTimeTrackingWordList(value, fallback = []) {
  const source = Array.isArray(value)
    ? value
    : safeText(value).split(/[\n,，、;；|/／]+/u);
  const fallbackList = Array.isArray(fallback) ? fallback : [];
  const seen = new Set();
  const words = source
    .map((item) => safeText(item))
    .filter(Boolean)
    .filter((item) => {
      const key = normalizeChineseTextForMatch(item);
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
  return words.length > 0 ? words : [...fallbackList];
}

function normalizeTimePeriod(value = TIME_PERIOD_MORNING) {
  const normalized = safeText(value).toLowerCase();
  if (normalized === TIME_PERIOD_MORNING || normalized === "早" || normalized === "早上" || normalized === "morning") {
    return TIME_PERIOD_MORNING;
  }
  if (normalized === TIME_PERIOD_NOON || normalized === "午" || normalized === "中午" || normalized === "noon" || normalized === "afternoon") {
    return TIME_PERIOD_NOON;
  }
  if (normalized === TIME_PERIOD_EVENING || normalized === "晚" || normalized === "晚上" || normalized === "night" || normalized === "evening") {
    return TIME_PERIOD_EVENING;
  }
  return TIME_PERIOD_MORNING;
}

function normalizeTimeTrackingConfig(input = {}) {
  const source = input && typeof input === "object" ? input : {};
  return {
    periodAdvanceWords: normalizeTimeTrackingWordList(
      source.periodAdvanceWords || source.timePeriodAdvanceWords || source.nextPeriodWords,
      DEFAULT_TIME_TRACKING_CONFIG.periodAdvanceWords
    ),
    nextDayWords: normalizeTimeTrackingWordList(
      source.nextDayWords || source.dayWords || source.dayProgressWords,
      DEFAULT_TIME_TRACKING_CONFIG.nextDayWords
    ),
    connectorWords: normalizeTimeTrackingWordList(
      source.connectorWords || source.timeConnectorWords || source.matchWords,
      DEFAULT_TIME_TRACKING_CONFIG.connectorWords
    ),
    noChangeWords: normalizeTimeTrackingWordList(
      source.noChangeWords || source.blockWords || source.ignoreWords || source.preventWords,
      DEFAULT_TIME_TRACKING_CONFIG.noChangeWords
    ),
    morningWords: normalizeTimeTrackingWordList(
      source.morningWords || source.earlyWords,
      DEFAULT_TIME_TRACKING_CONFIG.morningWords
    ),
    noonWords: normalizeTimeTrackingWordList(
      source.noonWords || source.afternoonWords,
      DEFAULT_TIME_TRACKING_CONFIG.noonWords
    ),
    eveningWords: normalizeTimeTrackingWordList(
      source.eveningWords || source.nightWords,
      DEFAULT_TIME_TRACKING_CONFIG.eveningWords
    )
  };
}

function normalizeTimeTrackingAutoPeriodConfig(input = {}) {
  const source = input && typeof input === "object" ? input : {};
  const rawRounds = Number(
    source.roundsPerPeriod ??
    source.turnsPerPeriod ??
    source.intervalRounds ??
    source.rounds ??
    source.turns
  );
  const rawTurnsSinceChange = Number(source.turnsSinceChange ?? source.roundsSinceChange ?? source.counter);
  return {
    enabled: source.enabled === true,
    roundsPerPeriod: Number.isFinite(rawRounds) && rawRounds > 0
      ? Math.floor(rawRounds)
      : DEFAULT_AUTO_TIME_PERIOD_ROUNDS,
    turnsSinceChange: Number.isFinite(rawTurnsSinceChange) && rawTurnsSinceChange >= 0
      ? Math.floor(rawTurnsSinceChange)
      : 0
  };
}

function normalizeTimeTrackingStartPoint(input = {}) {
  const source = input && typeof input === "object" ? input : null;
  if (!source) {
    return null;
  }
  const currentDayNumber = Math.floor(Number(source.currentDayNumber ?? source.dayNumber));
  const currentYear = Math.floor(Number(source.currentYear ?? source.year));
  const currentMonth = Math.floor(Number(source.currentMonth ?? source.month));
  const currentDate = Math.floor(Number(source.currentDate ?? source.date));
  if (!Number.isFinite(currentDayNumber) || currentDayNumber < 1 ||
      !Number.isFinite(currentYear) || currentYear < 1 || currentYear > 9999 ||
      !isValidMonthDate(currentMonth, currentDate, currentYear)) {
    return null;
  }
  return {
    currentDayNumber,
    currentPeriod: normalizeTimePeriod(source.currentPeriod || source.period),
    currentYear,
    currentMonth,
    currentDate
  };
}

function normalizePendingTimeTrackingTransition(input = {}, fallback = {}) {
  const source = input && typeof input === "object" ? input : {};
  const transitionSource = safeText(source.source);
  if (!["auto", "assistant_text"].includes(transitionSource)) {
    return null;
  }
  const fallbackYear = normalizeTimeTrackingYear(fallback.currentYear);
  const currentYear = normalizeTimeTrackingYear(source.currentYear, fallbackYear);
  const currentMonth = Math.floor(Number(source.currentMonth));
  const currentDate = Math.floor(Number(source.currentDate));
  if (!isValidMonthDate(currentMonth, currentDate, currentYear)) {
    return null;
  }
  const currentDayNumber = Math.floor(Number(source.currentDayNumber));
  if (!Number.isFinite(currentDayNumber) || currentDayNumber < 1) {
    return null;
  }
  return {
    source: transitionSource,
    currentDayNumber,
    currentPeriod: normalizeTimePeriod(source.currentPeriod),
    currentYear,
    currentMonth,
    currentDate,
    createdAt: safeText(source.createdAt) || nowIso()
  };
}

function normalizeTimeTrackingState(input = {}) {
  const defaults = createDefaultTimeTrackingState();
  const source = input && typeof input === "object" ? input : {};
  const currentDayNumber = Math.floor(Number(source.currentDayNumber ?? source.dayNumber ?? source.day));
  const currentYear = normalizeTimeTrackingYear(source.currentYear ?? source.year, defaults.currentYear);
  const month = Math.floor(Number(source.currentMonth ?? source.month));
  const date = Math.floor(Number(source.currentDate ?? source.date ?? source.dayOfMonth));
  const fallbackMonth = isValidMonthDate(source.startMonth, source.startDate, currentYear)
    ? Math.floor(Number(source.startMonth))
    : defaults.currentMonth;
  const fallbackDate = isValidMonthDate(source.startMonth, source.startDate, currentYear)
    ? Math.floor(Number(source.startDate))
    : defaults.currentDate;
  const resolvedMonth = isValidMonthDate(month, date, currentYear) ? month : fallbackMonth;
  const resolvedDate = isValidMonthDate(month, date, currentYear) ? date : fallbackDate;
  const normalized = {
    enabled: source.enabled !== false,
    currentDayNumber: Number.isFinite(currentDayNumber) && currentDayNumber > 0 ? currentDayNumber : 1,
    currentPeriod: normalizeTimePeriod(source.currentPeriod || source.period || source.timeOfDay),
    currentYear,
    currentMonth: resolvedMonth,
    currentDate: resolvedDate,
    startPoint: normalizeTimeTrackingStartPoint(source.startPoint || source.globalStartPoint),
    autoPeriod: normalizeTimeTrackingAutoPeriodConfig(source.autoPeriod || source.autoTime || source.autoSwitch),
    config: normalizeTimeTrackingConfig(source.config || source.rules || source),
    updatedAt: safeText(source.updatedAt) || defaults.updatedAt
  };
  return {
    ...normalized,
    pendingTransition: normalizePendingTimeTrackingTransition(
      source.pendingTransition || source.pendingTimeTransition,
      normalized
    )
  };
}

function normalizeContextCompressionState(input) {
  const source = input && typeof input === "object" ? input : {};
  const compressedThroughTurnNumber = Number(source.compressedThroughTurnNumber);
  const rawProfiles = source.profiles && typeof source.profiles === "object"
    ? source.profiles
    : source.profileStates && typeof source.profileStates === "object"
      ? source.profileStates
      : {};
  const profiles = Object.fromEntries(
    Object.entries(rawProfiles)
      .map(([id, value]) => [normalizeCompressionProfileId(id), normalizeCompressionProfileState(value)])
      .filter(([id]) => id && id !== STANDARD_COMPRESSION_PROFILE_ID)
  );
  return {
    enabled: true,
    summary: safeText(source.summary),
    compressedThroughTurnNumber:
      Number.isFinite(compressedThroughTurnNumber) && compressedThroughTurnNumber > 0
        ? Math.floor(compressedThroughTurnNumber)
        : 0,
    profiles,
    updatedAt: safeText(source.updatedAt)
  };
}

function normalizeDiscordPlayerSlot(value = "") {
  const normalized = safeText(value).toLowerCase().replace(/\s+/g, "");
  const numberMatch = normalized.match(/^(?:user|玩家)?(\d+)$/u);
  if (numberMatch) {
    const number = Math.max(1, Math.floor(Number(numberMatch[1])));
    return `user${number}`;
  }
  if (normalized === "x" || normalized === "userx" || normalized === "other" || normalized === "others") {
    return MODEL_APPEND_PLAYER_OTHER;
  }
  return "";
}

function normalizeDiscordPlayerState(input = {}) {
  const source = input && typeof input === "object" ? input : {};
  const rawAssignments = source.assignments && typeof source.assignments === "object"
    ? source.assignments
    : source.players && typeof source.players === "object"
      ? source.players
      : {};
  const assignments = Object.fromEntries(
    Object.entries(rawAssignments)
      .map(([userId, slot]) => [safeText(userId), normalizeDiscordPlayerSlot(slot)])
      .filter(([userId, slot]) => userId && slot)
  );
  return {
    channelId: safeText(source.channelId || source.activeChannelId),
    assignments,
    updatedAt: safeText(source.updatedAt)
  };
}

function isContextCompressionEnabled(currentState = state) {
  return true;
}

function normalizeNonNegativeInteger(value, fallback = 0) {
  const normalized = Number(value);
  return Number.isFinite(normalized) && normalized >= 0 ? Math.floor(normalized) : fallback;
}

function getMessageTurnNumber(message) {
  const direct = normalizeNonNegativeInteger(message?.turnNumber, 0);
  if (direct > 0) {
    return direct;
  }
  const nested = normalizeNonNegativeInteger(message?.extra?.turnNumber, 0);
  return nested > 0 ? nested : null;
}

function inferTurnCountFromConversation(conversation) {
  const normalized = Array.isArray(conversation) ? conversation : [];
  const explicitMax = normalized.reduce((max, message) => {
    const turnNumber = getMessageTurnNumber(message);
    return turnNumber ? Math.max(max, turnNumber) : max;
  }, 0);
  if (explicitMax > 0) {
    return explicitMax;
  }
  return normalized.filter((message) => message?.role === "user" && !isModelInvisibleMessage(message)).length;
}

function normalizeTurnState(input, currentState = {}) {
  const source = input && typeof input === "object" ? input : {};
  const explicitTotal = normalizeNonNegativeInteger(source.totalUserTurns, 0);
  const conversationTotal = inferTurnCountFromConversation(currentState?.conversation);
  return {
    totalUserTurns: Math.max(explicitTotal, conversationTotal),
    updatedAt: safeText(source.updatedAt) || nowIso()
  };
}

function syncTurnStateFromConversation(currentState) {
  if (!currentState || typeof currentState !== "object") {
    return createDefaultTurnState();
  }
  const conversationTotal = inferTurnCountFromConversation(currentState.conversation);
  currentState.turnState = {
    totalUserTurns: conversationTotal,
    updatedAt: nowIso()
  };
  return currentState.turnState;
}

function resetTimeTrackingProgress(currentState) {
  if (!currentState || typeof currentState !== "object") {
    return;
  }
  const previous = normalizeTimeTrackingState(currentState.timeTracking);
  currentState.timeTracking = normalizeTimeTrackingState(buildResetTimeTrackingProgress(
    createDefaultTimeTrackingState(),
    previous,
    nowIso()
  ));
}

function resetConversationProgress(currentState, options = {}) {
  if (!currentState || typeof currentState !== "object") {
    return;
  }
  currentState.conversation = [];
  currentState.turnState = createDefaultTurnState();
  if (options.resetTimeTracking !== false) {
    resetTimeTrackingProgress(currentState);
  }
}

function resetDiscordPlayerAssignments(currentState, channelId = "") {
  if (!currentState || typeof currentState !== "object") {
    return;
  }
  currentState.discordPlayers = {
    ...createDefaultDiscordPlayerState(channelId),
    updatedAt: nowIso()
  };
}

function nonNegativeUsageNumber(value) {
  if (!["number", "string"].includes(typeof value) || String(value).trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function normalizeAiUsageCost(input) {
  const source = input && typeof input === "object" ? input : {};
  const amount = nonNegativeUsageNumber(source.amount ?? source.amountCny ?? source.amountUsd ?? source.costCny ?? source.costUsd);
  if (amount === null) {
    return null;
  }
  const inputCacheHitCost = nonNegativeUsageNumber(source.inputCacheHitCost ?? source.inputCacheHitCostCny ?? source.inputCacheHitCostUsd);
  const inputCacheMissCost = nonNegativeUsageNumber(source.inputCacheMissCost ?? source.inputCacheMissCostCny ?? source.inputCacheMissCostUsd);
  const outputCost = nonNegativeUsageNumber(source.outputCost ?? source.outputCostCny ?? source.outputCostUsd);
  const inputCacheHitTokens = nonNegativeUsageNumber(source.inputCacheHitTokens);
  const inputCacheMissTokens = nonNegativeUsageNumber(source.inputCacheMissTokens);
  const outputTokens = nonNegativeUsageNumber(source.outputTokens);
  const inputCacheHitPerMillion = nonNegativeUsageNumber(source.inputCacheHitPerMillion);
  const inputCacheMissPerMillion = nonNegativeUsageNumber(source.inputCacheMissPerMillion);
  const outputPerMillion = nonNegativeUsageNumber(source.outputPerMillion);
  const inferredCurrency = source.amountUsd !== undefined || source.costUsd !== undefined ? "USD" : "CNY";
  const currency = safeText(source.currency || inferredCurrency).toUpperCase();
  return {
    amount,
    currency,
    type: source.type === "actual" ? "actual" : "estimated",
    source: safeText(source.source) || "legacy",
    sourceUrl: safeText(source.sourceUrl),
    updatedAt: safeText(source.updatedAt),
    note: safeText(source.note) || (!source.type ? "舊紀錄未保存計價來源，保留原金額，不能視為實際扣款。" : ""),
    provider: safeText(source.provider),
    endpoint: safeText(source.endpoint),
    pricingModel: safeText(source.pricingModel),
    pricingUnit: safeText(source.pricingUnit) || (source.type === "actual" ? "per_request" : "per_million_tokens"),
    inputCacheHitCost: Number.isFinite(inputCacheHitCost) ? inputCacheHitCost : null,
    inputCacheMissCost: Number.isFinite(inputCacheMissCost) ? inputCacheMissCost : null,
    outputCost: Number.isFinite(outputCost) ? outputCost : null,
    inputCacheHitTokens: Number.isFinite(inputCacheHitTokens) ? inputCacheHitTokens : null,
    inputCacheMissTokens: Number.isFinite(inputCacheMissTokens) ? inputCacheMissTokens : null,
    outputTokens: Number.isFinite(outputTokens) ? outputTokens : null,
    inputCacheHitPerMillion: Number.isFinite(inputCacheHitPerMillion) ? inputCacheHitPerMillion : null,
    inputCacheMissPerMillion: Number.isFinite(inputCacheMissPerMillion) ? inputCacheMissPerMillion : null,
    outputPerMillion: Number.isFinite(outputPerMillion) ? outputPerMillion : null,
    promptCacheMissFallback: Boolean(source.promptCacheMissFallback)
  };
}

function normalizeAiUsage(input, apiProvider = "", apiEndpoint = "") {
  const source = input && typeof input === "object" ? input : {};
  const accountingProvider = apiProvider || source.accountingProvider || "";
  const promptTokens = nonNegativeUsageNumber(source.promptTokens ?? source.prompt_tokens ?? source.input_tokens);
  const completionTokens = nonNegativeUsageNumber(source.completionTokens ?? source.completion_tokens ?? source.output_tokens);
  const reasoningTokens = nonNegativeUsageNumber(source.reasoningTokens ?? source.completion_tokens_details?.reasoning_tokens ?? source.output_tokens_details?.reasoning_tokens);
  const inferredTotalTokens = Number.isFinite(promptTokens) && Number.isFinite(completionTokens)
    ? promptTokens + completionTokens
    : null;
  const totalTokens = nonNegativeUsageNumber(source.totalTokens ?? source.total_tokens ?? inferredTotalTokens);
  const promptCacheHitTokens = nonNegativeUsageNumber(
    source.promptCacheHitTokens ??
    source.prompt_cache_hit_tokens ??
    source.prompt_tokens_details?.cached_tokens ??
    source.cache_read_input_tokens ??
    source.cache_read_tokens
  );
  const promptCacheMissTokens = nonNegativeUsageNumber(source.promptCacheMissTokens ?? source.prompt_cache_miss_tokens);
  const geminiCacheFieldPresent = source.geminiCacheFieldPresent ?? source.gemini_cache_field_present;
  const geminiCacheFieldStatus = typeof geminiCacheFieldPresent === "boolean"
    ? (geminiCacheFieldPresent ? "present" : "missing")
    : ["present", "missing", "no_usage"].includes(source.geminiCacheFieldStatus)
      ? source.geminiCacheFieldStatus
      : apiProvider === "gemini" ? "no_usage" : "";
  const accountingEndpoint = apiEndpoint || source.accountingEndpoint || "";
  let cost = normalizeAiUsageCost(source.cost || source);
  const explicitUsd = nonNegativeUsageNumber(source.cost_usd ?? source.costUsd);
  const explicitCny = nonNegativeUsageNumber(source.cost_cny ?? source.costCny);
  const reportedCost = apiProvider && explicitUsd !== null ? { amount: explicitUsd, currency: "USD" }
    : apiProvider && explicitCny !== null ? { amount: explicitCny, currency: "CNY" }
    : accountingProvider === "openrouter" && nonNegativeUsageNumber(source.cost) !== null
    ? { amount: Number(source.cost), currency: "USD" }
    : apiProvider && source.cost && !source.cost.type && typeof source.cost === "object" && /^[A-Za-z]{3}$/u.test(safeText(source.cost.currency))
      ? source.cost
      : apiProvider && /^[A-Za-z]{3}$/u.test(safeText(source.currency)) && nonNegativeUsageNumber(source.cost) !== null
        ? { amount: Number(source.cost), currency: source.currency } : null;
  if (reportedCost) {
    cost = normalizeAiUsageCost({
      ...reportedCost, type: "actual", source: "api_response", note: "",
      provider: accountingProvider, endpoint: accountingEndpoint,
      updatedAt: new Date().toISOString()
    });
  } else if (apiProvider && !source.cost?.type) {
    cost = null;
  } else if (accountingProvider === "openrouter" && cost?.source === "legacy" && !cost.pricingModel) {
    cost = { ...cost, type: "actual", source: "api_response", pricingUnit: "per_request", provider: "openrouter", note: "" };
  }

  return {
    promptTokens: Number.isFinite(promptTokens) ? promptTokens : null,
    completionTokens: Number.isFinite(completionTokens) ? completionTokens : null,
    reasoningTokens: Number.isFinite(reasoningTokens) ? reasoningTokens : null,
    totalTokens: Number.isFinite(totalTokens) ? totalTokens : null,
    promptCacheHitTokens: Number.isFinite(promptCacheHitTokens) ? promptCacheHitTokens : null,
    promptCacheMissTokens: Number.isFinite(promptCacheMissTokens) ? promptCacheMissTokens : null,
    ...(geminiCacheFieldStatus ? { geminiCacheFieldStatus } : {}),
    cost,
    costUnavailableReason: safeText(source.costUnavailableReason),
    billingStatus: safeText(source.billingStatus),
    ...(accountingProvider ? { accountingProvider, accountingEndpoint } : {})
  };
}

function cacheOpenRouterEndpointPricing(config, catalog) {
  if (config.provider !== "openrouter") return;
  const model = safeText(config.model);
  openRouterEndpointPricing.delete(model);
  openRouterEndpointPricing.set(model, { updatedAt: new Date().toISOString(), endpoints: catalog.endpoints });
  while (openRouterEndpointPricing.size > 50) openRouterEndpointPricing.delete(openRouterEndpointPricing.keys().next().value);
}

function refreshRequestPricing(provider, model, route, envSource = process.env) {
  if (provider === "zhipu" || provider === "deepseek") {
    void refreshOfficialApiPricing(provider, (url, options) => fetchModelApi(url, options, envSource));
  } else if (provider === "openrouter" && route && model.includes("/")) {
    const cached = openRouterEndpointPricing.get(model);
    const now = Date.now();
    if ((cached && now - Date.parse(cached.updatedAt) <= 3600000) ||
        now < (openRouterPricingAttempts.get(model) || 0)) return;
    openRouterPricingAttempts.delete(model);
    openRouterPricingAttempts.set(model, now + 300000);
    if (openRouterPricingAttempts.size > 50) openRouterPricingAttempts.delete(openRouterPricingAttempts.keys().next().value);
    const config = { model, provider };
    void listOpenRouterModelEndpoints(config, (url, options) => fetchModelApi(url, options, envSource))
      .then((catalog) => cacheOpenRouterEndpointPricing(config, catalog)).catch(() => {});
  }
}

function normalizeAccountingEndpoint(endpoint = "") {
  try {
    const url = new URL(safeText(endpoint));
    if (!["http:", "https:"].includes(url.protocol)) return "";
    return `${url.origin}${url.pathname.replace(/\/+$/u, "")}`;
  } catch {
    return "";
  }
}

function getAiUsagePricingForModel(model = "", promptTokens = null, provider = "", endpoint = "", pricedAt = new Date().toISOString(), historical = false, completionTokens = null) {
  if (provider === "openrouter") {
    if (historical) return null;
    const catalog = openRouterEndpointPricing.get(model);
    if (!endpoint || !catalog || Date.now() - Date.parse(catalog.updatedAt) > 3600000) return null;
    const match = catalog.endpoints.find((item) => item.tag === endpoint);
    if (!match) return null;
    const rates = match.pricing;
    if (["image", "request", "web_search", "internal_reasoning", "input_cache_write"].some((key) => Number(rates[key]) > 0)) return null;
    const input = nonNegativeUsageNumber(rates.prompt);
    const output = nonNegativeUsageNumber(rates.completion);
    const cached = nonNegativeUsageNumber(rates.input_cache_read);
    if (input === null || output === null) return null;
    return {
      label: model, provider, endpoint, currency: "USD", source: "openrouter_endpoint",
      sourceUrl: `https://openrouter.ai/api/v1/models/${model.split("/").map(encodeURIComponent).join("/")}/endpoints`,
      updatedAt: catalog.updatedAt, note: "按已選端點公開 token 費率估算，以平台帳單為準。",
      inputCacheHitPerMillion: cached === null ? null : cached * 1000000,
      inputCacheMissPerMillion: input * 1000000, outputPerMillion: output * 1000000
    };
  }
  const normalizedModel = safeText(model).toLowerCase().replace(/[_\s]+/gu, "-");
  if (!historical && (provider === "zhipu" || provider === "deepseek")) {
    const official = getRefreshedApiPricing(provider, normalizedModel, promptTokens, completionTokens);
    if (official !== undefined) return official;
  }
  return CHAT_API_COST_PRICING.find((pricing) => {
    if (!provider || pricing.provider !== provider) return false;
    if (historical && !pricing.effectiveFrom) return false;
    const at = Date.parse(pricedAt);
    if (pricing.effectiveFrom && (!Number.isFinite(at) || at < Date.parse(pricing.effectiveFrom))) return false;
    if (pricing.effectiveBefore && (!Number.isFinite(at) || at >= Date.parse(pricing.effectiveBefore))) return false;
    if ((pricing.minPromptTokens || pricing.maxPromptTokens) && !Number.isFinite(promptTokens)) return false;
    if (Number.isFinite(pricing.minPromptTokens) && (!Number.isFinite(promptTokens) || promptTokens < pricing.minPromptTokens)) {
      return false;
    }
    if (Number.isFinite(pricing.maxPromptTokens) && Number.isFinite(promptTokens) && promptTokens > pricing.maxPromptTokens) {
      return false;
    }
    const aliases = Array.isArray(pricing.aliases) ? pricing.aliases : [pricing.label];
    return aliases.some((alias) => {
      const normalizedAlias = safeText(alias).toLowerCase().replace(/[_\s]+/gu, "-");
      return normalizedAlias && normalizedModel === normalizedAlias;
    });
  }) || null;
}

function calculateAiUsageCost(usage = {}, model = "", pricedAt = new Date().toISOString(), historical = false) {
  if (!usage || typeof usage !== "object") {
    return null;
  }
  if (usage.cost) return usage.cost;
  const promptTokens = Number.isFinite(usage.promptTokens) ? usage.promptTokens : null;
  const completionTokens = Number.isFinite(usage.completionTokens) ? usage.completionTokens : null;
  const pricing = getAiUsagePricingForModel(model, promptTokens, usage.accountingProvider, usage.accountingEndpoint, pricedAt, historical, completionTokens);
  if (!pricing) {
    return null;
  }
  const hasCacheHit = Number.isFinite(usage.promptCacheHitTokens);
  const hasCacheMiss = Number.isFinite(usage.promptCacheMissTokens);
  if (completionTokens === null || (promptTokens === null && (!hasCacheHit || !hasCacheMiss))) {
    return null;
  }

  const inputCacheHitTokens = hasCacheHit ? Math.max(0, usage.promptCacheHitTokens) : 0;
  if (inputCacheHitTokens > 0 && !Number.isFinite(pricing.inputCacheHitPerMillion)) return null;
  if (promptTokens !== null && inputCacheHitTokens > promptTokens) return null;
  let inputCacheMissTokens = hasCacheMiss ? Math.max(0, usage.promptCacheMissTokens) : 0;
  let promptCacheMissFallback = false;
  if (!hasCacheMiss && promptTokens !== null) {
    inputCacheMissTokens = Math.max(0, promptTokens - inputCacheHitTokens);
    promptCacheMissFallback = true;
  }

  if (promptTokens !== null && inputCacheHitTokens + inputCacheMissTokens !== promptTokens) return null;
  const inputCacheHitCost = (inputCacheHitTokens / 1_000_000) * (pricing.inputCacheHitPerMillion || 0);
  const inputCacheMissCost = (inputCacheMissTokens / 1_000_000) * pricing.inputCacheMissPerMillion;
  const outputCost = (Math.max(0, completionTokens) / 1_000_000) * pricing.outputPerMillion;
  return normalizeAiUsageCost({
    amount: inputCacheHitCost + inputCacheMissCost + outputCost,
    currency: pricing.currency,
    type: "estimated", source: pricing.source, sourceUrl: pricing.sourceUrl,
    updatedAt: pricing.updatedAt, note: pricing.note,
    provider: pricing.provider, endpoint: pricing.endpoint,
    pricingModel: pricing.label,
    pricingUnit: "per_million_tokens",
    inputCacheHitCost,
    inputCacheMissCost,
    outputCost,
    inputCacheHitTokens,
    inputCacheMissTokens,
    outputTokens: Math.max(0, completionTokens),
    inputCacheHitPerMillion: pricing.inputCacheHitPerMillion,
    inputCacheMissPerMillion: pricing.inputCacheMissPerMillion,
    outputPerMillion: pricing.outputPerMillion,
    promptCacheMissFallback
  });
}

function normalizeAssistantMode(value) {
  const normalized = safeText(value);
  if (normalized === CHARACTER_CARD_CREATION_ASSISTANT_MODE) {
    return CHARACTER_CARD_CREATION_ASSISTANT_MODE;
  }
  return /^assistant_[a-zA-Z0-9_-]+$/u.test(normalized) ? normalized : null;
}

function ensureDataFile() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  if (!fs.existsSync(STATE_FILE)) {
    fs.writeFileSync(STATE_FILE, JSON.stringify(createDefaultState(), null, 2), "utf8");
  }
}

function extractCardState(currentState) {
  return {
    roleCards: Array.isArray(currentState?.roleCards)
      ? currentState.roleCards.map((card) => normalizeRoleCard(card))
      : [],
    assistantCards: normalizeAssistantCards(currentState?.assistantCards),
    globalLorebook: normalizeGlobalLorebook(currentState?.globalLorebook),
    updatedAt: nowIso()
  };
}

function readPersistedCardStateFile() {
  ensureDataFile();
  if (!fs.existsSync(CARD_STATE_FILE)) {
    return null;
  }

  try {
    return JSON.parse(fs.readFileSync(CARD_STATE_FILE, "utf8"));
  } catch (error) {
    throw new Error(
      `角色卡狀態檔讀取失敗，已停止載入以避免覆蓋原資料：${safeText(error?.message) || "未知錯誤"}`,
      { cause: error }
    );
  }
}

function loadCardState() {
  const raw = readPersistedCardStateFile();
  if (!raw || typeof raw !== "object") {
    return null;
  }

  return {
    roleCards: Array.isArray(raw.roleCards) ? raw.roleCards.map((card) => normalizeRoleCard(card)) : [],
    assistantCards: normalizeAssistantCards(raw.assistantCards),
    globalLorebook: raw.globalLorebook ? normalizeGlobalLorebook(raw.globalLorebook) : null,
    updatedAt: safeText(raw.updatedAt) || nowIso()
  };
}

function persistCardState(currentState) {
  ensureDataFile();
  const payload = extractCardState(currentState);
  const comparableContent = JSON.stringify({
    roleCards: payload.roleCards,
    assistantCards: payload.assistantCards,
    globalLorebook: payload.globalLorebook
  });
  if (comparableContent === lastPersistedCardStateContent && fs.existsSync(CARD_STATE_FILE)) {
    return;
  }
  writeJsonFile(CARD_STATE_FILE, payload);
  lastPersistedCardStateContent = comparableContent;
}

function createGlobalSettingsExport(currentState) {
  const normalizedRoleCards = Array.isArray(currentState?.roleCards)
    ? currentState.roleCards.map((card) => normalizeRoleCard(card))
    : [];
  const normalizedRoleCardIds = new Set(normalizedRoleCards.map((card) => card.id));
  const activeRoleCardId = normalizedRoleCards.some((card) => card.id === safeText(currentState?.activeRoleCardId))
    ? safeText(currentState?.activeRoleCardId)
    : null;
  const environment = createDefaultEnvironmentPayload(readEnvFileContent());
  const roleCardRuntimeState = Object.fromEntries(
    Object.entries(normalizeRoleCardRuntimeStateMap(currentState?.roleCardRuntimeState))
      .filter(([cardId]) => normalizedRoleCardIds.has(cardId))
  );
  const activeAssistantMode = normalizeAssistantMode(currentState?.activeAssistantMode);
  const modularPromptConfigs = normalizeModularPromptConfigs(
    currentState?.modularPromptConfigs || getModularPromptConfigsPayload()
  );
  const payload = {
    version: 3,
    uiLanguage: normalizeUiLanguage(currentState?.uiLanguage),
    wordReplacements: normalizeWordReplacements(currentState?.wordReplacements),
    jailbreakContent: normalizeJailbreakContent(currentState?.jailbreakContent),
    assistantContinuation: normalizeAssistantContinuation(currentState?.assistantContinuation),
    userProfile: normalizeUserProfile(currentState?.userProfile),
    roleCards: normalizedRoleCards,
    assistantCards: normalizeAssistantCards(currentState?.assistantCards),
    globalLorebook: normalizeGlobalLorebook(currentState?.globalLorebook),
    roleCardRuntimeState,
    activeRoleCardId: activeAssistantMode ? null : activeRoleCardId,
    activeAssistantMode,
    conversationSettings: normalizeConversationSettings(currentState?.conversationSettings),
    contextCompression: normalizeContextCompressionState(currentState?.contextCompression),
    timeTracking: normalizeTimeTrackingState(currentState?.timeTracking),
    modularPromptConfigs,
    environment,
    updatedAt: nowIso()
  };
  return payload;
}

function sanitizeNovelAiDefaultSettings(input = {}) {
  const source = input?.settings && typeof input.settings === "object" ? input.settings : input;
  const settings = cloneData(source && typeof source === "object" && !Array.isArray(source) ? source : {}, {});
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    return {};
  }
  settings.baseImage = typeof settings.baseImage === "string" ? settings.baseImage.trim() : "";
  settings.vibeTransfer = {
    ...(settings.vibeTransfer && typeof settings.vibeTransfer === "object" ? settings.vibeTransfer : {}),
    images: Array.isArray(settings.vibeTransfer?.images) ? settings.vibeTransfer.images : []
  };
  settings.preciseReference = {
    ...(settings.preciseReference && typeof settings.preciseReference === "object" ? settings.preciseReference : {}),
    images: Array.isArray(settings.preciseReference?.images) ? settings.preciseReference.images : []
  };
  settings.fixedPromptSnippets = Array.isArray(settings.fixedPromptSnippets) ? settings.fixedPromptSnippets : [];
  settings.randomPromptSnippets = Array.isArray(settings.randomPromptSnippets) ? settings.randomPromptSnippets : [];
  settings.characters = Array.isArray(settings.characters) ? settings.characters : [];
  return settings;
}

function readNovelAiDefaultsPayload() {
  const parsed = readJsonFile(NOVELAI_DEFAULTS_FILE) || readJsonFile(BUNDLED_NOVELAI_DEFAULTS_FILE);
  if (!parsed) {
    return {
      version: 1,
      settings: null,
      updatedAt: ""
    };
  }
  const settingsSource = parsed?.settings && typeof parsed.settings === "object" ? parsed.settings : parsed;
  return {
    version: Number(parsed?.version || 1),
    settings: sanitizeNovelAiDefaultSettings(settingsSource),
    updatedAt: safeText(parsed?.updatedAt)
  };
}

function saveNovelAiDefaultsPayload(input = {}) {
  const payload = {
    version: 1,
    settings: sanitizeNovelAiDefaultSettings(input),
    updatedAt: nowIso()
  };
  writeJsonFile(NOVELAI_DEFAULTS_FILE, payload);
  return payload;
}

function normalizeGlobalSettingsImport(input = {}) {
  const source = input && typeof input === "object" && !Array.isArray(input)
    ? input
    : null;
  if (!source) {
    throw new Error("全局設定檔必須是 JSON 物件。");
  }
  const recognizedFields = [
    "uiLanguage",
    "wordReplacements",
    "userProfile",
    "roleCards",
    "assistantCards",
    "jailbreakContent",
    "assistantContinuation",
    "globalLorebook",
    "conversationSettings",
    "modularPromptConfigs",
    "environment"
  ];
  if (!recognizedFields.some((field) => Object.prototype.hasOwnProperty.call(source, field))) {
    throw new Error("這不是有效的全局設定檔。");
  }
  return source;
}

function applyGlobalSettingsImport(currentState, input = {}, action = "global_settings.import") {
  appDefaultEnvironmentValuesCache = null;
  const imported = normalizeGlobalSettingsImport(input);
  const previousSchedules = getCompressionOperationSchedules(currentState.modularPromptConfigs);
  const importedWordReplacements = Object.hasOwn(imported, "wordReplacements")
    ? validateWordReplacements(imported.wordReplacements)
    : null;
  const savedSessions = Array.isArray(currentState?.savedSessions)
    ? currentState.savedSessions.map((session, index) => normalizeSavedSession(session, index))
    : [];
  currentState.uiLanguage = normalizeUiLanguage(imported.uiLanguage || currentState.uiLanguage);
  if (importedWordReplacements) currentState.wordReplacements = importedWordReplacements;
  if (Object.hasOwn(imported, "jailbreakContent")) {
    currentState.jailbreakContent = validateJailbreakContent(imported.jailbreakContent);
  }
  if (Object.hasOwn(imported, "assistantContinuation")) {
    currentState.assistantContinuation = validateAssistantContinuation(imported.assistantContinuation);
  }
  currentState.userProfile = normalizeUserProfile(imported.userProfile);
  currentState.roleCards = Array.isArray(imported.roleCards)
    ? imported.roleCards.map((card) => normalizeRoleCard(card))
    : [];
  currentState.assistantCards = normalizeAssistantCards(imported.assistantCards);
  currentState.globalLorebook = normalizeGlobalLorebook(imported.globalLorebook);
  const validRoleCardIds = new Set(currentState.roleCards.map((card) => card.id));
  currentState.roleCardRuntimeState = Object.fromEntries(
    Object.entries(normalizeRoleCardRuntimeStateMap(imported.roleCardRuntimeState))
      .filter(([cardId]) => validRoleCardIds.has(cardId))
  );
  const activeRoleCardId = safeText(imported.activeRoleCardId);
  const activeAssistantMode = normalizeAssistantMode(imported.activeAssistantMode);
  currentState.activeRoleCardId = validRoleCardIds.has(activeRoleCardId) ? activeRoleCardId : null;
  currentState.activeAssistantMode = getAssistantCardById(currentState, activeAssistantMode)
    ? activeAssistantMode
    : null;
  if (currentState.activeAssistantMode) {
    currentState.activeRoleCardId = null;
  }
  currentState.conversationSettings = normalizeConversationSettings(imported.conversationSettings);
  currentState.contextCompression = normalizeContextCompressionState(imported.contextCompression);
  currentState.timeTracking = normalizeTimeTrackingState(imported.timeTracking);
  if (Object.hasOwn(imported, "modularPromptConfigs")) {
    currentState.modularPromptConfigs = normalizeModularPromptConfigs(imported.modularPromptConfigs);
  }
  currentState.aiSessionStarted = false;
  currentState.pendingOpeningBroadcast = false;
  currentState.selectedOpeningDialogueId = "";
  currentState.lastDiscordChannelId = "";
  currentState.discordPlayers = createDefaultDiscordPlayerState();
  currentState.turnState = createDefaultTurnState();
  currentState.conversation = [];
  currentState.aiLogs = [];
  currentState.savedSessions = savedSessions;
  currentState.activeSavedSessionId = null;
  delete currentState.conversationMode;

  const environment = normalizeDefaultEnvironment(imported.environment);
  saveEnvFileContent(buildImportedEnvironmentContent(environment.values, readEnvFileContent()), action);
  appDefaultEnvironmentValuesCache = environment.values;
  applyDefaultEnvToProcess();

  modularPromptConfigStore = cloneData(currentState.modularPromptConfigs, {});
  characterCardCreationAssistantPrompt =
    readStoredAssistantPrompt(imported) ||
    getCharacterCardCreationAssistantPrompt();
  contextCompressionPrompt =
    readStoredContextCompressionPrompt(imported) ||
    getContextCompressionPrompt();
  const modularPromptConfigs = getModularPromptConfigsPayload();
  saveState(currentState);
  recordOperation(action, {
    includesPromptConfigs: Object.hasOwn(imported, "modularPromptConfigs"),
    before: previousSchedules,
    after: getCompressionOperationSchedules(modularPromptConfigs)
  });

  return {
    roleCardCount: currentState.roleCards.length,
    environmentCount: Object.keys(environment.values).length,
    modularPromptCount: Object.keys(modularPromptConfigs).length,
    savedSessionCount: currentState.savedSessions.length,
    updatedAt: currentState.updatedAt
  };
}

function readPersistedStateFile() {
  ensureDataFile();
  return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
}

function verifyPersistedRoleCard(cardId, expectedFields = {}) {
  try {
    const persisted = readPersistedCardStateFile() || readPersistedStateFile();
    const persistedCard = Array.isArray(persisted?.roleCards)
      ? persisted.roleCards.find((card) => safeText(card?.id) === safeText(cardId))
      : null;
    if (!persistedCard) {
      return { ok: false, reason: "角色卡未寫入到資料檔" };
    }

    const mismatched = Object.entries(expectedFields).filter(([field, expectedValue]) => {
      const actualValue = field === "relationships"
        ? normalizeRoleCardRelationships(persistedCard[field])
        : field === "lorebooks"
          ? JSON.stringify(normalizeRoleCardLorebooks(persistedCard[field]))
          : field === "openingDialogues"
            ? JSON.stringify(normalizeRoleCardOpeningDialogues(persistedCard[field], persistedCard.openingDialogue))
            : field === "customSections"
              ? JSON.stringify(normalizeRoleCardCustomSections(persistedCard[field], persistedCard))
              : safeText(persistedCard[field]);
      return actualValue !== safeText(expectedValue);
    });

    if (mismatched.length > 0) {
      return {
        ok: false,
        reason: `角色卡寫入後校驗失敗：${mismatched.map(([field]) => field).join("、")}`
      };
    }

    const corruptedFields = findRoleCardCorruptedFields({
      name: persistedCard.name,
      personality: persistedCard.personality,
      scene: persistedCard.scene,
      systemInstruction: persistedCard.systemInstruction,
      description: persistedCard.description,
      relationships: normalizeRoleCardRelationships(persistedCard.relationships),
      openingDialogue: persistedCard.openingDialogue,
      openingDialogues: JSON.stringify(normalizeRoleCardOpeningDialogues(persistedCard.openingDialogues, persistedCard.openingDialogue)),
      customSections: JSON.stringify(normalizeRoleCardCustomSections(persistedCard.customSections, persistedCard)),
      lorebooks: JSON.stringify(normalizeRoleCardLorebooks(persistedCard.lorebooks))
    });

    if (corruptedFields.length > 0) {
      return {
        ok: false,
        reason: `角色卡落盤後出現損壞字元：${corruptedFields.join("、")}`
      };
    }

    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      reason: `角色卡寫入後校驗失敗：${safeText(error?.message) || "未知錯誤"}`
    };
  }
}

function loadState() {
  ensureDataFile();
  const raw = fs.readFileSync(STATE_FILE, "utf8");
  try {
    const parsed = JSON.parse(raw);
    const persistedCardState = loadCardState();
    const defaults = createDefaultState();
    const loadedUiLanguage = normalizeUiLanguage(parsed.uiLanguage);
    const merged = {
      ...defaults,
      uiLanguage: loadedUiLanguage,
      wordReplacements: normalizeWordReplacements(parsed.wordReplacements),
      jailbreakContent: normalizeJailbreakContent(parsed.jailbreakContent || defaults.jailbreakContent),
      assistantContinuation: normalizeAssistantContinuation(
        parsed.assistantContinuation || defaults.assistantContinuation
      ),
      userProfile: normalizeUserProfile({
        ...defaults.userProfile,
        ...(parsed.userProfile || {})
      }),
      roleCards: Array.isArray(parsed.roleCards) ? parsed.roleCards.map((card) => normalizeRoleCard(card)) : [],
      assistantCards: normalizeAssistantCards(parsed.assistantCards),
      globalLorebook: normalizeGlobalLorebook(parsed.globalLorebook || defaults.globalLorebook),
      roleCardRuntimeState: normalizeRoleCardRuntimeStateMap(parsed.roleCardRuntimeState),
      activeRoleCardId: safeText(parsed.activeRoleCardId) || null,
      activeAssistantMode: normalizeAssistantMode(parsed.activeAssistantMode),
      conversationSettings: normalizeConversationSettings(parsed.conversationSettings),
      contextCompression: normalizeContextCompressionState(parsed.contextCompression),
      timeTracking: normalizeTimeTrackingState(parsed.timeTracking),
      modularPromptConfigs: normalizeModularPromptConfigs(
        parsed.modularPromptConfigs || defaults.modularPromptConfigs
      ),
      aiSessionStarted: Boolean(parsed.aiSessionStarted),
      pendingOpeningBroadcast: Boolean(parsed.pendingOpeningBroadcast),
      lastDiscordChannelId: safeText(parsed.lastDiscordChannelId),
      discordPlayers: normalizeDiscordPlayerState(parsed.discordPlayers),
      conversation: normalizeConversationForClient(cloneData(parsed.conversation, []), {
        preserveInternalState: true,
        language: loadedUiLanguage
      }),
      aiLogs: loadSharedAiLogs(parsed.aiLogs, parsed.aiLogContentStore),
      activeSavedSessionId: null,
      selectedConversationContextId: normalizeConversationContextId(parsed.selectedConversationContextId) ||
        LOCAL_CONVERSATION_CONTEXT_ID,
      conversationContextIndex: normalizeConversationContextIndex(parsed.conversationContextIndex),
      conversationContextStorageVersion: Math.max(0, Number.parseInt(parsed.conversationContextStorageVersion, 10) || 0),
      sharedAiLogStorageVersion: Math.max(0, Number.parseInt(parsed.sharedAiLogStorageVersion, 10) || 0),
      selectedOpeningDialogueId: safeText(parsed.selectedOpeningDialogueId)
    };
    merged.turnState = normalizeTurnState(parsed.turnState, merged);

    if (persistedCardState) {
      merged.roleCards = Array.isArray(persistedCardState.roleCards)
        ? persistedCardState.roleCards.map((card) => normalizeRoleCard(card))
        : merged.roleCards;
      merged.assistantCards = normalizeAssistantCards(persistedCardState.assistantCards || merged.assistantCards);
      if (persistedCardState.globalLorebook) {
        merged.globalLorebook = normalizeGlobalLorebook(persistedCardState.globalLorebook);
      }
    }

    merged.savedSessions = (Array.isArray(parsed.savedSessions) ? parsed.savedSessions : []).map(
      (session, index) => normalizeSavedSession(session, index)
    );
    if (!merged.roleCards.some((card) => card.id === merged.activeRoleCardId)) {
      merged.activeRoleCardId = null;
    }
    if (merged.activeAssistantMode) {
      merged.activeRoleCardId = null;
    }
    if (merged.activeAssistantMode && !getAssistantCardById(merged, merged.activeAssistantMode)) {
      merged.activeAssistantMode = null;
    }
    const validRoleCardIds = new Set(merged.roleCards.map((card) => card.id));
    merged.roleCardRuntimeState = Object.fromEntries(
      Object.entries(merged.roleCardRuntimeState).filter(([cardId]) => validRoleCardIds.has(cardId))
    );
    merged.activeSavedSessionId = null;
    if (merged.conversationContextStorageVersion < CONVERSATION_CONTEXT_STORAGE_VERSION) {
      const legacyContextId = getDiscordConversationContextId(merged.lastDiscordChannelId) ||
        LOCAL_CONVERSATION_CONTEXT_ID;
      merged.selectedConversationContextId = legacyContextId;
      if (legacyContextId !== LOCAL_CONVERSATION_CONTEXT_ID) {
        rememberConversationContextMetadata(merged, legacyContextId, {
          channelId: merged.lastDiscordChannelId,
          channelName: `頻道 ${merged.lastDiscordChannelId}`
        });
      }
      merged.conversationContextStorageVersion = CONVERSATION_CONTEXT_STORAGE_VERSION;
      writeConversationContextSnapshot(merged, legacyContextId);
      conversationContextStorageMigrated = true;
    } else {
      const storedContext = readConversationContextSnapshot(merged.selectedConversationContextId);
      if (storedContext?.snapshot) {
        applyConversationContextSnapshot(merged, storedContext.snapshot, merged.selectedConversationContextId);
      } else if (merged.selectedConversationContextId !== LOCAL_CONVERSATION_CONTEXT_ID) {
        const localContext = readConversationContextSnapshot(LOCAL_CONVERSATION_CONTEXT_ID);
        merged.selectedConversationContextId = LOCAL_CONVERSATION_CONTEXT_ID;
        applyConversationContextSnapshot(
          merged,
          localContext?.snapshot || createEmptyConversationContextSnapshot(
            merged,
            LOCAL_CONVERSATION_CONTEXT_ID
          ),
          LOCAL_CONVERSATION_CONTEXT_ID
        );
      } else {
        const emptySnapshot = createEmptyConversationContextSnapshot(merged, merged.selectedConversationContextId);
        applyConversationContextSnapshot(merged, emptySnapshot, merged.selectedConversationContextId);
        writeConversationContextSnapshot(merged, merged.selectedConversationContextId);
      }
    }
    return merged;
  } catch (error) {
    throw new Error(
      `主狀態檔讀取失敗，已停止啟動以避免用空白狀態覆蓋原資料：${safeText(error?.message) || "未知錯誤"}`,
      { cause: error }
    );
  }
}

function saveState(state) {
  state.uiLanguage = normalizeUiLanguage(state.uiLanguage);
  state.wordReplacements = normalizeWordReplacements(state.wordReplacements);
  state.jailbreakContent = normalizeJailbreakContent(state.jailbreakContent);
  state.assistantContinuation = normalizeAssistantContinuation(state.assistantContinuation);
  state.selectedConversationContextId = normalizeConversationContextId(state.selectedConversationContextId) ||
    LOCAL_CONVERSATION_CONTEXT_ID;
  state.conversationContextIndex = normalizeConversationContextIndex(state.conversationContextIndex);
  state.conversationContextStorageVersion = CONVERSATION_CONTEXT_STORAGE_VERSION;
  state.turnState = normalizeTurnState(state.turnState, state);
  state.discordPlayers = normalizeDiscordPlayerState(state.discordPlayers);
  state.timeTracking = normalizeTimeTrackingState(state.timeTracking);
  state.assistantCards = normalizeAssistantCards(state.assistantCards);
  state.globalLorebook = normalizeGlobalLorebook(state.globalLorebook);
  state.modularPromptConfigs = normalizeModularPromptConfigs(state.modularPromptConfigs);
  if (state.activeAssistantMode && !getAssistantCardById(state, state.activeAssistantMode)) {
    state.activeAssistantMode = null;
  }
  state.activeSavedSessionId = null;
  state.updatedAt = nowIso();
  persistCardState(state);
  persistSharedAiLogs(state.aiLogs);
  const persistenceContextId = normalizeConversationContextId(activeConversationExecutionContextId) ||
    state.selectedConversationContextId;
  writeConversationContextSnapshot(
    state,
    persistenceContextId,
    state.conversationContextIndex?.[persistenceContextId]
  );
  if (activeConversationExecutionContextId) {
    return;
  }
  const {
    roleCards: _roleCards,
    assistantCards: _assistantCards,
    globalLorebook: _globalLorebook,
    roleCardRuntimeState: _roleCardRuntimeState,
    activeRoleCardId: _activeRoleCardId,
    activeAssistantMode: _activeAssistantMode,
    contextCompression: _contextCompression,
    aiSessionStarted: _aiSessionStarted,
    pendingOpeningBroadcast: _pendingOpeningBroadcast,
    lastDiscordChannelId: _lastDiscordChannelId,
    discordPlayers: _discordPlayers,
    turnState: _turnState,
    conversation: _conversation,
    selectedOpeningDialogueId: _selectedOpeningDialogueId,
    aiLogs: _aiLogs,
    aiLogContentStore: _aiLogContentStore,
    ...persistedState
  } = state;
  writeJsonFile(STATE_FILE, persistedState);
  cleanupCurrentConversationImagesAcrossContexts(state);
}

function sendJson(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload), "utf8");
}

function createHttpEtag(content) {
  const hash = crypto.createHash("sha256").update(content).digest("base64url").slice(0, 24);
  return `W/"${hash}"`;
}

function requestMatchesEtag(req, etag) {
  const header = String(req.headers["if-none-match"] || "").trim();
  if (!header) {
    return false;
  }
  return header === "*" || header.split(",").some((value) => value.trim() === etag);
}

function sendCachedJson(req, res, payload) {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  const etag = createHttpEtag(body);
  const headers = {
    "Cache-Control": "private, no-cache",
    "Content-Type": "application/json; charset=utf-8",
    ETag: etag,
    Vary: "Accept-Encoding"
  };

  if (requestMatchesEtag(req, etag)) {
    res.writeHead(304, headers);
    res.end();
    return;
  }

  const acceptsGzip = /\bgzip\b/iu.test(String(req.headers["accept-encoding"] || ""));
  const responseBody = acceptsGzip
    ? zlib.gzipSync(body, { level: zlib.constants.Z_BEST_SPEED })
    : body;
  if (acceptsGzip) {
    headers["Content-Encoding"] = "gzip";
  }
  headers["Content-Length"] = String(responseBody.length);
  res.writeHead(200, headers);
  res.end(responseBody);
}

function sendText(res, status, text) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(text);
}

function getLocalNetworkUrls(port) {
  const urls = [];
  const interfaces = os.networkInterfaces();
  Object.values(interfaces).forEach((entries) => {
    (entries || []).forEach((entry) => {
      if (!entry || entry.internal || entry.family !== "IPv4" || !entry.address) {
        return;
      }
      urls.push(`http://${entry.address}:${port}`);
    });
  });
  return [...new Set(urls)];
}

function beginNdjsonStream(res, status = 200) {
  res.writeHead(status, {
    "Content-Type": "application/x-ndjson; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive"
  });
}

function writeNdjsonEvent(res, payload) {
  if (!res || res.destroyed || res.writableEnded) {
    return;
  }
  try {
    res.write(`${JSON.stringify(payload)}\n`);
  } catch (error) {
    console.warn(`NDJSON 寫入失敗：${safeText(error?.message) || "連線可能已關閉"}`);
  }
}

function safeText(input) {
  return typeof input === "string" ? input.trim() : "";
}

function containsReplacementCharacter(input) {
  return safeText(input).includes("�");
}

function findRoleCardCorruptedFields(fields = {}) {
  return Object.entries(fields)
    .filter(([, value]) => containsReplacementCharacter(value))
    .map(([key]) => key);
}

function cloneData(value, fallback) {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return fallback;
  }
}

function getAiLogTextFields(entry = {}) {
  const source = entry && typeof entry === "object" ? entry : {};
  return [
    ...(Array.isArray(source.requestMessages)
      ? source.requestMessages.map((message) => typeof message?.content === "string" ? message.content : "")
      : []),
    typeof source.responseText === "string" ? source.responseText : "",
    typeof source.debugReasoningContent === "string" ? source.debugReasoningContent : ""
  ].filter((content) => content.length >= AI_LOG_CONTENT_REFERENCE_MIN_CHARS);
}

function compactAiLogsForStorage(aiLogs = []) {
  const logs = Array.isArray(aiLogs) ? aiLogs : [];
  const contentCounts = new Map();
  logs.forEach((entry) => {
    getAiLogTextFields(entry).forEach((content) => {
      contentCounts.set(content, (contentCounts.get(content) || 0) + 1);
    });
  });

  const contentReferences = new Map();
  const contentStore = {};
  const chunkReferencesByText = new Map();
  contentCounts.forEach((count, content) => {
    if (count < 2) {
      return;
    }
    const reference = crypto.createHash("sha256").update(content).digest("base64url").slice(0, 32);
    contentReferences.set(content, reference);
    contentStore[reference] = content;
  });

  const compactTextField = (target, field, content) => {
    const reference = contentReferences.get(content);
    delete target[`${field}Ref`];
    delete target[`${field}ChunkRefs`];
    if (reference) {
      delete target[field];
      target[`${field}Ref`] = reference;
      return;
    }
    if (content.length > AI_LOG_CONTENT_CHUNK_CHARS) {
      const chunkReferences = [];
      for (let index = 0; index < content.length; index += AI_LOG_CONTENT_CHUNK_CHARS) {
        const chunk = content.slice(index, index + AI_LOG_CONTENT_CHUNK_CHARS);
        let chunkReference = chunkReferencesByText.get(chunk);
        if (!chunkReference) {
          chunkReference = crypto.createHash("sha256").update(chunk).digest("base64url").slice(0, 32);
          chunkReferencesByText.set(chunk, chunkReference);
          contentStore[chunkReference] = chunk;
        }
        chunkReferences.push(chunkReference);
      }
      delete target[field];
      target[`${field}ChunkRefs`] = chunkReferences;
      return;
    }
    target[field] = content;
  };

  return {
    logs: logs.map((entry) => {
      const source = entry && typeof entry === "object" ? entry : {};
      const output = { ...source };
      output.requestMessages = (Array.isArray(source.requestMessages) ? source.requestMessages : []).map((message) => {
        const normalizedMessage = message && typeof message === "object" ? { ...message } : {};
        compactTextField(
          normalizedMessage,
          "content",
          typeof normalizedMessage.content === "string" ? normalizedMessage.content : ""
        );
        return normalizedMessage;
      });
      compactTextField(output, "responseText", typeof source.responseText === "string" ? source.responseText : "");
      compactTextField(
        output,
        "debugReasoningContent",
        typeof source.debugReasoningContent === "string" ? source.debugReasoningContent : ""
      );
      return output;
    }),
    contentStore
  };
}

function expandAiLogsFromStorage(aiLogs = [], contentStore = {}) {
  const store = contentStore && typeof contentStore === "object" && !Array.isArray(contentStore)
    ? contentStore
    : {};
  const expandTextField = (source, field) => {
    if (typeof source?.[field] === "string") {
      return source[field];
    }
    const reference = safeText(source?.[`${field}Ref`]);
    if (typeof store[reference] === "string") {
      return store[reference];
    }
    const chunkReferences = Array.isArray(source?.[`${field}ChunkRefs`])
      ? source[`${field}ChunkRefs`]
      : [];
    return chunkReferences.map((chunkReference) => (
      typeof store[chunkReference] === "string" ? store[chunkReference] : ""
    )).join("");
  };
  return (Array.isArray(aiLogs) ? aiLogs : []).map((entry) => {
    const source = entry && typeof entry === "object" ? entry : {};
    return {
      ...source,
      requestMessages: (Array.isArray(source.requestMessages) ? source.requestMessages : []).map((message) => ({
        ...(message && typeof message === "object" ? message : {}),
        content: expandTextField(message, "content")
      })),
      responseText: expandTextField(source, "responseText"),
      debugReasoningContent: expandTextField(source, "debugReasoningContent")
    };
  });
}

function getAiLogsFingerprint(aiLogs = []) {
  return (Array.isArray(aiLogs) ? aiLogs : []).map((entry) => [
    safeText(entry?.id),
    safeText(entry?.status),
    safeText(entry?.createdAt),
    Array.isArray(entry?.requestMessages) ? entry.requestMessages.length : 0,
    typeof entry?.responseText === "string" ? entry.responseText.length : 0,
    typeof entry?.debugReasoningContent === "string" ? entry.debugReasoningContent.length : 0,
    safeText(entry?.error).length
  ].join(":"));
}

function loadSharedAiLogs(fallbackLogs = [], fallbackContentStore = {}) {
  const parsed = readJsonFile(AI_LOGS_FILE);
  if (fs.existsSync(AI_LOGS_FILE) && parsed?.version !== SHARED_AI_LOG_STORAGE_VERSION) {
    throw new Error("全局 AI 呼叫紀錄檔讀取失敗，已停止載入以避免覆蓋原資料。");
  }
  const sourceLogs = parsed?.version === SHARED_AI_LOG_STORAGE_VERSION
    ? parsed.logs
    : fallbackLogs;
  const contentStore = parsed?.version === SHARED_AI_LOG_STORAGE_VERSION
    ? parsed.contentStore
    : fallbackContentStore;
  const logs = expandAiLogsFromStorage(sourceLogs, contentStore)
    .map((entry) => normalizeAiLog(entry))
    .slice(-200);
  if (parsed?.version === SHARED_AI_LOG_STORAGE_VERSION) {
    lastPersistedAiLogsFingerprint = getAiLogsFingerprint(logs).join("|");
  }
  return logs;
}

function persistSharedAiLogs(aiLogs = []) {
  const normalizedLogs = (Array.isArray(aiLogs) ? aiLogs : [])
    .map((entry) => normalizeAiLog(entry))
    .slice(-200);
  const fingerprint = getAiLogsFingerprint(normalizedLogs).join("|");
  if (fingerprint === lastPersistedAiLogsFingerprint && fs.existsSync(AI_LOGS_FILE)) {
    return;
  }
  const compacted = compactAiLogsForStorage(normalizedLogs);
  writeJsonFile(AI_LOGS_FILE, {
    version: SHARED_AI_LOG_STORAGE_VERSION,
    logs: compacted.logs,
    contentStore: compacted.contentStore,
    updatedAt: nowIso()
  });
  lastPersistedAiLogsFingerprint = fingerprint;
}

function migrateConversationContextAiLogsToShared(currentState) {
  if (currentState.sharedAiLogStorageVersion >= SHARED_AI_LOG_STORAGE_VERSION) {
    return 0;
  }
  const mergedLogs = Array.isArray(currentState.aiLogs)
    ? currentState.aiLogs.map((entry) => normalizeAiLog(entry))
    : [];
  const existingIds = new Set(mergedLogs.map((entry) => safeText(entry.id)).filter(Boolean));
  let migratedCount = 0;
  if (fs.existsSync(CONVERSATION_CONTEXTS_DIR)) {
    fs.readdirSync(CONVERSATION_CONTEXTS_DIR, { withFileTypes: true }).forEach((entry) => {
      if (!entry.isFile() || !/^[a-zA-Z0-9_-]+\.json$/u.test(entry.name)) {
        return;
      }
      const filePath = path.join(CONVERSATION_CONTEXTS_DIR, entry.name);
      const parsed = readJsonFile(filePath);
      if (!parsed?.snapshot) {
        return;
      }
      const snapshot = cloneData(parsed.snapshot, {});
      expandAiLogsFromStorage(snapshot.aiLogs, snapshot.aiLogContentStore)
        .map((item) => normalizeAiLog(item))
        .forEach((item) => {
          if (!existingIds.has(item.id)) {
            mergedLogs.push(item);
            existingIds.add(item.id);
            migratedCount += 1;
          }
        });
      if (Object.prototype.hasOwnProperty.call(snapshot, "aiLogs") ||
        Object.prototype.hasOwnProperty.call(snapshot, "aiLogContentStore")) {
        delete snapshot.aiLogs;
        delete snapshot.aiLogContentStore;
        writeJsonFile(filePath, { ...parsed, snapshot, updatedAt: nowIso() });
      }
    });
  }
  currentState.aiLogs = mergedLogs
    .sort((left, right) => safeText(left.createdAt).localeCompare(safeText(right.createdAt)))
    .slice(-200);
  currentState.sharedAiLogStorageVersion = SHARED_AI_LOG_STORAGE_VERSION;
  return migratedCount;
}

function captureRuntimeSnapshot(currentState) {
  return {
    userProfile: cloneData(currentState.userProfile, createDefaultState().userProfile),
    roleCards: cloneData(currentState.roleCards, []).map((card) => normalizeRoleCard(card)),
    assistantCards: normalizeAssistantCards(currentState.assistantCards),
    globalLorebook: normalizeGlobalLorebook(currentState.globalLorebook),
    roleCardRuntimeState: normalizeRoleCardRuntimeStateMap(currentState.roleCardRuntimeState),
    activeRoleCardId: currentState.activeRoleCardId || null,
    activeAssistantMode: normalizeAssistantMode(currentState.activeAssistantMode),
    conversationSettings: normalizeConversationSettings(currentState.conversationSettings),
    contextCompression: normalizeContextCompressionState(currentState.contextCompression),
    timeTracking: normalizeTimeTrackingState(currentState.timeTracking),
    aiSessionStarted: Boolean(currentState.aiSessionStarted),
    pendingOpeningBroadcast: Boolean(currentState.pendingOpeningBroadcast),
    selectedOpeningDialogueId: safeText(currentState.selectedOpeningDialogueId),
    lastDiscordChannelId: safeText(currentState.lastDiscordChannelId),
    discordPlayers: normalizeDiscordPlayerState(currentState.discordPlayers),
    turnState: normalizeTurnState(currentState.turnState, currentState),
    conversation: cloneData(currentState.conversation, []),
    aiLogs: cloneData(currentState.aiLogs, [])
  };
}

function captureSavedConversationSnapshot(currentState) {
  const activeRoleCardId = safeText(currentState.activeRoleCardId) || null;
  const activeAssistantMode = normalizeAssistantMode(currentState.activeAssistantMode);
  const roleCardRuntimeState = normalizeRoleCardRuntimeStateMap(currentState.roleCardRuntimeState);
  return {
    activeRoleCardId,
    activeAssistantMode,
    aiSessionStarted: Boolean(currentState.aiSessionStarted),
    selectedOpeningDialogueId: safeText(currentState.selectedOpeningDialogueId),
    roleCardRuntimeState: activeRoleCardId && roleCardRuntimeState[activeRoleCardId]
      ? { [activeRoleCardId]: roleCardRuntimeState[activeRoleCardId] }
      : {},
    contextCompression: normalizeContextCompressionState(currentState.contextCompression),
    ...(activeAssistantMode ? {} : { timeTracking: normalizeTimeTrackingState(currentState.timeTracking) }),
    discordPlayers: normalizeDiscordPlayerState(currentState.discordPlayers),
    turnState: normalizeTurnState(currentState.turnState, currentState),
    conversation: cloneData(currentState.conversation, [])
  };
}

function captureNarrativeCheckpoint(currentState) {
  const activeAssistantMode = normalizeAssistantMode(currentState.activeAssistantMode);
  return {
    activeRoleCardId: currentState.activeRoleCardId || null,
    activeAssistantMode,
    contextCompression: normalizeContextCompressionState(currentState.contextCompression),
    ...(activeAssistantMode ? {} : { timeTracking: normalizeTimeTrackingState(currentState.timeTracking) }),
    roleCardRuntimeState: normalizeRoleCardRuntimeStateMap(currentState.roleCardRuntimeState),
    turnState: normalizeTurnState(currentState.turnState, currentState)
  };
}

function applyNarrativeCheckpoint(currentState, checkpoint) {
  const source = checkpoint && typeof checkpoint === "object" ? checkpoint : {};
  const currentTimeTracking = normalizeTimeTrackingState(currentState.timeTracking);
  const currentRoleCardRuntimeState = normalizeRoleCardRuntimeStateMap(currentState.roleCardRuntimeState);
  currentState.activeRoleCardId = safeText(source.activeRoleCardId) || null;
  currentState.activeAssistantMode = normalizeAssistantMode(source.activeAssistantMode);
  delete currentState.conversationMode;
  currentState.contextCompression = normalizeContextCompressionState(source.contextCompression);
  if (!currentState.activeAssistantMode) {
    currentState.timeTracking = normalizeTimeTrackingState(mergeTimeTrackingProgress(
      currentTimeTracking,
      source.timeTracking && typeof source.timeTracking === "object"
        ? normalizeTimeTrackingState(source.timeTracking)
        : null,
      nowIso()
    ));
  }
  if (currentState.activeAssistantMode) {
    currentState.activeRoleCardId = null;
  }
  currentState.roleCardRuntimeState = mergeActiveRoleRuntimeState(
    currentRoleCardRuntimeState,
    normalizeRoleCardRuntimeStateMap(source.roleCardRuntimeState),
    currentState.activeRoleCardId
  );
  currentState.turnState = normalizeTurnState(source.turnState, currentState);
}

function getMessageStateBeforeTurnSnapshot(message) {
  const snapshot = message?.stateBeforeTurnSnapshot;
  return snapshot && typeof snapshot === "object" ? cloneData(snapshot, null) : null;
}

function getMessageStateAfterTurnSnapshot(message) {
  const snapshot = message?.stateAfterTurnSnapshot;
  return snapshot && typeof snapshot === "object" ? cloneData(snapshot, null) : null;
}

function restoreNarrativeStateForReplay(currentState, targetMessageIndex) {
  const conversation = Array.isArray(currentState.conversation) ? currentState.conversation : [];
  const targetMessage = conversation[targetMessageIndex];
  const directBeforeSnapshot = getMessageStateBeforeTurnSnapshot(targetMessage);

  if (directBeforeSnapshot) {
    applyNarrativeCheckpoint(currentState, directBeforeSnapshot);
    return;
  }

  for (let index = targetMessageIndex - 1; index >= 0; index -= 1) {
    const afterSnapshot = getMessageStateAfterTurnSnapshot(conversation[index]);
    if (afterSnapshot) {
      applyNarrativeCheckpoint(currentState, afterSnapshot);
      return;
    }

    const beforeSnapshot = getMessageStateBeforeTurnSnapshot(conversation[index]);
    if (beforeSnapshot) {
      applyNarrativeCheckpoint(currentState, beforeSnapshot);
      return;
    }
  }

  resetGeneratedBackendContextPreservingManual(currentState);
}

function applyRuntimeSnapshot(currentState, snapshot) {
  const defaults = createDefaultState();
  const source = snapshot && typeof snapshot === "object" ? snapshot : {};

  currentState.userProfile = normalizeUserProfile({
    ...defaults.userProfile,
    ...(source.userProfile || {})
  });
  currentState.roleCards = Array.isArray(source.roleCards)
    ? cloneData(source.roleCards, []).map((card) => normalizeRoleCard(card))
    : [];
  currentState.assistantCards = normalizeAssistantCards(source.assistantCards);
  currentState.globalLorebook = normalizeGlobalLorebook(source.globalLorebook || defaults.globalLorebook);
  currentState.roleCardRuntimeState = normalizeRoleCardRuntimeStateMap(source.roleCardRuntimeState);
  const validRoleCardIds = new Set(currentState.roleCards.map((card) => card.id));
  currentState.roleCardRuntimeState = Object.fromEntries(
    Object.entries(currentState.roleCardRuntimeState).filter(([cardId]) => validRoleCardIds.has(cardId))
  );
  currentState.activeRoleCardId = safeText(source.activeRoleCardId) || null;
  currentState.activeAssistantMode = normalizeAssistantMode(source.activeAssistantMode);
  delete currentState.conversationMode;
  currentState.conversationSettings = normalizeConversationSettings(source.conversationSettings);
  currentState.contextCompression = normalizeContextCompressionState(source.contextCompression);
  currentState.timeTracking = normalizeTimeTrackingState(source.timeTracking);
  if (!currentState.roleCards.some((card) => card.id === currentState.activeRoleCardId)) {
    currentState.activeRoleCardId = null;
  }
  currentState.aiSessionStarted = Boolean(source.aiSessionStarted);
  currentState.pendingOpeningBroadcast = Boolean(source.pendingOpeningBroadcast);
  currentState.selectedOpeningDialogueId = safeText(source.selectedOpeningDialogueId);
  currentState.lastDiscordChannelId = safeText(source.lastDiscordChannelId);
  currentState.discordPlayers = normalizeDiscordPlayerState(source.discordPlayers);
  currentState.conversation = normalizeConversationForClient(cloneData(source.conversation, []), {
    preserveInternalState: true,
    language: currentState.uiLanguage
  });
  currentState.turnState = normalizeTurnState(source.turnState, currentState);
}

function applySavedConversationSnapshot(currentState, snapshot) {
  const source = snapshot && typeof snapshot === "object" ? snapshot : {};
  const currentTimeTracking = normalizeTimeTrackingState(currentState.timeTracking);
  const savedTimeTracking = source.timeTracking && typeof source.timeTracking === "object"
    ? normalizeTimeTrackingState(source.timeTracking)
    : null;
  const activeRoleCardId = safeText(source.activeRoleCardId);
  const activeAssistantMode = normalizeAssistantMode(source.activeAssistantMode);

  currentState.activeRoleCardId = currentState.roleCards.some((card) => card.id === activeRoleCardId)
    ? activeRoleCardId
    : null;
  currentState.activeAssistantMode = getAssistantCardById(currentState, activeAssistantMode)
    ? activeAssistantMode
    : null;
  if (currentState.activeAssistantMode) {
    currentState.activeRoleCardId = null;
  }
  currentState.aiSessionStarted = Boolean(
    source.aiSessionStarted && (currentState.activeRoleCardId || currentState.activeAssistantMode)
  );
  currentState.pendingOpeningBroadcast = false;
  currentState.selectedOpeningDialogueId = safeText(source.selectedOpeningDialogueId);
  currentState.lastDiscordChannelId = "";
  currentState.discordPlayers = {
    ...normalizeDiscordPlayerState(source.discordPlayers),
    channelId: "",
    updatedAt: nowIso()
  };
  const currentRoleCardRuntimeState = normalizeRoleCardRuntimeStateMap(currentState.roleCardRuntimeState);
  const savedRoleCardRuntimeState = normalizeRoleCardRuntimeStateMap(source.roleCardRuntimeState);
  currentState.roleCardRuntimeState = mergeActiveRoleRuntimeState(
    currentRoleCardRuntimeState,
    savedRoleCardRuntimeState,
    currentState.activeRoleCardId
  );
  currentState.contextCompression = normalizeContextCompressionState(source.contextCompression);
  if (!currentState.activeAssistantMode) {
    currentState.timeTracking = normalizeTimeTrackingState(mergeTimeTrackingProgress(
      currentTimeTracking,
      savedTimeTracking,
      nowIso()
    ));
  }
  currentState.conversation = normalizeConversationForClient(cloneData(source.conversation, []), {
    preserveInternalState: true,
    language: currentState.uiLanguage
  });
  currentState.aiLogs = expandAiLogsFromStorage(source.aiLogs, source.aiLogContentStore)
    .map((entry) => normalizeAiLog(entry));
  currentState.turnState = normalizeTurnState(source.turnState, currentState);
}

function normalizeConversationContextId(value = "") {
  const normalized = safeText(value);
  if (normalized === LOCAL_CONVERSATION_CONTEXT_ID) {
    return normalized;
  }
  if (/^discord:\d+$/u.test(normalized) || /^qq:c2c:[a-f0-9]{32}$/u.test(normalized) ||
      /^local:[a-f0-9]{32}$/u.test(normalized)) {
    return normalized;
  }
  return "";
}

function getDiscordConversationContextId(channelId = "") {
  const normalizedChannelId = safeText(channelId);
  return /^\d+$/u.test(normalizedChannelId) ? `discord:${normalizedChannelId}` : "";
}

function getQqConversationContextId(userOpenId = "") {
  const normalizedOpenId = safeText(userOpenId);
  if (!normalizedOpenId) {
    return "";
  }
  const digest = crypto.createHash("sha256").update(normalizedOpenId).digest("hex").slice(0, 32);
  return `qq:c2c:${digest}`;
}

function getConversationContextChannelId(contextId = "") {
  return normalizeConversationContextId(contextId).match(/^discord:(\d+)$/u)?.[1] || "";
}

function normalizeConversationContextMetadata(input = {}, contextId = "") {
  const source = input && typeof input === "object" ? input : {};
  const normalizedContextId = normalizeConversationContextId(contextId || source.id);
  const channelId = getConversationContextChannelId(normalizedContextId);
  const type = normalizedContextId === LOCAL_CONVERSATION_CONTEXT_ID || normalizedContextId.startsWith("local:")
    ? "local"
    : normalizedContextId.startsWith("qq:c2c:")
      ? "qq"
      : "discord";
  return {
    id: normalizedContextId || LOCAL_CONVERSATION_CONTEXT_ID,
    type,
    channelId,
    guildId: type === "discord" ? safeText(source.guildId) : "",
    guildName: type === "discord" ? safeText(source.guildName) : "",
    channelName: type === "discord" || type === "local" ? safeText(source.channelName) : "",
    qqUserOpenId: type === "qq" ? safeText(source.qqUserOpenId) : "",
    userName: ["discord", "qq"].includes(type) ? safeText(source.userName) : "",
    updatedAt: safeText(source.updatedAt) || nowIso()
  };
}

function normalizeConversationContextIndex(input = {}) {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  return Object.fromEntries(Object.entries(source).flatMap(([contextId, metadata]) => {
    const normalizedId = normalizeConversationContextId(contextId);
    if (!normalizedId || normalizedId === LOCAL_CONVERSATION_CONTEXT_ID) {
      return [];
    }
    return [[normalizedId, normalizeConversationContextMetadata(metadata, normalizedId)]];
  }));
}

function reconcileConversationContextIndexFromStorage(currentState) {
  if (!fs.existsSync(CONVERSATION_CONTEXTS_DIR)) {
    return 0;
  }
  const originalIndex = normalizeConversationContextIndex(currentState.conversationContextIndex);
  const recoveredIndex = { ...originalIndex };
  try {
    fs.readdirSync(CONVERSATION_CONTEXTS_DIR, { withFileTypes: true }).forEach((entry) => {
      if (!entry.isFile() || !/^[a-zA-Z0-9_-]+\.json$/u.test(entry.name)) {
        return;
      }
      const parsed = readJsonFile(path.join(CONVERSATION_CONTEXTS_DIR, entry.name));
      const contextId = normalizeConversationContextId(parsed?.contextId);
      if (
        !contextId ||
        contextId === LOCAL_CONVERSATION_CONTEXT_ID ||
        !parsed?.snapshot
      ) {
        return;
      }
      const storedMetadata = normalizeConversationContextMetadata(parsed.metadata, contextId);
      const existingMetadata = originalIndex[contextId] || {};
      recoveredIndex[contextId] = normalizeConversationContextMetadata({
        guildId: safeText(existingMetadata.guildId) || storedMetadata.guildId,
        guildName: safeText(existingMetadata.guildName) || storedMetadata.guildName,
        channelName: safeText(existingMetadata.channelName) || storedMetadata.channelName,
        qqUserOpenId: safeText(existingMetadata.qqUserOpenId) || storedMetadata.qqUserOpenId,
        userName: safeText(existingMetadata.userName) || storedMetadata.userName,
        updatedAt: safeText(existingMetadata.updatedAt) || safeText(parsed.updatedAt) || storedMetadata.updatedAt
      }, contextId);
    });
  } catch (error) {
    console.warn(`重建對話故事索引失敗：${safeText(error?.message) || "未知錯誤"}`);
  }
  currentState.conversationContextIndex = recoveredIndex;
  return Object.keys(recoveredIndex).filter((contextId) => !originalIndex[contextId]).length;
}

function getConversationContextFilePath(contextId = "") {
  const normalizedId = normalizeConversationContextId(contextId) || LOCAL_CONVERSATION_CONTEXT_ID;
  const fileName = normalizedId === LOCAL_CONVERSATION_CONTEXT_ID
    ? "local.json"
    : normalizedId.startsWith("qq:c2c:")
      ? `qq-c2c-${normalizedId.slice("qq:c2c:".length)}.json`
      : normalizedId.startsWith("local:")
        ? `local-${normalizedId.slice("local:".length)}.json`
        : `discord-${getConversationContextChannelId(normalizedId)}.json`;
  return path.join(CONVERSATION_CONTEXTS_DIR, fileName);
}

function captureConversationContextSnapshot(currentState) {
  return {
    activeRoleCardId: safeText(currentState.activeRoleCardId) || null,
    activeAssistantMode: normalizeAssistantMode(currentState.activeAssistantMode),
    aiSessionStarted: Boolean(currentState.aiSessionStarted),
    pendingOpeningBroadcast: Boolean(currentState.pendingOpeningBroadcast),
    selectedOpeningDialogueId: safeText(currentState.selectedOpeningDialogueId),
    roleCardRuntimeState: normalizeRoleCardRuntimeStateMap(currentState.roleCardRuntimeState),
    contextCompression: normalizeContextCompressionState(currentState.contextCompression),
    timeTracking: normalizeTimeTrackingState(currentState.timeTracking),
    discordPlayers: normalizeDiscordPlayerState(currentState.discordPlayers),
    turnState: normalizeTurnState(currentState.turnState, currentState),
    conversation: cloneData(currentState.conversation, [])
  };
}

function createEmptyConversationContextSnapshot(currentState, contextId = LOCAL_CONVERSATION_CONTEXT_ID) {
  const channelId = getConversationContextChannelId(contextId);
  return {
    activeRoleCardId: safeText(currentState.activeRoleCardId) || null,
    activeAssistantMode: normalizeAssistantMode(currentState.activeAssistantMode),
    aiSessionStarted: false,
    pendingOpeningBroadcast: false,
    selectedOpeningDialogueId: "",
    roleCardRuntimeState: {},
    contextCompression: createDefaultContextCompressionState(),
    timeTracking: normalizeTimeTrackingState(buildResetTimeTrackingProgress(
      createDefaultTimeTrackingState(),
      normalizeTimeTrackingState(currentState.timeTracking),
      nowIso()
    )),
    discordPlayers: createDefaultDiscordPlayerState(channelId),
    turnState: createDefaultTurnState(),
    conversation: []
  };
}

function applyConversationContextSnapshot(currentState, snapshot = {}, contextId = LOCAL_CONVERSATION_CONTEXT_ID) {
  const source = snapshot && typeof snapshot === "object" ? snapshot : {};
  const normalizedContextId = normalizeConversationContextId(contextId) || LOCAL_CONVERSATION_CONTEXT_ID;
  const channelId = getConversationContextChannelId(normalizedContextId);
  const activeRoleCardId = safeText(source.activeRoleCardId);
  const activeAssistantMode = normalizeAssistantMode(source.activeAssistantMode);
  currentState.activeRoleCardId = currentState.roleCards.some((card) => card.id === activeRoleCardId)
    ? activeRoleCardId
    : null;
  currentState.activeAssistantMode = getAssistantCardById(currentState, activeAssistantMode)
    ? activeAssistantMode
    : null;
  if (currentState.activeAssistantMode) {
    currentState.activeRoleCardId = null;
  }
  currentState.aiSessionStarted = Boolean(
    source.aiSessionStarted && (currentState.activeRoleCardId || currentState.activeAssistantMode)
  );
  currentState.pendingOpeningBroadcast = Boolean(source.pendingOpeningBroadcast);
  currentState.selectedOpeningDialogueId = safeText(source.selectedOpeningDialogueId);
  const validRoleCardIds = new Set(currentState.roleCards.map((card) => card.id));
  currentState.roleCardRuntimeState = Object.fromEntries(
    Object.entries(normalizeRoleCardRuntimeStateMap(source.roleCardRuntimeState))
      .filter(([cardId]) => validRoleCardIds.has(cardId))
  );
  currentState.contextCompression = normalizeContextCompressionState(source.contextCompression);
  currentState.timeTracking = normalizeTimeTrackingState(mergeTimeTrackingProgress(
    normalizeTimeTrackingState(currentState.timeTracking),
    source.timeTracking && typeof source.timeTracking === "object"
      ? normalizeTimeTrackingState(source.timeTracking)
      : null,
    nowIso()
  ));
  currentState.discordPlayers = {
    ...normalizeDiscordPlayerState(source.discordPlayers),
    channelId,
    updatedAt: safeText(source.discordPlayers?.updatedAt)
  };
  currentState.turnState = normalizeTurnState(source.turnState, {
    ...currentState,
    conversation: source.conversation
  });
  currentState.conversation = normalizeConversationForClient(cloneData(source.conversation, []), {
    preserveInternalState: true,
    language: currentState.uiLanguage
  });
  currentState.lastDiscordChannelId = channelId;
  currentState.activeSavedSessionId = null;
}

function readConversationContextSnapshot(contextId = "") {
  const parsed = readJsonFile(getConversationContextFilePath(contextId));
  if (!parsed || parsed.version !== CONVERSATION_CONTEXT_STORAGE_VERSION || !parsed.snapshot) {
    return null;
  }
  updateConversationContextImageReferences(contextId, parsed.snapshot.conversation);
  return {
    metadata: normalizeConversationContextMetadata(parsed.metadata, contextId),
    snapshot: parsed.snapshot
  };
}

function writeConversationContextSnapshot(currentState, contextId = "", metadata = null) {
  const normalizedId = normalizeConversationContextId(contextId) || LOCAL_CONVERSATION_CONTEXT_ID;
  const snapshot = captureConversationContextSnapshot(currentState);
  updateConversationContextImageReferences(normalizedId, snapshot.conversation);
  writeJsonFile(getConversationContextFilePath(normalizedId), {
    version: CONVERSATION_CONTEXT_STORAGE_VERSION,
    contextId: normalizedId,
    metadata: normalizeConversationContextMetadata(metadata || currentState.conversationContextIndex?.[normalizedId], normalizedId),
    snapshot,
    updatedAt: nowIso()
  });
}

function rememberConversationContextMetadata(currentState, contextId = "", metadata = {}) {
  const normalizedId = normalizeConversationContextId(contextId);
  if (!normalizedId || normalizedId === LOCAL_CONVERSATION_CONTEXT_ID) {
    return;
  }
  currentState.conversationContextIndex = normalizeConversationContextIndex(currentState.conversationContextIndex);
  currentState.conversationContextIndex[normalizedId] = normalizeConversationContextMetadata({
    ...currentState.conversationContextIndex[normalizedId],
    ...metadata,
    updatedAt: nowIso()
  }, normalizedId);
}

function getConversationContextLabel(metadata = {}, language = UI_LANGUAGE_TRADITIONAL) {
  const text = (value) => localizeSystemText(value, language);
  if (metadata.id === LOCAL_CONVERSATION_CONTEXT_ID) {
    return text("本地對話");
  }
  if (metadata.type === "local") return metadata.channelName || text("本地頻道");
  if (metadata.type === "qq") {
    const userLabel = metadata.userName || safeText(metadata.qqUserOpenId).slice(0, 8) || text("未知使用者");
    return `${text("QQ 私聊")} · ${userLabel}`;
  }
  if (metadata.guildName && metadata.channelName) {
    return `${metadata.guildName} #${metadata.channelName}`;
  }
  if (metadata.userName) {
    return `${text("與")} ${metadata.userName} ${text("的私訊")}`;
  }
  return metadata.channelName || `${text("Discord 頻道")} ${metadata.channelId}`;
}

function listConversationContexts(currentState) {
  const language = normalizeUiLanguage(currentState.uiLanguage);
  const localMetadata = normalizeConversationContextMetadata({}, LOCAL_CONVERSATION_CONTEXT_ID);
  const namedContexts = Object.values(normalizeConversationContextIndex(currentState.conversationContextIndex))
    .sort((left, right) => safeText(right.updatedAt).localeCompare(safeText(left.updatedAt)));
  return [localMetadata, ...namedContexts].map((metadata) => {
    return {
      ...metadata,
      label: getConversationContextLabel(metadata, language)
    };
  });
}

function createLocalConversationContext(currentState, name) {
  const channelName = safeText(name);
  if (!channelName || Array.from(channelName).length > 40 || /[\r\n\u0000-\u001f\u007f]/u.test(channelName)) {
    return { ok: false, error: "頻道名稱須為 1 至 40 個字，不可換行。" };
  }
  const contextId = `local:${crypto.randomBytes(16).toString("hex")}`;
  const previousId = normalizeConversationContextId(currentState.selectedConversationContextId) || LOCAL_CONVERSATION_CONTEXT_ID;
  const snapshot = createEmptyConversationContextSnapshot(currentState, contextId);
  writeConversationContextSnapshot(currentState, previousId);
  rememberConversationContextMetadata(currentState, contextId, { channelName });
  applyConversationContextSnapshot(currentState, { ...snapshot, activeRoleCardId: null, activeAssistantMode: null }, contextId);
  currentState.selectedConversationContextId = contextId;
  saveState(currentState);
  return { ok: true, contextId };
}

function switchSelectedConversationContext(currentState, requestedContextId = "") {
  const contextId = normalizeConversationContextId(requestedContextId);
  if (!contextId) {
    return { ok: false, error: "對話故事 ID 無效。" };
  }
  if (
    contextId !== LOCAL_CONVERSATION_CONTEXT_ID &&
    !currentState.conversationContextIndex?.[contextId]
  ) {
    return { ok: false, error: "找不到這個對話故事。" };
  }
  const currentContextId = normalizeConversationContextId(currentState.selectedConversationContextId) ||
    LOCAL_CONVERSATION_CONTEXT_ID;
  if (contextId === currentContextId) {
    return { ok: true };
  }
  writeConversationContextSnapshot(
    currentState,
    currentContextId,
    currentState.conversationContextIndex?.[currentContextId]
  );
  const stored = readConversationContextSnapshot(contextId);
  if (!stored?.snapshot && contextId !== LOCAL_CONVERSATION_CONTEXT_ID) {
    return { ok: false, error: "這個故事的資料檔不存在，未建立空白故事以免覆蓋原資料。" };
  }
  applyConversationContextSnapshot(
    currentState,
    stored?.snapshot || createEmptyConversationContextSnapshot(currentState, contextId),
    contextId
  );
  currentState.selectedConversationContextId = contextId;
  saveState(currentState);
  return { ok: true };
}

function hasStoredConversationContext(currentState, contextId = "") {
  const normalizedId = normalizeConversationContextId(contextId);
  if (!normalizedId) {
    return false;
  }
  if (normalizedId === LOCAL_CONVERSATION_CONTEXT_ID) {
    return true;
  }
  return Boolean(currentState.conversationContextIndex?.[normalizedId]) ||
    fs.existsSync(getConversationContextFilePath(normalizedId));
}

function deleteConversationContext(currentState, requestedContextId = "") {
  const contextId = normalizeConversationContextId(requestedContextId);
  if (!contextId) {
    return { ok: false, status: 400, error: "對話故事 ID 無效。" };
  }
  if (contextId === LOCAL_CONVERSATION_CONTEXT_ID) {
    return { ok: false, status: 400, error: "本地對話不可刪除。" };
  }
  if (!hasStoredConversationContext(currentState, contextId)) {
    return { ok: false, status: 404, error: "找不到這個對話故事。" };
  }

  const selectedContextId = normalizeConversationContextId(currentState.selectedConversationContextId) ||
    LOCAL_CONVERSATION_CONTEXT_ID;
  if (selectedContextId === contextId) {
    const localContext = readConversationContextSnapshot(LOCAL_CONVERSATION_CONTEXT_ID);
    applyConversationContextSnapshot(
      currentState,
      localContext?.snapshot || createEmptyConversationContextSnapshot(
        currentState,
        LOCAL_CONVERSATION_CONTEXT_ID
      ),
      LOCAL_CONVERSATION_CONTEXT_ID
    );
    currentState.selectedConversationContextId = LOCAL_CONVERSATION_CONTEXT_ID;
  }

  currentState.conversationContextIndex = normalizeConversationContextIndex(currentState.conversationContextIndex);
  delete currentState.conversationContextIndex[contextId];
  fs.rmSync(getConversationContextFilePath(contextId), { force: true });
  conversationImageReferencesByContext.delete(contextId);
  saveState(currentState);
  return { ok: true, contextId, selectedContextId: currentState.selectedConversationContextId };
}

async function deleteDiscordConversationContextForChannel(channelId = "", reason = "") {
  const contextId = getDiscordConversationContextId(channelId);
  if (!contextId || !hasStoredConversationContext(state, contextId)) {
    return false;
  }
  requestStopActiveGeneration(contextId);
  cancelDiscordArchiveReplays("", channelId);
  const result = await withStateLock(() => deleteConversationContext(state, contextId));
  if (result.ok) {
    console.log(`[Discord] 已清除${reason ? `${reason}的` : ""}頻道故事並釋放 Key：${channelId}`);
  }
  return result.ok;
}

function ensureSavedSessionsDir() {
  fs.mkdirSync(SAVED_SESSIONS_DIR, { recursive: true });
}

function getSavedSessionDataFileName(sessionId = "") {
  const normalizedId = safeText(sessionId).replace(/[^a-zA-Z0-9_-]/g, "_") || "unknown";
  return `${normalizedId}.json`;
}

function getSavedSessionDataFilePath(sessionOrId) {
  const sessionId = typeof sessionOrId === "string" ? sessionOrId : sessionOrId?.id;
  ensureSavedSessionsDir();
  return path.join(SAVED_SESSIONS_DIR, getSavedSessionDataFileName(sessionId));
}

function normalizeConversationImageFileName(value = "") {
  const fileName = safeText(value);
  return /^[a-zA-Z0-9_-]+\.(?:png|webp|jpe?g)$/u.test(fileName) ? fileName : "";
}

function normalizeSavedSessionImageDirectoryName(value = "") {
  return safeText(value).replace(/[^a-zA-Z0-9_-]/gu, "_") || "unknown";
}

function ensureCurrentConversationImagesDir() {
  fs.mkdirSync(CURRENT_CONVERSATION_IMAGES_DIR, { recursive: true });
}

function getCurrentConversationImageFilePath(fileName = "") {
  const normalized = normalizeConversationImageFileName(fileName);
  return normalized ? path.join(CURRENT_CONVERSATION_IMAGES_DIR, normalized) : "";
}

function getSavedSessionImagesDir(sessionId = "") {
  return path.join(SAVED_SESSION_IMAGES_DIR, normalizeSavedSessionImageDirectoryName(sessionId));
}

function getSavedSessionImageFilePath(sessionId = "", fileName = "") {
  const normalized = normalizeConversationImageFileName(fileName);
  return normalized ? path.join(getSavedSessionImagesDir(sessionId), normalized) : "";
}

function decodeConversationImageUrlSegment(value = "") {
  try {
    return decodeURIComponent(value);
  } catch {
    return "";
  }
}

function parseConversationImageUrl(value = "") {
  const imageUrl = safeText(value);
  let match = imageUrl.match(/^\/api\/conversation-images\/([^/?#]+)$/u);
  if (match) {
    const fileName = normalizeConversationImageFileName(decodeConversationImageUrlSegment(match[1]));
    return fileName
      ? { type: "current", sessionId: "", fileName, filePath: getCurrentConversationImageFilePath(fileName) }
      : null;
  }
  match = imageUrl.match(/^\/api\/sessions\/([^/?#]+)\/images\/([^/?#]+)$/u);
  if (!match) {
    return null;
  }
  const sessionId = decodeConversationImageUrlSegment(match[1]);
  const fileName = normalizeConversationImageFileName(decodeConversationImageUrlSegment(match[2]));
  return fileName
    ? { type: "session", sessionId, fileName, filePath: getSavedSessionImageFilePath(sessionId, fileName) }
    : null;
}

function rewriteConversationImageUrls(value, rewrite, seen = new WeakSet()) {
  if (!value || typeof value !== "object") {
    return value;
  }
  if (seen.has(value)) {
    return value;
  }
  seen.add(value);
  if (Array.isArray(value)) {
    value.forEach((item) => rewriteConversationImageUrls(item, rewrite, seen));
    return value;
  }
  if (typeof value.imageUrl === "string") {
    value.imageUrl = rewrite(value.imageUrl);
  }
  Object.values(value).forEach((item) => rewriteConversationImageUrls(item, rewrite, seen));
  return value;
}

function saveCurrentConversationImage(image = {}) {
  const parsed = parseImageDataUrl(image.dataUrl || image.imageDataUrl || "");
  if (!parsed) {
    throw new Error("對話圖片格式不正確。");
  }
  const id = newId("conversation_img");
  const storedFileName = id + "." + getImageExtensionFromMime(parsed.mimeType);
  ensureCurrentConversationImagesDir();
  fs.writeFileSync(getCurrentConversationImageFilePath(storedFileName), parsed.buffer);
  return {
    id,
    fileName: safeText(image.fileName) || storedFileName,
    mimeType: parsed.mimeType,
    imageUrl: "/api/conversation-images/" + encodeURIComponent(storedFileName)
  };
}

function archiveConversationImagesForSavedSession(snapshot = {}, sessionId = "") {
  const archivedSnapshot = cloneData(snapshot, {});
  const targetDir = getSavedSessionImagesDir(sessionId);
  fs.rmSync(targetDir, { recursive: true, force: true });
  try {
    rewriteConversationImageUrls(archivedSnapshot, (imageUrl) => {
      const reference = parseConversationImageUrl(imageUrl);
      if (!reference || !fs.existsSync(reference.filePath)) {
        return imageUrl;
      }
      fs.mkdirSync(targetDir, { recursive: true });
      fs.copyFileSync(reference.filePath, getSavedSessionImageFilePath(sessionId, reference.fileName));
      return "/api/sessions/" + encodeURIComponent(sessionId) + "/images/" + encodeURIComponent(reference.fileName);
    });
    return archivedSnapshot;
  } catch (error) {
    fs.rmSync(targetDir, { recursive: true, force: true });
    throw error;
  }
}

function restoreSavedSessionImagesToCurrentConversation(snapshot = {}) {
  const runtimeSnapshot = cloneData(snapshot, {});
  rewriteConversationImageUrls(runtimeSnapshot, (imageUrl) => {
    const reference = parseConversationImageUrl(imageUrl);
    if (!reference || reference.type !== "session" || !fs.existsSync(reference.filePath)) {
      return imageUrl;
    }
    ensureCurrentConversationImagesDir();
    fs.copyFileSync(reference.filePath, getCurrentConversationImageFilePath(reference.fileName));
    return "/api/conversation-images/" + encodeURIComponent(reference.fileName);
  });
  return runtimeSnapshot;
}

function collectCurrentConversationImageReferences(conversation = []) {
  const referenced = new Set();
  rewriteConversationImageUrls(conversation, (imageUrl) => {
    const reference = parseConversationImageUrl(imageUrl);
    if (reference?.type === "current") {
      referenced.add(reference.fileName);
    }
    return imageUrl;
  });
  return referenced;
}

function updateConversationContextImageReferences(contextId = "", conversation = []) {
  const normalizedId = normalizeConversationContextId(contextId) || LOCAL_CONVERSATION_CONTEXT_ID;
  conversationImageReferencesByContext.set(
    normalizedId,
    collectCurrentConversationImageReferences(conversation)
  );
}

function ensureConversationImageReferenceIndex() {
  if (conversationImageReferenceIndexInitialized) {
    return;
  }
  conversationImageReferenceIndexInitialized = true;
  if (!fs.existsSync(CONVERSATION_CONTEXTS_DIR)) {
    return;
  }
  try {
    fs.readdirSync(CONVERSATION_CONTEXTS_DIR, { withFileTypes: true }).forEach((entry) => {
      if (!entry.isFile() || !/^[a-zA-Z0-9_-]+\.json$/u.test(entry.name)) {
        return;
      }
      const parsed = readJsonFile(path.join(CONVERSATION_CONTEXTS_DIR, entry.name));
      const contextId = normalizeConversationContextId(parsed?.contextId);
      if (contextId && Array.isArray(parsed?.snapshot?.conversation)) {
        updateConversationContextImageReferences(contextId, parsed.snapshot.conversation);
      }
    });
  } catch (error) {
    console.warn("建立對話圖片引用索引失敗：" + (safeText(error?.message) || "未知錯誤"));
  }
}

function cleanupCurrentConversationImagesByReferences(referenced = new Set()) {
  if (!fs.existsSync(CURRENT_CONVERSATION_IMAGES_DIR)) {
    return;
  }
  try {
    fs.readdirSync(CURRENT_CONVERSATION_IMAGES_DIR, { withFileTypes: true }).forEach((entry) => {
      if (entry.isFile() && normalizeConversationImageFileName(entry.name) && !referenced.has(entry.name)) {
        fs.unlinkSync(path.join(CURRENT_CONVERSATION_IMAGES_DIR, entry.name));
      }
    });
  } catch (error) {
    console.warn("清理未保存的對話圖片失敗：" + (safeText(error?.message) || "未知錯誤"));
  }
}

function cleanupCurrentConversationImagesAcrossContexts(currentState) {
  ensureConversationImageReferenceIndex();
  const currentContextId = normalizeConversationContextId(
    activeConversationExecutionContextId || currentState?.selectedConversationContextId
  ) || LOCAL_CONVERSATION_CONTEXT_ID;
  updateConversationContextImageReferences(currentContextId, currentState?.conversation);
  const referenced = new Set();
  conversationImageReferencesByContext.forEach((fileNames) => {
    for (const fileName of fileNames) {
      referenced.add(fileName);
    }
  });
  cleanupCurrentConversationImagesByReferences(referenced);
}

function deleteSavedSessionImages(sessionId = "") {
  fs.rmSync(getSavedSessionImagesDir(sessionId), { recursive: true, force: true });
}

function readSavedSessionExternalData(session) {
  const fallback = {
    conversation: Array.isArray(session?.snapshot?.conversation)
      ? cloneData(session.snapshot.conversation, [])
      : [],
    aiLogs: Array.isArray(session?.snapshot?.aiLogs)
      ? cloneData(session.snapshot.aiLogs, [])
      : []
  };
  try {
    const filePath = getSavedSessionDataFilePath(session);
    if (!fs.existsSync(filePath)) {
      return fallback;
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (parsed?.snapshot && typeof parsed.snapshot === "object") {
      return {
        snapshot: cloneData(parsed.snapshot, {}),
        conversation: [],
        aiLogs: []
      };
    }
    return {
      snapshot: null,
      conversation: Array.isArray(parsed.conversation)
        ? cloneData(parsed.conversation, [])
        : fallback.conversation,
      aiLogs: Array.isArray(parsed.aiLogs)
        ? parsed.aiLogs.map((entry) => normalizeAiLog(entry))
        : fallback.aiLogs
    };
  } catch (error) {
    console.warn(`讀取存檔對話分離檔失敗：${safeText(error?.message) || "未知錯誤"}`);
    return { snapshot: null, ...fallback };
  }
}

function writeSavedSessionExternalData(sessionOrId, snapshot = {}) {
  const sessionId = typeof sessionOrId === "string" ? sessionOrId : sessionOrId?.id;
  if (!sessionId) {
    return;
  }
  const snapshotForStorage = cloneData(snapshot, {});
  const compactedAiLogs = compactAiLogsForStorage(snapshotForStorage.aiLogs);
  snapshotForStorage.aiLogs = compactedAiLogs.logs;
  snapshotForStorage.aiLogContentStore = compactedAiLogs.contentStore;
  const payload = {
    version: SAVED_SESSION_STORAGE_VERSION,
    ...(typeof sessionOrId === "object" && sessionOrId
      ? {
          metadata: {
            id: sessionId,
            name: safeText(sessionOrId.name),
            status: safeText(sessionOrId.status) === "archived" ? "archived" : "active",
            roleCardId: safeText(sessionOrId.roleCardId) || null,
            roleCardName: safeText(sessionOrId.roleCardName),
            assistantMode: normalizeAssistantMode(sessionOrId.assistantMode),
            messageCount: Array.isArray(snapshotForStorage.conversation)
              ? snapshotForStorage.conversation.length
              : Math.max(0, Number.parseInt(sessionOrId.messageCount, 10) || 0),
            aiLogCount: Array.isArray(snapshotForStorage.aiLogs)
              ? snapshotForStorage.aiLogs.length
              : Math.max(0, Number.parseInt(sessionOrId.aiLogCount, 10) || 0),
            createdAt: safeText(sessionOrId.createdAt),
            updatedAt: safeText(sessionOrId.updatedAt) || nowIso()
          }
        }
      : {}),
    snapshot: snapshotForStorage,
    updatedAt: nowIso()
  };
  writeJsonFile(getSavedSessionDataFilePath(sessionId), payload);
}

function migrateSavedSessionStorageFiles() {
  ensureSavedSessionsDir();
  let migratedCount = 0;
  try {
    fs.readdirSync(SAVED_SESSIONS_DIR, { withFileTypes: true }).forEach((entry) => {
      if (!entry.isFile() || !/^[a-zA-Z0-9_-]+\.json$/u.test(entry.name)) {
        return;
      }
      const filePath = path.join(SAVED_SESSIONS_DIR, entry.name);
      const parsed = readJsonFile(filePath);
      if (!parsed || (Number(parsed.version) >= SAVED_SESSION_STORAGE_VERSION && parsed.snapshot)) {
        return;
      }
      const snapshot = cloneData(
        parsed.snapshot && typeof parsed.snapshot === "object" ? parsed.snapshot : parsed,
        {}
      );
      snapshot.aiLogs = expandAiLogsFromStorage(snapshot.aiLogs, snapshot.aiLogContentStore)
        .map((item) => normalizeAiLog(item));
      delete snapshot.aiLogContentStore;
      const sessionId = entry.name.slice(0, -".json".length);
      writeSavedSessionExternalData(sessionId, snapshot);
      migratedCount += 1;
    });
  } catch (error) {
    console.warn(`對話存檔分塊遷移失敗：${safeText(error?.message) || "未知錯誤"}`);
  }
  return migratedCount;
}

function inferSavedSessionRoleCardId(snapshot = {}) {
  const directId = safeText(snapshot.activeRoleCardId);
  if (directId) {
    return directId;
  }
  const runtimeIds = Object.keys(normalizeRoleCardRuntimeStateMap(snapshot.roleCardRuntimeState));
  if (runtimeIds.length === 1) {
    return runtimeIds[0];
  }
  const conversation = Array.isArray(snapshot.conversation) ? snapshot.conversation : [];
  for (let index = conversation.length - 1; index >= 0; index -= 1) {
    const message = conversation[index];
    const checkpointId = safeText(
      message?.stateAfterTurnSnapshot?.activeRoleCardId ||
      message?.stateBeforeTurnSnapshot?.activeRoleCardId ||
      message?.extra?.stateAfterTurnSnapshot?.activeRoleCardId ||
      message?.extra?.stateBeforeTurnSnapshot?.activeRoleCardId
    );
    if (checkpointId) {
      return checkpointId;
    }
  }
  return "";
}

function reconcileSavedSessionIndexFromStorage(currentState) {
  ensureSavedSessionsDir();
  const existingIds = new Set(
    (Array.isArray(currentState.savedSessions) ? currentState.savedSessions : [])
      .map((session) => safeText(session?.id))
      .filter(Boolean)
  );
  let recoveredCount = 0;
  try {
    const entries = fs.readdirSync(SAVED_SESSIONS_DIR, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /^[a-zA-Z0-9_-]+\.json$/u.test(entry.name))
      .map((entry) => {
        const filePath = path.join(SAVED_SESSIONS_DIR, entry.name);
        return { entry, filePath, stat: fs.statSync(filePath) };
      })
      .sort((left, right) => left.stat.mtimeMs - right.stat.mtimeMs);
    entries.forEach(({ entry, filePath, stat }) => {
      const sessionId = entry.name.slice(0, -".json".length);
      if (existingIds.has(sessionId)) {
        return;
      }
      const parsed = readJsonFile(filePath);
      const snapshot = parsed?.snapshot && typeof parsed.snapshot === "object"
        ? cloneData(parsed.snapshot, {})
        : null;
      if (!snapshot) {
        console.warn(`略過無法辨識的對話存檔：${entry.name}`);
        return;
      }
      snapshot.aiLogs = expandAiLogsFromStorage(snapshot.aiLogs, snapshot.aiLogContentStore)
        .map((entry) => normalizeAiLog(entry));
      delete snapshot.aiLogContentStore;
      const storedMetadata = parsed.metadata && typeof parsed.metadata === "object"
        ? parsed.metadata
        : {};
      const roleCardId = safeText(storedMetadata.roleCardId) || inferSavedSessionRoleCardId(snapshot);
      const roleCard = currentState.roleCards.find((card) => safeText(card?.id) === roleCardId);
      const assistantMode = normalizeAssistantMode(
        storedMetadata.assistantMode || snapshot.activeAssistantMode
      );
      const assistantCard = getAssistantCardById(currentState, assistantMode);
      const createdAt = safeText(storedMetadata.createdAt) || stat.birthtime.toISOString();
      const updatedAt = safeText(storedMetadata.updatedAt) || safeText(parsed.updatedAt) || stat.mtime.toISOString();
      const session = createSavedSessionMetadata({
        ...storedMetadata,
        id: sessionId,
        roleCardId,
        assistantMode,
        roleCardName: safeText(storedMetadata.roleCardName) ||
          safeText(assistantCard?.name) ||
          safeText(roleCard?.name) ||
          "未指定角色卡",
        createdAt,
        updatedAt
      }, snapshot, currentState.savedSessions.length);
      currentState.savedSessions.push(session);
      existingIds.add(sessionId);
      writeSavedSessionExternalData(session, snapshot);
      recoveredCount += 1;
    });
  } catch (error) {
    console.warn(`重建對話存檔索引失敗：${safeText(error?.message) || "未知錯誤"}`);
  }
  return recoveredCount;
}

function materializeSavedSessionSnapshot(session) {
  const externalData = readSavedSessionExternalData(session);
  if (externalData.snapshot) {
    return externalData.snapshot;
  }
  const snapshot = cloneData(session?.snapshot, {});
  snapshot.conversation = externalData.conversation;
  snapshot.aiLogs = externalData.aiLogs;
  return snapshot;
}

function createSavedSessionMetadata(source, snapshot, index = 0) {
  const now = nowIso();
  const roleCardId = safeText(source?.roleCardId) || safeText(snapshot?.activeRoleCardId) || null;
  const roleCard = Array.isArray(snapshot?.roleCards)
    ? snapshot.roleCards.find((card) => safeText(card?.id) === roleCardId)
    : null;
  const assistantMode = normalizeAssistantMode(source?.assistantMode || snapshot?.activeAssistantMode);
  const assistantCard = assistantMode ? getAssistantCardById(snapshot, assistantMode) : null;
  const id = safeText(source?.id) || newId("session");
  return {
    storageVersion: SAVED_SESSION_STORAGE_VERSION,
    id,
    name: safeText(source?.name) || `對話存檔 ${index + 1}`,
    status: safeText(source?.status) === "archived" ? "archived" : "active",
    dataFile: getSavedSessionDataFileName(id),
    roleCardId,
    roleCardName: safeText(source?.roleCardName) || safeText(assistantCard?.name) || safeText(roleCard?.name) || "未指定角色卡",
    assistantMode,
    messageCount: Array.isArray(snapshot?.conversation) ? snapshot.conversation.length : 0,
    aiLogCount: Array.isArray(snapshot?.aiLogs) ? snapshot.aiLogs.length : 0,
    createdAt: safeText(source?.createdAt) || now,
    updatedAt: safeText(source?.updatedAt) || now
  };
}

function normalizeSavedSession(rawSession, index) {
  const source = rawSession && typeof rawSession === "object" ? rawSession : {};
  if (Number(source.storageVersion) >= SAVED_SESSION_STORAGE_VERSION && !source.snapshot) {
    const id = safeText(source.id) || newId("session");
    return {
      storageVersion: SAVED_SESSION_STORAGE_VERSION,
      id,
      name: safeText(source.name) || `對話存檔 ${index + 1}`,
      status: safeText(source.status) === "archived" ? "archived" : "active",
      dataFile: getSavedSessionDataFileName(id),
      roleCardId: safeText(source.roleCardId) || null,
      roleCardName: safeText(source.roleCardName) || "未指定角色卡",
      assistantMode: normalizeAssistantMode(source.assistantMode),
      messageCount: Math.max(0, Number.parseInt(source.messageCount, 10) || 0),
      aiLogCount: Math.max(0, Number.parseInt(source.aiLogCount, 10) || 0),
      createdAt: safeText(source.createdAt) || nowIso(),
      updatedAt: safeText(source.updatedAt) || nowIso()
    };
  }

  const normalizedState = createDefaultState();
  const id = safeText(source.id) || newId("session");
  const snapshot = source.snapshot && typeof source.snapshot === "object" ? source.snapshot : source;
  const fullSnapshotSource = materializeSavedSessionSnapshot({ ...source, id, snapshot });
  applyRuntimeSnapshot(normalizedState, fullSnapshotSource);
  const migratedActiveRole = normalizedState.roleCards.find((card) => card.id === normalizedState.activeRoleCardId);
  const migratedAssistant = getAssistantCardById(normalizedState, normalizedState.activeAssistantMode);
  const conversationSnapshot = captureSavedConversationSnapshot(normalizedState);
  writeSavedSessionExternalData(id, conversationSnapshot);
  savedSessionStorageMigrated = true;
  return createSavedSessionMetadata({
    ...source,
    id,
    roleCardName: safeText(source.roleCardName)
      || safeText(migratedAssistant?.name)
      || safeText(migratedActiveRole?.name)
      || "未指定角色卡"
  }, conversationSnapshot, index);
}

function buildSavedSessionSummary(session) {
  return {
    id: session.id,
    name: session.name,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    roleCardId: session.roleCardId || null,
    roleCardName: safeText(session.roleCardName) || "未指定角色卡",
    assistantMode: normalizeAssistantMode(session.assistantMode),
    messageCount: Math.max(0, Number.parseInt(session.messageCount, 10) || 0)
  };
}

function normalizeConversationForClient(conversation = [], options = {}) {
  const preserveInternalState = options.preserveInternalState === true;
  const language = options.language
    ? normalizeUiLanguage(options.language)
    : getUiLanguage();
  return (Array.isArray(conversation) ? conversation : []).map((message) => {
    const normalizedMessage = message?.role === "assistant"
      ? {
          ...message,
          content: finalizeAssistantOutputContent(message.content, { language }).content,
          autoTimeWarning: getAssistantAutoTimeWarning(message)
        }
      : message;
    if (preserveInternalState || !normalizedMessage || typeof normalizedMessage !== "object") {
      return normalizedMessage;
    }
    const {
      stateBeforeTurnSnapshot: _stateBeforeTurnSnapshot,
      stateAfterTurnSnapshot: _stateAfterTurnSnapshot,
      modelContent: _modelContent,
      baseModelContent: _baseModelContent,
      basePrompt: _basePrompt,
      triggeredLorebooks: _triggeredLorebooks,
      imageAnalysis: _imageAnalysis,
      discordReplyMessageIds: _discordReplyMessageIds,
      discordMessageId: _discordMessageId,
      ...clientMessage
    } = normalizedMessage;
    if (clientMessage.extra && typeof clientMessage.extra === "object") {
      const {
        stateBeforeTurnSnapshot: _extraStateBeforeTurnSnapshot,
        stateAfterTurnSnapshot: _extraStateAfterTurnSnapshot,
        modelContent: _extraModelContent,
        baseModelContent: _extraBaseModelContent,
        basePrompt: _extraBasePrompt,
        triggeredLorebooks: _extraTriggeredLorebooks,
        imageAnalysis: _extraImageAnalysis,
        discordReplyMessageIds: _extraDiscordReplyMessageIds,
        discordMessageId: _extraDiscordMessageId,
        ...clientExtra
      } = clientMessage.extra;
      clientMessage.extra = clientExtra;
    }
    return clientMessage;
  });
}

function buildSavedSessionDetail(session) {
  const snapshot = materializeSavedSessionSnapshot(session);
  return {
    ...buildSavedSessionSummary(session),
    conversation: normalizeConversationForClient(snapshot.conversation),
    aiLogCount: Math.max(0, Number.parseInt(session.aiLogCount, 10) || 0)
  };
}

function listSavedSessionSummaries(currentState) {
  return currentState.savedSessions.map((session) => buildSavedSessionSummary(session));
}

function getSavedSessionById(currentState, sessionId) {
  return currentState.savedSessions.find((session) => session.id === sessionId) || null;
}

function createSavedSessionFromCurrentState(currentState, nameInput = "") {
  const now = nowIso();
  const sessionId = newId("session");
  const snapshotSource = archiveConversationImagesForSavedSession(
    captureSavedConversationSnapshot(currentState),
    sessionId
  );
  const activeRoleCard = currentState.roleCards.find((card) => card.id === currentState.activeRoleCardId);
  const activeAssistant = getAssistantCardById(currentState, currentState.activeAssistantMode);
  const sessionSource = {
    id: sessionId,
    name: safeText(nameInput) || `對話存檔 ${currentState.savedSessions.length + 1}`,
    status: "active",
    roleCardName: safeText(activeAssistant?.name) || safeText(activeRoleCard?.name) || "未指定角色卡",
    createdAt: now,
    updatedAt: now
  };
  const session = createSavedSessionMetadata(sessionSource, snapshotSource, currentState.savedSessions.length);
  try {
    writeSavedSessionExternalData(session, snapshotSource);
  } catch (error) {
    deleteSavedSessionImages(sessionId);
    throw error;
  }
  currentState.savedSessions.push(session);
  currentState.activeSavedSessionId = null;
  return session;
}

function loadSavedSessionIntoRuntime(currentState, sessionId) {
  const session = getSavedSessionById(currentState, sessionId);
  if (!session) {
    return null;
  }
  const snapshot = restoreSavedSessionImagesToCurrentConversation(
    materializeSavedSessionSnapshot(session)
  );
  applySavedConversationSnapshot(currentState, snapshot);
  sanitizeImageGenerationCompressionState(currentState);
  currentState.activeSavedSessionId = null;
  return session;
}

function deleteSavedSession(currentState, sessionId) {
  const index = currentState.savedSessions.findIndex((session) => session.id === sessionId);
  if (index < 0) {
    return null;
  }
  const [deleted] = currentState.savedSessions.splice(index, 1);
  try {
    const filePath = getSavedSessionDataFilePath(deleted);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (error) {
    console.warn(`刪除存檔對話分離檔失敗：${safeText(error?.message) || "未知錯誤"}`);
  }
  deleteSavedSessionImages(deleted.id);
  currentState.activeSavedSessionId = null;
  return deleted;
}

function deleteRoleCard(currentState, cardId) {
  const index = currentState.roleCards.findIndex((card) => card.id === cardId);
  if (index < 0) {
    return null;
  }

  const [deleted] = currentState.roleCards.splice(index, 1);
  if (currentState.roleCardRuntimeState && typeof currentState.roleCardRuntimeState === "object") {
    delete currentState.roleCardRuntimeState[cardId];
  }
  if (currentState.activeRoleCardId === cardId) {
    currentState.activeRoleCardId = null;
    currentState.aiSessionStarted = false;
    currentState.pendingOpeningBroadcast = false;
    currentState.lastDiscordChannelId = "";
    resetConversationProgress(currentState);
    resetGeneratedBackendContextPreservingManual(currentState);
  }
  return deleted;
}

function startAssistantCard(currentState, assistantId) {
  const assistant = getAssistantCardById(currentState, assistantId);
  if (!assistant) {
    return null;
  }
  currentState.activeRoleCardId = null;
  currentState.activeAssistantMode = assistant.id;
  currentState.activeSavedSessionId = null;
  currentState.aiSessionStarted = true;
  currentState.pendingOpeningBroadcast = false;
  currentState.selectedOpeningDialogueId = "";
  currentState.lastDiscordChannelId = "";
  resetDiscordPlayerAssignments(currentState, "");
  resetConversationProgress(currentState, { resetTimeTracking: false });
  currentState.roleCardRuntimeState = {};
  resetGeneratedBackendContextPreservingManual(currentState);
  return assistant;
}

function appendAssistantOpeningMessage(currentState, assistant, extra = {}) {
  const openingDialogue = safeText(assistant?.openingDialogue);
  if (!openingDialogue) {
    return null;
  }
  const openingMessage = createMessageRecord({
    role: "assistant",
    content: openingDialogue,
    source: "opening",
    extra: {
      assistantCardId: safeText(assistant?.id),
      ...extra,
      stateAfterTurnSnapshot: captureNarrativeCheckpoint(currentState)
    }
  });
  appendConversationMessage(openingMessage);
  return openingMessage;
}

function deleteAssistantCard(currentState, assistantId) {
  const normalizedId = normalizeAssistantMode(assistantId);
  if (!normalizedId || normalizedId === CHARACTER_CARD_CREATION_ASSISTANT_MODE) {
    return null;
  }
  currentState.assistantCards = normalizeAssistantCards(currentState.assistantCards);
  const index = currentState.assistantCards.findIndex((card) => card.id === normalizedId);
  if (index < 0) {
    return null;
  }
  const [deleted] = currentState.assistantCards.splice(index, 1);
  if (currentState.activeAssistantMode === normalizedId) {
    currentState.activeAssistantMode = null;
    currentState.aiSessionStarted = false;
    currentState.pendingOpeningBroadcast = false;
    currentState.lastDiscordChannelId = "";
    resetConversationProgress(currentState, { resetTimeTracking: false });
    resetGeneratedBackendContextPreservingManual(currentState);
  }
  return deleted;
}

function normalizePlainText(input, fallback = "") {
  if (typeof input === "string") {
    return input.trim();
  }
  if (input === null || input === undefined) {
    return fallback;
  }
  return String(input).trim();
}

function clampNumber(value, fallback, min, max) {
  const number = Number(value);
  const result = Number.isFinite(number) ? number : fallback;
  return Math.min(max, Math.max(min, result));
}

function clampInteger(value, fallback, min, max) {
  return Math.floor(clampNumber(value, fallback, min, max));
}

function stripDataUrlPrefix(value = "") {
  const text = normalizePlainText(value);
  const match = text.match(/^data:[^;]+;base64,(.+)$/iu);
  return match ? match[1] : text;
}

function parseImageDataUrl(dataUrl = "") {
  const match = normalizePlainText(dataUrl).match(/^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/iu);
  if (!match) {
    return null;
  }
  return {
    mimeType: match[1].toLowerCase(),
    buffer: Buffer.from(match[2].replace(/\s+/g, ""), "base64")
  };
}

function getNovelAiToken() {
  return envFirstText([
    "NOVELAI_API_TOKEN",
    "NOVELAI_ACCESS_TOKEN",
    "NOVELAI_TOKEN",
    "NAI_API_TOKEN"
  ], "");
}

function getNovelAiImageApiBaseUrl() {
  return envFirstText(["NOVELAI_IMAGE_API_BASE_URL"], NOVELAI_IMAGE_API_DEFAULT_BASE_URL).replace(/\/+$/u, "");
}

function getNovelAiPrimaryApiBaseUrl() {
  return envFirstText(["NOVELAI_PRIMARY_API_BASE_URL"], NOVELAI_PRIMARY_API_DEFAULT_BASE_URL).replace(/\/+$/u, "");
}

function getNovelAiAuthHeaders() {
  const token = getNovelAiToken();
  if (!token) {
    throw new Error("尚未在環境設定加入 NOVELAI_API_TOKEN。");
  }
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    Origin: "https://novelai.net",
    Referer: "https://novelai.net/"
  };
}

async function fetchWithTimeout(url, options = {}, timeoutMs = NOVELAI_REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1000, timeoutMs));
  try {
    return await fetchModelApi(url, {
      ...options,
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }
}

async function readNovelAiErrorResponse(response) {
  const text = await response.text().catch(() => "");
  if (!text) {
    return `NovelAI 請求失敗 (${response.status})。`;
  }
  try {
    const data = JSON.parse(text);
    return data?.message || data?.error || data?.detail || text;
  } catch {
    return text;
  }
}

async function fetchNovelAiJson(pathname, options = {}) {
  const response = await fetchWithTimeout(`${getNovelAiPrimaryApiBaseUrl()}${pathname}`, {
    method: options.method || "GET",
    headers: {
      ...getNovelAiAuthHeaders(),
      ...(options.headers || {})
    },
    body: options.body
  });
  if (!response.ok) {
    throw new Error(await readNovelAiErrorResponse(response));
  }
  return response.json();
}

async function getNovelAiStatus() {
  const configured = Boolean(getNovelAiToken());
  if (!configured) {
    return {
      configured: false,
      ok: false,
      error: "尚未設定 NOVELAI_API_TOKEN。"
    };
  }

  try {
    let subscription;
    try {
      subscription = await fetchNovelAiJson("/user/subscription");
    } catch {
      const userData = await fetchNovelAiJson("/user/data");
      subscription = userData?.subscription || userData;
    }
    const trainingStepsLeft = subscription?.trainingStepsLeft || {};
    const fixed = Number(trainingStepsLeft.fixedTrainingStepsLeft || 0);
    const purchased = Number(trainingStepsLeft.purchasedTrainingSteps || 0);
    return {
      configured: true,
      ok: true,
      remainingAnlas: (Number.isFinite(fixed) ? fixed : 0) + (Number.isFinite(purchased) ? purchased : 0),
      fixedAnlas: Number.isFinite(fixed) ? fixed : 0,
      purchasedAnlas: Number.isFinite(purchased) ? purchased : 0,
      tier: Number(subscription?.tier || 0) || 0,
      active: Boolean(subscription?.active),
      expiresAt: subscription?.expiresAt || null,
      perks: subscription?.perks || {}
    };
  } catch (error) {
    return {
      configured: true,
      ok: false,
      error: error.message || "無法取得 NovelAI 餘額。"
    };
  }
}

function normalizeNovelAiCharacters(value = []) {
  return (Array.isArray(value) ? value : [])
    .map((item, index) => {
      const prompt = normalizePlainText(item?.prompt || item?.char_caption || item?.caption);
      const negativePrompt = normalizePlainText(item?.negativePrompt || item?.negative_prompt || item?.uc);
      const x = Number(item?.x ?? item?.center?.x ?? item?.centers?.[0]?.x);
      const y = Number(item?.y ?? item?.center?.y ?? item?.centers?.[0]?.y);
      return {
        id: normalizePlainText(item?.id) || `character_${index + 1}`,
        name: normalizePlainText(item?.name) || `Character ${index + 1}`,
        prompt,
        negativePrompt,
        enabled: item?.enabled !== false,
        x: Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0.5,
        y: Number.isFinite(y) ? Math.min(1, Math.max(0, y)) : 0.5
      };
    })
    .filter((item) => item.prompt || item.negativePrompt);
}

function normalizeNovelAiReferenceImages(value = [], defaults = {}) {
  return (Array.isArray(value) ? value : [])
    .map((item, index) => {
      const image = stripDataUrlPrefix(item?.image || item?.dataUrl || item?.baseImage);
      return {
        id: normalizePlainText(item?.id) || `reference_${index + 1}`,
        name: normalizePlainText(item?.name || item?.fileName) || `Reference ${index + 1}`,
        image,
        enabled: item?.enabled !== false,
        strength: clampNumber(
          item?.strength ?? item?.referenceStrength,
          defaults.strength ?? 0.6,
          defaults.strengthMin ?? 0,
          defaults.strengthMax ?? 1
        ),
        informationExtracted: clampNumber(
          item?.informationExtracted ?? item?.information_extracted,
          defaults.informationExtracted ?? 1,
          0,
          1
        ),
        fidelity: clampNumber(
          item?.fidelity,
          defaults.fidelity ?? 1,
          defaults.fidelityMin ?? -1,
          defaults.fidelityMax ?? 1
        )
      };
    })
    .filter((item) => item.image);
}

function isNovelAiV4Model(model = "") {
  return /nai-diffusion-4/u.test(normalizePlainText(model));
}

function isNovelAiV5Model(model = "") {
  return /nai-diffusion-5/u.test(normalizePlainText(model));
}

function usesNovelAiStructuredPrompt(model = "") {
  return isNovelAiV4Model(model) || isNovelAiV5Model(model);
}

function novelAiVarietySigmaForModel(model = "") {
  return /nai-diffusion-4-5/u.test(normalizePlainText(model)) ? 58 : 19;
}

function getNovelAiVibeCacheKey(model = "", image = "", informationExtracted = 1) {
  return crypto
    .createHash("sha256")
    .update(`${normalizePlainText(model)}\0${Number(informationExtracted).toFixed(4)}\0${normalizePlainText(image)}`)
    .digest("hex");
}

async function encodeNovelAiVibeImage({ model = "", image = "", informationExtracted = 1 }) {
  const normalizedImage = normalizePlainText(image);
  if (!normalizedImage) {
    return "";
  }
  const normalizedInformationExtracted = clampNumber(informationExtracted, 1, 0, 1);
  const cacheKey = getNovelAiVibeCacheKey(model, normalizedImage, normalizedInformationExtracted);
  const cached = novelAiVibeEncodeCache.get(cacheKey);
  if (cached) {
    novelAiVibeEncodeCache.delete(cacheKey);
    novelAiVibeEncodeCache.set(cacheKey, cached);
    return cached;
  }
  const correlationId = makeNovelAiCorrelationId();
  const response = await fetchWithTimeout(`${getNovelAiImageApiBaseUrl()}/ai/encode-vibe`, {
    method: "POST",
    headers: {
      ...getNovelAiAuthHeaders(),
      "x-correlation-id": correlationId
    },
    body: JSON.stringify({
      image: normalizedImage,
      information_extracted: normalizedInformationExtracted,
      model: normalizePlainText(model) || "nai-diffusion-4-5-full"
    })
  });
  if (!response.ok) {
    throw new Error(`Vibe Transfer 編碼失敗 (${correlationId})：${await readNovelAiErrorResponse(response)}`);
  }
  const vibeToken = Buffer.from(await response.arrayBuffer()).toString("base64");
  if (!vibeToken) {
    throw new Error(`Vibe Transfer 編碼失敗 (${correlationId})：NovelAI 沒有回傳可用資料。`);
  }
  if (vibeToken.length <= NOVELAI_VIBE_CACHE_MAX_BYTES) {
    novelAiVibeEncodeCacheBytes -= novelAiVibeEncodeCache.get(cacheKey)?.length || 0;
    novelAiVibeEncodeCache.delete(cacheKey);
    novelAiVibeEncodeCache.set(cacheKey, vibeToken);
    novelAiVibeEncodeCacheBytes += vibeToken.length;
    while (novelAiVibeEncodeCache.size > NOVELAI_VIBE_CACHE_MAX_ENTRIES ||
      novelAiVibeEncodeCacheBytes > NOVELAI_VIBE_CACHE_MAX_BYTES) {
      const oldestKey = novelAiVibeEncodeCache.keys().next().value;
      novelAiVibeEncodeCacheBytes -= novelAiVibeEncodeCache.get(oldestKey).length;
      novelAiVibeEncodeCache.delete(oldestKey);
    }
  }
  return vibeToken;
}

async function encodeNovelAiV4Vibes(apiPayload = {}) {
  const model = normalizePlainText(apiPayload.model);
  const parameters = apiPayload.parameters && typeof apiPayload.parameters === "object"
    ? apiPayload.parameters
    : {};
  const referenceImages = Array.isArray(parameters.reference_image_multiple)
    ? parameters.reference_image_multiple
    : [];
  if (!isNovelAiV4Model(model) || referenceImages.length === 0) {
    return apiPayload;
  }
  const informationExtracted = Array.isArray(parameters.reference_information_extracted_multiple)
    ? parameters.reference_information_extracted_multiple
    : [];
  parameters.reference_image_multiple = await Promise.all(referenceImages.map((image, index) =>
    encodeNovelAiVibeImage({
      model,
      image,
      informationExtracted: informationExtracted[index] ?? 1
    })
  ));
  delete parameters.reference_information_extracted_multiple;
  delete parameters.uncond_per_vibe;
  delete parameters.wonky_vibe_correlation;
  parameters.normalize_reference_strength_multiple = parameters.normalize_reference_strength_multiple !== false;
  apiPayload.parameters = parameters;
  return apiPayload;
}

function normalizeNovelAiBoolean(value, fallback = false) {
  if (value === true || value === false) {
    return value;
  }
  if (value === "true" || value === "1" || value === 1) {
    return true;
  }
  if (value === "false" || value === "0" || value === 0) {
    return false;
  }
  return fallback;
}

function normalizeNovelAiVarietyPlus(source = {}) {
  const explicit = source.varietyPlus ?? source.variety_plus ?? source.variety;
  const skipCfg = source.skipCfgAboveSigma ?? source.skip_cfg_above_sigma;
  if (explicit !== undefined) {
    return normalizeNovelAiBoolean(explicit, true);
  }
  if (skipCfg !== undefined) {
    return skipCfg !== null && skipCfg !== "" && Number(skipCfg) > 0;
  }
  return true;
}

function normalizeNovelAiRandomPromptMetadata(value = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const cloned = cloneData(value, {});
  if (!cloned || typeof cloned !== "object" || Array.isArray(cloned)) {
    return null;
  }
  return cloned;
}

function normalizeNovelAiFixedPromptSnippets(value = []) {
  return (Array.isArray(value) ? value : [])
    .map((item, index) => ({
      id: normalizePlainText(item?.id) || `fixed_${index + 1}`,
      name: normalizePlainText(item?.name || item?.title || item?.key) || `固定片段 ${index + 1}`,
      prompt: normalizePlainText(item?.prompt || item?.text || item?.content)
    }))
    .filter((item) => item.name || item.prompt);
}

function buildNovelAiV4Condition(baseCaption = "", characters = [], options = {}) {
  const charCaptions = characters
    .filter((character) => character?.enabled !== false)
    .map((character) => {
      const caption = normalizePlainText(options.negative ? character.negativePrompt : character.prompt);
      if (!caption) {
        return null;
      }
      return {
        char_caption: caption,
        centers: [
          {
            x: Number.isFinite(character.x) ? character.x : 0.5,
            y: Number.isFinite(character.y) ? character.y : 0.5
          }
        ]
      };
    })
    .filter(Boolean);
  return {
    caption: {
      base_caption: baseCaption,
      char_captions: charCaptions
    },
    use_coords: options.negative !== true && options.useCoords === true && charCaptions.length > 0,
    use_order: options.negative !== true && charCaptions.length > 0,
    legacy_uc: false
  };
}

function normalizeNovelAiGenerationRequest(input = {}) {
  const source = input?.settings && typeof input.settings === "object" ? input.settings : input || {};
  const model = normalizePlainText(source.model) || "nai-diffusion-4-5-full";
  const isV5 = isNovelAiV5Model(model);
  const prompt = normalizePlainText(source.prompt || source.input);
  const promptTemplate = normalizePlainText(source.promptTemplate || source.prompt_template);
  const fixedPrompt = source.fixedPrompt || source.fixed_prompt || null;
  const fixedPromptSnippets = normalizeNovelAiFixedPromptSnippets(source.fixedPromptSnippets || source.fixed_prompt_snippets);
  const randomPrompt = normalizeNovelAiRandomPromptMetadata(source.randomPrompt || source.random_prompt);
  const negativePrompt = normalizePlainText(source.negativePrompt || source.negative_prompt);
  const width = clampInteger(source.width, 1024, 64, 2048);
  const height = clampInteger(source.height, 1024, 64, 2048);
  const steps = clampInteger(source.steps, 28, 1, 50);
  const samples = clampInteger(source.samples ?? source.n_samples, 1, 1, 6);
  const scale = clampNumber(source.scale, 5, 0, 20);
  const varietyPlus = !isV5 && normalizeNovelAiVarietyPlus(source);
  const cfgRescale = clampNumber(source.cfgRescale ?? source.cfg_rescale, 0, 0, 1);
  const ucPreset = clampInteger(source.ucPreset, 0, 0, 99);
  const sampler = normalizePlainText(source.sampler) || "k_euler_ancestral";
  const noiseSchedule = isV5
    ? "karras"
    : normalizePlainText(source.noiseSchedule || source.noise_schedule) || "karras";
  const imageFormat = normalizePlainText(source.imageFormat || source.image_format) === "webp" ? "webp" : "png";
  const rawSeed = Number(source.seed);
  const seed = Number.isFinite(rawSeed) && rawSeed >= 0
    ? Math.floor(rawSeed) >>> 0
    : Math.floor(Math.random() * 0xffffffff) >>> 0;
  const baseImage = stripDataUrlPrefix(source.baseImage || source.image);
  const strength = clampNumber(source.strength, 0.7, 0, 1);
  const noise = clampNumber(source.noise, 0, 0, 1);
  const characters = normalizeNovelAiCharacters(source.characters || source.characterPrompts);
  const characterPositionMode = source.characterPositionMode === "manual" || source.character_position_mode === "manual" || source.useCoords === true || source.use_coords === true
    ? "manual"
    : "auto";
  const vibeSource = source.vibeTransfer || source.vibe_transfer || {};
  const preciseSource = source.preciseReference || source.precise_reference || {};
  const vibeTransfer = {
    enabled: vibeSource.enabled !== false,
    strength: clampNumber(vibeSource.strength ?? source.referenceStrength, 0.6, -1, 1),
    informationExtracted: clampNumber(
      vibeSource.informationExtracted ?? vibeSource.information_extracted ?? source.referenceInformationExtracted,
      1,
      0,
      1
    ),
    images: normalizeNovelAiReferenceImages(vibeSource.images || source.vibeImages, {
      strength: vibeSource.strength ?? source.referenceStrength ?? 0.6,
      informationExtracted: vibeSource.informationExtracted ?? vibeSource.information_extracted ?? source.referenceInformationExtracted ?? 1,
      strengthMin: -1,
      strengthMax: 1
    })
  };
  const preciseReference = {
    enabled: preciseSource.enabled !== false,
    strength: clampNumber(preciseSource.strength, 1, -1, 1),
    fidelity: clampNumber(preciseSource.fidelity, 1, -1, 1),
    images: normalizeNovelAiReferenceImages(preciseSource.images || source.preciseImages || source.character_references, {
      strength: preciseSource.strength ?? 1,
      fidelity: preciseSource.fidelity ?? 1,
      strengthMin: -1,
      strengthMax: 1,
      fidelityMin: -1,
      fidelityMax: 1
    })
  };
  const activeVibeImages = !isV5 && vibeTransfer.enabled ? vibeTransfer.images.filter((item) => item.enabled) : [];
  const activePreciseImages = !isV5 && preciseReference.enabled ? preciseReference.images.filter((item) => item.enabled) : [];
  if (activeVibeImages.length > 0 && activePreciseImages.length > 0) {
    throw new Error("Vibe Transfer 與 Precise Reference 目前不能同時使用。");
  }

  const parameters = {
    width,
    height,
    scale,
    sampler,
    steps,
    n_samples: samples,
    seed,
    ucPreset,
    qualityToggle: source.qualityToggle !== false,
    dynamic_thresholding: Boolean(source.dynamicThresholding || source.dynamic_thresholding),
    sm: Boolean(source.sm),
    sm_dyn: Boolean(source.smDyn || source.sm_dyn),
    cfg_rescale: cfgRescale,
    noise_schedule: noiseSchedule,
    params_version: isV5
      ? 4
      : clampInteger(source.paramsVersion || source.params_version, isNovelAiV4Model(model) ? 3 : 1, 1, 10),
    image_format: imageFormat,
    prompt,
    negative_prompt: negativePrompt
  };

  if (isV5) {
    const ucPresetHints = [2, 3, 2, 4, 0];
    parameters.tag_hint_qt = parameters.qualityToggle ? 1 : 0;
    parameters.tag_hint_uc_preset = ucPresetHints[ucPreset] ?? 2;
  } else {
    parameters.skip_cfg_above_sigma = varietyPlus ? novelAiVarietySigmaForModel(model) : null;
  }

  if (baseImage) {
    parameters.image = baseImage;
    parameters.strength = strength;
    parameters.noise = noise;
  }

  if (activeVibeImages.length > 0) {
    parameters.reference_image_multiple = activeVibeImages.map((item) => item.image);
    parameters.reference_strength_multiple = activeVibeImages.map((item) => item.strength);
    parameters.reference_information_extracted_multiple = activeVibeImages.map((item) => item.informationExtracted);
    parameters.uncond_per_vibe = true;
    parameters.wonky_vibe_correlation = true;
  }

  if (activePreciseImages.length > 0) {
    parameters.character_references = activePreciseImages.map((item) => ({
      image: item.image,
      strength: item.strength,
      fidelity: item.fidelity
    }));
    parameters.character_reference_image_multiple = activePreciseImages.map((item) => item.image);
    parameters.character_reference_strength_multiple = activePreciseImages.map((item) => item.strength);
    parameters.character_reference_fidelity_multiple = activePreciseImages.map((item) => item.fidelity);
  }

  if (usesNovelAiStructuredPrompt(model)) {
    parameters.v4_prompt = buildNovelAiV4Condition(prompt, characters, { useCoords: characterPositionMode === "manual" });
    parameters.v4_negative_prompt = buildNovelAiV4Condition(negativePrompt, characters, { negative: true });
  }

  const action = normalizePlainText(source.action) || (baseImage ? "img2img" : "generate");
  const apiPayload = {
    action,
    input: prompt,
    model,
    parameters
  };
  const settings = {
    model,
    prompt,
    promptTemplate,
    fixedPrompt,
    fixedPromptSnippets,
    randomPrompt,
    negativePrompt,
    width,
    height,
    steps,
    samples,
    scale,
    varietyPlus,
    cfgRescale,
    ucPreset,
    sampler,
    noiseSchedule,
    imageFormat,
    seed,
    qualityToggle: parameters.qualityToggle,
    dynamicThresholding: parameters.dynamic_thresholding,
    sm: parameters.sm,
    smDyn: parameters.sm_dyn,
    strength: baseImage ? strength : "",
    noise: baseImage ? noise : "",
    hasBaseImage: Boolean(baseImage),
    characterPositionMode,
    characters,
    vibeTransfer: {
      enabled: !isV5 && vibeTransfer.enabled,
      strength: vibeTransfer.strength,
      informationExtracted: vibeTransfer.informationExtracted,
      imageCount: activeVibeImages.length,
      imageSettings: activeVibeImages.map((item) => ({
        id: item.id,
        name: item.name,
        strength: item.strength,
        informationExtracted: item.informationExtracted
      }))
    },
    preciseReference: {
      enabled: !isV5 && preciseReference.enabled,
      strength: preciseReference.strength,
      fidelity: preciseReference.fidelity,
      imageCount: activePreciseImages.length,
      imageSettings: activePreciseImages.map((item) => ({
        id: item.id,
        name: item.name,
        strength: item.strength,
        fidelity: item.fidelity
      }))
    }
  };
  return { settings, apiPayload };
}

function makeNovelAiCorrelationId() {
  const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let value = "";
  for (let i = 0; i < 6; i += 1) {
    value += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return value;
}

function getMimeTypeFromFileName(fileName = "") {
  const lower = normalizePlainText(fileName).toLowerCase();
  if (lower.endsWith(".webp")) {
    return "image/webp";
  }
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
    return "image/jpeg";
  }
  return "image/png";
}

function getImageExtensionFromMime(mimeType = "") {
  if (mimeType === "image/webp") {
    return "webp";
  }
  if (mimeType === "image/jpeg") {
    return "jpg";
  }
  return "png";
}

function findZipEndOfCentralDirectory(buffer) {
  for (let offset = buffer.length - 22; offset >= Math.max(0, buffer.length - 66000); offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) {
      return offset;
    }
  }
  return -1;
}

function extractZipEntries(buffer) {
  const eocdOffset = findZipEndOfCentralDirectory(buffer);
  if (eocdOffset < 0) {
    throw new Error("NovelAI 回傳內容不是有效 ZIP。");
  }
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const centralDirectoryOffset = buffer.readUInt32LE(eocdOffset + 16);
  const entries = [];
  let offset = centralDirectoryOffset;
  for (let index = 0; index < totalEntries && offset + 46 <= buffer.length; index += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) {
      break;
    }
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const fileNameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);
    const fileName = buffer.slice(offset + 46, offset + 46 + fileNameLength).toString("utf8");
    if (buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      offset += 46 + fileNameLength + extraLength + commentLength;
      continue;
    }
    const localNameLength = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLength + localExtraLength;
    const compressed = buffer.slice(dataStart, dataStart + compressedSize);
    const data = method === 0
      ? compressed
      : method === 8
        ? zlib.inflateRawSync(compressed, { finishFlush: zlib.constants.Z_SYNC_FLUSH })
        : null;
    if (data) {
      entries.push({
        fileName,
        data: uncompressedSize && data.length !== uncompressedSize ? data.slice(0, uncompressedSize) : data
      });
    }
    offset += 46 + fileNameLength + extraLength + commentLength;
  }
  return entries;
}

let pngCrcTable = null;

function getPngCrcTable() {
  if (pngCrcTable) {
    return pngCrcTable;
  }
  pngCrcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    pngCrcTable[n] = c >>> 0;
  }
  return pngCrcTable;
}

function pngCrc32(buffer) {
  const table = getPngCrcTable();
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createPngChunk(type, data) {
  const typeBuffer = Buffer.from(type, "ascii");
  const body = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const chunk = Buffer.alloc(12 + body.length);
  chunk.writeUInt32BE(body.length, 0);
  typeBuffer.copy(chunk, 4);
  body.copy(chunk, 8);
  chunk.writeUInt32BE(pngCrc32(Buffer.concat([typeBuffer, body])), 8 + body.length);
  return chunk;
}

function createPngInternationalTextChunk(key, value) {
  const keyword = Buffer.from(normalizePlainText(key).replace(/\0/gu, "").slice(0, 79), "utf8");
  const text = Buffer.from(normalizePlainText(value), "utf8");
  const body = Buffer.concat([
    keyword,
    Buffer.from([0, 0, 0, 0, 0]),
    text
  ]);
  return createPngChunk("iTXt", body);
}

function findPngIendOffset(buffer) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buffer.length < signature.length || !buffer.slice(0, signature.length).equals(signature)) {
    return -1;
  }
  let offset = 8;
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.slice(offset + 4, offset + 8).toString("ascii");
    if (type === "IEND") {
      return offset;
    }
    offset += 12 + length;
  }
  return -1;
}

function injectPngMetadata(buffer, metadata = {}) {
  const iendOffset = findPngIendOffset(buffer);
  if (iendOffset < 0) {
    return buffer;
  }
  const entries = Object.entries(metadata)
    .map(([key, value]) => [key, typeof value === "string" ? value : JSON.stringify(value)])
    .filter(([key, value]) => key && value);
  if (entries.length === 0) {
    return buffer;
  }
  const chunks = entries.map(([key, value]) => createPngInternationalTextChunk(key, value));
  return Buffer.concat([
    buffer.slice(0, iendOffset),
    ...chunks,
    buffer.slice(iendOffset)
  ]);
}

function sanitizeNovelAiRequestForMetadata(apiPayload = {}) {
  const cloned = cloneData(apiPayload, {});
  const parameters = cloned.parameters && typeof cloned.parameters === "object" ? cloned.parameters : {};
  if (parameters.image) {
    parameters.image = "[image omitted]";
  }
  [
    "reference_image_multiple",
    "character_reference_image_multiple"
  ].forEach((key) => {
    if (Array.isArray(parameters[key])) {
      parameters[key] = `[${parameters[key].length} image(s) omitted]`;
    }
  });
  if (Array.isArray(parameters.character_references)) {
    parameters.character_references = parameters.character_references.map((item) => ({
      ...item,
      image: "[image omitted]"
    }));
  }
  cloned.parameters = parameters;
  return cloned;
}

function buildNovelAiImageMetadata(settings = {}, apiPayload = {}) {
  const safeRequest = sanitizeNovelAiRequestForMetadata(apiPayload);
  const fullMetadata = {
    source: "time_tavern_novelai",
    version: 1,
    createdAt: nowIso(),
    settings,
    request: safeRequest
  };
  return {
    Title: "NovelAI Image Generation",
    Description: settings.prompt || "",
    Software: settings.model || "NovelAI",
    Source: String(settings.seed ?? ""),
    Comment: JSON.stringify({
      prompt: settings.prompt || "",
      prompt_template: settings.promptTemplate || "",
      negative_prompt: settings.negativePrompt || "",
      seed: settings.seed,
      width: settings.width,
      height: settings.height,
      steps: settings.steps,
      sampler: settings.sampler,
      scale: settings.scale,
      cfg_rescale: settings.cfgRescale,
      skip_cfg_above_sigma: settings.varietyPlus ? novelAiVarietySigmaForModel(settings.model) : null,
      ucPreset: settings.ucPreset,
      noise_schedule: settings.noiseSchedule,
      model: settings.model,
      character_position_mode: settings.characterPositionMode || "auto",
      character_prompts: settings.characters || [],
      vibe_transfer: settings.vibeTransfer || {},
      precise_reference: settings.preciseReference || {},
      fixed_prompt: settings.fixedPrompt || null,
      fixed_prompt_snippets: settings.fixedPromptSnippets || [],
      random_prompt: settings.randomPrompt || null
    }),
    NovelAIMetadata: fullMetadata
  };
}

function ensureNovelAiAlbumDir() {
  ensureDataFile();
  fs.mkdirSync(NOVELAI_ALBUM_DIR, { recursive: true });
  if (!fs.existsSync(NOVELAI_ALBUM_INDEX_FILE)) {
    fs.writeFileSync(NOVELAI_ALBUM_INDEX_FILE, "[]\n", "utf8");
  }
}

let novelAiAlbumIndexCache = null;
const NOVELAI_ALBUM_INDEX_CACHE_MAX_BYTES = 16 * 1024 * 1024;

function readNovelAiAlbumIndex() {
  ensureNovelAiAlbumDir();
  try {
    const stat = fs.statSync(NOVELAI_ALBUM_INDEX_FILE);
    const fingerprint = `${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
    if (novelAiAlbumIndexCache?.fingerprint === fingerprint) {
      return novelAiAlbumIndexCache.items;
    }
    novelAiAlbumIndexCache = null;
    const parsed = JSON.parse(fs.readFileSync(NOVELAI_ALBUM_INDEX_FILE, "utf8"));
    if (!Array.isArray(parsed)) throw new Error("相簿索引格式不正確。");
    const items = parsed
      .filter((item) => item && typeof item === "object")
      .map((item) => ({
        id: safeText(item.id),
        fileName: safeText(item.fileName) || "novelai-image.png",
        mimeType: safeText(item.mimeType) || "image/png",
        size: Number(item.size || 0) || 0,
        metadata: item.metadata && typeof item.metadata === "object" ? item.metadata : {},
        createdAt: safeText(item.createdAt) || nowIso()
      }))
      .filter((item) => item.id);
    if (stat.size <= NOVELAI_ALBUM_INDEX_CACHE_MAX_BYTES) {
      novelAiAlbumIndexCache = { fingerprint, items };
    }
    return items;
  } catch (error) {
    novelAiAlbumIndexCache = null;
    throw new Error("NovelAI 收藏索引讀取失敗，已停止操作以保留原資料。", { cause: error });
  }
}

function writeNovelAiAlbumIndex(items = []) {
  ensureNovelAiAlbumDir();
  writeJsonFile(NOVELAI_ALBUM_INDEX_FILE, items);
  novelAiAlbumIndexCache = null;
}

function getNovelAiAlbumItemFilePath(item) {
  const extension = getImageExtensionFromMime(item?.mimeType || "image/png");
  return path.join(NOVELAI_ALBUM_DIR, `${safeText(item?.id)}.${extension}`);
}

function toNovelAiAlbumSummary(item) {
  return {
    ...item,
    imageUrl: `/api/novelai/album/${encodeURIComponent(item.id)}/image`
  };
}

function isSafeNovelAiAlbumId(value = "") {
  return /^[A-Za-z0-9_-]+$/u.test(safeText(value));
}

async function generateNovelAiImages(body = {}) {
  const { settings, apiPayload } = normalizeNovelAiGenerationRequest(body);
  if (!settings.prompt) {
    throw new Error("Prompt 不可空白。");
  }
  await encodeNovelAiV4Vibes(apiPayload);
  const correlationId = makeNovelAiCorrelationId();
  const response = await fetchWithTimeout(`${getNovelAiImageApiBaseUrl()}/ai/generate-image`, {
    method: "POST",
    headers: {
      ...getNovelAiAuthHeaders(),
      "x-correlation-id": correlationId
    },
    body: JSON.stringify(apiPayload)
  });
  if (!response.ok) {
    throw new Error(await readNovelAiErrorResponse(response));
  }
  const zipBuffer = Buffer.from(await response.arrayBuffer());
  const metadata = buildNovelAiImageMetadata(settings, apiPayload);
  const images = extractZipEntries(zipBuffer)
    .filter((entry) => /\.(png|webp|jpe?g)$/iu.test(entry.fileName))
    .map((entry, index) => {
      const mimeType = getMimeTypeFromFileName(entry.fileName);
      return {
        id: newId("nai_img"),
        fileName: entry.fileName || `novelai-${index + 1}.${getImageExtensionFromMime(mimeType)}`,
        mimeType,
        dataUrl: `data:${mimeType};base64,${entry.data.toString("base64")}`,
        metadata: metadata.NovelAIMetadata
      };
    });
  if (images.length === 0) {
    throw new Error("NovelAI 沒有回傳可讀取的圖片。");
  }
  return {
    images,
    settings,
    request: apiPayload,
    correlationId
  };
}

function saveNovelAiAlbumItem(body = {}) {
  const parsed = parseImageDataUrl(body.imageDataUrl || body.image || "");
  if (!parsed) {
    throw new Error("收藏圖片格式不正確。");
  }
  const id = newId("nai_fav");
  const extension = getImageExtensionFromMime(parsed.mimeType);
  const metadata = body.metadata && typeof body.metadata === "object" ? body.metadata : {};
  const fileName = normalizePlainText(body.fileName) || `novelai-${id}.${extension}`;
  const finalBuffer = parsed.buffer;
  const item = {
    id,
    fileName,
    mimeType: parsed.mimeType,
    size: finalBuffer.length,
    metadata,
    createdAt: nowIso()
  };
  const items = [item, ...readNovelAiAlbumIndex().filter((existing) => existing.id !== id)];
  const filePath = getNovelAiAlbumItemFilePath(item);
  fs.writeFileSync(filePath, finalBuffer);
  try {
    writeNovelAiAlbumIndex(items);
  } catch (error) {
    fs.rmSync(filePath, { force: true });
    throw error;
  }
  return toNovelAiAlbumSummary(item);
}

function deleteNovelAiAlbumItem(id = "") {
  if (!isSafeNovelAiAlbumId(id)) {
    return false;
  }
  const items = readNovelAiAlbumIndex();
  const item = items.find((entry) => entry.id === id);
  if (!item) {
    return false;
  }
  const nextItems = items.filter((entry) => entry.id !== id);
  writeNovelAiAlbumIndex(nextItems);
  try {
    const filePath = getNovelAiAlbumItemFilePath(item);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // A missing image file should not keep a stale album item alive.
  }
  return true;
}

function readRawBody(req, maxBytes = 32 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalLength = 0;
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      chunks.length = 0;
      reject(error);
    };
    req.on("data", (chunk) => {
      if (settled) return;
      const bufferChunk = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalLength += bufferChunk.length;
      if (totalLength > maxBytes) {
        fail(Object.assign(new Error("請求內容過大"), { statusCode: 413 }));
        return;
      }
      chunks.push(bufferChunk);
    });

    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks, totalLength));
      chunks.length = 0;
    });

    req.on("aborted", () => fail(new Error("請求已中斷。")));
    req.on("error", fail);
  });
}

async function readBody(req, maxBytes = 32 * 1024 * 1024) {
  const rawBody = await readRawBody(req, maxBytes);
  if (rawBody.length === 0) {
    return {};
  }
  try {
    return JSON.parse(rawBody.toString("utf8"));
  } catch {
    throw new Error("JSON 格式錯誤");
  }
}

function getContentType(filePath) {
  if (filePath.endsWith(".html")) {
    return "text/html; charset=utf-8";
  }
  if (filePath.endsWith(".css")) {
    return "text/css; charset=utf-8";
  }
  if (filePath.endsWith(".js")) {
    return "application/javascript; charset=utf-8";
  }
  if (filePath.endsWith(".json")) {
    return "application/json; charset=utf-8";
  }
  if (filePath.endsWith(".woff2")) {
    return "font/woff2";
  }
  if (filePath.endsWith(".png")) {
    return "image/png";
  }
  if (filePath.endsWith(".webp")) {
    return "image/webp";
  }
  if (filePath.endsWith(".jpg") || filePath.endsWith(".jpeg")) {
    return "image/jpeg";
  }
  if (filePath.endsWith(".gif")) {
    return "image/gif";
  }
  if (filePath.endsWith(".mp3")) {
    return "audio/mpeg";
  }
  if (filePath.endsWith(".cur")) {
    return "image/x-icon";
  }
  return "application/octet-stream";
}

function getStaticHeaders(filePath, stat) {
  const headers = { "Content-Type": getContentType(filePath) };
  if (/\.(?:woff2|png|gif|mp3|cur)$/i.test(filePath)) {
    headers["Cache-Control"] = "public, max-age=31536000, immutable";
  } else {
    headers["Cache-Control"] = "no-cache";
  }
  headers.ETag = `W/"${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}"`;
  headers["Last-Modified"] = stat.mtime.toUTCString();
  return headers;
}

function isStaticFileNotModified(req, headers, stat) {
  if (req.headers["if-none-match"]) {
    return requestMatchesEtag(req, headers.ETag);
  }
  const modifiedSince = Date.parse(String(req.headers["if-modified-since"] || ""));
  return Number.isFinite(modifiedSince) && Math.trunc(stat.mtimeMs / 1000) * 1000 <= modifiedSince;
}

async function sendStaticFile(req, res, filePath, stat) {
  const headers = getStaticHeaders(filePath, stat);
  const compressible = /\.(?:html|css|js|json|svg)$/iu.test(filePath);
  const acceptsGzip = String(req.headers["accept-encoding"] || "").split(",").some((encoding) => {
    const [name, ...parameters] = encoding.trim().split(";");
    return name.toLowerCase() === "gzip" &&
      !parameters.some((parameter) => /^q\s*=\s*0(?:\.0*)?\s*$/iu.test(parameter.trim()));
  });
  if (compressible) headers.Vary = "Accept-Encoding";
  if (isStaticFileNotModified(req, headers, stat)) {
    res.writeHead(304, headers);
    res.end();
    return;
  }
  const gzip = compressible && acceptsGzip && stat.size >= 1024;
  if (gzip) {
    headers["Content-Encoding"] = "gzip";
  } else {
    headers["Content-Length"] = String(stat.size);
  }
  res.writeHead(200, headers);
  if (stat.size === 0) {
    res.end();
    return;
  }
  // A live file update must not append bytes beyond this response's length.
  const streams = [fs.createReadStream(filePath, { start: 0, end: stat.size - 1 })];
  if (gzip) streams.push(zlib.createGzip({ level: zlib.constants.Z_BEST_SPEED }));
  streams.push(res);
  try {
    await pipeline(...streams);
  } catch (error) {
    if (!["ERR_STREAM_PREMATURE_CLOSE", "ECONNRESET"].includes(error.code)) {
      console.warn(`靜態檔案傳輸失敗：${error.message}`);
    }
  }
}

function getActiveRoleCard(state) {
  const baseCard = getStoredRoleCardById(state, state.activeRoleCardId);
  if (!baseCard) {
    return null;
  }
  return mergeRoleCardWithRuntimeState(baseCard, getRoleCardRuntimeStateEntry(state, baseCard.id));
}

function getStoredRoleCardById(state, cardId) {
  return (Array.isArray(state?.roleCards) ? state.roleCards : []).find((card) => card.id === cardId) || null;
}

function normalizeRoleCardRuntimeStateEntry(input) {
  const raw = input && typeof input === "object" ? input : {};
  return {
    personalityAdditions: safeText(raw.personalityAdditions || raw.personality),
    scene: safeText(raw.scene),
    systemInstruction: safeText(raw.systemInstruction),
    description: safeText(raw.description),
    relationships: normalizeRoleCardRelationships(raw.relationships),
    lorebookRuntime: normalizeRoleCardLorebookRuntimeMap(raw.lorebookRuntime),
    lorebookLastSyncTurn: normalizeNonNegativeInteger(raw.lorebookLastSyncTurn, 0),
    updatedAt: safeText(raw.updatedAt) || nowIso()
  };
}

function normalizeRoleCardLorebookRuntimeEntry(input) {
  const raw = input && typeof input === "object" ? input : {};
  return {
    activeUntilTurn: normalizeNonNegativeInteger(raw.activeUntilTurn, 0),
    updatedAt: safeText(raw.updatedAt) || nowIso()
  };
}

function normalizeRoleCardLorebookRuntimeMap(input) {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  return Object.entries(source).reduce((acc, [entryId, value]) => {
    const normalizedId = safeText(entryId);
    if (!normalizedId) {
      return acc;
    }
    acc[normalizedId] = normalizeRoleCardLorebookRuntimeEntry(value);
    return acc;
  }, {});
}

function normalizeRoleCardRuntimeStateMap(input) {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  return Object.entries(source).reduce((acc, [cardId, value]) => {
    const normalizedId = safeText(cardId);
    if (!normalizedId) {
      return acc;
    }
    acc[normalizedId] = normalizeRoleCardRuntimeStateEntry(value);
    return acc;
  }, {});
}

function getRoleCardRuntimeStateEntry(state, cardId) {
  const normalizedId = safeText(cardId);
  if (!normalizedId) {
    return null;
  }
  const map = state?.roleCardRuntimeState;
  if (!map || typeof map !== "object") {
    return null;
  }
  return normalizeRoleCardRuntimeStateEntry(map[normalizedId]);
}

function mergeRoleCardWithRuntimeState(baseCard, runtimeState) {
  const base = normalizeRoleCard(baseCard);
  const runtime = runtimeState ? normalizeRoleCardRuntimeStateEntry(runtimeState) : null;
  if (!runtime) {
    return base;
  }
  return {
    ...base,
    personality: mergeBaseAndRuntimePersonality(base.personality, runtime.personalityAdditions),
    scene: safeText(runtime.scene) || base.scene,
    systemInstruction: safeText(runtime.systemInstruction) || base.systemInstruction,
    description: safeText(runtime.description) || base.description,
    relationships: safeText(runtime.relationships) || base.relationships
  };
}

function mergeBaseAndRuntimePersonality(basePersonality = "", runtimeAdditions = "") {
  const base = safeText(basePersonality);
  const additions = safeText(runtimeAdditions);
  if (!base) {
    return additions;
  }
  if (!additions) {
    return base;
  }
  return `${base}\n【新增性格】${additions}`;
}

function normalizeUserProfile(input) {
  const raw = input && typeof input === "object" ? input : {};
  return {
    identityText: safeText(raw.identityText),
    displayName: safeText(raw.displayName)
  };
}

function splitLorebookKeywords(value) {
  if (Array.isArray(value)) {
    return dedupeStringArray(value.map((item) => safeText(item)).filter(Boolean));
  }
  return dedupeStringArray(
    safeText(value)
      .split(/[\n,，、;；|/／]+/)
      .map((item) => safeText(item))
      .filter(Boolean)
  );
}

function normalizeLorebookProbability(value, fallback = 100) {
  if (value === null || value === undefined || value === "") {
    return fallback;
  }
  const normalized = Number(value);
  if (!Number.isFinite(normalized)) {
    return fallback;
  }
  return Math.max(0, Math.min(100, Math.floor(normalized)));
}

function getFirstMarkdownHeading(text = "") {
  const match = safeText(text).match(/^\s{0,3}#{1,6}\s+(.+)$/mu);
  return match ? match[1].replace(/#+\s*$/u, "").trim() : "";
}

function getRoleCardInputSource(input) {
  const raw = input && typeof input === "object" ? input : {};
  if (
    raw.data &&
    typeof raw.data === "object" &&
    (safeText(raw.spec).toLowerCase().includes("chara_card") || raw.data.first_mes || raw.data.character_book)
  ) {
    const embeddedTimeTavernCard = raw.data.extensions?.time_tavern_role_card ||
      raw.data.extensions?.timeTavernRoleCard;
    if (embeddedTimeTavernCard && typeof embeddedTimeTavernCard === "object") {
      return {
        ...raw.data,
        ...embeddedTimeTavernCard,
        coverImage: safeText(embeddedTimeTavernCard.coverImage || raw.data.avatar)
      };
    }
    return raw.data;
  }
  return raw;
}

function getRoleCardLorebookInput(raw = {}) {
  return raw.lorebooks ||
    raw.lorebook ||
    raw.characterBook?.entries ||
    raw.character_book?.entries ||
    [];
}

function normalizeRoleCardOpeningDialogueEntry(input, index = 0) {
  const source = typeof input === "string"
    ? { content: input }
    : input && typeof input === "object"
      ? input
      : {};
  return {
    id: safeText(source.id) || newId("opening"),
    name: safeText(source.name || source.title || source.label) || `開場 ${index + 1}`,
    content: safeText(
      source.content ??
      source.text ??
      source.value ??
      source.openingDialogue ??
      source.first_mes ??
      ""
    ),
    createdAt: safeText(source.createdAt) || nowIso(),
    updatedAt: safeText(source.updatedAt) || nowIso()
  };
}

function normalizeRoleCardOpeningDialogues(input = [], fallbackOpening = "") {
  const entries = (Array.isArray(input) ? input : [])
    .map((item, index) => normalizeRoleCardOpeningDialogueEntry(item, index))
    .filter((item) => item.content);
  const fallback = safeText(fallbackOpening);
  if (fallback && !entries.some((item) => item.content === fallback)) {
    entries.unshift(normalizeRoleCardOpeningDialogueEntry({
      id: "opening_primary",
      name: "開場 1",
      content: fallback
    }, 0));
  }
  return entries.map((entry, index) => ({
    ...entry,
    name: entry.name || `開場 ${index + 1}`
  }));
}

function resolveActiveOpeningDialogue(openingDialogues = [], activeOpeningDialogueId = "", fallbackOpening = "") {
  const entries = Array.isArray(openingDialogues) ? openingDialogues : [];
  const activeId = safeText(activeOpeningDialogueId);
  return entries.find((entry) => safeText(entry.id) === activeId)?.content ||
    entries[0]?.content ||
    safeText(fallbackOpening);
}

function normalizeRoleCardLorebookEntry(input) {
  const source = input && typeof input === "object" ? input : {};
  const content = safeText(source.content || source.text || source.內容);
  const keywords = splitLorebookKeywords(source.keywords ?? source.keyword ?? source.keys ?? source.關鍵字 ?? source["关键词"]);
  const secondaryKeywords = splitLorebookKeywords(
    source.secondaryKeywords ?? source.secondaryKeyword ?? source.secondary_keys ?? source.secondaryKeys ?? source["第二關鍵字"] ?? source["第二关键词"]
  );
  const permanent = Boolean(
    source.permanent ??
    source.constant ??
    source.alwaysActive ??
    source.always_active ??
    source.activation?.permanent
  );
  const probability = normalizeLorebookProbability(
    source.probability ?? source.activation?.probability ?? source.extensions?.probability,
    100
  );
  const key = safeText(
    source.key ||
    source.title ||
    source.name ||
    source.comment ||
    source.標題 ||
    source.名稱 ||
    getFirstMarkdownHeading(content) ||
    keywords[0]
  );
  return {
    id: safeText(source.id) || newId("lore"),
    key,
    keywords,
    secondaryKeywords,
    content,
    enabled: source.enabled !== false,
    permanent,
    probability,
    activation: {
      activeTurns: 0,
      onCloseActivate: []
    },
    createdAt: safeText(source.createdAt) || nowIso(),
    updatedAt: safeText(source.updatedAt) || nowIso()
  };
}

function normalizeRoleCardLorebooks(input) {
  const items = Array.isArray(input) ? input : [];
  return items
    .map((item) => normalizeRoleCardLorebookEntry(item))
    .filter((item) => {
      return item.key && item.content && (item.permanent || item.keywords.length > 0);
    });
}

function normalizeGlobalLorebook(input) {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  return {
    enabled: source.enabled === true,
    entries: normalizeRoleCardLorebooks(source.entries || source.lorebooks),
    updatedAt: safeText(source.updatedAt) || nowIso()
  };
}

function appendGlobalLorebookEntries(currentState, input = []) {
  const globalLorebook = normalizeGlobalLorebook(currentState.globalLorebook);
  const entries = normalizeRoleCardLorebooks(input);
  const names = new Set(globalLorebook.entries.map(entry => normalizeChineseTextForMatch(entry.key)));
  const added = [];
  let skippedCount = 0;
  const timestamp = nowIso();
  for (const entry of entries) {
    const name = normalizeChineseTextForMatch(entry.key);
    if (names.has(name)) {
      skippedCount++;
      continue;
    }
    names.add(name);
    added.push({ ...entry, id: newId("lore"), createdAt: timestamp, updatedAt: timestamp });
  }
  if (added.length) {
    globalLorebook.entries.push(...added);
    globalLorebook.updatedAt = timestamp;
    currentState.globalLorebook = globalLorebook;
  }
  return { globalLorebook, addedCount: added.length, skippedCount, invalidCount: input.length - entries.length };
}

function normalizeRoleCardCustomSection(input) {
  const raw = input && typeof input === "object" ? input : {};
  return {
    id: safeText(raw.id) || newId("section"),
    name: safeText(raw.name || raw.title || raw.key || raw.label),
    content: safeText(raw.content || raw.text || raw.value),
    enabled: raw.enabled !== false,
    includeInImagePrompt: raw.includeInImagePrompt === true ||
      raw.imagePrompt === true ||
      raw.drawPrompt === true ||
      raw.includeInDrawing === true ||
      raw.useForImagePrompt === true,
    createdAt: safeText(raw.createdAt) || nowIso(),
    updatedAt: safeText(raw.updatedAt) || nowIso()
  };
}

function buildLegacyRoleCardCustomSections(raw = {}) {
  return [
    { name: "性格", content: safeText(raw.personality) },
    { name: "場景", content: safeText(raw.scene || raw.scenario) },
    { name: "系統指令", content: safeText(raw.systemInstruction || raw.system_prompt) },
    { name: "詳細描述", content: safeText(raw.description) },
    { name: "人物關係（純文字）", content: normalizeRoleCardRelationships(raw.relationships) },
    { name: "後續指示", content: safeText(raw.post_history_instructions) },
    { name: "範例對話", content: safeText(raw.mes_example) },
    { name: "創作者備註", content: safeText(raw.creator_notes) }
  ]
    .filter((item) => item.content)
    .map((item) => normalizeRoleCardCustomSection(item));
}

function normalizeRoleCardCustomSections(input, raw = {}) {
  const sections = Array.isArray(input)
    ? input.map((item) => normalizeRoleCardCustomSection(item)).filter((item) => item.name || item.content)
    : [];
  return sections.length > 0 ? sections : buildLegacyRoleCardCustomSections(raw);
}

function getRoleCardCustomSectionValue(roleCard, names = []) {
  const normalizedNames = new Set((Array.isArray(names) ? names : [names]).map((item) => safeText(item)));
  return normalizeRoleCardCustomSections(roleCard?.customSections, roleCard)
    .find((section) => section.enabled !== false && normalizedNames.has(section.name))?.content || "";
}

function normalizeRoleCard(input) {
  const raw = getRoleCardInputSource(input);
  const customSections = normalizeRoleCardCustomSections(raw.customSections, raw);
  const fallbackOpeningDialogue = safeText(raw.openingDialogue || raw.first_mes);
  const openingDialogues = normalizeRoleCardOpeningDialogues(
    raw.openingDialogues || raw.opening_dialogues || raw.alternateGreetings || raw.alternate_greetings,
    fallbackOpeningDialogue
  );
  const activeOpeningDialogueId = safeText(raw.activeOpeningDialogueId || raw.active_opening_dialogue_id) ||
    openingDialogues[0]?.id ||
    "";
  return {
    id: safeText(raw.id) || newId("card"),
    name: safeText(raw.name),
    mode: normalizeRoleCardMode(raw.mode),
    coverImage: safeText(raw.coverImage || raw.avatar),
    coverPosition: normalizeCoverPosition(raw.coverPosition),
    customSections,
    personality: getRoleCardCustomSectionValue({ customSections }, "性格"),
    scene: getRoleCardCustomSectionValue({ customSections }, "場景"),
    systemInstruction: getRoleCardCustomSectionValue({ customSections }, "系統指令"),
    description: getRoleCardCustomSectionValue({ customSections }, "詳細描述"),
    relationships: getRoleCardCustomSectionValue({ customSections }, "人物關係（純文字）"),
    openingDialogue: resolveActiveOpeningDialogue(openingDialogues, activeOpeningDialogueId, fallbackOpeningDialogue),
    openingDialogues,
    activeOpeningDialogueId,
    lorebooks: normalizeRoleCardLorebooks(getRoleCardLorebookInput(raw)),
    createdAt: safeText(raw.createdAt) || nowIso(),
    updatedAt: safeText(raw.updatedAt) || nowIso()
  };
}

function normalizeCoverPosition(value = "") {
  const normalized = safeText(value).toLowerCase().replace(/\s+/g, " ");
  const allowed = new Set([
    "center center",
    "center top",
    "center bottom",
    "left center",
    "right center",
    "left top",
    "right top",
    "left bottom",
    "right bottom"
  ]);
  return allowed.has(normalized) ? normalized : "center center";
}

function normalizeRoleCardRelationships(value) {
  if (typeof value === "string") {
    return safeText(value);
  }

  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (typeof item === "string") {
          return safeText(item);
        }
        return safeText(JSON.stringify(item));
      })
      .filter(Boolean)
      .join("\n");
  }

  if (value && typeof value === "object") {
    return safeText(JSON.stringify(value));
  }

  return "";
}

function normalizeRoleCardMode(value) {
  const normalized = safeText(value)
    .toLowerCase()
    .replace(/[^a-zA-Z0-9_]/g, "_")
    .replace(/^_+|_+$/g, "");
  if (normalized === "multi") {
    return "multi";
  }
  if (normalized === "no_role" || normalized === "norole" || normalized === "none") {
    return "no_role";
  }
  return normalized || DEFAULT_ROLE_CARD_MODE;
}

function normalizeCompressionProfileId(value = "") {
  const normalized = safeText(value)
    .toLowerCase()
    .replace(/[^a-zA-Z0-9_]/g, "_")
    .replace(/^_+|_+$/g, "");
  return normalized || STANDARD_COMPRESSION_PROFILE_ID;
}

function parseIntegerList(value) {
  const normalizeListItem = (item) => item === null || item === undefined ? "" : String(item).trim();
  if (Array.isArray(value)) {
    return value
      .map((item) => normalizeListItem(item))
      .filter(Boolean)
      .map((item) => Math.floor(Number(item)))
      .filter((item) => Number.isFinite(item) && item >= 0);
  }
  return safeText(value)
    .split(/[\s,，、;；]+/u)
    .map((item) => safeText(item))
    .filter(Boolean)
    .map((item) => Math.floor(Number(item)))
    .filter((item) => Number.isFinite(item) && item >= 0);
}

function parseKeywordList(value) {
  if (Array.isArray(value)) {
    return value.map((item) => safeText(item)).filter(Boolean);
  }
  return safeText(value)
    .split(/[\n,，、;；]+/u)
    .map((item) => safeText(item))
    .filter(Boolean);
}

function normalizeKeywordTriggerSource(value = "") {
  const normalized = safeText(value).toLowerCase();
  if (normalized === "user" || normalized === "assistant" || normalized === "both") {
    return normalized;
  }
  return "both";
}

function normalizeCompressionContextScope(value = "") {
  const normalized = safeText(value).toLowerCase().replace(/[\s-]+/g, "_");
  if (
    normalized === COMPRESSION_CONTEXT_SCOPE_ROLE_AND_TEXT ||
    normalized === "role_text" ||
    normalized === "role_card" ||
    normalized === "character_card" ||
    normalized === "card_and_text" ||
    normalized === "角色卡_正文" ||
    normalized === "角色卡+正文"
  ) {
    return COMPRESSION_CONTEXT_SCOPE_ROLE_AND_TEXT;
  }
  return COMPRESSION_CONTEXT_SCOPE_TEXT_ONLY;
}

function normalizeCompressionTriggerConfig(input = {}, options = {}) {
  const source = input && typeof input === "object" ? input : {};
  const legacyKeywords = source.keywords ?? source.keyword ?? source.triggerKeywords;
  const legacyTurns = source.turns ?? source.scheduledTurns ?? source.rounds;
  return {
    everyTurn: Boolean(source.everyTurn ?? source.eachTurn ?? source.everyRound ?? source.onEveryTurn),
    roundLimit: Boolean(source.roundLimit ?? source.onRoundLimit ?? options.defaultRoundLimit),
    keywords: parseKeywordList(legacyKeywords),
    keywordSource: normalizeKeywordTriggerSource(source.keywordSource || source.source),
    turns: [...new Set(parseIntegerList(legacyTurns))].sort((a, b) => a - b)
  };
}

function normalizeModelTriggerAction(value = "") {
  const normalized = safeText(value).toLowerCase().replace(/[-\s]+/g, "_");
  if (
    normalized === MODEL_TRIGGER_ACTION_COPY_USER_INPUT ||
    normalized === "copy" ||
    normalized === "copy_user" ||
    normalized === "paste_user_input" ||
    normalized === "direct_copy"
  ) {
    return MODEL_TRIGGER_ACTION_COPY_USER_INPUT;
  }
  return MODEL_TRIGGER_ACTION_CALL_API;
}

function normalizeKeywordFollowupAction(value = "", legacySkipReasoner = false) {
  const raw = safeText(value);
  const normalized = raw.toLowerCase().replace(/[-\s]+/g, "_");
  if (
    normalized === KEYWORD_FOLLOWUP_STOP_AFTER_MODEL ||
    normalized === "stop" ||
    normalized === "stop_reasoner" ||
    normalized === "skip_reasoner" ||
    normalized === "no_reasoner" ||
    raw === "停下" ||
    raw === "不call正文" ||
    raw === "只輸出完成訊息"
  ) {
    return KEYWORD_FOLLOWUP_STOP_AFTER_MODEL;
  }
  if (
    normalized === KEYWORD_FOLLOWUP_IMAGE_ONLY ||
    normalized === "image_no_reasoner" ||
    normalized === "image_without_reasoner" ||
    raw === "跑圖不跑正文" ||
    raw === "跑圖不跑正文完全停止正文"
  ) {
    return KEYWORD_FOLLOWUP_IMAGE_ONLY;
  }
  if (
    normalized === KEYWORD_FOLLOWUP_IMAGE_PARALLEL_REASONER ||
    normalized === "image_parallel" ||
    normalized === "parallel_image" ||
    normalized === "generate_image_parallel" ||
    normalized === "image_then_reasoner" ||
    normalized === "image_then_continue" ||
    normalized === "generate_image_continue" ||
    normalized === "image_continue" ||
    raw === "建立圖片並行運作" ||
    raw === "建立圖片並行" ||
    raw === "並行建立圖片" ||
    raw === "建立圖片繼續觸發正文" ||
    raw === "建立圖片，繼續觸發正文"
  ) {
    return KEYWORD_FOLLOWUP_IMAGE_PARALLEL_REASONER;
  }
  if (
    normalized === KEYWORD_FOLLOWUP_CONTINUE_REASONER ||
    normalized === "continue" ||
    normalized === "continue_chat" ||
    normalized === "call_reasoner" ||
    raw === "繼續" ||
    raw === "繼續觸發正文"
  ) {
    return KEYWORD_FOLLOWUP_CONTINUE_REASONER;
  }
  return legacySkipReasoner ? KEYWORD_FOLLOWUP_STOP_AFTER_MODEL : KEYWORD_FOLLOWUP_CONTINUE_REASONER;
}

function isImageKeywordFollowupAction(value = "") {
  const normalized = normalizeKeywordFollowupAction(value);
  return normalized === KEYWORD_FOLLOWUP_IMAGE_PARALLEL_REASONER ||
    normalized === KEYWORD_FOLLOWUP_IMAGE_ONLY;
}

function isImageOnlyKeywordFollowupAction(value = "") {
  return normalizeKeywordFollowupAction(value) === KEYWORD_FOLLOWUP_IMAGE_ONLY;
}

function normalizeModelImageGenerationSettings(input = {}) {
  const source = input && typeof input === "object"
    ? input.imageGeneration || input.novelAiImage || input.imageSettings || input
    : {};
  const width = clampInteger(source.width, 832, 64, 2048);
  const height = clampInteger(source.height, 1216, 64, 2048);
  const rawSeed = safeText(source.seed);
  const seedNumber = Number(rawSeed);
  const model = normalizePlainText(source.model) || "nai-diffusion-4-5-curated";
  const isV5 = isNovelAiV5Model(model);
  return {
    model,
    negativePrompt: normalizePlainText(source.negativePrompt || source.negative_prompt || source.uc),
    width,
    height,
    steps: clampInteger(source.steps, 28, 1, 50),
    samples: clampInteger(source.samples ?? source.n_samples, 1, 1, 4),
    scale: clampNumber(source.scale ?? source.guidance ?? source.promptGuidance, 6, 0, 20),
    cfgRescale: clampNumber(source.cfgRescale ?? source.cfg_rescale ?? source.promptGuidanceRescale, 0, 0, 1),
    sampler: normalizePlainText(source.sampler) || "k_euler_ancestral",
    noiseSchedule: isV5
      ? "karras"
      : normalizePlainText(source.noiseSchedule || source.noise_schedule) || "karras",
    ucPreset: clampInteger(source.ucPreset, 0, 0, 99),
    varietyPlus: !isV5 && normalizeNovelAiBoolean(source.varietyPlus ?? source.skipCfgAboveSigma, false),
    imageFormat: normalizePlainText(source.imageFormat || source.image_format) === "webp" ? "webp" : "png",
    seed: rawSeed && Number.isFinite(seedNumber) && seedNumber >= 0 ? Math.floor(seedNumber) >>> 0 : ""
  };
}

function normalizeModelAppendTermConfig(input = {}, index = 0) {
  const source = input && typeof input === "object" ? input : {};
  const player = source.player ?? source.target ?? source.user ?? source.slot ?? "";
  return {
    id: safeText(source.id || source.key) || `append_term_${index + 1}`,
    enabled: source.enabled !== false,
    player: normalizeDiscordPlayerSlot(player),
    content: safeText(source.content || source.text || source.appendText || source.prompt)
  };
}

function normalizeModelAppendTermsConfig(input = {}) {
  const rawTerms = Array.isArray(input)
    ? input
    : Array.isArray(input?.appendTerms)
      ? input.appendTerms
      : Array.isArray(input?.playerAppendTerms)
        ? input.playerAppendTerms
        : [];
  return rawTerms
    .map((item, index) => normalizeModelAppendTermConfig(item, index))
    .filter((item) => item.id);
}

function normalizeCompressionTriggerActionConfig(input = {}, index = 0, options = {}) {
  const source = input && typeof input === "object" ? input : {};
  let triggers = normalizeCompressionTriggerConfig(
    source.triggers || source.trigger || source.conditions || source.condition || source,
    { defaultRoundLimit: Boolean(options.defaultRoundLimit) }
  );
  const action = normalizeModelTriggerAction(source.action || source.processingAction || source.afterTriggerAction);
  const legacySkipReasoner = Boolean(source.skipReasoner || source.skipResponse || source.noReasoner || source.skipChat);
  const keywordFollowupAction = normalizeKeywordFollowupAction(
    source.keywordFollowupAction ||
      source.keywordFollowup ||
      source.afterKeywordAction ||
      source.keywordAfterAction ||
      source["觸發關鍵字後續動作"],
    legacySkipReasoner
  );
  if (isImageOnlyKeywordFollowupAction(keywordFollowupAction)) {
    triggers = {
      ...triggers,
      keywordSource: "user"
    };
  }
  return {
    id: safeText(source.id || source.key) || `trigger_action_${index + 1}`,
    name: safeText(source.name || source.title || source.label) || `觸發組合 ${index + 1}`,
    enabled: source.enabled !== false,
    action,
    keywordFollowupAction,
    skipReasoner: action === MODEL_TRIGGER_ACTION_CALL_API &&
      (
        keywordFollowupAction === KEYWORD_FOLLOWUP_STOP_AFTER_MODEL ||
        keywordFollowupAction === KEYWORD_FOLLOWUP_IMAGE_ONLY
      ),
    imageGeneration: normalizeModelImageGenerationSettings(source),
    triggers
  };
}

function normalizeCompressionTriggerActionsConfig(input = {}, options = {}) {
  const rawActions = Array.isArray(input)
    ? input
    : Array.isArray(input?.triggerActions)
      ? input.triggerActions
      : Array.isArray(input?.actions)
        ? input.actions
        : Array.isArray(input?.rules)
          ? input.rules
          : [];
  const legacyTriggers = options.legacyTriggers && typeof options.legacyTriggers === "object"
    ? options.legacyTriggers
    : {};
  const fallbackAction = {
    id: "default",
    name: options.defaultName || "標準觸發",
    enabled: true,
    action: MODEL_TRIGGER_ACTION_CALL_API,
    keywordFollowupAction: KEYWORD_FOLLOWUP_CONTINUE_REASONER,
    skipReasoner: false,
    triggers: Object.keys(legacyTriggers).length > 0
      ? legacyTriggers
      : { roundLimit: Boolean(options.defaultRoundLimit) }
  };
  const sourceActions = rawActions.length > 0 ? rawActions : [fallbackAction];
  return sourceActions
    .map((item, index) => normalizeCompressionTriggerActionConfig(item, index, {
      defaultRoundLimit: Boolean(options.defaultRoundLimit) && rawActions.length === 0
    }))
    .filter((item) => item.id);
}

function normalizeCompressionProfileState(input = {}) {
  const source = input && typeof input === "object" ? input : {};
  const compressedThroughTurnNumber = Number(source.compressedThroughTurnNumber);
  return {
    summary: safeText(source.summary),
    compressedThroughTurnNumber:
      Number.isFinite(compressedThroughTurnNumber) && compressedThroughTurnNumber > 0
        ? Math.floor(compressedThroughTurnNumber)
        : 0,
    updatedAt: safeText(source.updatedAt)
  };
}

function getDefaultCompressionProfileName(id = STANDARD_COMPRESSION_PROFILE_ID) {
  return normalizeCompressionProfileId(id) === STANDARD_COMPRESSION_PROFILE_ID
    ? "標準壓縮模型"
    : safeText(id) || "自訂壓縮模型";
}

function getDefaultModularPromptModeName(mode = "single") {
  const normalizedMode = normalizeRoleCardMode(mode);
  if (normalizedMode === "multi") {
    return "多角色";
  }
  if (normalizedMode === "no_role") {
    return "無角色";
  }
  if (normalizedMode === "single") {
    return "單角色";
  }
  return normalizedMode;
}

function normalizeDialogueContextRounds(value, fallback = DEFAULT_DIALOGUE_CONTEXT_ROUNDS) {
  const normalized = Number(value);
  const fallbackNumber = Number(fallback);
  return Number.isFinite(normalized) && normalized > 0
    ? Math.floor(normalized)
    : Number.isFinite(fallbackNumber) && fallbackNumber > 0
      ? Math.floor(fallbackNumber)
      : DEFAULT_DIALOGUE_CONTEXT_ROUNDS;
}

function createDefaultModularPromptConfig(mode = "single") {
  const normalizedMode = normalizeRoleCardMode(mode);
  return {
    version: 2,
    mode: normalizedMode,
    name: getDefaultModularPromptModeName(normalizedMode),
    dialogueContextRounds: DEFAULT_DIALOGUE_CONTEXT_ROUNDS,
    contextCompression: {
      mainRules: getContextCompressionPrompt(),
      models: [
        {
          id: "PlotProgression",
          name: "劇情狀態",
          addRules: "保存已成立的劇情進展、角色關係變化、重要場景狀態與未完成事項。只新增本次壓縮上下文中確實出現的新資訊。",
          deleteRules: "刪除已被新發展取代、已失效、已完成或明顯重複的舊劇情狀態。"
        }
      ]
    },
    reasonerHistory: {
      mainRules: "你是正式正文生成器，只能輸出角色/場景正文，不要輸出分析、JSON 或額外標題。",
      contextRules: "承接角色卡、模型內容、最近對話與世界書；結尾停在可供 {{user}} 回應或行動的節點。"
    }
  };
}

function normalizeCompressionModelConfig(input = {}, index = 0) {
  const source = input && typeof input === "object" ? input : {};
  const rawId = safeText(source.id || source.key || source.name || `CompressionModel${index + 1}`);
  const id = rawId
    .replace(/[^a-zA-Z0-9_]/g, "_")
    .replace(/^_+|_+$/g, "") || `CompressionModel${index + 1}`;
  return {
    id,
    name: safeText(source.name || source.title || id),
    addRules: safeText(source.addRules || source.addRule || source.rules || source["新增模型規則"]),
    deleteRules: safeText(source.deleteRules || source.deleteRule || source["刪除模型規則"])
  };
}

function normalizeContextCompressionPromptConfig(input = {}, fallbackPrompt = "", options = {}) {
  const source = input && typeof input === "object" ? input : {};
  const allowEmptyModels = Boolean(options.allowEmptyModels);
  const allowEmptyMainRules = Boolean(options.allowEmptyMainRules);
  const hasExplicitMainRules = source && typeof source === "object" && [
    "mainRules",
    "prompt",
    "contextCompressionPrompt"
  ].some((key) => Object.prototype.hasOwnProperty.call(source, key));
  const rawPrompt = safeText(
    typeof input === "string"
      ? input
      : source.mainRules ?? source.prompt ?? source.contextCompressionPrompt ?? ""
  );
  const legacyPrompt = allowEmptyMainRules && hasExplicitMainRules
    ? rawPrompt
    : safeText(rawPrompt || fallbackPrompt);
  const rawModels = Array.isArray(source.models)
    ? source.models
    : Array.isArray(source.modules)
      ? source.modules
      : [];
  const models = rawModels
    .map((item, index) => normalizeCompressionModelConfig(item, index))
    .filter((item) => item.id);
  return {
    mainRules: legacyPrompt || (allowEmptyMainRules && hasExplicitMainRules ? "" : getContextCompressionPrompt()),
    models: models.length > 0
      ? models
      : allowEmptyModels
        ? []
        : createDefaultModularPromptConfig().contextCompression.models
  };
}

function hasExplicitEmptyCompressionModels(input = {}) {
  const source = input && typeof input === "object" ? input : {};
  return (
    (Array.isArray(source.models) && source.models.length === 0) ||
    (Array.isArray(source.modules) && source.modules.length === 0)
  );
}

function createStandardCompressionProfile(contextCompression) {
  const normalizedContextCompression = normalizeContextCompressionPromptConfig(
    contextCompression,
    getContextCompressionPrompt(),
    { allowEmptyModels: hasExplicitEmptyCompressionModels(contextCompression) }
  );
  return {
    id: STANDARD_COMPRESSION_PROFILE_ID,
    name: getDefaultCompressionProfileName(STANDARD_COMPRESSION_PROFILE_ID),
    enabled: true,
    locked: true,
    contextScope: COMPRESSION_CONTEXT_SCOPE_TEXT_ONLY,
    triggers: normalizeCompressionTriggerConfig({ roundLimit: true }, { defaultRoundLimit: true }),
    triggerActions: normalizeCompressionTriggerActionsConfig([], {
      defaultRoundLimit: true,
      defaultName: "標準壓縮"
    }),
    appendTerms: [],
    contextCompression: normalizedContextCompression
  };
}

function normalizeCompressionProfileConfig(input = {}, index = 0, fallbackContextCompression = null) {
  const source = input && typeof input === "object" ? input : {};
  const id = normalizeCompressionProfileId(source.id || source.key || source.name || `compression_profile_${index + 1}`);
  const isStandard = id === STANDARD_COMPRESSION_PROFILE_ID;
  const contextCompression = normalizeContextCompressionPromptConfig(
    source.contextCompression || source.compression || fallbackContextCompression,
    fallbackContextCompression?.mainRules || getContextCompressionPrompt(),
    {
      allowEmptyModels: !isStandard ||
        hasExplicitEmptyCompressionModels(source.contextCompression || source.compression || fallbackContextCompression),
      allowEmptyMainRules: !isStandard
    }
  );
  const triggerActions = normalizeCompressionTriggerActionsConfig(
    source.triggerActions || source.actions || source.triggerRules || [],
    {
      defaultRoundLimit: isStandard,
      defaultName: isStandard ? "標準壓縮" : "觸發組合 1",
      legacyTriggers: source.triggers || source.trigger || {}
    }
  );
  return {
    id,
    name: safeText(source.name || source.title || source.displayName) || getDefaultCompressionProfileName(id),
    enabled: isStandard ? true : source.enabled !== false,
    locked: isStandard || Boolean(source.locked),
    contextScope: normalizeCompressionContextScope(
      source.contextScope || source.contextSource || source.readingScope || source.scope
    ),
    triggers: triggerActions[0]?.triggers || normalizeCompressionTriggerConfig(
      source.triggers || source.trigger || {},
      { defaultRoundLimit: isStandard }
    ),
    triggerActions,
    appendTerms: normalizeModelAppendTermsConfig(source.appendTerms || source.playerAppendTerms || []),
    contextCompression
  };
}

function normalizeCompressionProfilesConfig(input = {}, standardContextCompression = null) {
  const rawProfiles = Array.isArray(input)
    ? input
    : Array.isArray(input?.profiles)
      ? input.profiles
      : Array.isArray(input?.compressionProfiles)
        ? input.compressionProfiles
        : [];
  const standard = createStandardCompressionProfile(standardContextCompression);
  const profilesById = new Map([[STANDARD_COMPRESSION_PROFILE_ID, standard]]);

  rawProfiles.forEach((profile, index) => {
    const normalized = normalizeCompressionProfileConfig(profile, index, standard.contextCompression);
    profilesById.set(normalized.id, {
      ...normalized,
      ...(normalized.id === STANDARD_COMPRESSION_PROFILE_ID
        ? { enabled: true, locked: true, triggers: normalizeCompressionTriggerConfig(normalized.triggers, { defaultRoundLimit: true }) }
        : {})
    });
  });

  const normalizedStandard = profilesById.get(STANDARD_COMPRESSION_PROFILE_ID) || standard;
  profilesById.set(STANDARD_COMPRESSION_PROFILE_ID, {
    ...normalizedStandard,
    id: STANDARD_COMPRESSION_PROFILE_ID,
    name: normalizedStandard.name || standard.name,
    enabled: true,
    locked: true,
    triggers: normalizedStandard.triggerActions?.[0]?.triggers ||
      normalizeCompressionTriggerConfig(normalizedStandard.triggers, { defaultRoundLimit: true }),
    triggerActions: normalizeCompressionTriggerActionsConfig(
      normalizedStandard.triggerActions || [],
      {
        defaultRoundLimit: true,
        defaultName: "標準壓縮",
        legacyTriggers: normalizedStandard.triggers
      }
    )
  });

  return [
    profilesById.get(STANDARD_COMPRESSION_PROFILE_ID),
    ...[...profilesById.values()].filter((profile) => profile.id !== STANDARD_COMPRESSION_PROFILE_ID)
  ];
}

function normalizeModularPromptConfig(input, mode = "single") {
  const normalizedMode = normalizeRoleCardMode(mode);
  const defaults = createDefaultModularPromptConfig(normalizedMode);
  const source = input && typeof input === "object" ? input : {};
  const contextCompression = normalizeContextCompressionPromptConfig(
    source.contextCompression || source.contextCompressionPrompt || source.compressionPrompt,
    safeText(source.contextCompressionPrompt || source.contextCompression?.prompt) ||
      defaults.contextCompression.mainRules,
    { allowEmptyModels: hasExplicitEmptyCompressionModels(source.contextCompression) }
  );
  const compressionProfiles = normalizeCompressionProfilesConfig(
    source.compressionProfiles || source.compressionProfileConfigs || [],
    contextCompression
  );
  const standardProfile = compressionProfiles.find((profile) => profile.id === STANDARD_COMPRESSION_PROFILE_ID) ||
    createStandardCompressionProfile(contextCompression);
  const legacyDialogueContextRounds = source.dialogueContextRounds ??
    source.reasonerHistory?.dialogueContextRounds ??
    source.contextRounds ??
    source.reasonerHistory?.contextRounds;
  return {
    version: 2,
    mode: normalizedMode,
    name: safeText(source.name || source.title || source.displayName) || defaults.name,
    dialogueContextRounds: normalizeDialogueContextRounds(
      legacyDialogueContextRounds,
      defaults.dialogueContextRounds
    ),
    contextCompression: standardProfile.contextCompression,
    contextCompressionPrompt: standardProfile.contextCompression.mainRules,
    compressionProfiles,
    reasonerHistory: {
      mainRules: safeText(source.reasonerHistory?.mainRules) || defaults.reasonerHistory.mainRules,
      contextRules: safeText(source.reasonerHistory?.contextRules) || defaults.reasonerHistory.contextRules
    }
  };
}

function normalizeModularPromptConfigs(input = {}) {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const configs = {
    single: normalizeModularPromptConfig(source.single, "single"),
    multi: normalizeModularPromptConfig(source.multi, "multi"),
    no_role: normalizeModularPromptConfig(source.no_role, "no_role")
  };
  Object.entries(source).forEach(([rawMode, config]) => {
    const mode = normalizeRoleCardMode(config?.mode || rawMode);
    configs[mode] = normalizeModularPromptConfig(config, mode);
  });
  return configs;
}

let modularPromptConfigStore = null;

function getModularPromptConfigStore() {
  if (!modularPromptConfigStore) {
    modularPromptConfigStore = normalizeModularPromptConfigs(
      state?.modularPromptConfigs || loadAppDefaults()?.modularPromptConfigs
    );
  }
  return modularPromptConfigStore;
}

function getModularPromptConfigsPayload() {
  return cloneData(getModularPromptConfigStore(), {});
}

function getModularPromptConfig(mode = "single") {
  const normalizedMode = normalizeRoleCardMode(mode);
  return getModularPromptConfigStore()[normalizedMode] || getModularPromptConfigStore().single;
}

function getCompressionOperationSchedule(config) {
  if (!config) {
    return null;
  }
  const standard = config.compressionProfiles?.find((profile) => profile.id === STANDARD_COMPRESSION_PROFILE_ID);
  return {
    contextRounds: config.dialogueContextRounds,
    standardActions: (standard?.triggerActions || []).map((action) => ({
      enabled: action.enabled,
      roundLimit: action.triggers.roundLimit,
      everyTurn: action.triggers.everyTurn,
      turns: action.triggers.turns
    }))
  };
}

function getCompressionOperationSchedules(configs) {
  return Object.fromEntries(Object.entries(configs || {}).map(([mode, config]) => [
    mode, getCompressionOperationSchedule(config)
  ]));
}

function persistModularPromptConfigs(configs = getModularPromptConfigStore()) {
  const normalizedConfigs = normalizeModularPromptConfigs(configs);
  state.modularPromptConfigs = cloneData(normalizedConfigs, {});
  updateLocalAppDefaults((defaults) => ({
    ...defaults,
    version: Math.max(3, Number(defaults.version || 0)),
    modularPromptConfigs: normalizedConfigs
  }));
  saveState(state);
  return normalizedConfigs;
}

function syncPromptImageActionsWithNovelAiToken(enabled) {
  const result = syncPromptImageActionAvailability(
    getModularPromptConfigsPayload(),
    enabled
  );
  if (result.changedCount > 0) {
    modularPromptConfigStore = result.configs;
    persistModularPromptConfigs(modularPromptConfigStore);
  }
  return {
    synced: true,
    enabled: result.enabled,
    matchedCount: result.matchedCount,
    changedCount: result.changedCount
  };
}

function saveModularPromptConfig(mode = "single", config = {}) {
  const normalizedMode = normalizeRoleCardMode(mode);
  const normalized = normalizeModularPromptConfig(config, normalizedMode);
  const previous = getModularPromptConfigStore()[normalizedMode];
  modularPromptConfigStore = {
    ...getModularPromptConfigStore(),
    [normalizedMode]: normalized
  };
  persistModularPromptConfigs(modularPromptConfigStore);
  recordOperation("prompt.save", {
    mode: normalizedMode,
    before: getCompressionOperationSchedule(previous),
    after: getCompressionOperationSchedule(normalized)
  });
  return normalized;
}

function deleteModularPromptConfig(mode = "single") {
  const normalizedMode = normalizeRoleCardMode(mode);
  if (["single", "multi", "no_role"].includes(normalizedMode)) {
    return { ok: false, error: "內建模式不可刪除。" };
  }
  if (state.roleCards.some((card) => normalizeRoleCardMode(card.mode) === normalizedMode)) {
    return { ok: false, error: "仍有角色卡使用此模式，請先切換那些角色卡的模式。" };
  }

  const store = getModularPromptConfigStore();
  const previous = store[normalizedMode];
  delete store[normalizedMode];
  modularPromptConfigStore = persistModularPromptConfigs(store);
  recordOperation("prompt.delete", { mode: normalizedMode, before: getCompressionOperationSchedule(previous) });
  return { ok: true, mode: normalizedMode };
}

function isMultiRoleCard(card) {
  return normalizeRoleCardMode(card?.mode) === "multi";
}

function isNoRoleCard(card) {
  return normalizeRoleCardMode(card?.mode) === "no_role";
}

function resolveUserDisplayName(userProfile, fallbackName = "") {
  const profileName = safeText(userProfile?.displayName);
  if (profileName) {
    return profileName;
  }
  const fallback = safeText(fallbackName);
  if (fallback) {
    return fallback;
  }
  return "你";
}

function resolveRoleCardDisplayName(roleCard, fallbackName = "") {
  return safeText(roleCard?.name) || safeText(fallbackName);
}

function createTemplateVariables(currentState = state, runtimeUserName = "", roleCard = null) {
  const activeRoleCard = roleCard || getActiveRoleCard(currentState);
  return {
    user: resolveUserDisplayName(currentState?.userProfile, runtimeUserName),
    chur: resolveRoleCardDisplayName(activeRoleCard)
  };
}

function createAssistantTemplateVariables() {
  return {
    user: "{{user}}",
    chur: ""
  };
}

function injectTemplatePlaceholders(text, variables = {}) {
  const source = typeof text === "string" ? text : "";
  return renderPromptTemplate(source, variables);
}

function injectUserPlaceholder(text, userDisplayName, roleCardName = "") {
  return injectTemplatePlaceholders(text, {
    user: userDisplayName,
    chur: roleCardName
  });
}

function getWebChatDisplayConfig(currentState = state) {
  const activeRoleCard = getActiveRoleCard(currentState);
  const templateVariables = createTemplateVariables(currentState, "", activeRoleCard);
  const userNameTemplate = envFirstText(["WEB_USER_NAME_TEMPLATE", "CHAT_USER_NAME_TEMPLATE"], "{{user}}");
  const aiNameTemplate = envFirstText(["WEB_AI_NAME_TEMPLATE", "CHAT_AI_NAME_TEMPLATE"], "{{chur}}");
  const userName = injectTemplatePlaceholders(userNameTemplate, templateVariables) ||
    templateVariables.user ||
    "User";
  const aiName = injectTemplatePlaceholders(aiNameTemplate, templateVariables) ||
    templateVariables.chur ||
    "AI";
  const userAvatar = envFirstText(["WEB_USER_AVATAR_IMAGE", "WEB_USER_AVATAR_URL", "CHAT_USER_AVATAR_URL"], "");
  const aiAvatar = envFirstText(["WEB_AI_AVATAR_IMAGE", "WEB_AI_AVATAR_URL", "CHAT_AI_AVATAR_URL"], "") ||
    safeText(activeRoleCard?.coverImage);
  const backgroundImage = envFirstText(["WEB_BACKGROUND_IMAGE", "WEB_BACKGROUND_URL"], "");
  const dailyWelcomeAudio = envFirstText(["WEB_DAILY_WELCOME_AUDIO"], "/assets/audio/welcome-back.mp3");
  return {
    userName,
    aiName,
    userAvatar,
    aiAvatar,
    backgroundImage,
    dailyWelcomeAudio
  };
}

function renderRoleCardWithUser(card, userDisplayName) {
  if (!card) {
    return null;
  }
  const roleCardName = resolveRoleCardDisplayName(card);
  return {
    ...card,
    customSections: normalizeRoleCardCustomSections(card.customSections, card).map((section) => ({
      ...section,
      name: injectUserPlaceholder(section.name, userDisplayName, roleCardName),
      content: injectUserPlaceholder(section.content, userDisplayName, roleCardName)
    })),
    personality: injectUserPlaceholder(card.personality, userDisplayName, roleCardName),
    scene: injectUserPlaceholder(card.scene, userDisplayName, roleCardName),
    systemInstruction: injectUserPlaceholder(card.systemInstruction, userDisplayName, roleCardName),
    description: injectUserPlaceholder(card.description, userDisplayName, roleCardName),
    relationships: injectUserPlaceholder(card.relationships, userDisplayName, roleCardName),
    openingDialogue: injectUserPlaceholder(card.openingDialogue, userDisplayName, roleCardName),
    openingDialogues: normalizeRoleCardOpeningDialogues(card.openingDialogues, card.openingDialogue).map((entry) => ({
      ...entry,
      name: injectUserPlaceholder(entry.name, userDisplayName, roleCardName),
      content: injectUserPlaceholder(entry.content, userDisplayName, roleCardName)
    })),
    lorebooks: normalizeRoleCardLorebooks(card.lorebooks).map((entry) => ({
      ...entry,
      key: injectUserPlaceholder(entry.key, userDisplayName, roleCardName),
      keywords: splitLorebookKeywords(entry.keywords.map((keyword) => injectUserPlaceholder(keyword, userDisplayName, roleCardName))),
      secondaryKeywords: splitLorebookKeywords(
        (Array.isArray(entry.secondaryKeywords) ? entry.secondaryKeywords : [])
          .map((keyword) => injectUserPlaceholder(keyword, userDisplayName, roleCardName))
      ),
      content: injectUserPlaceholder(entry.content, userDisplayName, roleCardName)
    }))
  };
}

function getRenderedRoleCardLorebookEntries(currentState, activeRoleCard, userDisplayName = "") {
  const roleCard = renderRoleCardWithUser(activeRoleCard, userDisplayName);
  const roleCardName = resolveRoleCardDisplayName(activeRoleCard);
  const globalLorebook = normalizeGlobalLorebook(currentState?.globalLorebook);
  const globalEntries = globalLorebook.enabled
    ? globalLorebook.entries.map((entry) => ({
      ...entry,
      id: `global:${getLorebookEntryIdentity(entry)}`,
      key: injectUserPlaceholder(entry.key, userDisplayName, roleCardName),
      keywords: splitLorebookKeywords(
        entry.keywords.map((keyword) => injectUserPlaceholder(keyword, userDisplayName, roleCardName))
      ),
      secondaryKeywords: splitLorebookKeywords(
        entry.secondaryKeywords.map((keyword) => injectUserPlaceholder(keyword, userDisplayName, roleCardName))
      ),
      content: injectUserPlaceholder(entry.content, userDisplayName, roleCardName)
    }))
    : [];
  return [
    ...normalizeRoleCardLorebooks(roleCard?.lorebooks),
    ...globalEntries
  ];
}

function getLorebookContextSource(state, runtimeUserName = "", purpose = "reasoner") {
  const latestUser = getLatestUserMessage(state);
  const previousAssistant = getPreviousAssistantMessage(state, latestUser?.id || "");
  const latestUserContent = latestUser ? safeText(latestUser.content) : "";
  const previousAssistantContent = previousAssistant
    ? safeText(previousAssistant?.content)
    : "";
  return [previousAssistantContent, latestUserContent]
    .filter(Boolean)
    .join("\n")
    .toLowerCase();
}

function getLorebookEntryIdentity(entry) {
  return safeText(entry?.id) || safeText(entry?.key);
}

function hashStringToPercent(value = "") {
  const text = safeText(value);
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash >>> 0) % 100;
}

function getLorebookProbabilitySeed(currentState = state, entry = {}) {
  const latestUser = getLatestUserMessage(currentState);
  return [
    getLorebookEntryIdentity(entry),
    getMessageTurnNumber(latestUser),
    latestUser?.id,
    safeText(latestUser?.content).slice(0, 120)
  ].filter(Boolean).join("|");
}

function passesLorebookProbability(entry = {}, currentState = state) {
  const probability = normalizeLorebookProbability(entry.probability, 100);
  if (probability >= 100) {
    return true;
  }
  if (probability <= 0) {
    return false;
  }
  return hashStringToPercent(getLorebookProbabilitySeed(currentState, entry)) < probability;
}

function doesLorebookKeywordGroupMatch(sourceText = "", keywords = []) {
  const text = safeText(sourceText).toLowerCase();
  return (Array.isArray(keywords) ? keywords : [])
    .map((keyword) => safeText(keyword).toLowerCase())
    .filter(Boolean)
    .some((keyword) => text.includes(keyword));
}

function doesLorebookEntryMatchSource(entry = {}, sourceText = "") {
  if (!doesLorebookKeywordGroupMatch(sourceText, entry.keywords)) {
    return false;
  }
  const secondaryKeywords = splitLorebookKeywords(entry.secondaryKeywords);
  if (secondaryKeywords.length === 0) {
    return true;
  }
  return doesLorebookKeywordGroupMatch(sourceText, secondaryKeywords);
}

function isPermanentLorebookEntry(entry = {}) {
  return Boolean(entry.permanent || entry.constant || entry.alwaysActive || entry.always_active);
}

function getEffectiveLorebookDedupTurnThreshold(currentState = state, nextTurn = false) {
  const compressionState = normalizeContextCompressionState(currentState?.contextCompression);
  let threshold = compressionState.compressedThroughTurnNumber;
  const latestUser = getLatestUserMessage(currentState);
  if (!latestUser || !isContextCompressionEnabled(currentState)) {
    return threshold;
  }

  const contextLimit = Math.max(1, getDialogueContextRounds(currentState));
  const rounds = getCompletedDialogueRoundsBeforeLatestUser(currentState, latestUser.id, nextTurn);
  const uncompressedRounds = rounds.filter((round) => getRoundTurnNumber(round) > threshold);
  if (uncompressedRounds.length >= contextLimit) {
    threshold = getRoundTurnNumber(uncompressedRounds[uncompressedRounds.length - 1]) || threshold;
  }
  return threshold;
}

function getAttachedLorebookEntryIdsSinceLastCompression(currentState = state, nextTurn = false) {
  const threshold = getEffectiveLorebookDedupTurnThreshold(currentState, nextTurn);
  const ids = new Set();
  (Array.isArray(currentState?.conversation) ? currentState.conversation : []).forEach((message) => {
    if (!message || message.role !== "user") {
      return;
    }
    const turnNumber = getMessageTurnNumber(message);
    if (!turnNumber || turnNumber <= threshold) {
      return;
    }

    [
      message.lorebookTriggeredEntryIds,
      message.triggeredLorebookEntryIds,
      message.extra?.lorebookTriggeredEntryIds,
      message.extra?.triggeredLorebookEntryIds
    ].forEach((value) => {
      (Array.isArray(value) ? value : []).forEach((id) => {
        const normalizedId = safeText(id);
        if (normalizedId) {
          ids.add(normalizedId);
        }
      });
    });
  });
  return ids;
}

function matchAvailableLorebookEntries(state, activeCard, sourceText, runtimeUserName = "", nextTurn = false) {
  if (!activeCard?.id || !sourceText) return [];
  const resolvedUserName = resolveUserDisplayName(state?.userProfile, runtimeUserName);
  const lorebooks = getRenderedRoleCardLorebookEntries(state, activeCard, resolvedUserName);
  const alreadyAttachedEntryIds = getAttachedLorebookEntryIdsSinceLastCompression(state, nextTurn);
  return lorebooks.filter((entry) =>
    entry.enabled !== false &&
    !isPermanentLorebookEntry(entry) &&
    !alreadyAttachedEntryIds.has(getLorebookEntryIdentity(entry)) &&
    doesLorebookEntryMatchSource(entry, sourceText)
  );
}

function resolveTriggeredLorebookEntries(state, activeRoleCard, runtimeUserName = "", purpose = "reasoner") {
  if (hasKeepWorldDirective(getLatestUserMessage(state)?.content)) return [];
  return matchAvailableLorebookEntries(
    state,
    activeRoleCard || getActiveRoleCard(state),
    getLorebookContextSource(state, runtimeUserName, purpose),
    runtimeUserName
  ).filter((entry) => passesLorebookProbability(entry, state));
}

function getPermanentRoleCardLorebookEntries(state, activeRoleCard, runtimeUserName = "", purpose = "reasoner") {
  if (purpose !== "reasoner") {
    return [];
  }
  if (hasKeepWorldDirective(getLatestUserMessage(state)?.content)) {
    return [];
  }
  const activeCard = activeRoleCard || getActiveRoleCard(state);
  if (!activeCard?.id) {
    return [];
  }
  const resolvedUserName = resolveUserDisplayName(state?.userProfile, runtimeUserName);
  return getRenderedRoleCardLorebookEntries(state, activeCard, resolvedUserName)
    .filter((entry) =>
      entry.enabled !== false &&
      isPermanentLorebookEntry(entry) &&
      safeText(entry.content) &&
      passesLorebookProbability(entry, state)
    );
}

function getTriggeredRoleCardLorebooks(state, activeRoleCard, runtimeUserName = "", purpose = "reasoner") {
  return resolveTriggeredLorebookEntries(state, activeRoleCard, runtimeUserName, purpose);
}

function formatTriggeredLorebooksForPrompt(state, activeRoleCard, runtimeUserName = "", purpose = "reasoner") {
  if (purpose !== "reasoner") {
    return "";
  }
  const triggeredLorebooks = getTriggeredRoleCardLorebooks(state, activeRoleCard, runtimeUserName, purpose);
  return formatLorebookEntriesForPrompt(triggeredLorebooks);
}

function formatLorebookEntriesForPrompt(entries = []) {
  const normalized = Array.isArray(entries) ? entries.filter(Boolean) : [];
  if (normalized.length === 0) {
    return "";
  }
  return [
    "【觸發世界書 Lorebooks】",
    normalized.map((entry, index) => `${index + 1}. ${entry.key}\n${entry.content}`).join("\n\n")
  ].join("\n");
}

function getAppliedLorebookEntryNames(entries = []) {
  const seen = new Set();
  return (Array.isArray(entries) ? entries : [])
    .map((entry) => safeText(entry?.key) || "未命名世界書")
    .filter((name) => {
      const identity = normalizeChineseTextForMatch(name);
      if (!identity || seen.has(identity)) {
        return false;
      }
      seen.add(identity);
      return true;
    });
}

function formatLorebookTriggerNotice(names = []) {
  const normalized = Array.isArray(names) ? names.map((name) => safeText(name)).filter(Boolean) : [];
  return normalized.length > 0 ? `【!! 世界書觸發了 ${normalized.join("、")}】` : "";
}

function formatNextTurnLorebookNotice(currentState, assistantContent, runtimeUserName = "") {
  if (hasActiveAssistantTarget(currentState)) return "";
  const matches = matchAvailableLorebookEntries(
    currentState,
    getActiveRoleCard(currentState),
    safeText(assistantContent),
    runtimeUserName,
    true
  );
  const names = getAppliedLorebookEntryNames(matches.filter((entry) =>
    normalizeLorebookProbability(entry.probability, 100) > 0
  ));
  return names.length > 0
    ? `下一輪可能觸發世界書：${names.join("、")}。要略過，請在下一次輸入加入 {{保持世界}}。`
    : "";
}

function formatRoleCardForPrompt(roleCard, options = {}) {
  const includeOpeningDialogue = options.includeOpeningDialogue !== false;
  const permanentLorebookEntries = Array.isArray(options.permanentLorebookEntries)
    ? options.permanentLorebookEntries
    : [];
  if (!roleCard) {
    return "";
  }

  const lines = [
    roleCard.name ? `名字:${roleCard.name}` : "",
    ...normalizeRoleCardCustomSections(roleCard.customSections, roleCard)
      .filter((section) => section.enabled !== false && (section.name || section.content))
      .map((section) => `${section.name || "自定義內容"}:${section.content}`),
    ...permanentLorebookEntries
      .filter((entry) => safeText(entry.key) || safeText(entry.content))
      .map((entry) => `世界書-${entry.key || "永久啟用"}:${entry.content}`)
  ].filter(Boolean);

  if (includeOpeningDialogue && roleCard.openingDialogue) {
    lines.push(`開場對話:${roleCard.openingDialogue}`);
  }

  return lines.join("\n");
}

function formatRoleCardsForPrompt(roleCards, userDisplayName = "", options = {}) {
  const cards = Array.isArray(roleCards) ? roleCards.filter(Boolean) : [roleCards].filter(Boolean);
  if (cards.length === 0) {
    return "未設定";
  }
  const resolvedUserName = safeText(userDisplayName);
  return cards
    .map((card, index) => {
      const renderedCard = resolvedUserName ? renderRoleCardWithUser(card, resolvedUserName) : card;
      const cardContent = formatRoleCardForPrompt(renderedCard, {
        includeOpeningDialogue: false,
        permanentLorebookEntries: options.permanentLorebookEntries || []
      });
      return [`#${index + 1}`, cardContent].filter(Boolean).join("\n");
    })
    .join("\n\n");
}

function formatNoRoleWorldSetting(roleCard) {
  if (!roleCard) {
    return "未設定";
  }
  return [
    getRoleCardCustomSectionValue(roleCard, "詳細描述") ? `核心設定:${getRoleCardCustomSectionValue(roleCard, "詳細描述")}` : "",
    getRoleCardCustomSectionValue(roleCard, "系統指令") ? `補充規則:${getRoleCardCustomSectionValue(roleCard, "系統指令")}` : ""
  ].filter(Boolean).join("\n") || "未設定";
}

function formatNoRoleSceneSetting(roleCard) {
  if (!roleCard) {
    return "未設定";
  }
  return getRoleCardCustomSectionValue(roleCard, "場景") || "未設定";
}

function formatNoRoleAvailableCharacters(roleCard) {
  if (!roleCard) {
    return "未設定";
  }
  return [
    roleCard.name ? `卡片名稱:${roleCard.name}` : "",
    getRoleCardCustomSectionValue(roleCard, "性格") ? `人物資料:${getRoleCardCustomSectionValue(roleCard, "性格")}` : "",
    getRoleCardCustomSectionValue(roleCard, "人物關係（純文字）") ? `可出場人物/關係:${getRoleCardCustomSectionValue(roleCard, "人物關係（純文字）")}` : ""
  ].filter(Boolean).join("\n") || "未設定";
}

function normalizeTimeMatchText(text = "") {
  return normalizeChineseTextForMatch(text);
}

function findTimeTrackingWordOccurrences(normalizedText = "", word = "") {
  const normalizedWord = normalizeTimeMatchText(word);
  const occurrences = [];
  if (!normalizedText || !normalizedWord) {
    return occurrences;
  }
  let index = normalizedText.indexOf(normalizedWord);
  while (index >= 0) {
    occurrences.push({
      start: index,
      end: index + normalizedWord.length
    });
    index = normalizedText.indexOf(normalizedWord, index + Math.max(1, normalizedWord.length));
  }
  return occurrences;
}

function getTimeTrackingRangeGap(left, right) {
  if (!left || !right) {
    return Number.POSITIVE_INFINITY;
  }
  if (left.end <= right.start) {
    return right.start - left.end;
  }
  if (right.end <= left.start) {
    return left.start - right.end;
  }
  return 0;
}

function getTimeTrackingConnectorOccurrences(text = "", config = DEFAULT_TIME_TRACKING_CONFIG) {
  const normalizedText = normalizeTimeMatchText(text);
  return (Array.isArray(config.connectorWords) ? config.connectorWords : [])
    .flatMap((word) => findTimeTrackingWordOccurrences(normalizedText, word));
}

function getTimeTrackingNoChangeOccurrences(text = "", config = DEFAULT_TIME_TRACKING_CONFIG) {
  const normalizedText = normalizeTimeMatchText(text);
  return (Array.isArray(config.noChangeWords) ? config.noChangeWords : [])
    .flatMap((word) => findTimeTrackingWordOccurrences(normalizedText, word));
}

function isTimeTrackingConnectorBlocked(text = "", connectorRange = null, config = DEFAULT_TIME_TRACKING_CONFIG) {
  if (!connectorRange) {
    return false;
  }
  return getTimeTrackingNoChangeOccurrences(text, config)
    .some((blockedRange) =>
      getTimeTrackingRangeGap(blockedRange, connectorRange) <= TIME_TRACKING_CONNECTOR_PROXIMITY_CHARS
    );
}

function isTimeTrackingRangeBlockedByNoChange(text = "", range = null, config = DEFAULT_TIME_TRACKING_CONFIG) {
  if (!range) {
    return false;
  }
  return getTimeTrackingNoChangeOccurrences(text, config)
    .some((blockedRange) =>
      getTimeTrackingRangeGap(blockedRange, range) <= TIME_TRACKING_CONNECTOR_PROXIMITY_CHARS
    );
}

function isNearTimeTrackingConnector(text = "", range = null, config = DEFAULT_TIME_TRACKING_CONFIG) {
  if (!range) {
    return false;
  }
  return getTimeTrackingConnectorOccurrences(text, config)
    .some((connectorRange) =>
      connectorRange.end <= range.start &&
      getTimeTrackingRangeGap(connectorRange, range) <= TIME_TRACKING_CONNECTOR_PROXIMITY_CHARS &&
      !isTimeTrackingConnectorBlocked(text, connectorRange, config)
    );
}

function findTimeTrackingSceneRanges(text, config) {
  const normalizeWords = (words) => words.map(normalizeTimeMatchText)
    .filter(Boolean).sort((a, b) => b.length - a.length);
  const nextDayWords = normalizeWords(config.nextDayWords);
  const periodWords = normalizeWords([...config.morningWords, ...config.noonWords, ...config.eveningWords]);
  const endsHeading = (tail) => /^[\t *_]*(?:[,、:。!?\n]|$)/u.test(tail);
  const ranges = [];
  for (const boundary of text.matchAll(/(?:^|[。!?\n])[\t *_#]*/gu)) {
    const start = boundary.index + boundary[0].length;
    const heading = text.slice(start);
    const nextDay = nextDayWords.find((word) => heading.startsWith(word));
    const dayPrefix = nextDay || /^(?:当天|当)/u.exec(heading)?.[0] || "";
    const afterDay = heading.slice(dayPrefix.length);
    const separator = /^[\t ,、:—–-]*/u.exec(afterDay)[0];
    const weekday = /^(?:星期|周|週)[一二三四五六日天][\t ]*/u.exec(afterDay.slice(separator.length))?.[0] || "";
    const periodOffset = dayPrefix.length + separator.length + weekday.length;
    const period = periodWords.find((word) => heading.startsWith(word, periodOffset));
    const afterPeriod = period ? heading.slice(periodOffset + period.length) : "";
    const clock = period && /^[\t ]*(?:\d{1,2}|[一二两三四五六七八九十]+)[\t ]*(?:点|时|:\d{2})/u.test(afterPeriod);
    const hasPeriodHeading = period && (clock || weekday || dayPrefix === "当天" || (nextDay && endsHeading(afterPeriod)));
    if (nextDay && (hasPeriodHeading || endsHeading(afterDay))) {
      ranges.push({ start, end: start + nextDay.length });
    }
    if (hasPeriodHeading) {
      ranges.push({ start: start + periodOffset, end: start + periodOffset + period.length });
    }
  }
  return ranges;
}

function shouldApplyTimeTrackingRange(text = "", range = null, config = DEFAULT_TIME_TRACKING_CONFIG, options = {}) {
  if (!range || isTimeTrackingRangeBlockedByNoChange(text, range, config)) {
    return false;
  }
  if (options.allowBareTimeExpressions) {
    return true;
  }
  return options.sceneRanges?.some(({ start, end }) => start === range.start && end === range.end) ||
    isNearTimeTrackingConnector(text, range, config);
}

function parseChineseSmallNumber(value = "") {
  const raw = safeText(value)
    .replace(/[兩两]/gu, "二")
    .replace(/[〇○Ｏ]/gu, "零")
    .replace(/\s+/gu, "");
  if (!raw) {
    return null;
  }
  if (/^\d+$/u.test(raw)) {
    const parsed = Math.floor(Number(raw));
    return parsed >= 0 && parsed <= 9999 ? parsed : null;
  }
  const digits = {
    零: 0,
    一: 1,
    二: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9
  };
  if (/^[零一二三四五六七八九]+$/u.test(raw)) {
    const parsed = Number([...raw].map((char) => digits[char]).join(""));
    return Number.isFinite(parsed) && parsed <= 9999 ? parsed : null;
  }
  if (!/^[零一二三四五六七八九十百千]+$/u.test(raw)) {
    return null;
  }
  const units = { 十: 10, 百: 100, 千: 1000 };
  let total = 0;
  let pendingDigit = null;
  let previousUnit = 10000;
  for (const char of raw) {
    if (Object.prototype.hasOwnProperty.call(digits, char)) {
      pendingDigit = digits[char];
      continue;
    }
    const unit = units[char];
    if (!unit || unit >= previousUnit) {
      return null;
    }
    total += (pendingDigit ?? 1) * unit;
    pendingDigit = null;
    previousUnit = unit;
  }
  const parsed = total + (pendingDigit ?? 0);
  return parsed >= 0 && parsed <= 9999 ? parsed : null;
}

function parseChineseDigitYear(value = "") {
  const raw = safeText(value)
    .replace(/[〇○Ｏ]/gu, "零")
    .replace(/\s+/g, "");
  if (/^\d{3,4}$/u.test(raw)) {
    return normalizeTimeTrackingYear(raw, 0);
  }
  const digits = {
    零: "0",
    一: "1",
    二: "2",
    三: "3",
    四: "4",
    五: "5",
    六: "6",
    七: "7",
    八: "8",
    九: "9"
  };
  if (!/^[零一二三四五六七八九]{3,4}$/u.test(raw)) {
    return null;
  }
  const parsed = Number([...raw].map((char) => digits[char]).join(""));
  return Number.isFinite(parsed) && parsed >= 1 && parsed <= 9999 ? parsed : null;
}

function findExplicitYear(text = "", config = DEFAULT_TIME_TRACKING_CONFIG, options = {}) {
  const normalizedText = normalizeTimeMatchText(text);
  const matches = [...normalizedText.matchAll(/(\d{3,4}|[零一二三四五六七八九〇○Ｏ]{3,4})\s*年/gu)];
  const candidates = matches
    .map((match) => {
      const year = parseChineseDigitYear(match[1]);
      const range = {
        start: match.index,
        end: match.index + match[0].length
      };
      return year && shouldApplyTimeTrackingRange(normalizedText, range, config, options)
        ? { year, index: match.index }
        : null;
    })
    .filter(Boolean);
  candidates.sort((left, right) => right.index - left.index);
  return candidates[0]?.year || null;
}

function findExplicitDayNumber(text = "", config = DEFAULT_TIME_TRACKING_CONFIG, options = {}) {
  const normalizedText = normalizeTimeMatchText(text);
  const matches = [...normalizedText.matchAll(/第\s*(\d{1,4}|[零一二三四五六七八九十百千兩两〇○Ｏ]+)\s*天/gu)];
  const candidates = matches
    .map((match) => {
      const dayNumber = parseChineseSmallNumber(match[1]);
      const range = {
        start: match.index,
        end: match.index + match[0].length
      };
      return Number.isFinite(dayNumber) &&
        dayNumber > 0 &&
        shouldApplyTimeTrackingRange(normalizedText, range, config, options)
        ? { dayNumber, index: match.index }
        : null;
    })
    .filter(Boolean);
  candidates.sort((left, right) => right.index - left.index);
  return candidates[0]?.dayNumber || null;
}

function findDayAfterIncrement(text = "", config = DEFAULT_TIME_TRACKING_CONFIG, options = {}) {
  const normalizedText = normalizeTimeMatchText(text);
  const matches = [...normalizedText.matchAll(/([0-9]+|[零一二三四五六七八九十百千兩两〇○Ｏ]+)\s*天\s*[後后]/gu)];
  const values = matches
    .filter((match) => shouldApplyTimeTrackingRange(normalizedText, {
      start: match.index,
      end: match.index + match[0].length
    }, config, options))
    .map((match) => parseChineseSmallNumber(match[1]))
    .filter((value) => Number.isFinite(value) && value > 0);
  return values.length > 0 ? Math.max(...values) : 0;
}

function findNextDayIncrement(text = "", config = DEFAULT_TIME_TRACKING_CONFIG, options = {}) {
  const normalizedText = normalizeTimeMatchText(text);
  return (Array.isArray(config.nextDayWords) ? config.nextDayWords : [])
    .flatMap((word) => findTimeTrackingWordOccurrences(normalizedText, word))
    .some((range) => shouldApplyTimeTrackingRange(normalizedText, range, config, options));
}

function findExplicitMonthDate(text = "", config = DEFAULT_TIME_TRACKING_CONFIG, fallbackYear = getCurrentCalendarYear(), options = {}) {
  const normalizedText = normalizeTimeMatchText(text);
  const matches = [...normalizedText.matchAll(/(?:(\d{3,4}|[零一二三四五六七八九〇○Ｏ]{3,4})\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*(?:日|號|号)/gu)];
  const candidates = [];
  for (const match of matches) {
    const range = {
      start: match.index,
      end: match.index + match[0].length
    };
    if (!shouldApplyTimeTrackingRange(normalizedText, range, config, options)) {
      continue;
    }
    const year = match[1]
      ? parseChineseDigitYear(match[1])
      : normalizeTimeTrackingYear(fallbackYear);
    const month = Math.floor(Number(match[2]));
    const date = Math.floor(Number(match[3]));
    if (year && isValidMonthDate(month, date, year)) {
      candidates.push({ year, month, date, index: match.index });
    }
  }
  candidates.sort((left, right) => right.index - left.index);
  return candidates[0] || null;
}

function addDaysToMonthDate(year, month, date, days = 0) {
  let nextYear = normalizeTimeTrackingYear(year);
  let nextMonth = Math.floor(Number(month));
  let nextDate = Math.floor(Number(date));
  let remaining = Math.max(0, Math.floor(Number(days) || 0));
  if (!isValidMonthDate(nextMonth, nextDate, nextYear)) {
    const randomDate = createRandomValidMonthDate(nextYear);
    nextMonth = randomDate.month;
    nextDate = randomDate.date;
  }
  while (remaining > 0) {
    nextDate += 1;
    if (nextDate > getMonthDayCount(nextMonth, nextYear)) {
      nextDate = 1;
      if (nextMonth >= 12) {
        nextMonth = 1;
        nextYear += 1;
      } else {
        nextMonth += 1;
      }
    }
    remaining -= 1;
  }
  return { year: nextYear, month: nextMonth, date: nextDate };
}

function advanceTimeTrackingDays(timeTracking, days = 1) {
  const normalized = normalizeTimeTrackingState(timeTracking);
  const increment = Math.max(0, Math.floor(Number(days) || 0));
  if (increment <= 0) {
    return normalized;
  }
  const nextDate = addDaysToMonthDate(
    normalized.currentYear,
    normalized.currentMonth,
    normalized.currentDate,
    increment
  );
  return {
    ...normalized,
    currentDayNumber: normalized.currentDayNumber + increment,
    currentYear: nextDate.year,
    currentMonth: nextDate.month,
    currentDate: nextDate.date,
    updatedAt: nowIso()
  };
}

function setTimeTrackingDayNumber(timeTracking, dayNumber) {
  const normalized = normalizeTimeTrackingState(timeTracking);
  const nextDayNumber = resolveForwardDayNumber(normalized.currentDayNumber, dayNumber);
  const dayDelta = nextDayNumber - normalized.currentDayNumber;
  const nextDate = addDaysToMonthDate(
    normalized.currentYear,
    normalized.currentMonth,
    normalized.currentDate,
    dayDelta
  );
  return {
    ...normalized,
    currentDayNumber: nextDayNumber,
    currentYear: nextDate.year,
    currentMonth: nextDate.month,
    currentDate: nextDate.date,
    updatedAt: nowIso()
  };
}

function getNextTimePeriod(period = TIME_PERIOD_MORNING) {
  const normalized = normalizeTimePeriod(period);
  if (normalized === TIME_PERIOD_MORNING) {
    return TIME_PERIOD_NOON;
  }
  if (normalized === TIME_PERIOD_NOON) {
    return TIME_PERIOD_EVENING;
  }
  return TIME_PERIOD_MORNING;
}

function getTimePeriodTransitionLabel(timeTracking = {}) {
  const normalized = normalizeTimeTrackingState(timeTracking);
  const currentLabel = TIME_PERIOD_LABELS[normalized.currentPeriod] || TIME_PERIOD_LABELS[TIME_PERIOD_MORNING];
  const nextLabel = TIME_PERIOD_LABELS[getNextTimePeriod(normalized.currentPeriod)] || TIME_PERIOD_LABELS[TIME_PERIOD_NOON];
  return `${currentLabel}->${nextLabel}`;
}

function formatTimeTrackingPoint(timeTracking = {}) {
  const normalized = normalizeTimeTrackingState(timeTracking);
  const periodLabel = TIME_PERIOD_LABELS[normalized.currentPeriod] || TIME_PERIOD_LABELS[TIME_PERIOD_MORNING];
  return `第${normalized.currentDayNumber}天${periodLabel}${normalized.currentYear}年${normalized.currentMonth}月${normalized.currentDate}日`;
}

function formatAppliedTimeTransitionNotice(before = {}, after = {}) {
  if (!before || typeof before !== "object" || !before.currentPeriod ||
      !after || typeof after !== "object" || !after.currentPeriod) {
    return "";
  }
  const previous = normalizeTimeTrackingState(before);
  const current = normalizeTimeTrackingState(after);
  if (!previous.enabled || !current.enabled) {
    return "";
  }
  const changedDay = previous.currentDayNumber !== current.currentDayNumber ||
    previous.currentYear !== current.currentYear ||
    previous.currentMonth !== current.currentMonth ||
    previous.currentDate !== current.currentDate;
  const changedPeriod = previous.currentPeriod !== current.currentPeriod;
  if (!changedDay && !changedPeriod) {
    return "";
  }

  const previousPeriod = TIME_PERIOD_LABELS[previous.currentPeriod] || TIME_PERIOD_LABELS[TIME_PERIOD_MORNING];
  const currentPeriod = TIME_PERIOD_LABELS[current.currentPeriod] || TIME_PERIOD_LABELS[TIME_PERIOD_MORNING];
  if (!changedDay) {
    return `【已從${previousPeriod}跳到${currentPeriod}了 -ω-)b】`;
  }
  if (current.currentDayNumber === previous.currentDayNumber + 1) {
    return `【已從${previousPeriod}跳到隔天${currentPeriod}了 -ω-)b】`;
  }
  if (current.currentDayNumber === previous.currentDayNumber) {
    return `【已從${previousPeriod}跳到${current.currentYear}年${current.currentMonth}月${current.currentDate}日${currentPeriod}了 -ω-)b】`;
  }
  return `【已從第${previous.currentDayNumber}天${previousPeriod}跳到第${current.currentDayNumber}天${currentPeriod}了 -ω-)b】`;
}

function createPendingTimeTrackingTransition(targetTimeTracking = {}, source = "auto") {
  const target = normalizeTimeTrackingState(targetTimeTracking);
  return {
    source: source === "assistant_text" ? "assistant_text" : "auto",
    currentDayNumber: target.currentDayNumber,
    currentPeriod: target.currentPeriod,
    currentYear: target.currentYear,
    currentMonth: target.currentMonth,
    currentDate: target.currentDate,
    createdAt: nowIso()
  };
}

function getPendingTimeTrackingTarget(timeTracking = {}) {
  const normalized = normalizeTimeTrackingState(timeTracking);
  const pendingTransition = normalizePendingTimeTrackingTransition(
    normalized.pendingTransition,
    normalized
  );
  if (!pendingTransition) {
    return null;
  }
  return normalizeTimeTrackingState({
    ...normalized,
    ...pendingTransition,
    pendingTransition: null,
    autoPeriod: {
      ...normalized.autoPeriod,
      turnsSinceChange: 0
    }
  });
}

function resetAutoTimePeriodCounter(timeTracking = {}) {
  const normalized = normalizeTimeTrackingState(timeTracking);
  return {
    ...normalized,
    autoPeriod: {
      ...normalized.autoPeriod,
      turnsSinceChange: 0
    }
  };
}

function advanceTimeTrackingPeriod(timeTracking = {}) {
  const normalized = normalizeTimeTrackingState(timeTracking);
  const nextPeriod = getNextTimePeriod(normalized.currentPeriod);
  const base = normalized.currentPeriod === TIME_PERIOD_EVENING
    ? advanceTimeTrackingDays(normalized, 1)
    : normalized;
  return {
    ...base,
    currentPeriod: nextPeriod,
    autoPeriod: {
      ...normalized.autoPeriod,
      turnsSinceChange: 0
    },
    updatedAt: nowIso()
  };
}

function advanceTimeTrackingFromUserInput(currentState, userInput = "") {
  if (!currentState || typeof currentState !== "object" || hasActiveAssistantTarget(currentState)) {
    return false;
  }
  const timeTracking = normalizeTimeTrackingState(currentState.timeTracking);
  if (!timeTracking.enabled) {
    currentState.timeTracking = timeTracking;
    return false;
  }
  if (!hasTimePeriodAdvanceWord(userInput, timeTracking.config.periodAdvanceWords)) {
    currentState.timeTracking = timeTracking;
    return false;
  }
  currentState.timeTracking = normalizeTimeTrackingState({
    ...advanceTimeTrackingPeriod(timeTracking),
    pendingTransition: null,
    updatedAt: nowIso()
  });
  return true;
}

function shouldWarnBeforeAutoTimePeriodSwitch(timeTracking = {}) {
  const normalized = normalizeTimeTrackingState(timeTracking);
  const autoPeriod = normalizeTimeTrackingAutoPeriodConfig(normalized.autoPeriod);
  if (!normalized.enabled || !autoPeriod.enabled) {
    return false;
  }
  if (normalized.pendingTransition?.source === "auto") {
    return true;
  }
  return autoPeriod.turnsSinceChange >= Math.max(0, autoPeriod.roundsPerPeriod - 1);
}

function formatAutoTimePeriodWarning(timeTracking = {}) {
  const normalized = normalizeTimeTrackingState(timeTracking);
  const autoPeriod = normalizeTimeTrackingAutoPeriodConfig(normalized.autoPeriod);
  if (!normalized.enabled || !autoPeriod.enabled || !shouldWarnBeforeAutoTimePeriodSwitch(normalized)) {
    return "";
  }
  const pendingTarget = getPendingTimeTrackingTarget(normalized);
  const transitionLabel = pendingTarget
    ? `${formatTimeTrackingPoint(normalized)} -> ${formatTimeTrackingPoint(pendingTarget)}`
    : getTimePeriodTransitionLabel(normalized);
  return `代碼即將自動切換時間 ${transitionLabel}，如果不想切換，請在下一次對話中加入 {{保持時間}}，會延後 ${autoPeriod.roundsPerPeriod} 回合`;
}

function formatAssistantTimeTransitionWarning(timeTracking = {}) {
  const normalized = normalizeTimeTrackingState(timeTracking);
  const pendingTarget = getPendingTimeTrackingTarget(normalized);
  if (!normalized.enabled || normalized.pendingTransition?.source !== "assistant_text" || !pendingTarget) {
    return "";
  }
  return `AI 對話即將切換時間 ${formatTimeTrackingPoint(normalized)} -> ${formatTimeTrackingPoint(pendingTarget)}，如果不想切換，請在下一次對話中加入 {{保持時間}}`;
}

function formatPendingTimeTrackingWarning(timeTracking = {}) {
  const normalized = normalizeTimeTrackingState(timeTracking);
  if (normalized.pendingTransition?.source === "assistant_text") {
    return formatAssistantTimeTransitionWarning(normalized);
  }
  if (normalized.pendingTransition?.source === "auto") {
    return formatAutoTimePeriodWarning(normalized);
  }
  return "";
}

function resolvePendingTimeTrackingBeforeUserTurn(currentState, userInput = "") {
  if (!currentState || typeof currentState !== "object") {
    return { applied: false, kept: false };
  }
  if (hasActiveAssistantTarget(currentState)) {
    return { applied: false, kept: false };
  }
  let timeTracking = normalizeTimeTrackingState(currentState.timeTracking);
  if (!timeTracking.enabled) {
    currentState.timeTracking = timeTracking;
    return { applied: false, kept: false };
  }

  let pendingTransition = timeTracking.pendingTransition;
  if (!pendingTransition && shouldWarnBeforeAutoTimePeriodSwitch(timeTracking)) {
    pendingTransition = createPendingTimeTrackingTransition(
      advanceTimeTrackingPeriod(timeTracking),
      "auto"
    );
    timeTracking = normalizeTimeTrackingState({
      ...timeTracking,
      pendingTransition
    });
  }
  if (!pendingTransition) {
    currentState.timeTracking = timeTracking;
    return { applied: false, kept: false };
  }

  const keepTime = hasKeepTimeDirective(userInput);
  if (keepTime) {
    currentState.timeTracking = normalizeTimeTrackingState({
      ...timeTracking,
      pendingTransition: null,
      autoPeriod: {
        ...timeTracking.autoPeriod,
        turnsSinceChange: 0
      },
      updatedAt: nowIso()
    });
    return { applied: false, kept: true };
  }

  const target = getPendingTimeTrackingTarget(timeTracking);
  currentState.timeTracking = normalizeTimeTrackingState({
    ...(target || timeTracking),
    pendingTransition: null,
    updatedAt: nowIso()
  });
  return { applied: Boolean(target), kept: false };
}

function detectTimePeriodFromText(text = "", config = DEFAULT_TIME_TRACKING_CONFIG, options = {}) {
  const normalizedText = normalizeTimeMatchText(text);
  if (!normalizedText) {
    return "";
  }
  const candidates = [
    [TIME_PERIOD_MORNING, config.morningWords],
    [TIME_PERIOD_NOON, config.noonWords],
    [TIME_PERIOD_EVENING, config.eveningWords]
  ].flatMap(([period, words]) =>
    (Array.isArray(words) ? words : [])
      .map((word) => {
        const normalizedWord = normalizeTimeMatchText(word);
        return findTimeTrackingWordOccurrences(normalizedText, normalizedWord)
          .filter((range) => shouldApplyTimeTrackingRange(normalizedText, range, config, options))
          .map((range) => ({ period, index: range.start }));
      })
      .flat()
      .filter((item) => item && item.index >= 0)
  );
  candidates.sort((left, right) => right.index - left.index);
  return candidates[0]?.period || "";
}

function updateTimeTrackingFromText(currentState, text = "", options = {}) {
  if (!currentState || typeof currentState !== "object") {
    return { changed: false };
  }
  let timeTracking = normalizeTimeTrackingState(currentState.timeTracking);
  const beforeTimeTracking = timeTracking;
  if (!timeTracking.enabled) {
    currentState.timeTracking = timeTracking;
    return { changed: false };
  }
  const content = safeText(text);
  if (!content) {
    currentState.timeTracking = timeTracking;
    return { changed: false };
  }
  const config = normalizeTimeTrackingConfig(timeTracking.config);
  const matchOptions = {
    allowBareTimeExpressions: Boolean(options.allowBareTimeExpressions),
    sceneRanges: options.allowBareTimeExpressions
      ? []
      : findTimeTrackingSceneRanges(normalizeTimeMatchText(content), config)
  };
  let dayChangedByText = false;

  const explicitDate = findExplicitMonthDate(content, config, timeTracking.currentYear, matchOptions);
  if (explicitDate) {
    timeTracking = {
      ...timeTracking,
      currentYear: explicitDate.year,
      currentMonth: explicitDate.month,
      currentDate: explicitDate.date,
      updatedAt: nowIso()
    };
  } else {
    const explicitYear = findExplicitYear(content, config, matchOptions);
    if (explicitYear) {
      timeTracking = {
        ...timeTracking,
        currentYear: explicitYear,
        updatedAt: nowIso()
      };
    }
  }

  const explicitDayNumber = findExplicitDayNumber(content, config, matchOptions);
  if (explicitDayNumber) {
    timeTracking = setTimeTrackingDayNumber(timeTracking, explicitDayNumber);
    dayChangedByText = true;
  } else {
    const dayAfterIncrement = findDayAfterIncrement(content, config, matchOptions);
    if (dayAfterIncrement > 0) {
      timeTracking = advanceTimeTrackingDays(timeTracking, dayAfterIncrement);
      dayChangedByText = true;
    } else if (findNextDayIncrement(content, config, matchOptions)) {
      timeTracking = advanceTimeTrackingDays(timeTracking, 1);
      dayChangedByText = true;
    }
  }

  const detectedPeriod = detectTimePeriodFromText(content, config, matchOptions);
  if (detectedPeriod) {
    if (!dayChangedByText && shouldAdvanceDayForEarlierTimePeriod(timeTracking.currentPeriod, detectedPeriod)) {
      timeTracking = advanceTimeTrackingDays(timeTracking, 1);
    }
    timeTracking = {
      ...timeTracking,
      currentPeriod: detectedPeriod,
      updatedAt: nowIso()
    };
  }

  const normalizedAfter = normalizeTimeTrackingState(timeTracking);
  const changed = beforeTimeTracking.currentDayNumber !== normalizedAfter.currentDayNumber ||
    beforeTimeTracking.currentPeriod !== normalizedAfter.currentPeriod ||
    beforeTimeTracking.currentYear !== normalizedAfter.currentYear ||
    beforeTimeTracking.currentMonth !== normalizedAfter.currentMonth ||
    beforeTimeTracking.currentDate !== normalizedAfter.currentDate;
  currentState.timeTracking = changed
    ? resetAutoTimePeriodCounter(normalizedAfter)
    : normalizedAfter;
  return { changed };
}

function updateTimeTrackingFromMessage(currentState, message = {}) {
  if (!message || typeof message !== "object" || hasActiveAssistantTarget(currentState)) {
    return;
  }
  const isOpeningOrAnyUserTimeSource = message.role === "user" || message.source === "opening";
  updateTimeTrackingFromText(currentState, message.role === "user"
    ? safeText(message.content || message.baseModelContent || message.extra?.baseModelContent)
    : safeText(message.content), {
      allowBareTimeExpressions: isOpeningOrAnyUserTimeSource
    });
}

function updateTimeTrackingAfterAssistantTurn(currentState, assistantText = "", userInput = "") {
  if (hasActiveAssistantTarget(currentState)) {
    return { autoTimeWarning: "" };
  }
  let timeTracking = normalizeTimeTrackingState(currentState?.timeTracking);
  if (!timeTracking.enabled) {
    currentState.timeTracking = timeTracking;
    return { autoTimeWarning: "" };
  }

  const assistantTextCandidate = {
    timeTracking: normalizeTimeTrackingState({
      ...timeTracking,
      pendingTransition: null
    })
  };
  const textUpdate = updateTimeTrackingFromText(assistantTextCandidate, assistantText);
  if (textUpdate.changed) {
    currentState.timeTracking = normalizeTimeTrackingState({
      ...timeTracking,
      pendingTransition: createPendingTimeTrackingTransition(
        assistantTextCandidate.timeTracking,
        "assistant_text"
      ),
      updatedAt: nowIso()
    });
    return { autoTimeWarning: formatPendingTimeTrackingWarning(currentState.timeTracking) };
  }

  const autoPeriod = normalizeTimeTrackingAutoPeriodConfig(timeTracking.autoPeriod);
  const keepTime = hasKeepTimeDirective(userInput);
  if (!autoPeriod.enabled) {
    currentState.timeTracking = timeTracking;
    return { autoTimeWarning: "" };
  }
  if (keepTime) {
    currentState.timeTracking = normalizeTimeTrackingState({
      ...timeTracking,
      autoPeriod: {
        ...autoPeriod,
        turnsSinceChange: 0
      },
      updatedAt: nowIso()
    });
    return { autoTimeWarning: "" };
  }

  const nextCount = autoPeriod.turnsSinceChange + 1;
  const warningThreshold = Math.max(1, autoPeriod.roundsPerPeriod - 1);
  if (nextCount >= warningThreshold) {
    currentState.timeTracking = normalizeTimeTrackingState({
      ...timeTracking,
      autoPeriod: {
        ...autoPeriod,
        turnsSinceChange: nextCount
      },
      pendingTransition: createPendingTimeTrackingTransition(
        advanceTimeTrackingPeriod(timeTracking),
        "auto"
      ),
      updatedAt: nowIso()
    });
    return { autoTimeWarning: formatPendingTimeTrackingWarning(currentState.timeTracking) };
  }

  currentState.timeTracking = normalizeTimeTrackingState({
    ...timeTracking,
    autoPeriod: {
      ...autoPeriod,
      turnsSinceChange: nextCount
    },
    updatedAt: nowIso()
  });
  return { autoTimeWarning: "" };
}

function formatTimeTrackingPromptBlock(currentState = state, options = {}) {
  if (hasActiveAssistantTarget(currentState)) {
    return "";
  }
  const timeTracking = normalizeTimeTrackingState(currentState?.timeTracking);
  if (!timeTracking.enabled) {
    return "";
  }
  const periodLabel = TIME_PERIOD_LABELS[timeTracking.currentPeriod] || TIME_PERIOD_LABELS[TIME_PERIOD_MORNING];
  return [
    `當前時間 | 數值: 第${timeTracking.currentDayNumber}天${periodLabel}${timeTracking.currentYear}年${timeTracking.currentMonth}月${timeTracking.currentDate}日`
  ].filter(Boolean).join("\n");
}

function appendUserIdentityTextToContent(content = "", currentState = state, runtimeUserName = "") {
  const base = safeText(content);
  if (!shouldIncludeUserCustomSupplement(getChatApiReasoningEffort())) {
    return base;
  }
  const identityText = injectTemplatePlaceholders(
    currentState?.userProfile?.identityText,
    createTemplateVariables(currentState, runtimeUserName)
  );
  if (!identityText) {
    return base;
  }
  return [
    base,
    "【使用者自訂補充】",
    identityText
  ].filter(Boolean).join("\n\n");
}

function appendTriggeredLorebooksToUserContent(content = "", currentState = state, runtimeUserName = "") {
  const base = safeText(content);
  const activeRoleCard = getActiveRoleCard(currentState);
  const resolvedUserName = resolveUserDisplayName(currentState?.userProfile, runtimeUserName);
  const lorebooksBlock = formatTriggeredLorebooksForPrompt(currentState, activeRoleCard, resolvedUserName, "reasoner");
  return [base, lorebooksBlock].filter(Boolean).join("\n\n");
}

function appendTimeTrackingTextToContent(content = "", currentState = state, options = {}) {
  return [safeText(content), formatTimeTrackingPromptBlock(currentState, options)].filter(Boolean).join("\n\n");
}

function getUserMessageDiscordPlayerSlot(message = {}) {
  return normalizeDiscordPlayerSlot(message.discordPlayerSlot || message.extra?.discordPlayerSlot);
}

function isCompressionProfileStateActivated(profileState = {}) {
  const normalized = normalizeCompressionProfileState(profileState);
  return Boolean(safeText(normalized.summary) || Number(normalized.compressedThroughTurnNumber || 0) > 0);
}

function doesModelAppendTermMatchPlayer(term = {}, playerSlot = "") {
  const normalizedTerm = normalizeModelAppendTermConfig(term);
  const normalizedPlayerSlot = normalizeDiscordPlayerSlot(playerSlot);
  if (!normalizedTerm.enabled || !normalizedTerm.content || !normalizedPlayerSlot) {
    return false;
  }
  if (normalizedTerm.player === MODEL_APPEND_PLAYER_OTHER) {
    return normalizedPlayerSlot !== "user1" && normalizedPlayerSlot !== "user2";
  }
  return normalizedTerm.player === normalizedPlayerSlot;
}

function formatActiveModelAppendTermsForUser(currentState = state, playerSlot = "", runtimeUserName = "") {
  const normalizedPlayerSlot = normalizeDiscordPlayerSlot(playerSlot);
  if (!normalizedPlayerSlot) {
    return "";
  }

  const compressionState = normalizeContextCompressionState(currentState.contextCompression);
  const templateVariables = createTemplateVariables(currentState, runtimeUserName);
  return getEnabledCompressionProfiles(currentState)
    .filter((profile) => isCompressionProfileStateActivated(getCompressionProfileState(compressionState, profile.id)))
    .flatMap((profile) => normalizeModelAppendTermsConfig(profile.appendTerms || []))
    .filter((term) => doesModelAppendTermMatchPlayer(term, normalizedPlayerSlot))
    .map((term) => injectTemplatePlaceholders(term.content, templateVariables))
    .filter(Boolean)
    .join("\n\n");
}

function prependDiscordPlayerSlotToUserContent(content = "", playerSlot = "") {
  const normalizedPlayerSlot = normalizeDiscordPlayerSlot(playerSlot);
  if (!normalizedPlayerSlot) {
    return safeText(content);
  }
  return [
    `【目前輸入者】${normalizedPlayerSlot}`,
    safeText(content)
  ].filter(Boolean).join("\n");
}

function stripUserIdentityTextFromContent(content = "") {
  return safeText(content).replace(/\n{2,}【使用者自訂補充】[\s\S]*$/u, "").trim();
}

function getUserBaseModelContent(message) {
  const baseModelContent = safeText(message?.baseModelContent);
  if (baseModelContent) {
    return baseModelContent;
  }
  const modelContent = safeText(message?.modelContent || message?.extra?.modelContent);
  if (modelContent) {
    return stripUserIdentityTextFromContent(modelContent)
      .replace(/\n{2,}【觸發世界書 Lorebooks】[\s\S]*$/u, "")
      .replace(/\n{2,}當前時間 \| 數值:[^\n]*(?:\n【即將自動切換時間】[^\n]*)?/u, "")
      .trim();
  }
  return stripUserIdentityTextFromContent(message?.content);
}

function getCurrentUserModelContent(message, currentState = state, runtimeUserName = "") {
  const storedModelContent = safeText(message?.modelContent || message?.extra?.modelContent);
  const includeCustomSupplement = shouldIncludeUserCustomSupplement(
    getChatApiReasoningEffort()
  );
  if (message?.preparedModelContent === true && storedModelContent) {
    return includeCustomSupplement ? storedModelContent : stripUserIdentityTextFromContent(storedModelContent);
  }
  if (storedModelContent.includes("【觸發世界書 Lorebooks】") || storedModelContent.includes("【使用者自訂補充】")) {
    return includeCustomSupplement ? storedModelContent : stripUserIdentityTextFromContent(storedModelContent);
  }
  return appendUserIdentityTextToContent(
    appendTriggeredLorebooksToUserContent(
      appendTimeTrackingTextToContent(getUserBaseModelContent(message), currentState, {
        suppressAutoWarning: Boolean(message?.keepTimeDirective || message?.extra?.keepTimeDirective)
      }),
      currentState,
      runtimeUserName
    ),
    currentState,
    runtimeUserName
  );
}

function attachTriggeredLorebooksToUserMessage(message, currentState = state, runtimeUserName = "") {
  if (!message || message.role !== "user") {
    return message;
  }
  if (hasActiveAssistantTarget(currentState)) {
    message.baseModelContent = getUserBaseModelContent(message);
    message.modelContent = message.baseModelContent;
    message.preparedModelContent = true;
    return message;
  }
  const storedModelContent = safeText(message.modelContent || message.extra?.modelContent);
  if (message.preparedModelContent === true && storedModelContent) {
    return message;
  }
  const baseModelContent = getUserBaseModelContent(message);
  const activeRoleCard = getActiveRoleCard(currentState);
  const resolvedUserName = resolveUserDisplayName(currentState?.userProfile, runtimeUserName);
  const triggeredLorebooks = getTriggeredRoleCardLorebooks(currentState, activeRoleCard, resolvedUserName, "reasoner");
  const permanentLorebooks = getPermanentRoleCardLorebookEntries(currentState, activeRoleCard, resolvedUserName, "reasoner");
  const appliedLorebookNames = getAppliedLorebookEntryNames([
    ...permanentLorebooks,
    ...triggeredLorebooks
  ]);
  const playerSlot = getUserMessageDiscordPlayerSlot(message);
  const modelAppendTerms = formatActiveModelAppendTermsForUser(currentState, playerSlot, runtimeUserName);
  message.baseModelContent = baseModelContent;
  message.lorebookTriggeredEntryIds = triggeredLorebooks
    .map((entry) => getLorebookEntryIdentity(entry))
    .filter(Boolean);
  message.lorebookTriggeredEntryNames = appliedLorebookNames;
  message.lorebookTriggerNotice = formatLorebookTriggerNotice(appliedLorebookNames);
  message.modelContent = appendUserIdentityTextToContent(
    [
      prependDiscordPlayerSlotToUserContent(baseModelContent, playerSlot),
      modelAppendTerms,
      formatTimeTrackingPromptBlock(currentState, {
        suppressAutoWarning: Boolean(message.keepTimeDirective || message.extra?.keepTimeDirective)
      }),
      formatLorebookEntriesForPrompt(triggeredLorebooks)
    ].filter(Boolean).join("\n\n"),
    currentState,
    runtimeUserName
  );
  message.preparedModelContent = true;
  return message;
}

function getMinimumReplyChars() {
  const raw = envFirstNumber(["AI_MIN_REPLY_CHARS"], DEFAULT_MIN_REPLY_CHARS);
  if (Number.isFinite(raw) && raw > 0) {
    return Math.floor(raw);
  }
  return DEFAULT_MIN_REPLY_CHARS;
}

function serializeLooseListItem(value) {
  if (typeof value === "string") {
    return safeText(value);
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const relationship = safeText(value.relationship);
    const progress = safeText(value.progress);
    if (relationship || progress) {
      return [relationship, progress].filter(Boolean).join(": ");
    }

    const simplePairs = Object.entries(value)
      .map(([key, item]) => {
        if (item === null || item === undefined) {
          return "";
        }
        if (typeof item === "string") {
          const normalized = safeText(item);
          return normalized ? `${key}: ${normalized}` : "";
        }
        if (typeof item === "number" || typeof item === "boolean") {
          return `${key}: ${String(item)}`;
        }
        return "";
      })
      .filter(Boolean);

    if (simplePairs.length > 0) {
      return simplePairs.join(" | ");
    }

    try {
      return JSON.stringify(value);
    } catch {
      return "";
    }
  }
  if (value === null || value === undefined) {
    return "";
  }
  return safeText(String(value));
}

function countVisibleCharacters(text) {
  return safeText(text).replace(/\s+/g, "").length;
}

function shouldExpandAssistantReply(text, minimum = getMinimumReplyChars()) {
  const content = safeText(text);
  const length = countVisibleCharacters(content);
  return !isSystemAssistantErrorContent(content) &&
    !/^(?:\[error\]|error\s*[:：]|錯誤\s*[:：]|错误\s*[:：])/iu.test(content) &&
    length >= 200 && length < minimum;
}

function dedupeStringArray(items = []) {
  const seen = new Set();
  const result = [];
  normalizeStringArray(items).forEach((item) => {
    const normalized = safeText(item);
    if (!normalized || seen.has(normalized)) {
      return;
    }
    seen.add(normalized);
    result.push(normalized);
  });
  return result;
}

function countConversationTurns(currentState, latestUserMessageId = "") {
  const conversation = Array.isArray(currentState?.conversation) ? currentState.conversation : [];
  if (conversation.length === 0) {
    return normalizeTurnState(currentState?.turnState, currentState).totalUserTurns;
  }

  let latestUserIndex = -1;
  if (latestUserMessageId) {
    latestUserIndex = conversation.findIndex((item) => item?.id === latestUserMessageId);
    if (latestUserIndex >= 0) {
      const explicitTurnNumber = getMessageTurnNumber(conversation[latestUserIndex]);
      if (explicitTurnNumber) {
        return explicitTurnNumber;
      }
    }
  }
  if (latestUserIndex < 0) {
    const latestExplicitTurn = inferTurnCountFromConversation(conversation);
    const storedTurn = normalizeTurnState(currentState?.turnState, currentState).totalUserTurns;
    return Math.max(latestExplicitTurn, storedTurn);
  }

  let count = 0;
  for (let index = 0; index <= latestUserIndex; index += 1) {
    if (conversation[index]?.role === "user" && !isModelInvisibleMessage(conversation[index])) {
      count += 1;
    }
  }
  return count;
}

function normalizeStringArray(value) {
  if (!value) {
    return [];
  }
  if (Array.isArray(value)) {
    return value.map((item) => serializeLooseListItem(item)).filter(Boolean);
  }
  if (typeof value === "string") {
    return value
      .split(/\r?\n|,/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  if (value && typeof value === "object") {
    return [serializeLooseListItem(value)].filter(Boolean);
  }
  return [];
}

function createUiActions(state) {
  return [
    {
      key: "createRoleCard",
      label: "建立角色卡",
      enabled: true
    },
    {
      key: "editAiOutput",
      label: "編輯AI的輸出對話",
      enabled: state.conversation.some((message) => message.role === "assistant" && !isModelInvisibleMessage(message))
    }
  ];
}

function getLatestUserMessage(currentState) {
  if (!Array.isArray(currentState.conversation)) {
    return null;
  }
  for (let i = currentState.conversation.length - 1; i >= 0; i -= 1) {
    const item = currentState.conversation[i];
    if (item?.role === "user" && !isModelInvisibleMessage(item)) {
      return item;
    }
  }
  return null;
}

function getPreviousAssistantMessage(currentState, latestUserMessageId = "") {
  if (!Array.isArray(currentState.conversation) || currentState.conversation.length === 0) {
    return null;
  }

  let latestUserIndex = -1;
  if (latestUserMessageId) {
    latestUserIndex = currentState.conversation.findIndex((item) => item.id === latestUserMessageId);
  }
  if (latestUserIndex < 0) {
    for (let i = currentState.conversation.length - 1; i >= 0; i -= 1) {
      if (currentState.conversation[i]?.role === "user" && !isModelInvisibleMessage(currentState.conversation[i])) {
        latestUserIndex = i;
        break;
      }
    }
  }
  if (latestUserIndex <= 0) {
    return null;
  }

  for (let i = latestUserIndex - 1; i >= 0; i -= 1) {
    const item = currentState.conversation[i];
    if (item?.role === "assistant" && !isModelInvisibleMessage(item)) {
      return item;
    }
  }

  return null;
}

function findLatestUserIndex(currentState, latestUserMessageId = "") {
  if (!Array.isArray(currentState.conversation) || currentState.conversation.length === 0) {
    return -1;
  }

  if (latestUserMessageId) {
    const matchedIndex = currentState.conversation.findIndex((item) => item.id === latestUserMessageId);
    if (matchedIndex >= 0) {
      return matchedIndex;
    }
  }

  for (let i = currentState.conversation.length - 1; i >= 0; i -= 1) {
    if (currentState.conversation[i]?.role === "user" && !isModelInvisibleMessage(currentState.conversation[i])) {
      return i;
    }
  }

  return -1;
}

function getRoleCardOpeningDialogueText(currentState, runtimeUserName = "") {
  const resolvedUserName = resolveUserDisplayName(currentState?.userProfile, runtimeUserName);
  const activeRoleCard = getActiveRoleCard(currentState);
  const cards = Array.isArray(activeRoleCard) ? activeRoleCard.filter(Boolean) : [activeRoleCard].filter(Boolean);
  return cards
    .map((card) => safeText(renderRoleCardWithUser(card, resolvedUserName)?.openingDialogue))
    .filter(Boolean)
    .join("\n\n");
}

function getRoleCardOpeningDialogueMessage(currentState, runtimeUserName = "") {
  const openingDialogue = getRoleCardOpeningDialogueText(currentState, runtimeUserName);
  if (!openingDialogue) {
    return null;
  }
  return {
    role: "assistant",
    content: openingDialogue
  };
}

function getStoredOpeningDialogueMessage(currentState) {
  const conversation = Array.isArray(currentState?.conversation) ? currentState.conversation : [];
  const leadingAssistantMessages = [];

  for (const message of conversation) {
    if (!message || typeof message !== "object") {
      continue;
    }
    if (message.role === "user") {
      break;
    }
    if (message.role === "assistant" && safeText(message.content) && !isModelInvisibleMessage(message)) {
      leadingAssistantMessages.push(message);
    }
  }

  const openingMessage = leadingAssistantMessages.find((message) => message.source === "opening") ||
    leadingAssistantMessages[0];
  return openingMessage
    ? { ...openingMessage, role: "assistant", content: safeText(openingMessage.content) }
    : null;
}

function getOpeningDialogueContextMessage(currentState, runtimeUserName = "") {
  return getStoredOpeningDialogueMessage(currentState) ||
    getRoleCardOpeningDialogueMessage(currentState, runtimeUserName);
}

function messageListHasSameContent(messages = [], content = "") {
  const normalizedContent = safeText(content);
  if (!normalizedContent) {
    return false;
  }
  return (Array.isArray(messages) ? messages : [])
    .some((message) => safeText(message?.content) === normalizedContent);
}

function getAllConversationContextMessages(currentState, latestUserMessageId = "") {
  const latestUserIndex = findLatestUserIndex(currentState, latestUserMessageId);
  if (latestUserIndex <= 0) {
    return [];
  }
  return currentState.conversation
    .slice(0, latestUserIndex)
    .filter((item) => item && typeof item === "object" && !isModelInvisibleMessage(item));
}

function getDialogueContextRounds(currentState = null) {
  const activeConfig = currentState ? getActiveModularPromptConfig(currentState) : null;
  if (activeConfig) {
    return normalizeDialogueContextRounds(
      activeConfig.dialogueContextRounds,
      normalizeConversationSettings(currentState?.conversationSettings).dialogueContextRounds
    );
  }
  return envFirstNumber(["CHAT_DIALOGUE_CONTEXT_ROUNDS", "DEEPSEEK_DIALOGUE_CONTEXT_ROUNDS"], DEFAULT_DIALOGUE_CONTEXT_ROUNDS);
}

function buildCharacterCardCreationAssistantSystemPrompt(state) {
  const activeAssistant = getActiveAssistantCard(state);
  return finalizePromptTemplate(
    safeText(activeAssistant?.prompt) || getCharacterCardCreationAssistantPrompt(),
    createAssistantTemplateVariables()
  ).trim();
}

function getActiveModularPromptConfig(currentState = null) {
  const activeRoleCard = getActiveRoleCard(currentState);
  return getModularPromptConfig(normalizeRoleCardMode(activeRoleCard?.mode));
}

function formatModularRoleContext(state, activeRoleCard, resolvedUserName = "", options = {}) {
  const includeLorebooks = options.includeLorebooks !== false;
  const plain = options.plain === true;
  const runtimeUserName = options.runtimeUserName || resolvedUserName;
  const purpose = options.purpose || "reasoner";
  const permanentLorebookEntries = getPermanentRoleCardLorebookEntries(state, activeRoleCard, runtimeUserName, purpose);
  const lorebooksBlock = includeLorebooks
    ? formatTriggeredLorebooksForPrompt(state, activeRoleCard, runtimeUserName, purpose)
    : "";
  if (plain) {
    const roleCard = renderRoleCardWithUser(activeRoleCard, resolvedUserName);
    return [
      formatRoleCardForPrompt(roleCard, { includeOpeningDialogue: false, permanentLorebookEntries }),
      lorebooksBlock
    ].filter(Boolean).join("\n");
  }
  if (isNoRoleCard(activeRoleCard)) {
    const roleCard = renderRoleCardWithUser(activeRoleCard, resolvedUserName);
    return [
      "【無角色卡自定義內容】",
      formatRoleCardForPrompt(roleCard, { includeOpeningDialogue: false, permanentLorebookEntries }) || [
        "【世界觀設定】",
        formatNoRoleWorldSetting(roleCard),
        "【場景設定】",
        formatNoRoleSceneSetting(roleCard),
        "【可出場人物資料】",
        formatNoRoleAvailableCharacters(roleCard)
      ].join("\n"),
      lorebooksBlock
    ].join("\n");
  }

  if (isMultiRoleCard(activeRoleCard)) {
    return [
      "【多角色卡列表】",
      formatRoleCardsForPrompt(activeRoleCard, resolvedUserName, { permanentLorebookEntries }),
      lorebooksBlock
    ].join("\n");
  }

  const baseRoleCard = getStoredRoleCardById(state, state.activeRoleCardId);
  const originalRoleCard = renderRoleCardWithUser(baseRoleCard, resolvedUserName);
  const roleCard = renderRoleCardWithUser(activeRoleCard, resolvedUserName);
  return [
    "【原始角色卡】",
    formatRoleCardForPrompt(originalRoleCard, { includeOpeningDialogue: false }),
    "【目前角色卡】",
    formatRoleCardForPrompt(roleCard, { includeOpeningDialogue: false, permanentLorebookEntries }),
    lorebooksBlock
  ].join("\n");
}

function buildCacheableDialogueMessages(messages = []) {
  const messageList = Array.isArray(messages) ? messages : [];
  return messageList
    .map((item) => {
      const role = item?.role === "assistant" ? "assistant" : item?.role === "user" ? "user" : "";
      if (!role) {
        return null;
      }
      const content = item?.requestContentPrepared === true
        ? safeText(item.content)
        : getMessageModelContent(item);
      const normalizedContent = stripLeadingContextRoundLabels(content);
      return normalizedContent
        ? { role, content: buildConversationModelMessageContent(normalizedContent, item) }
        : null;
    })
    .filter(Boolean);
}

function getCompletedDialogueRoundsBeforeLatestUser(currentState, latestUserMessageId = "", includeLatestRound = false) {
  const latestUserIndex = includeLatestRound
    ? currentState.conversation.length
    : findLatestUserIndex(currentState, latestUserMessageId);
  if (latestUserIndex <= 0) {
    return [];
  }

  const rounds = [];
  let pendingUser = null;
  currentState.conversation.slice(0, latestUserIndex).forEach((message) => {
    if (!message || typeof message !== "object") {
      return;
    }
    if (isModelInvisibleMessage(message)) {
      return;
    }
    if (message.role === "user") {
      if (pendingUser) {
        rounds.push([pendingUser]);
      }
      pendingUser = message;
      return;
    }
    if (message.role === "assistant" && pendingUser) {
      rounds.push([pendingUser, message]);
      pendingUser = null;
    }
  });
  if (pendingUser) {
    rounds.push([pendingUser]);
  }
  return rounds;
}

function getRoundTurnNumber(round = []) {
  const userMessage = Array.isArray(round) ? round.find((message) => message?.role === "user") : null;
  return getMessageTurnNumber(userMessage);
}

function getLastCompletedDialogueRound(rounds = []) {
  for (let index = (Array.isArray(rounds) ? rounds.length : 0) - 1; index >= 0; index -= 1) {
    const round = rounds[index];
    if (Array.isArray(round) && round.some((message) => message?.role === "assistant")) {
      return round;
    }
  }
  return null;
}

function buildCurrentCompressionContentMessage(currentSummary = "") {
  return [
    "【目前模型內容】",
    safeText(currentSummary) || "無"
  ].join("\n");
}

function resolveContextCompressionPromptConfig(currentState = state, config = null) {
  const activeConfig = config || getActiveModularPromptConfig(currentState);
  const isProfileConfig = activeConfig &&
    typeof activeConfig === "object" &&
    (activeConfig.id || activeConfig.triggers || activeConfig.locked !== undefined) &&
    activeConfig.contextCompression;
  if (isProfileConfig) {
    const isStandardProfile = normalizeCompressionProfileId(activeConfig.id) === STANDARD_COMPRESSION_PROFILE_ID;
    return normalizeContextCompressionPromptConfig(
      activeConfig.contextCompression,
      getContextCompressionPrompt(),
      {
        allowEmptyModels: !isStandardProfile || hasExplicitEmptyCompressionModels(activeConfig.contextCompression),
        allowEmptyMainRules: !isStandardProfile
      }
    );
  }

  const standardProfile = Array.isArray(activeConfig?.compressionProfiles)
    ? activeConfig.compressionProfiles.find((profile) => normalizeCompressionProfileId(profile?.id) === STANDARD_COMPRESSION_PROFILE_ID)
    : null;
  return normalizeContextCompressionPromptConfig(
    standardProfile?.contextCompression || activeConfig.contextCompression || activeConfig.contextCompressionPrompt,
    standardProfile?.contextCompression?.mainRules || activeConfig.contextCompressionPrompt || getContextCompressionPrompt(),
    {
      allowEmptyModels: hasExplicitEmptyCompressionModels(
        standardProfile?.contextCompression || activeConfig.contextCompression
      )
    }
  );
}

function buildContextCompressionInstructionPrompt(currentState = state, config = null) {
  const compressionConfig = resolveContextCompressionPromptConfig(currentState, config);
  const templateVariables = createTemplateVariables(currentState);
  const isCustomProfileConfig = config &&
    typeof config === "object" &&
    config.contextCompression &&
    normalizeCompressionProfileId(config.id) !== STANDARD_COMPRESSION_PROFILE_ID;
  const mainRules = finalizePromptTemplate(
    compressionConfig.mainRules || (isCustomProfileConfig ? "" : getContextCompressionPrompt()),
    templateVariables
  );
  if (compressionConfig.models.length === 0) {
    return [
      "【模型主要規則】",
      mainRules,
      "【輸出規則】",
      "直接輸出更新後的完整壓縮文本，禁止輸出 JSON。",
      "請把目前模型內容與本次上下文合併成可供正文長期承接的純文本。",
      "如果舊內容已被新資訊取代、完成或失效，請在輸出的完整文本中自然移除或改寫。"
    ].filter(Boolean).join("\n");
  }
  const modelRules = compressionConfig.models.map((model, index) => [
    `【模塊 ${index + 1}: ${model.name || model.id}】`,
    `id:${model.id}`,
    "新增模塊規則:",
    finalizePromptTemplate(model.addRules || "", templateVariables) || "無",
    "刪除模塊規則:",
    finalizePromptTemplate(model.deleteRules || "", templateVariables) || "無",
    `輸出欄位:model.${model.id}`,
    `刪除欄位:delete.${model.id}`
  ].join("\n")).join("\n\n");
  const outputShape = {
    model: Object.fromEntries(compressionConfig.models.map((model) => [model.id, []])),
    delete: Object.fromEntries(compressionConfig.models.map((model) => [model.id, []]))
  };
  return [
    "【模型主要規則】",
    mainRules,
    "【模塊規則】",
    modelRules,
    "【輸出規則】",
    "只能輸出一個合法 JSON 物件，禁止輸出 JSON 以外的任何文字。",
    "所有模型欄位都必須存在；沒有新增或刪除內容時輸出空陣列。",
    "model.<id> 只放本次需要新增保存的內容；delete.<id> 只放已失效、已完成、被新版取代或重複的舊內容。",
    "不可把本次剛新增到 model.<id> 的內容又放進 delete.<id>。",
    "後端會把 model.<id> 追加到既有模型內容，不會整體覆蓋；請避免重複輸出既有內容。",
    "JSON 格式範例:",
    JSON.stringify(outputShape, null, 2)
  ].filter(Boolean).join("\n");
}

function buildCompactContextCompressionInstructionPrompt(
  currentState = state,
  runtimeUserName = "",
  config = null,
  options = {}
) {
  const compressionConfig = resolveContextCompressionPromptConfig(currentState, config);
  const templateVariables = createTemplateVariables(currentState, runtimeUserName);
  const isCustomProfileConfig = config &&
    typeof config === "object" &&
    config.contextCompression &&
    normalizeCompressionProfileId(config.id) !== STANDARD_COMPRESSION_PROFILE_ID;
  const mainRules = finalizePromptTemplate(
    compressionConfig.mainRules || (isCustomProfileConfig ? "" : getContextCompressionPrompt()),
    templateVariables
  );

  if (options.imagePrompt === true) {
    const moduleRules = compressionConfig.models
      .map((model) => [
        finalizePromptTemplate(model.addRules || "", templateVariables),
        finalizePromptTemplate(model.deleteRules || "", templateVariables)
      ].filter(Boolean).join("\n"))
      .filter(Boolean)
      .join("\n\n");
    return [
      mainRules,
      moduleRules,
      "只輸出可直接送去 NovelAI 的 Base Prompt；不要輸出標題、解釋、JSON 或 Markdown。"
    ].filter(Boolean).join("\n\n");
  }

  if (compressionConfig.models.length === 0) {
    return [
      mainRules,
      "直接輸出更新後的完整壓縮文本，禁止輸出 JSON。",
      "請把目前模型內容與本次上下文合併成可供正文長期承接的純文本。",
      "如果舊內容已被新資訊取代、完成或失效，請在輸出的完整文本中自然移除或改寫。"
    ].filter(Boolean).join("\n");
  }

  const modelRules = compressionConfig.models.map((model, index) => [
    `模塊 ${index + 1}: ${model.name || model.id}`,
    `id:${model.id}`,
    "新增模塊規則:",
    finalizePromptTemplate(model.addRules || "", templateVariables) || "無",
    "刪除模塊規則:",
    finalizePromptTemplate(model.deleteRules || "", templateVariables) || "無",
    `輸出欄位:model.${model.id}`,
    `刪除欄位:delete.${model.id}`
  ].join("\n")).join("\n\n");
  const outputShape = {
    model: Object.fromEntries(compressionConfig.models.map((model) => [model.id, []])),
    delete: Object.fromEntries(compressionConfig.models.map((model) => [model.id, []]))
  };
  return [
    mainRules,
    modelRules,
    "只能輸出一個合法 JSON 物件，禁止輸出 JSON 以外的任何文字。",
    "所有模型欄位都必須存在；沒有新增或刪除內容時輸出空陣列。",
    "model.<id> 只放本次需要新增保存的內容；delete.<id> 只放已失效、已完成、被新版取代或重複的舊內容。",
    "不可把本次剛新增到 model.<id> 的內容又放進 delete.<id>。",
    "後端會把 model.<id> 追加到既有模型內容，不會整體覆蓋；請避免重複輸出既有內容。",
    "JSON 格式範例:",
    JSON.stringify(outputShape, null, 2)
  ].filter(Boolean).join("\n\n");
}

function normalizeCompressionItemText(value) {
  if (typeof value === "string") {
    return safeText(value);
  }
  if (value && typeof value === "object") {
    return safeText(JSON.stringify(value));
  }
  return "";
}

function normalizeCompressionItemKey(value = "") {
  return safeText(value)
    .replace(/\s+/g, "")
    .replace(/[，。！？、,.!?;；:："'「」『』（）()【】\[\]]/g, "")
    .toLowerCase();
}

function tryParseJsonObject(text = "") {
  const raw = safeText(text);
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    const match = raw.match(/\{[\s\S]*\}/u);
    if (!match) {
      return null;
    }
    try {
      const parsed = JSON.parse(match[0]);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
}

function createEmptyCompressionStateFromConfig(config = {}) {
  const compressionConfig = normalizeContextCompressionPromptConfig(
    config,
    getContextCompressionPrompt(),
    { allowEmptyModels: Array.isArray(config?.models) && config.models.length === 0 }
  );
  return {
    model: Object.fromEntries(compressionConfig.models.map((model) => [model.id, []])),
    delete: Object.fromEntries(compressionConfig.models.map((model) => [model.id, []]))
  };
}

function normalizeCompressionJsonState(value = "", config = {}) {
  const base = createEmptyCompressionStateFromConfig(config);
  const parsed = typeof value === "object" && value !== null
    ? value
    : tryParseJsonObject(value);
  if (!parsed) {
    const legacy = safeText(value);
    if (legacy && legacy !== "無") {
      const firstModelId = Object.keys(base.model)[0] || "PlotProgression";
      base.model[firstModelId] = [legacy];
    }
    return base;
  }

  const sourceModel = parsed.model && typeof parsed.model === "object" ? parsed.model : {};
  const sourceDelete = parsed.delete && typeof parsed.delete === "object" ? parsed.delete : {};
  Object.keys(base.model).forEach((id) => {
    base.model[id] = (Array.isArray(sourceModel[id]) ? sourceModel[id] : [])
      .map((item) => normalizeCompressionItemText(item))
      .filter(Boolean);
    base.delete[id] = (Array.isArray(sourceDelete[id]) ? sourceDelete[id] : [])
      .map((item) => normalizeCompressionItemText(item))
      .filter(Boolean);
  });
  return base;
}

function mergeCompressionSummary(currentSummary = "", completionText = "", config = {}) {
  const compressionConfig = normalizeContextCompressionPromptConfig(
    config,
    getContextCompressionPrompt(),
    { allowEmptyModels: Array.isArray(config?.models) && config.models.length === 0 }
  );
  if (compressionConfig.models.length === 0) {
    return safeText(completionText) || safeText(currentSummary);
  }
  const current = normalizeCompressionJsonState(currentSummary, compressionConfig);
  const incoming = normalizeCompressionJsonState(completionText, compressionConfig);
  Object.keys(current.model).forEach((id) => {
    const deleteKeys = new Set((incoming.delete[id] || []).map((item) => normalizeCompressionItemKey(item)).filter(Boolean));
    if (deleteKeys.size > 0) {
      current.model[id] = current.model[id].filter((item) => !deleteKeys.has(normalizeCompressionItemKey(item)));
    }
    const seen = new Set(current.model[id].map((item) => normalizeCompressionItemKey(item)).filter(Boolean));
    (incoming.model[id] || []).forEach((item) => {
      const key = normalizeCompressionItemKey(item);
      if (!key || seen.has(key)) {
        return;
      }
      current.model[id].push(item);
      seen.add(key);
    });
    current.delete[id] = [];
  });
  return JSON.stringify(current, null, 2);
}

function formatCompressionProfileSummaryForReasoner(profile, profileState, currentState = state) {
  if (isImageGenerationCompressionProfile(profile)) {
    return "";
  }
  const compressionConfig = normalizeContextCompressionPromptConfig(
    profile.contextCompression,
    getContextCompressionPrompt(),
    {
      allowEmptyModels: profile.id !== STANDARD_COMPRESSION_PROFILE_ID ||
        hasExplicitEmptyCompressionModels(profile.contextCompression),
      allowEmptyMainRules: profile.id !== STANDARD_COMPRESSION_PROFILE_ID
    }
  );
  if (compressionConfig.models.length === 0) {
    return [
      `【${profile.name || profile.id}】`,
      safeText(profileState.summary)
    ].filter(Boolean).join("\n");
  }
  const normalized = normalizeCompressionJsonState(profileState.summary, compressionConfig);
  return [
    `【${profile.name || profile.id}】`,
    JSON.stringify({ model: normalized.model }, null, 2)
  ].join("\n");
}

function isImageGenerationCompressionProfile(profile = {}) {
  return getEnabledCompressionTriggerActions(profile).some((triggerAction) =>
    triggerAction.action === MODEL_TRIGGER_ACTION_CALL_API &&
    isImageKeywordFollowupAction(triggerAction.keywordFollowupAction)
  );
}

function sanitizeImageGenerationCompressionState(currentState = state) {
  if (!currentState || typeof currentState !== "object") {
    return false;
  }
  const compressionState = normalizeContextCompressionState(currentState.contextCompression);
  let changed = false;
  getEnabledCompressionProfiles(currentState).forEach((profile) => {
    if (!isImageGenerationCompressionProfile(profile)) {
      return;
    }
    const profileId = normalizeCompressionProfileId(profile.id);
    const profileState = getCompressionProfileState(compressionState, profileId);
    if (!safeText(profileState.summary)) {
      return;
    }
    const cleanedState = {
      ...profileState,
      summary: "",
      updatedAt: nowIso()
    };
    setCompressionProfileState(currentState, profileId, cleanedState);
    changed = true;
  });
  if (!changed) {
    currentState.contextCompression = compressionState;
  }
  return changed;
}

function formatAllCompressionSummariesForReasoner(currentState = state) {
  const compressionState = normalizeContextCompressionState(currentState.contextCompression);
  return getEnabledCompressionProfiles(currentState)
    .map((profile) => {
      const profileState = getCompressionProfileState(compressionState, profile.id);
      if (!safeText(profileState.summary)) {
        return "";
      }
      return formatCompressionProfileSummaryForReasoner(profile, profileState, currentState);
    })
    .filter(Boolean)
    .join("\n\n");
}

function didContextCompressionAdvance(before, after) {
  const previous = normalizeContextCompressionState(before);
  const current = normalizeContextCompressionState(after);
  return JSON.stringify(current) !== JSON.stringify(previous);
}

function getCompressionProfileState(compressionState, profileId = STANDARD_COMPRESSION_PROFILE_ID) {
  const normalizedState = normalizeContextCompressionState(compressionState);
  const normalizedProfileId = normalizeCompressionProfileId(profileId);
  if (normalizedProfileId === STANDARD_COMPRESSION_PROFILE_ID) {
    return normalizeCompressionProfileState(normalizedState);
  }
  return normalizeCompressionProfileState(normalizedState.profiles?.[normalizedProfileId]);
}

function setCompressionProfileState(currentState, profileId = STANDARD_COMPRESSION_PROFILE_ID, profileState = {}) {
  const normalizedProfileId = normalizeCompressionProfileId(profileId);
  const normalizedState = normalizeContextCompressionState(currentState.contextCompression);
  const normalizedProfileState = normalizeCompressionProfileState(profileState);
  if (normalizedProfileId === STANDARD_COMPRESSION_PROFILE_ID) {
    currentState.contextCompression = {
      ...normalizedState,
      summary: normalizedProfileState.summary,
      compressedThroughTurnNumber: normalizedProfileState.compressedThroughTurnNumber,
      updatedAt: normalizedProfileState.updatedAt
    };
    return;
  }
  currentState.contextCompression = {
    ...normalizedState,
    profiles: {
      ...(normalizedState.profiles || {}),
      [normalizedProfileId]: normalizedProfileState
    },
    updatedAt: normalizedProfileState.updatedAt || normalizedState.updatedAt
  };
}

function getEnabledCompressionProfiles(currentState = state) {
  const activeConfig = getActiveModularPromptConfig(currentState);
  return normalizeCompressionProfilesConfig(
    activeConfig.compressionProfiles || [],
    activeConfig.contextCompression || activeConfig.contextCompressionPrompt
  ).filter((profile) => profile.id === STANDARD_COMPRESSION_PROFILE_ID || profile.enabled !== false);
}

function getEnabledCompressionTriggerActions(profile = {}) {
  return normalizeCompressionTriggerActionsConfig(profile.triggerActions || [], {
    defaultRoundLimit: profile.id === STANDARD_COMPRESSION_PROFILE_ID,
    defaultName: profile.id === STANDARD_COMPRESSION_PROFILE_ID ? "標準壓縮" : "觸發組合 1",
    legacyTriggers: profile.triggers || {}
  }).filter((item) => item.enabled !== false);
}

function getModelTriggerCompletionName(profile = {}, triggerAction = {}) {
  return safeText(triggerAction.name) || safeText(profile.name) || safeText(profile.id) || "模型";
}

function formatModelProcessingCompletionMessage(processedActions = []) {
  const names = [...new Set(
    (Array.isArray(processedActions) ? processedActions : [])
      .filter((item) => item?.skipReasoner)
      .map((item) => safeText(item.profileName) || safeText(item.actionName))
      .filter(Boolean)
  )];
  return `{${(names.length > 0 ? names : ["大模型"]).join("、")}}已經完成call api`;
}

function setLastModelProcessingResult(currentState, result = {}) {
  Object.defineProperty(currentState, "__lastModelProcessingResult", {
    value: {
      didProcess: Boolean(result.didProcess),
      skipReasoner: Boolean(result.skipReasoner),
      suppressAssistantMessage: Boolean(result.suppressAssistantMessage),
      processedActions: Array.isArray(result.processedActions) ? result.processedActions : []
    },
    enumerable: false,
    configurable: true
  });
}

function getLastModelProcessingResult(currentState = state) {
  return currentState?.__lastModelProcessingResult || {
    didProcess: false,
    skipReasoner: false,
    suppressAssistantMessage: false,
    processedActions: []
  };
}

function hasPendingModelImageGeneration(result = {}) {
  return (Array.isArray(result?.processedActions) ? result.processedActions : [])
    .some((item) => item?.imageGeneration?.pending);
}

function formatCompressionContextBlock(messages = []) {
  const messageList = Array.isArray(messages) ? messages : [];
  const content = messageList
    .map((message) => {
      const roleLabel = message?.role === "assistant" ? "[assistant]" : "[user]";
      const messageContent = stripLeadingContextRoundLabels(
        getMessageModelContent(message) || safeText(message?.content)
      );
      return [roleLabel, messageContent || "（空白）"].join("\n");
    })
    .join("\n\n----------------\n\n");
  return ["【上下文】", content || "無"].join("\n");
}

function buildCompressionRoleCardContextMessage(currentState = state, runtimeUserName = "") {
  const resolvedUserName = resolveUserDisplayName(currentState.userProfile, runtimeUserName);
  const activeRoleCard = getActiveRoleCard(currentState);
  const roleContext = formatModularRoleContext(currentState, activeRoleCard, resolvedUserName, {
    includeLorebooks: false,
    runtimeUserName,
    purpose: "compression"
  });
  return ["【角色卡資料】", roleContext].filter(Boolean).join("\n");
}

function formatRoleCardImagePromptCustomSections(roleCard = {}, index = 0) {
  if (!roleCard) {
    return "";
  }
  const sections = normalizeRoleCardCustomSections(roleCard.customSections, roleCard)
    .filter((section) => section.enabled !== false && section.includeInImagePrompt === true)
    .filter((section) => safeText(section.name) || safeText(section.content));
  if (sections.length === 0) {
    return "";
  }
  return [
    roleCard.name ? `角色:${roleCard.name}` : `角色 ${index + 1}`,
    ...sections.map((section) => `${section.name || "自定義內容"}:${section.content}`)
  ].filter(Boolean).join("\n");
}

function buildImagePromptRoleCardContextMessage(currentState = state, runtimeUserName = "", profile = {}) {
  const resolvedUserName = resolveUserDisplayName(currentState.userProfile, runtimeUserName);
  const activeRoleCard = getActiveRoleCard(currentState);
  const cards = Array.isArray(activeRoleCard)
    ? activeRoleCard.filter(Boolean)
    : [activeRoleCard].filter(Boolean);
  const drawingBlocks = cards
    .map((card, index) => {
      const renderedCard = renderRoleCardWithUser(card, resolvedUserName);
      return formatRoleCardImagePromptCustomSections(renderedCard, index);
    })
    .filter(Boolean);

  if (drawingBlocks.length > 0) {
    return ["繪圖角色卡資料", drawingBlocks.join("\n\n")].join("\n");
  }

  return shouldCompressionProfileReadRoleCard(profile)
    ? buildCompressionRoleCardContextMessage(currentState, runtimeUserName)
    : "";
}

function shouldCompressionProfileReadRoleCard(profile = {}) {
  return normalizeCompressionContextScope(profile.contextScope) === COMPRESSION_CONTEXT_SCOPE_ROLE_AND_TEXT;
}

function buildModelTriggerApiMessages({
  currentState = state,
  runtimeUserName = "",
  profile = {},
  messagesToCompress = [],
  profileState = {}
}) {
  const roleCardContextMessage = shouldCompressionProfileReadRoleCard(profile)
    ? buildCompressionRoleCardContextMessage(currentState, runtimeUserName)
    : "";
  return [
    {
      role: "user",
      content: buildCompactContextCompressionInstructionPrompt(currentState, runtimeUserName, profile)
    },
    ...(roleCardContextMessage
      ? [{
          role: "user",
          content: roleCardContextMessage
        }]
      : []),
    {
      role: "user",
      content: formatCompressionContextBlock(messagesToCompress)
    },
    {
      role: "user",
      content: buildCurrentCompressionContentMessage(profileState.summary)
    }
  ];
}

function buildModelImagePromptInstructionPrompt(currentState = state, runtimeUserName = "", profile = {}) {
  return buildCompactContextCompressionInstructionPrompt(currentState, runtimeUserName, profile, {
    imagePrompt: true
  });
}

function buildRecentModelImageContextMessages({
  currentState = state,
  runtimeUserName = "",
  latestUser = null,
  includeLatestAssistant = false,
  contextRounds = MODEL_IMAGE_PROMPT_CONTEXT_ROUNDS
}) {
  const normalizedContextRounds = Math.max(1, Math.floor(Number(contextRounds) || MODEL_IMAGE_PROMPT_CONTEXT_ROUNDS));
  const completedRoundLimit = Math.max(0, normalizedContextRounds - (latestUser ? 1 : 0));
  const completedRounds = latestUser
    ? getCompletedDialogueRoundsBeforeLatestUser(currentState, latestUser.id)
    : [];
  const messages = completedRounds
    .slice(completedRoundLimit > 0 ? -completedRoundLimit : completedRounds.length)
    .flat();

  if (latestUser) {
    const latestUserContent = getCurrentUserModelContent(latestUser, currentState, runtimeUserName);
    if (latestUserContent) {
      messages.push({
        ...latestUser,
        role: "user",
        content: latestUserContent,
        requestContentPrepared: true
      });
    }
  }

  if (includeLatestAssistant) {
    const latestAssistant = getLatestAssistantMessageAfterUser(currentState, latestUser);
    const latestAssistantContent = latestAssistant ? getMessageModelContent(latestAssistant) : "";
    if (latestAssistantContent) {
      messages.push({
        role: "assistant",
        content: latestAssistantContent
      });
    }
  }

  return messages;
}

function buildModelImagePromptApiMessages({
  currentState = state,
  runtimeUserName = "",
  profile = {},
  includeLatestAssistant = false
}) {
  const latestUser = getLatestUserMessage(currentState);
  const roleCardContextMessage = buildImagePromptRoleCardContextMessage(currentState, runtimeUserName, profile);
  const contextMessages = buildRecentModelImageContextMessages({
    currentState,
    runtimeUserName,
    latestUser,
    includeLatestAssistant
  });
  return [
    {
      role: "system",
      content: buildModelImagePromptInstructionPrompt(currentState, runtimeUserName, profile)
    },
    ...(roleCardContextMessage
      ? [{
          role: "user",
          content: roleCardContextMessage
        }]
      : []),
    {
      role: "user",
      content: formatCompressionContextBlock(contextMessages)
    }
  ];
}

function getModelTriggerApiPurpose(profile = {}, suffix = "") {
  const basePurpose = normalizeCompressionProfileId(profile.id) === STANDARD_COMPRESSION_PROFILE_ID
    ? "context_compression"
    : `context_compression:${normalizeCompressionProfileId(profile.id)}`;
  return suffix ? `${basePurpose}:${suffix}` : basePurpose;
}

function createModelImageMessageContent(profile = {}, triggerAction = {}, status = "success", detail = "") {
  const name = getModelTriggerCompletionName(profile, triggerAction);
  if (status === "error") {
    return `【${name}】圖片生成失敗：${safeText(detail) || "未知錯誤"}`;
  }
  return `【${name}】圖片生成完成`;
}

function createModelImageMessage({
  profile = {},
  triggerAction = {},
  turnExtra = {},
  images = [],
  prompt = "",
  status = "success",
  detail = ""
}) {
  return createMessageRecord({
    role: "assistant",
    content: createModelImageMessageContent(profile, triggerAction, status, detail),
    source: "model_image",
    extra: {
      ...turnExtra,
      imageOnly: true,
      excludeFromModel: true,
      modelImageGeneration: true,
      modelImageStatus: status,
      profileId: profile.id,
      profileName: profile.name || profile.id,
      triggerActionId: triggerAction.id,
      triggerActionName: triggerAction.name || "",
      basePrompt: safeText(prompt),
      images
    }
  });
}

async function sendDiscordModelImageMessage(turnExtra = {}, imageMessage = null, generatedImages = []) {
  const channelId = safeText(turnExtra.discordChannelId || turnExtra.channelId);
  if (!channelId || !activeDiscordClient || !imageMessage) {
    return [];
  }
  try {
    const channel = await activeDiscordClient.channels.fetch(channelId);
    if (!channel || typeof channel.send !== "function") {
      return [];
    }
    const files = (Array.isArray(generatedImages) ? generatedImages : [])
      .map((image) => {
        const parsed = parseImageDataUrl(image?.dataUrl || "");
        if (!parsed) {
          return null;
        }
        return new AttachmentBuilder(parsed.buffer, {
          name: safeText(image.fileName) || `novelai-${Date.now()}.${getImageExtensionFromMime(parsed.mimeType)}`
        });
      })
      .filter(Boolean);
    const sent = await channel.send({
      content: discordSystemText(safeText(imageMessage.content) || "圖片生成完成"),
      ...(files.length > 0 ? { files } : {})
    });
    rememberDiscordReplyMessageIds(imageMessage, sent ? [sent] : []);
    return sent ? [sent] : [];
  } catch (error) {
    console.warn(`Discord 圖片訊息發送失敗：${safeText(error?.message) || error}`);
    return [];
  }
}

async function sendQqModelImageMessage(turnExtra = {}, imageMessage = null, generatedImages = []) {
  const userOpenId = safeText(turnExtra.qqUserOpenId);
  if (!userOpenId || !activeQqBotClient || !imageMessage) {
    return [];
  }
  const replyToMessageId = safeText(turnExtra.qqMessageId);
  try {
    const sent = [];
    const content = qqSystemText(safeText(imageMessage.content));
    if (content) {
      sent.push(...await activeQqBotClient.sendText({
        userOpenId,
        content,
        replyToMessageId
      }));
    }
    for (const image of Array.isArray(generatedImages) ? generatedImages : []) {
      const parsed = parseImageDataUrl(image?.dataUrl || "");
      if (!parsed) {
        continue;
      }
      sent.push(await activeQqBotClient.sendImage({
        userOpenId,
        buffer: parsed.buffer,
        fileName: safeText(image.fileName) || `novelai-${Date.now()}.${getImageExtensionFromMime(parsed.mimeType)}`,
        replyToMessageId
      }));
    }
    return sent.filter(Boolean);
  } catch (error) {
    console.warn(`QQ Bot 圖片訊息發送失敗：${safeText(error?.message) || error}`);
    return [];
  }
}

function saveGeneratedNovelAiImagesForMessage(generatedImages = [], prompt = "") {
  return (Array.isArray(generatedImages) ? generatedImages : []).map((image, index) => {
    const item = saveCurrentConversationImage({
      dataUrl: image.dataUrl,
      fileName: image.fileName || `model-image-${index + 1}.png`
    });
    return {
      id: item.id,
      fileName: item.fileName,
      mimeType: item.mimeType,
      imageUrl: item.imageUrl,
      prompt: safeText(prompt),
      metadata: image.metadata || {}
    };
  });
}

async function buildModelImageGenerationResult({
  currentState = state,
  contextId = "",
  runtimeUserName = "",
  profile = {},
  triggerAction = {},
  includeLatestAssistant = false,
  initialAiLogCount = null
}) {
  const startingAiLogCount = Number.isInteger(initialAiLogCount)
    ? initialAiLogCount
    : currentState.aiLogs.length;
  const promptCompletion = await callChatApiCompletionRaw({
    messages: buildModelImagePromptApiMessages({
      currentState,
      runtimeUserName,
      profile,
      includeLatestAssistant
    }),
    purpose: getModelTriggerApiPurpose(profile, "image_prompt"),
    aiLogTargetState: currentState,
    conversationContextId: contextId
  });
  const basePrompt = safeText(promptCompletion.content);
  if (!basePrompt) {
    throw new Error("大模型沒有輸出 Base Prompt。");
  }
  const settings = {
    ...normalizeModelImageGenerationSettings(triggerAction),
    prompt: basePrompt
  };
  const generated = await generateNovelAiImages({ settings });
  return {
    prompt: basePrompt,
    generatedImages: generated.images,
    aiLogs: currentState.aiLogs.slice(startingAiLogCount)
  };
}

async function appendModelImageGenerationMessage(result = {}, context = {}) {
  if (
    context.sourceUserMessageId &&
    !state.conversation.some((message) => message?.id === context.sourceUserMessageId)
  ) {
    return null;
  }
  const images = result.status === "error"
    ? []
    : saveGeneratedNovelAiImagesForMessage(result.generatedImages, result.prompt);
  const existingAiLogIds = new Set(state.aiLogs.map((entry) => safeText(entry?.id)).filter(Boolean));
  (Array.isArray(result.aiLogs) ? result.aiLogs : []).forEach((entry) => {
    const normalizedEntry = normalizeAiLog(entry);
    if (!existingAiLogIds.has(normalizedEntry.id)) {
      state.aiLogs.push(normalizedEntry);
      existingAiLogIds.add(normalizedEntry.id);
    }
  });
  if (state.aiLogs.length > 200) {
    state.aiLogs = state.aiLogs.slice(-200);
  }
  const message = createModelImageMessage({
    profile: context.profile,
    triggerAction: context.triggerAction,
    turnExtra: context.turnExtra,
    images,
    prompt: result.prompt || "",
    status: result.status || "success",
    detail: result.detail || ""
  });
  appendConversationMessage(message);
  saveState(state);
  await sendDiscordModelImageMessage(context.turnExtra, message, result.generatedImages || []);
  await sendQqModelImageMessage(context.turnExtra, message, result.generatedImages || []);
  saveState(state);
  return message;
}

async function runModelImageGenerationTask(context = {}) {
  try {
    const result = await buildModelImageGenerationResult(context);
    return appendModelImageGenerationMessage(result, context);
  } catch (error) {
    return appendModelImageGenerationMessage({
      status: "error",
      detail: error?.message || "未知錯誤",
      images: [],
      generatedImages: []
    }, context);
  }
}

function queueParallelModelImageGeneration(context = {}) {
  const contextOptions = context.contextId
    ? {
        contextId: context.contextId,
        contextMetadata: context.contextMetadata || {},
        requireExistingContext: true
      }
    : {};
  void buildModelImageGenerationResult(context)
    .then((result) => withStateLock(
      () => appendModelImageGenerationMessage(result, context),
      contextOptions
    ))
    .catch((error) => withStateLock(() => appendModelImageGenerationMessage({
      status: "error",
      detail: error?.message || "未知錯誤",
      images: [],
      generatedImages: [],
      aiLogs: context.currentState?.aiLogs?.slice(context.initialAiLogCount || 0) || []
    }, context), contextOptions))
    .catch((error) => {
      console.warn(`並行圖片生成收尾失敗：${safeText(error?.message) || error}`);
    });
}

function normalizeKeywordSearchText(text = "") {
  return safeText(text).normalize("NFKC").toLowerCase();
}

function normalizeKeywordExpressionText(text = "") {
  return normalizeKeywordSearchText(text)
    .replace(/[{}]/g, "")
    .trim();
}

function findKeywordOccurrences(text = "", keyword = "") {
  const normalizedText = normalizeKeywordSearchText(text);
  const normalizedKeyword = normalizeKeywordSearchText(keyword);
  const occurrences = [];
  if (!normalizedText || !normalizedKeyword) {
    return occurrences;
  }

  let index = normalizedText.indexOf(normalizedKeyword);
  while (index >= 0) {
    occurrences.push({
      start: index,
      end: index + normalizedKeyword.length
    });
    index = normalizedText.indexOf(normalizedKeyword, index + Math.max(1, normalizedKeyword.length));
  }
  return occurrences;
}

function parseKeywordExpressionGroup(group = "") {
  return safeText(group)
    .split("/")
    .map((item) => safeText(item))
    .filter(Boolean)
    .map((item) => {
      const playerMatch = item.match(/^\{\{\s*(user\d+|userx)\s*\}\}$/iu);
      if (playerMatch) {
        return {
          type: "player",
          value: normalizeDiscordPlayerSlot(playerMatch[1])
        };
      }
      return {
        type: "text",
        value: normalizeKeywordExpressionText(item)
      };
    })
    .filter((item) => item.value);
}

function getKeywordExpressionTextValues(expression = "") {
  return safeText(expression)
    .split("+")
    .flatMap((group) => parseKeywordExpressionGroup(group))
    .filter((item) => item.type === "text")
    .map((item) => item.value)
    .filter(Boolean);
}

function doesKeywordPlayerAlternativeMatch(alternative, latestUser = null) {
  const requiredSlot = normalizeDiscordPlayerSlot(alternative?.value);
  const currentSlot = getUserMessageDiscordPlayerSlot(latestUser);
  return Boolean(requiredSlot && currentSlot && requiredSlot === currentSlot);
}

function getOccurrenceGap(left, right) {
  if (!left || !right) {
    return Number.POSITIVE_INFINITY;
  }
  if (left.end <= right.start) {
    return right.start - left.end;
  }
  if (right.end <= left.start) {
    return left.start - right.end;
  }
  return 0;
}

function areKeywordOccurrencesNear(occurrences = [], maxGap = KEYWORD_PROXIMITY_CHARS) {
  for (let leftIndex = 0; leftIndex < occurrences.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < occurrences.length; rightIndex += 1) {
      if (getOccurrenceGap(occurrences[leftIndex], occurrences[rightIndex]) > maxGap) {
        return false;
      }
    }
  }
  return true;
}

function hasNearKeywordOccurrenceCombination(groupOccurrences = [], selected = [], index = 0) {
  if (index >= groupOccurrences.length) {
    return areKeywordOccurrencesNear(selected);
  }
  return groupOccurrences[index].some((occurrence) =>
    hasNearKeywordOccurrenceCombination(groupOccurrences, [...selected, occurrence], index + 1)
  );
}

function matchKeywordExpression(text = "", expression = "", latestUser = null) {
  const groups = safeText(expression)
    .split("+")
    .map((group) => parseKeywordExpressionGroup(group))
    .filter((group) => group.length > 0);
  if (groups.length === 0) {
    return false;
  }

  const matchedTextGroups = [];
  const everyGroupMatches = groups.every((group) => {
    const playerMatched = group
      .filter((alternative) => alternative.type === "player")
      .some((alternative) => doesKeywordPlayerAlternativeMatch(alternative, latestUser));
    if (playerMatched) {
      return true;
    }

    const occurrences = group
      .filter((alternative) => alternative.type === "text")
      .flatMap((alternative) => findKeywordOccurrences(text, alternative.value));
    if (occurrences.length > 0) {
      matchedTextGroups.push(occurrences);
      return true;
    }
    return false;
  });

  if (!everyGroupMatches) {
    return false;
  }
  if (!safeText(expression).includes("+") || matchedTextGroups.length <= 1) {
    return true;
  }
  return hasNearKeywordOccurrenceCombination(matchedTextGroups);
}

function matchKeywordExpressions(text = "", keywords = [], latestUser = null) {
  const expressions = (Array.isArray(keywords) ? keywords : [])
    .map((keyword) => safeText(keyword))
    .filter(Boolean);
  if (expressions.length === 0) {
    return false;
  }
  return expressions.every((expression) => matchKeywordExpression(text, expression, latestUser));
}

function textIncludesAnyKeyword(text = "", keywords = []) {
  const textValues = (Array.isArray(keywords) ? keywords : [])
    .flatMap((expression) => getKeywordExpressionTextValues(expression));
  return textValues.some((keyword) => findKeywordOccurrences(text, keyword).length > 0);
}

function getLatestUserKeywordSourceText(latestUser) {
  return latestUser
    ? getUserBaseModelContent(latestUser) || safeText(latestUser.content)
    : "";
}

function getCompressionKeywordSourceParts(currentState, latestUser) {
  const latestUserContent = getLatestUserKeywordSourceText(latestUser);
  const latestAssistantAfterUser = getLatestAssistantMessageAfterUser(currentState, latestUser);
  const latestAssistantContent = latestAssistantAfterUser
    ? getMessageModelContent(latestAssistantAfterUser)
    : "";
  return {
    user: latestUserContent,
    assistant: latestAssistantContent,
    both: [latestUserContent, latestAssistantContent].filter(Boolean).join("\n")
  };
}

function getCompressionKeywordTriggerMatch(currentState, latestUser, triggers = {}) {
  const keywords = parseKeywordList(triggers.keywords || []);
  if (keywords.length === 0) {
    return {
      matched: false,
      matchedUser: false,
      matchedAssistant: false
    };
  }

  const source = normalizeKeywordTriggerSource(triggers.keywordSource);
  const parts = getCompressionKeywordSourceParts(currentState, latestUser);
  const matchedUser = source !== "assistant" && matchKeywordExpressions(parts.user, keywords, latestUser);
  const matchedAssistant = source !== "user" && matchKeywordExpressions(parts.assistant, keywords, latestUser);
  const matchedCombined = source === "both" && matchKeywordExpressions(parts.both, keywords, latestUser);
  const assistantHasKeyword = source !== "user" && textIncludesAnyKeyword(parts.assistant, keywords);

  return {
    matched: source === "both"
      ? matchedUser || matchedAssistant || matchedCombined
      : source === "assistant"
        ? matchedAssistant
        : matchedUser,
    matchedUser,
    matchedAssistant: matchedAssistant || (matchedCombined && assistantHasKeyword)
  };
}

function getRecurringScheduledTurnTarget(turn, currentTurnNumber, contextLimit) {
  const normalizedTurn = Math.max(0, Math.floor(Number(turn) || 0));
  const normalizedCurrentTurn = Math.max(0, Math.floor(Number(currentTurnNumber) || 0));
  const interval = Math.max(1, Math.floor(Number(contextLimit) || 1));
  if (normalizedCurrentTurn <= 0) {
    return 0;
  }
  if (normalizedTurn === 0) {
    if (normalizedCurrentTurn < interval) {
      return 0;
    }
    return Math.floor(normalizedCurrentTurn / interval) * interval;
  }
  if (normalizedCurrentTurn < normalizedTurn) {
    return 0;
  }
  const cycles = Math.floor((normalizedCurrentTurn - normalizedTurn) / interval);
  return normalizedTurn + cycles * interval;
}

function shouldTriggerCompressionProfile({
  profile,
  triggerAction = null,
  profileState,
  currentState,
  latestUser,
  uncompressedRounds,
  contextLimit
}) {
  const triggers = normalizeCompressionTriggerConfig(triggerAction?.triggers || profile.triggers, {
    defaultRoundLimit: profile.id === STANDARD_COMPRESSION_PROFILE_ID
  });
  const currentTurnNumber = Math.max(0, countConversationTurns(currentState, latestUser?.id || ""));
  const compressedThroughTurnNumber = Number(profileState.compressedThroughTurnNumber || 0);
  const triggeredBy = [];

  if (triggers.roundLimit && hasReachedContextRoundLimit(uncompressedRounds, contextLimit)) {
    triggeredBy.push("達到正文上限輪數");
  }

  if (
    triggers.everyTurn &&
    currentTurnNumber > 0 &&
    compressedThroughTurnNumber < currentTurnNumber
  ) {
    triggeredBy.push("每回合觸發");
  }

  if (triggers.turns.includes(0)) {
    const alreadyStarted = safeText(profileState.summary) ||
      compressedThroughTurnNumber > 0;
    if (!alreadyStarted && currentTurnNumber <= 1) {
      triggeredBy.push("開始觸發");
    }
  }

  const scheduledTurnTargets = [...new Set(
    triggers.turns
      .map((turn) => getRecurringScheduledTurnTarget(turn, currentTurnNumber, contextLimit))
      .filter((turn) => turn > 0 && compressedThroughTurnNumber < turn)
  )].sort((a, b) => a - b);
  scheduledTurnTargets.forEach((turn) => {
    triggeredBy.push(`第 ${turn} 回合`);
  });

  if (getCompressionKeywordTriggerMatch(currentState, latestUser, triggers).matched) {
    triggeredBy.push("觸發關鍵字");
  }

  return triggeredBy;
}

function buildMessagesToCompressForProfile({
  currentState,
  runtimeUserName,
  latestUser,
  profileState,
  uncompressedRounds,
  includeLatestUser,
  includeLatestAssistant
}) {
  const messagesToCompress = uncompressedRounds.flat();
  const openingDialogueMessage = Number(profileState.compressedThroughTurnNumber || 0) <= 0
    ? getOpeningDialogueContextMessage(currentState, runtimeUserName)
    : null;
  if (openingDialogueMessage && !messageListHasSameContent(messagesToCompress, openingDialogueMessage.content)) {
    messagesToCompress.unshift(openingDialogueMessage);
  }
  if (includeLatestUser && latestUser) {
    const latestUserContent = getCurrentUserModelContent(latestUser, currentState, runtimeUserName);
    if (latestUserContent && !messageListHasSameContent(messagesToCompress, latestUserContent)) {
      messagesToCompress.push({
        ...latestUser,
        role: "user",
        content: latestUserContent,
        requestContentPrepared: true
      });
    }
  }
  if (includeLatestAssistant) {
    const latestAssistant = getLatestAssistantMessageAfterUser(currentState, latestUser);
    const latestAssistantContent = latestAssistant ? getMessageModelContent(latestAssistant) : "";
    if (latestAssistantContent && !messageListHasSameContent(messagesToCompress, latestAssistantContent)) {
      messagesToCompress.push({
        ...latestAssistant,
        role: "assistant",
        content: latestAssistantContent
      });
    }
  }
  return messagesToCompress;
}

async function ensureContextCompressionSummary(currentState, runtimeUserName = "", options = {}) {
  const returnDetails = Boolean(options.returnDetails);
  const phase = options.phase || "before_reasoner";
  const emptyResult = (contextCompression) => {
    const result = {
      contextCompression: normalizeContextCompressionState(contextCompression),
      didProcess: false,
      skipReasoner: false,
      suppressAssistantMessage: false,
      processedActions: []
    };
    setLastModelProcessingResult(currentState, result);
    return returnDetails ? result : result.contextCompression;
  };

  if (!isContextCompressionEnabled(currentState)) {
    return emptyResult(currentState.contextCompression);
  }
  const latestUser = getLatestUserMessage(currentState);
  if (!latestUser) {
    currentState.contextCompression = normalizeContextCompressionState(currentState.contextCompression);
    return emptyResult(currentState.contextCompression);
  }

  const contextLimit = Math.max(1, getDialogueContextRounds(currentState));
  const compressionState = normalizeContextCompressionState(currentState.contextCompression);
  const rounds = getCompletedDialogueRoundsBeforeLatestUser(currentState, latestUser.id);
  const profiles = getEnabledCompressionProfiles(currentState);
  let didCompress = false;
  const processedActions = [];

  for (const profile of profiles) {
    for (const triggerAction of getEnabledCompressionTriggerActions(profile)) {
      const currentCompressionState = normalizeContextCompressionState(currentState.contextCompression);
      const profileState = getCompressionProfileState(currentCompressionState, profile.id);
      const uncompressedRounds = rounds.filter((round) => getRoundTurnNumber(round) > profileState.compressedThroughTurnNumber);
      let triggeredBy = shouldTriggerCompressionProfile({
        profile,
        triggerAction,
        profileState,
        currentState,
        latestUser,
        uncompressedRounds,
        contextLimit
      });

      if (triggeredBy.length === 0) {
        continue;
      }

      const triggers = normalizeCompressionTriggerConfig(triggerAction.triggers || profile.triggers, {
        defaultRoundLimit: profile.id === STANDARD_COMPRESSION_PROFILE_ID
      });
      const triggeredByKeyword = triggeredBy.includes("觸發關鍵字");
      const keywordMatch = triggeredByKeyword
        ? getCompressionKeywordTriggerMatch(currentState, latestUser, triggers)
        : { matchedAssistant: false };
      if (phase === "after_assistant" && triggeredByKeyword && !keywordMatch.matchedAssistant) {
        triggeredBy = triggeredBy.filter((item) => item !== "觸發關鍵字");
        if (triggeredBy.length === 0) {
          continue;
        }
      }
      const includeLatestAssistant = Boolean(keywordMatch.matchedAssistant);
      const triggeredEveryTurn = triggeredBy.includes("每回合觸發");
      const keywordFollowupAction = normalizeKeywordFollowupAction(
        triggerAction.keywordFollowupAction,
        triggerAction.skipReasoner
      );
      const suppressAssistantMessage = phase === "before_reasoner" &&
        triggerAction.action === MODEL_TRIGGER_ACTION_CALL_API &&
        isImageOnlyKeywordFollowupAction(keywordFollowupAction);
      const skipReasonerAfterTrigger = suppressAssistantMessage || (
        phase === "before_reasoner" &&
        triggeredByKeyword &&
        triggerAction.action === MODEL_TRIGGER_ACTION_CALL_API &&
        keywordFollowupAction === KEYWORD_FOLLOWUP_STOP_AFTER_MODEL
      );
      const shouldRunImageFollowup = triggerAction.action === MODEL_TRIGGER_ACTION_CALL_API &&
        isImageKeywordFollowupAction(keywordFollowupAction);
      const includeLatestUser = includeLatestAssistant ||
        shouldRunImageFollowup ||
        triggeredBy.includes("開始觸發") ||
        triggeredEveryTurn ||
        (triggeredBy.includes("觸發關鍵字") && triggers.keywordSource !== "assistant");
      const messagesToCompress = buildMessagesToCompressForProfile({
        currentState,
        runtimeUserName,
        latestUser,
        profileState,
        uncompressedRounds,
        includeLatestUser,
        includeLatestAssistant
      });
      if (messagesToCompress.length === 0) {
        continue;
      }

      const latestRoundNumber = getRoundTurnNumber(uncompressedRounds[uncompressedRounds.length - 1]) || 0;
      const latestUserTurnNumber = getMessageTurnNumber(latestUser) || countConversationTurns(currentState, latestUser.id);
      const compressedThroughTurnNumber = Math.max(
        profileState.compressedThroughTurnNumber,
        latestRoundNumber,
        includeLatestUser || triggerAction.action === MODEL_TRIGGER_ACTION_COPY_USER_INPUT ? latestUserTurnNumber : 0
      );
      const processedAction = {
        profileId: profile.id,
        profileName: profile.name || profile.id,
        actionId: triggerAction.id,
        actionName: getModelTriggerCompletionName(profile, triggerAction),
        action: triggerAction.action,
        keywordFollowupAction,
        imageGeneration: shouldRunImageFollowup
          ? {
              pending: true,
              parallel: true,
              suppressAssistantMessage
            }
          : null,
        skipReasoner: skipReasonerAfterTrigger,
        suppressAssistantMessage,
        triggeredBy
      };

      if (triggerAction.action === MODEL_TRIGGER_ACTION_COPY_USER_INPUT) {
        const copiedContent = safeText(latestUser.content) ||
          getCurrentUserModelContent(latestUser, currentState, runtimeUserName);
        if (!copiedContent) {
          continue;
        }
        setCompressionProfileState(currentState, profile.id, {
          summary: copiedContent,
          compressedThroughTurnNumber,
          updatedAt: nowIso()
        });
        processedActions.push(processedAction);
        didCompress = true;
        continue;
      }

      const activeCompressionConfig = normalizeContextCompressionPromptConfig(
        profile.contextCompression,
        getContextCompressionPrompt(),
        {
          allowEmptyModels: profile.id !== STANDARD_COMPRESSION_PROFILE_ID ||
            hasExplicitEmptyCompressionModels(profile.contextCompression),
          allowEmptyMainRules: profile.id !== STANDARD_COMPRESSION_PROFILE_ID
        }
      );
      options.onStatus?.("compression");

      if (shouldRunImageFollowup) {
        const imageProfileState = {
          ...profileState,
          summary: ""
        };
        setCompressionProfileState(currentState, profile.id, {
          summary: "",
          compressedThroughTurnNumber,
          updatedAt: nowIso()
        });
        const imageContextId = normalizeConversationContextId(activeConversationExecutionContextId) ||
          normalizeConversationContextId(currentState.selectedConversationContextId) ||
          LOCAL_CONVERSATION_CONTEXT_ID;
        if (!useSpecialistModelApi(getModelTriggerApiPurpose(profile, "image_prompt"))) getChatApiKey();
        const imageContext = {
          currentState: cloneData({ ...currentState, aiLogs: [] }, {}),
          contextId: imageContextId,
          contextMetadata: currentState.conversationContextIndex?.[
            normalizeConversationContextId(activeConversationExecutionContextId) ||
              normalizeConversationContextId(currentState.selectedConversationContextId)
          ] || {},
          initialAiLogCount: 0,
          runtimeUserName,
          profile,
          triggerAction,
          sourceUserMessageId: latestUser.id,
          triggeredBy,
          includeLatestAssistant,
          messagesToCompress,
          profileState: imageProfileState,
          turnExtra: options.turnExtra || {}
        };
        queueParallelModelImageGeneration(imageContext);
        processedActions.push(processedAction);
        didCompress = true;
        continue;
      }

      const completion = await callChatApiCompletionRaw({
        messages: buildModelTriggerApiMessages({
          currentState,
          runtimeUserName,
          profile,
          triggerAction,
          triggeredBy,
          messagesToCompress,
          profileState
        }),
        purpose: getModelTriggerApiPurpose(profile)
      });

      setCompressionProfileState(currentState, profile.id, {
        summary: mergeCompressionSummary(profileState.summary, completion.content, activeCompressionConfig),
        compressedThroughTurnNumber,
        updatedAt: nowIso()
      });
      processedActions.push(processedAction);
      didCompress = true;
    }
  }

  currentState.contextCompression = normalizeContextCompressionState(currentState.contextCompression);
  const result = {
    contextCompression: currentState.contextCompression,
    didProcess: processedActions.length > 0,
    skipReasoner: processedActions.some((item) => item.skipReasoner),
    suppressAssistantMessage: processedActions.some((item) => item.suppressAssistantMessage),
    processedActions
  };
  setLastModelProcessingResult(currentState, result);
  if (didCompress) {
    saveState(currentState);
  } else {
    currentState.contextCompression = compressionState;
    result.contextCompression = currentState.contextCompression;
  }
  return returnDetails ? result : currentState.contextCompression;
}

async function updateCompressionAfterAssistantMessage(currentState, runtimeUserName = "", assistantMessage = null, turnExtra = {}) {
  if (hasActiveAssistantTarget(currentState)) {
    return false;
  }
  const compressionBefore = normalizeContextCompressionState(currentState.contextCompression);
  const processingResult = await ensureContextCompressionSummary(currentState, runtimeUserName, {
    phase: "after_assistant",
    turnExtra,
    returnDetails: true
  });
  const imageOnlyProcessing = Array.isArray(processingResult.processedActions) &&
    processingResult.processedActions.length > 0 &&
    processingResult.processedActions.every((item) => isImageKeywordFollowupAction(item.keywordFollowupAction));
  const didAdvance = !imageOnlyProcessing &&
    didContextCompressionAdvance(compressionBefore, processingResult.contextCompression);
  if (didAdvance && assistantMessage?.extra) {
    assistantMessage.extra.compressionNotice = true;
    assistantMessage.extra.stateAfterTurnSnapshot = captureNarrativeCheckpoint(currentState);
  }
  return {
    ...processingResult,
    didAdvance
  };
}

function buildSimpleCompressedReasonerStaticSystemPrompt(currentState, runtimeUserName = "", config = null) {
  const activeRoleCard = getActiveRoleCard(currentState);
  const resolvedUserName = resolveUserDisplayName(currentState.userProfile, runtimeUserName);
  const templateVariables = createTemplateVariables(currentState, runtimeUserName, activeRoleCard);
  const activeConfig = config || getActiveModularPromptConfig(currentState);
  return composeReasonerSystemPrompt([
    finalizePromptTemplate(activeConfig.reasonerHistory.mainRules, templateVariables),
    formatModularRoleContext(currentState, activeRoleCard, resolvedUserName, {
      includeIdentityHeader: false,
      includeIdentityContent: false,
      includeLorebooks: false,
      runtimeUserName,
      purpose: "reasoner",
      plain: true
    }),
    finalizePromptTemplate(activeConfig.reasonerHistory.contextRules, templateVariables)
  ], currentState.jailbreakContent, getChatApiProvider());
}

function buildSimpleCompressedReasonerCompressionMessage(currentState) {
  const summaries = formatAllCompressionSummariesForReasoner(currentState);
  if (!summaries) {
    return "";
  }
  return [
    "【目前模型內容】",
    summaries,
    "【模型內容規則】",
    "這是更早之前的大模型內容，可能來自多個獨立大模型；可用於補足背景、角色關係、已成立事件、未完成事項、玩家資料與特殊長期記憶。",
    "模型內容的承接優先級略高於正文主要規則；若最近對話或本輪輸入與目前模型內容衝突，以最近對話與本輪輸入為準。"
  ].filter(Boolean).join("\n");
}

function buildSimpleCompressedReasonerSupportMessage(currentState, runtimeUserName = "") {
  return "";
}

function getSimpleCompressedContextMessages(currentState, runtimeUserName = "") {
  const latestUser = getLatestUserMessage(currentState);
  const openingDialogueMessage = getOpeningDialogueContextMessage(currentState, runtimeUserName);
  if (!latestUser) {
    return openingDialogueMessage ? [openingDialogueMessage] : [];
  }
  const compressionState = normalizeContextCompressionState(currentState.contextCompression);
  const contextLimit = Math.max(1, getDialogueContextRounds(currentState));
  const latestUserContent = getCurrentUserModelContent(latestUser, currentState, runtimeUserName);
  return selectReasonerDialogueContextMessages({
    conversation: currentState.conversation,
    latestUserMessage: latestUser,
    latestUserContent,
    openingDialogueMessage,
    contextLimit,
    compressedThroughTurnNumber: compressionState.compressedThroughTurnNumber
  });
}

function buildSimpleCompressedReasonerMessages(currentState, runtimeUserName = "") {
  const supportMessage = buildSimpleCompressedReasonerSupportMessage(currentState, runtimeUserName);
  const compressionMessage = buildSimpleCompressedReasonerCompressionMessage(currentState);
  return appendAssistantContinuationMessage(
    composeReasonerRequestMessages({
      systemPrompt: buildSimpleCompressedReasonerStaticSystemPrompt(currentState, runtimeUserName),
      compressionMessage,
      supportMessage,
      dialogueMessages: buildCacheableDialogueMessages(
        getSimpleCompressedContextMessages(currentState, runtimeUserName)
      )
    }),
    currentState.assistantContinuation,
    { provider: getChatApiProvider(), model: getChatApiModel("reasoner_history_chat") }
  );
}

function buildModularPromptPreview(currentState, mode = "single", configInput = {}) {
  const normalizedMode = normalizeRoleCardMode(mode);
  const config = normalizeModularPromptConfig(configInput, normalizedMode);
  const compressionProvider = useSpecialistModelApi("context_compression")
    ? resolveModelApiConfig().provider
    : getChatApiProvider();
  const compressionPrompt = composeReasonerSystemPrompt(
    [buildContextCompressionInstructionPrompt(currentState, config)],
    currentState.jailbreakContent,
    compressionProvider
  );
  return {
    mode: normalizedMode,
    reasonerHistorySystemPrompt: buildSimpleCompressedReasonerStaticSystemPrompt(currentState, "", config),
    contextCompressionPrompt: compressionPrompt,
    contextCompressionSystemPrompt: compressionPrompt
  };
}

function getMessageModelContent(message) {
  if (!message || typeof message !== "object") {
    return "";
  }
  if (isModelInvisibleMessage(message)) {
    return "";
  }

  if (message.role === "assistant") {
    const cleaned = finalizeAssistantOutputContent(message.content);
    return cleaned.content || safeText(message.content);
  }

  if (message.role === "user") {
    const modelContent = safeText(message.modelContent || message.extra?.modelContent);
    if (modelContent) {
      return stripUserIdentityTextFromContent(modelContent);
    }
  }

  return message.role === "user"
    ? stripUserIdentityTextFromContent(message.content)
    : safeText(message.content);
}

function getLatestAssistantContent(currentState) {
  for (let i = currentState.conversation.length - 1; i >= 0; i -= 1) {
    const item = currentState.conversation[i];
    if (item.role === "assistant" && !isModelInvisibleMessage(item)) {
      return getMessageModelContent(item);
    }
  }
  return "";
}

function getLatestAssistantMessageAfterUser(currentState, latestUser = null) {
  const conversation = Array.isArray(currentState?.conversation) ? currentState.conversation : [];
  const userIndex = latestUser
    ? conversation.findIndex((item) => item?.id === latestUser.id)
    : findLatestUserIndex(currentState);
  if (userIndex < 0) {
    return null;
  }
  for (let i = conversation.length - 1; i > userIndex; i -= 1) {
    if (conversation[i]?.role === "assistant" && !isModelInvisibleMessage(conversation[i])) {
      return conversation[i];
    }
  }
  return null;
}

function isContinueDirectiveToken(input) {
  const normalized = safeText(input).toLowerCase().replace(/\s+/g, "");
  return (
    normalized === "繼續" ||
    normalized === "继续" ||
    normalized === "continue" ||
    normalized === "goon" ||
    normalized === "續寫" ||
    normalized === "续写" ||
    normalized === "接續" ||
    normalized === "接续"
  );
}

function parseRoleplayInput(rawInput, currentState) {
  const raw = safeText(rawInput);
  const keepTime = hasKeepTimeDirective(raw);
  const keepWorld = hasKeepWorldDirective(raw);
  const modelRaw = stripKeepWorldDirective(stripKeepTimeDirective(raw));
  const fallbackInstructions = [
    keepTime ? "【場外指令】保持時間\n【要求】本輪不要因自動機制切換早中晚。" : "",
    keepWorld ? "【場外指令】保持世界\n【要求】本輪不要套用任何角色卡或全局世界書。" : "",
    "其他內容照常承接上一輪。"
  ].filter(Boolean).join("\n");
  const modelVisibleInput = modelRaw || fallbackInstructions;
  const wrappedContinueMatch = modelRaw.match(/^[（(]\s*([^()（）]+?)\s*[）)]$/);
  const continueToken = safeText(wrappedContinueMatch?.[1]);
  const latestAssistant = getLatestAssistantContent(currentState).slice(-600);

  if (continueToken && isContinueDirectiveToken(continueToken)) {
    const baseModelContent = latestAssistant
      ? [
          "【場外指令】繼續",
          "【要求】請依照全局資訊延續上一段 AI 內容，直接往下寫，不要重覆。",
          `【上一段AI】${latestAssistant}`
        ].join("\n")
      : "【場外指令】繼續\n【要求】目前沒有上一段 AI 內容，請依照全局資訊開始回覆。";
    return {
      inputKind: "continue",
      rawInput: raw,
      modelContent: baseModelContent
    };
  }

  return {
    inputKind: "dialogue",
    rawInput: raw,
    modelContent: modelVisibleInput
  };
}

function buildReasonerHistoryMessages(state, runtimeUserName = "") {
  return buildSimpleCompressedReasonerMessages(state, runtimeUserName);
}

function buildCharacterCardCreationAssistantMessages(state) {
  const latestUser = getLatestUserMessage(state);
  const baseMessages = [
    {
      role: "system",
      content: buildCharacterCardCreationAssistantSystemPrompt(state)
    }
  ];

  if (!latestUser) {
    return baseMessages;
  }

  const contextMessages = ensureAssistantOpeningContext(
    getAllConversationContextMessages(state, latestUser.id),
    getActiveAssistantCard(state)?.openingDialogue
  );

  return [
    ...baseMessages,
    ...contextMessages.map((item) => ({
      role: item.role,
      content: buildConversationModelMessageContent(getMessageModelContent(item), item)
    })),
    {
      role: "user",
      content: buildConversationModelMessageContent(getMessageModelContent(latestUser), latestUser)
    }
  ];
}

function normalizeChatApiProvider(value = "") {
  const normalized = safeText(value).toLowerCase().replace(/[-\s]+/g, "_");
  const aliases = {
    glm: "zhipu", bigmodel: "zhipu", alibaba: "qwen", dashscope: "qwen", model_studio: "qwen",
    moonshot: "kimi", grok: "xai", modelark: "byteplus", byte_plus: "byteplus",
    meta_ai: "meta", meta_model_api: "meta", tencent_hunyuan: "hunyuan",
    tencent_tokenhub: "tokenhub", token_hub: "tokenhub", tencent_maas: "tokenhub"
  };
  if (aliases[normalized]) return aliases[normalized];
  if ([
    "deepseek", "openai", "gemini", "zhipu", "openrouter", "qwen", "kimi", "xai", "mistral",
    "byteplus", "minimax", "cohere", "perplexity", "meta", "hunyuan", "tokenhub", "custom"
  ].includes(normalized)) {
    return normalized;
  }
  return DEFAULT_CHAT_API_PROVIDER;
}

function getChatApiProvider() {
  return normalizeChatApiProvider(envFirstText(["CHAT_API_PROVIDER", "CONVERSATION_API_PROVIDER"], DEFAULT_CHAT_API_PROVIDER));
}

function getDefaultChatApiBaseUrl(provider = getChatApiProvider()) {
  const normalizedProvider = normalizeChatApiProvider(provider);
  return {
    deepseek: "https://api.deepseek.com",
    openai: "https://api.openai.com/v1",
    gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
    zhipu: "https://open.bigmodel.cn/api/paas/v4",
    openrouter: "https://openrouter.ai/api/v1",
    qwen: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    kimi: "https://api.moonshot.ai/v1",
    xai: "https://api.x.ai/v1",
    mistral: "https://api.mistral.ai/v1",
    byteplus: "https://ark.ap-southeast.bytepluses.com/api/v3",
    minimax: "https://api.minimax.io/v1",
    cohere: "https://api.cohere.ai/compatibility/v1",
    perplexity: "https://api.perplexity.ai/orchestrator/v1",
    meta: "https://api.meta.ai/v1",
    hunyuan: "https://api.hunyuan.cloud.tencent.com/v1",
    tokenhub: "https://tokenhub.tencentmaas.com/v1",
    custom: ""
  }[normalizedProvider] ?? "https://api.deepseek.com";
}

function getChatApiBaseUrl() {
  const provider = getChatApiProvider();
  if (provider !== "custom") {
    return getDefaultChatApiBaseUrl(provider);
  }
  return envFirstText(
    ["CHAT_API_BASE_URL", "CONVERSATION_API_BASE_URL", ...getChatApiProviderBaseUrlAliases(provider)],
    getDefaultChatApiBaseUrl(provider)
  );
}

function getChatApiCompletionsUrlFromBaseUrl(baseUrl = "") {
  return buildChatApiCompletionsUrl(baseUrl);
}

function getChatApiCompletionsUrl() {
  return getChatApiCompletionsUrlFromBaseUrl(getChatApiBaseUrl());
}

function buildConversationModelMessageContent(content = "", message = {}) {
  return buildMultimodalMessageContent(content, message);
}

function resolveModelApiConfig(envSource = process.env) {
  const provider = normalizeChatApiProvider(
    envObjectFirstText(envSource, ["CHAT_MODEL_API_PROVIDER"], DEFAULT_CHAT_API_PROVIDER)
  );
  const baseUrl = provider !== "custom" ? getDefaultChatApiBaseUrl(provider) : envObjectFirstText(
    envSource,
    ["CHAT_MODEL_API_BASE_URL"],
    getDefaultChatApiBaseUrl(provider)
  );
  const completionsUrl = getChatApiCompletionsUrlFromBaseUrl(baseUrl);
  const configuredModel = envObjectFirstText(envSource, ["CHAT_MODEL_API_MODEL"], "");
  const reasoningEffort = resolveChatApiReasoningEffort(
    provider,
    envObjectFirstText(envSource, ["CHAT_MODEL_API_REASONING_EFFORT"], ""),
    configuredModel
  );
  const temperatureText = envObjectFirstText(envSource, ["CHAT_MODEL_API_TEMPERATURE"], "");
  const parsedTemperature = Number(temperatureText);
  const temperature = temperatureText && Number.isFinite(parsedTemperature)
    ? Math.min(2, Math.max(0, parsedTemperature))
    : null;
  const configuredMaxTokens = envObjectFirstNumber(envSource, ["CHAT_MODEL_API_MAX_TOKENS"], 32000);
  return {
    provider,
    apiKey: envObjectFirstText(envSource, ["CHAT_MODEL_API_KEY"], ""),
    openrouterProvider: envObjectFirstText(envSource, ["CHAT_MODEL_API_OPENROUTER_PROVIDER"], ""),
    baseUrl,
    completionsUrl,
    configuredModel,
    model: resolveChatApiModelForEndpoint(configuredModel, "", completionsUrl, provider),
    reasoningEffort,
    temperature,
    maxTokensParamName: resolveChatApiMaxTokensParamName(
      provider,
      envObjectFirstText(envSource, ["CHAT_MODEL_API_MAX_TOKENS_PARAM"], "max_tokens")
    ),
    maxTokens: Math.max(1, Math.floor(configuredMaxTokens)),
    failureRetryCount: normalizeChatApiRetryCount(envObjectFirstText(envSource, ["CHAT_MODEL_API_RETRY_COUNT"], "3")),
    requestTimeoutMs: envObjectFirstNumber(envSource, ["CHAT_MODEL_API_REQUEST_TIMEOUT_MS"], 600000)
  };
}

function useSpecialistModelApi(purpose = "", envSource = process.env) {
  return isContextCompressionPurpose(purpose) && envObjectFirstText(envSource, ["CHAT_MODEL_API_MODE"], "main") === "specialist";
}

function getOperationApiSettings() {
  return {
    chatProvider: getChatApiProvider(),
    modelProvider: normalizeChatApiProvider(envObjectFirstText(process.env, ["CHAT_MODEL_API_PROVIDER"])),
    modelApiMode: useSpecialistModelApi("context_compression") ? "specialist" : "main"
  };
}

function isContextCompressionPurpose(purpose = "") {
  return safeText(purpose).startsWith("context_compression");
}

function isModelImagePromptPurpose(purpose = "") {
  return isContextCompressionPurpose(purpose) && safeText(purpose).split(":").includes("image_prompt");
}

function getPrimaryChatApiKey(envSource = process.env) {
  const provider = normalizeChatApiProvider(
    envObjectFirstText(envSource, ["CHAT_API_PROVIDER", "CONVERSATION_API_PROVIDER"], DEFAULT_CHAT_API_PROVIDER)
  );
  return resolveChatApiKey(envSource, provider);
}

function getChatApiModel(purpose = "chat") {
  const settings = normalizeConversationSettings(state?.conversationSettings);
  const provider = getChatApiProvider();
  const modelKeys = ["CHAT_API_MODEL", "CONVERSATION_API_MODEL", ...getChatApiProviderModelAliases(provider)];
  const configuredModel = provider === "deepseek"
    ? envFirstText(modelKeys, "")
    : envObjectFirstText(process.env, modelKeys, "");
  return resolveChatApiModelForEndpoint(
    configuredModel,
    provider === "deepseek" ? settings.chatOutputModel || DEFAULT_CHAT_API_MODEL : "",
    getChatApiCompletionsUrl(),
    provider
  );
}

function getChatApiKey() {
  const key = getPrimaryChatApiKey();
  if (!key) {
    throw new Error("目前對話 API 供應商沒有已設定的 Key，請先到環境設定填寫。");
  }
  return key;
}

function getChatApiTemperature(purpose = "chat", temperature = null) {
  if (purpose === "character_card_creation_assistant_chat") {
    return CHARACTER_CARD_CREATION_ASSISTANT_TEMPERATURE;
  }
  if (Number.isFinite(temperature)) {
    return temperature;
  }
  const temperatureKeys = ["CHAT_API_TEMPERATURE", "CONVERSATION_API_TEMPERATURE"];
  const hasExplicitTemperature = temperatureKeys.some((key) => Object.prototype.hasOwnProperty.call(process.env, key));
  const configuredTemperature =
    safeText(process.env.CHAT_API_TEMPERATURE) ||
    safeText(process.env.CONVERSATION_API_TEMPERATURE) ||
    (!hasExplicitTemperature
      ? getAppDefaultEnvText("CHAT_API_TEMPERATURE") || getAppDefaultEnvText("CONVERSATION_API_TEMPERATURE")
      : "");
  const envTemperature = configuredTemperature ? Number(configuredTemperature) : NaN;
  return Number.isFinite(envTemperature) ? envTemperature : CHAT_API_TEMPERATURE;
}

function getChatApiReasoningEffort(envSource = process.env, provider = getChatApiProvider()) {
  const normalizedProvider = normalizeChatApiProvider(provider);
  const settingKeys = normalizedProvider === "zhipu"
    ? ["CHAT_API_REASONING_EFFORT", "GLM_REASONING_EFFORT", "ZHIPU_REASONING_EFFORT"]
    : normalizedProvider === "deepseek"
      ? ["CHAT_API_REASONING_EFFORT", "DEEPSEEK_REASONING_EFFORT"]
      : ["CHAT_API_REASONING_EFFORT"];
  const model = envObjectFirstText(
    envSource,
    ["CHAT_API_MODEL", "CONVERSATION_API_MODEL", ...getChatApiProviderModelAliases(normalizedProvider)],
    DEFAULT_CHAT_API_MODEL
  );
  return resolveChatApiReasoningEffort(
    normalizedProvider,
    envObjectFirstText(envSource, settingKeys),
    model
  );
}

function getChatImageAttachmentMaxBytes() {
  return envFirstNumber(["CHAT_IMAGE_ATTACHMENT_MAX_BYTES"], DEFAULT_CHAT_IMAGE_ATTACHMENT_MAX_BYTES);
}

function getChatImageAttachmentMaxCount() {
  return Math.max(1, Math.floor(envFirstNumber(["CHAT_IMAGE_ATTACHMENT_MAX_COUNT"], DEFAULT_CHAT_IMAGE_ATTACHMENT_MAX_COUNT)));
}

function normalizeIncomingChatImages(images = []) {
  return normalizeChatImageAttachments(images, {
    maxBytes: getChatImageAttachmentMaxBytes(),
    maxCount: getChatImageAttachmentMaxCount()
  });
}

function getChatApiRequestTimeoutMs() {
  return envFirstNumber(
    ["CHAT_API_REQUEST_TIMEOUT_MS", "CHAT_API_TIMEOUT_MS", "CONVERSATION_API_TIMEOUT_MS", "DEEPSEEK_REQUEST_TIMEOUT_MS"],
    600000
  );
}

function getChatApiMaxTokensCap(model = "") {
  const configuredCap = envFirstNumber(["CHAT_API_MODEL_TOKEN_CAP", "CONVERSATION_API_MODEL_TOKEN_CAP"], 0);
  if (configuredCap > 0) {
    return configuredCap;
  }
  const normalizedModel = safeText(model).toLowerCase();
  if (normalizedModel === "deepseek-chat") {
    return 8192;
  }
  if (/^glm-5\.3(?:-|$)/u.test(normalizedModel)) {
    return 128000;
  }
  return 64000;
}

function shouldRetryChatApiLength(purpose = "chat") {
  return (
    isContextCompressionPurpose(purpose) ||
    purpose === "reasoner_history_chat" ||
    purpose === "chat_expand" ||
    purpose === "character_card_creation_assistant_chat"
  );
}

function shouldRetryChatApiEmptyResponse(content = "", emptyRetryCount = 0) {
  return !safeText(content) && emptyRetryCount < CHAT_API_EMPTY_RESPONSE_RETRY_LIMIT;
}

function getChatApiEmptyResponseError(finishReason = "") {
  const suffix = finishReason ? `（finish_reason: ${finishReason}）` : "";
  return `對話 API 連續兩次回傳空白內容${suffix}。請確認 Base URL 指向可輸出文字的 deployment，並檢查模型或內容安全設定。`;
}

function buildChatApiLengthRetryMessages(messages, partialContent = "", purpose = "chat") {
  if (isModelImagePromptPurpose(purpose)) {
    return [
      ...messages,
      {
        role: "user",
        content: [
          "上一輪因輸出長度限制未完整輸出。",
          "請重新生成一版更短、更直接的 NovelAI Base Prompt。",
          "只輸出 prompt 本文；不要輸出標題、解釋、JSON 或 Markdown。"
        ].join("\n")
      }
    ];
  }

  if (isContextCompressionPurpose(purpose)) {
    return [
      ...messages,
      {
        role: "user",
        content: [
          "上一輪因輸出長度限制未完整輸出。",
          "請根據同一上下文重新生成完整模型內容，遵守原本要求的輸出格式。",
          "不要輸出解釋，不要加額外標題。"
        ].join("\n")
      }
    ];
  }

  const partial = safeText(partialContent).trim();
  if (partial) {
    return [
      ...messages,
      {
        role: "user",
        content: [
          "【續寫要求】你上一則回覆因輸出長度限制被截斷。",
          "請忽略剛才那段被截斷的半成品，根據同一上下文重新生成一版完整、自然、收束的正文。",
          "不要從殘句、命令句、列表尾巴或中斷位置硬接續，不要重複提示，不要解釋，不要加標題。"
        ].join("\n")
      }
    ];
  }

  return [
    ...messages,
    {
      role: "user",
      content: [
        "【補救要求】你上一輪因輸出長度限制，未完整輸出正文。",
        "請減少鋪陳與背景思考，直接輸出完整正文，不要重複要求，不要解釋。"
      ].join("\n")
    }
  ];
}

function resolveChatApiMaxTokens({ purpose = "reasoner_history_chat", maxTokens, model = "", environmentMaxTokens = null } = {}) {
  const resolvedModel = safeText(model) || getChatApiModel(purpose);
  const modelCap = getChatApiMaxTokensCap(resolvedModel);
  const isCompressionPurpose = isContextCompressionPurpose(purpose);
  const envMaxTokens = Number.isFinite(environmentMaxTokens)
    ? environmentMaxTokens
    : envFirstNumber(["CHAT_API_MAX_TOKENS", "CONVERSATION_API_MAX_TOKENS", "DEEPSEEK_MAX_TOKENS"], 0);
  const configuredCap = Number.isFinite(envMaxTokens) && envMaxTokens > 0
    ? Math.min(Math.floor(envMaxTokens), modelCap)
    : modelCap;

  if (Number.isFinite(maxTokens) && maxTokens > 0) {
    return Math.min(Math.floor(maxTokens), configuredCap);
  }

  if (isModelImagePromptPurpose(purpose)) {
    const imagePromptMaxTokens = envFirstNumber(
      ["MODEL_IMAGE_PROMPT_MAX_TOKENS", "NOVELAI_IMAGE_PROMPT_MAX_TOKENS"],
      12000
    );
    return Math.min(Math.max(1024, Math.floor(imagePromptMaxTokens)), configuredCap);
  }
  const preferredEnvMaxTokens = envMaxTokens;
  if (
    Number.isFinite(preferredEnvMaxTokens) &&
    preferredEnvMaxTokens > 0 &&
    (
      purpose === "reasoner_history_chat" ||
      isCompressionPurpose ||
      purpose === "chat_expand" ||
      purpose === "character_card_creation_assistant_chat"
    )
  ) {
    return configuredCap;
  }

  if (
    purpose === "reasoner_history_chat" ||
    isCompressionPurpose ||
    purpose === "chat_expand" ||
    purpose === "character_card_creation_assistant_chat"
  ) {
    return Math.min(32000, configuredCap);
  }
  return Math.min(700, configuredCap);
}

function extractChatApiMessageText(content) {
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item === "string") {
          return item;
        }
        if (item && typeof item === "object") {
          return safeText(item.text || item.content);
        }
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  if (content && typeof content === "object") {
    return safeText(content.text || content.content);
  }
  return "";
}

function createGenerationStoppedError() {
  const error = new Error(GENERATION_STOPPED_MESSAGE);
  error.name = "GenerationStoppedError";
  error.code = "GENERATION_STOPPED";
  return error;
}

function isGenerationStoppedError(error) {
  return error?.code === "GENERATION_STOPPED" ||
    error?.name === "GenerationStoppedError" ||
    safeText(error?.message) === GENERATION_STOPPED_MESSAGE;
}

function registerActiveGenerationRequest(entry) {
  activeGenerationRequest = entry;
}

function clearActiveGenerationRequest(entry) {
  if (activeGenerationRequest === entry) {
    activeGenerationRequest = null;
  }
}

function getCurrentConversationContextId() {
  return normalizeConversationContextId(activeConversationExecutionContextId) ||
    normalizeConversationContextId(state?.selectedConversationContextId) ||
    LOCAL_CONVERSATION_CONTEXT_ID;
}

function recordConversationStart(platform) {
  const assistant = Boolean(state.activeAssistantMode);
  recordOperation("conversation.start", {
    platform,
    contextId: getCurrentConversationContextId(),
    target: assistant ? "assistant" : "role_card",
    mode: assistant ? null : normalizeRoleCardMode(getActiveRoleCard(state)?.mode),
    compressedThroughTurn: state.contextCompression.compressedThroughTurnNumber
  });
}

function requestStopActiveGeneration(contextId = "") {
  if (!activeGenerationRequest || activeGenerationRequest.controller?.signal?.aborted) {
    return false;
  }
  const requestedContextId = normalizeConversationContextId(contextId);
  if (requestedContextId && requestedContextId !== activeGenerationRequest.contextId) {
    return false;
  }
  activeGenerationRequest.stoppedByUser = true;
  activeGenerationRequest.controller.abort(createGenerationStoppedError());
  return true;
}

function stopConversationGeneration(contextId = "") {
  const normalizedContextId = normalizeConversationContextId(contextId) || LOCAL_CONVERSATION_CONTEXT_ID;
  return { stopped: requestStopActiveGeneration(normalizedContextId), releasedKey: false };
}

function getStopActionMessage(result = {}) {
  if (result.stopped) {
    return GENERATION_STOPPED_MESSAGE;
  }
  return "目前沒有正在生成的對話。";
}

function isActiveGenerationRunning(contextId = "") {
  const requestedContextId = normalizeConversationContextId(contextId);
  return Boolean(
    activeGenerationRequest &&
    !activeGenerationRequest.controller?.signal?.aborted &&
    (!requestedContextId || activeGenerationRequest.contextId === requestedContextId)
  );
}

function createTimeoutController(timeoutMs = getChatApiRequestTimeoutMs(), options = {}) {
  const controller = new AbortController();
  const effectiveTimeoutMs = Math.max(1000, Math.min(timeoutMs, 2147483647));
  const generationEntry = options.trackGeneration
    ? {
        controller,
        contextId: getCurrentConversationContextId(),
        purpose: safeText(options.purpose),
        timeoutMs: effectiveTimeoutMs,
        startedAt: nowIso(),
        stoppedByUser: false,
        timedOut: false
      }
    : null;
  if (generationEntry) {
    registerActiveGenerationRequest(generationEntry);
  }
  const timeout = setTimeout(() => {
    if (generationEntry) {
      generationEntry.timedOut = true;
    }
    controller.abort();
  }, effectiveTimeoutMs);
  return {
    controller,
    timeout,
    timeoutMs: effectiveTimeoutMs,
    generationEntry,
    cleanup: () => {
      clearTimeout(timeout);
      clearActiveGenerationRequest(generationEntry);
    }
  };
}

function formatFetchErrorMessage(error, generationEntry = null, timeoutMs = generationEntry?.timeoutMs || getChatApiRequestTimeoutMs()) {
  if (generationEntry?.stoppedByUser || isGenerationStoppedError(error)) {
    return GENERATION_STOPPED_MESSAGE;
  }
  if (error?.name === "AbortError" || error?.name === "TimeoutError") {
    return `請求逾時（${Math.ceil(timeoutMs / 1000)}秒內未完成）`;
  }
  return safeText(error?.message) || "請求在回傳完成前中斷";
}

function throwIfGenerationStopped(generationEntry = null) {
  if (generationEntry?.stoppedByUser) {
    throw createGenerationStoppedError();
  }
}

function normalizeOpeningEchoComparisonText(content = "") {
  return safeText(content)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s]+/gu, "");
}

function stripRoleplayActionMarkup(content = "") {
  return safeText(content)
    .replace(/[\(（][^()（）\r\n]{0,200}[\)）]/gu, "")
    .replace(/[［\[][^［\]\[\]\r\n]{0,200}[］\]]/gu, "")
    .trim();
}

function collectOpeningEchoComparisonTargets(userInput = "") {
  const rawInput = safeText(userInput);
  const targets = new Set();
  const addTarget = (value = "") => {
    const normalized = normalizeOpeningEchoComparisonText(value);
    if (normalized) {
      targets.add(normalized);
    }
  };

  addTarget(rawInput);
  addTarget(stripRoleplayActionMarkup(rawInput));

  rawInput.split(/\r?\n/u).forEach((line) => {
    addTarget(line);
    addTarget(stripRoleplayActionMarkup(line));
  });

  return targets;
}

function isOpeningEchoWrapperChar(char = "") {
  return /[\p{P}\p{S}]/u.test(char);
}

function nextCodePointIndex(text = "", index = 0) {
  const codePoint = text.codePointAt(index);
  return index + (codePoint && codePoint > 0xffff ? 2 : 1);
}

function extendOpeningEchoRemovalEnd(text = "", endIndex = 0) {
  let index = endIndex;
  while (index < text.length) {
    const char = text.slice(index, nextCodePointIndex(text, index));
    if (!isOpeningEchoWrapperChar(char)) {
      break;
    }
    index = nextCodePointIndex(text, index);
  }
  while (index < text.length) {
    const char = text.slice(index, nextCodePointIndex(text, index));
    if (!/\s/u.test(char)) {
      break;
    }
    index = nextCodePointIndex(text, index);
  }
  return index;
}

function collectOpeningEchoCandidateEnds(text = "") {
  const scanLimit = Math.min(text.length, 400);
  const candidateEnds = new Set();
  const lineBreakIndex = text.search(/\r?\n/u);
  if (lineBreakIndex >= 0 && lineBreakIndex <= scanLimit) {
    candidateEnds.add(lineBreakIndex);
  }

  const sentenceBoundaryPattern = /[。！？!?]+|\.{1,3}(?=[\s"'’”」』）】》〉〕〗〙〛]|$)|…+/gu;
  const sentenceBoundaryMatch = sentenceBoundaryPattern.exec(text.slice(0, scanLimit));
  if (sentenceBoundaryMatch) {
    candidateEnds.add(sentenceBoundaryMatch.index + sentenceBoundaryMatch[0].length);
  }

  const firstChar = text.slice(0, nextCodePointIndex(text, 0));
  const quotePairs = {
    "\"": "\"",
    "'": "'",
    "“": "”",
    "‘": "’",
    "「": "」",
    "『": "』",
    "（": "）",
    "(": ")",
    "【": "】",
    "《": "》",
    "〈": "〉"
  };
  const closingQuote = quotePairs[firstChar];
  if (closingQuote) {
    const closingQuoteIndex = text.indexOf(closingQuote, firstChar.length);
    if (closingQuoteIndex > 0 && closingQuoteIndex <= scanLimit) {
      candidateEnds.add(closingQuoteIndex + closingQuote.length);
    }
  }

  return [...candidateEnds].sort((a, b) => a - b);
}

function removeRepeatedOpeningUserEcho(content = "", userInput = "") {
  const targets = collectOpeningEchoComparisonTargets(userInput);
  const rawContent = safeText(content);
  if (targets.size === 0 || !rawContent) {
    return rawContent;
  }

  const trimmedContent = rawContent.trimStart();
  for (const candidateEnd of collectOpeningEchoCandidateEnds(trimmedContent)) {
    const candidate = trimmedContent.slice(0, candidateEnd);
    if (!targets.has(normalizeOpeningEchoComparisonText(candidate))) {
      continue;
    }
    const removalEnd = extendOpeningEchoRemovalEnd(trimmedContent, candidateEnd);
    return trimmedContent.slice(removalEnd).trimStart();
  }

  return rawContent;
}

function finalizeAssistantOutputContent(content = "", options = {}) {
  const userInput = safeText(options.userInput);
  const language = options.language
    ? normalizeUiLanguage(options.language)
    : getUiLanguage();
  const unlabeledContent = stripLeadingContextRoundLabels(content);
  const cleanedContent = userInput
    ? removeRepeatedOpeningUserEcho(unlabeledContent, userInput)
    : unlabeledContent;
  return {
    content: localizeSystemText(stripLeadingContextRoundLabels(cleanedContent), language)
  };
}

function shouldDisplayCompressionNotice(message) {
  return Boolean(message?.extra?.compressionNotice || message?.compressionNotice);
}

function getAssistantAutoTimeWarning(message) {
  const explicitWarning = safeText(message?.extra?.autoTimeWarning || message?.autoTimeWarning);
  if (explicitWarning) {
    return explicitWarning;
  }
  const stateAfterTurnSnapshot = message?.extra?.stateAfterTurnSnapshot || message?.stateAfterTurnSnapshot;
  return formatPendingTimeTrackingWarning(stateAfterTurnSnapshot?.timeTracking);
}

function getAssistantLorebookTriggerNotice(message) {
  return safeText(message?.extra?.lorebookTriggerNotice || message?.lorebookTriggerNotice);
}

function getAssistantNextTurnLorebookNotice(message) {
  return safeText(message?.lorebookNextTurnNotice || message?.extra?.lorebookNextTurnNotice);
}

function formatAssistantMessageForUserDisplay(message) {
  let content = safeText(message?.content);
  const timeTransitionNotice = safeText(message?.extra?.timeTransitionNotice || message?.timeTransitionNotice);
  const lorebookTriggerNotice = getAssistantLorebookTriggerNotice(message);
  content = [timeTransitionNotice, lorebookTriggerNotice, content].filter(Boolean).join("\n\n");
  if (shouldDisplayCompressionNotice(message) && !content.startsWith(COMPRESSION_USER_NOTICE_TEXT)) {
    content = [COMPRESSION_USER_NOTICE_TEXT, content].filter(Boolean).join("\n\n");
  }
  return localizeSystemText(
    [content, getAssistantAutoTimeWarning(message), getAssistantNextTurnLorebookNotice(message)]
      .filter(Boolean)
      .join("\n\n"),
    getUiLanguage()
  );
}

function hasUsageTokens(usage) {
  const normalized = normalizeAiUsage(usage);
  return Boolean(
    normalized.promptTokens !== null ||
      normalized.completionTokens !== null ||
      normalized.totalTokens !== null ||
      normalized.promptCacheHitTokens !== null ||
      normalized.promptCacheMissTokens !== null ||
      Boolean(normalized.geminiCacheFieldStatus)
  );
}

function buildContinuationMessagesForMinimumLength(state, assistantText, runtimeUserName = "") {
  const baseMessages = buildReasonerHistoryMessages(state, runtimeUserName);
  return [
    ...baseMessages,
    { role: "assistant", content: assistantText },
    {
      role: "user",
      content: [
        "【補寫要求】",
        `你上一段正式回覆仍不足${getMinimumReplyChars()}字。`,
        "請直接延續上一段情節往下寫，補足篇幅。",
        "不要重寫開頭，不要摘要，不要解釋，不要說明字數。"
      ].join("\n")
    }
  ];
}

async function ensureMinimumAssistantLength(state, assistantText, runtimeUserName = "") {
  let output = safeText(assistantText);
  let warning = "";
  const minimum = getMinimumReplyChars();
  const maxExpandAttempts = 2;

  for (let attempt = 0; attempt < maxExpandAttempts; attempt += 1) {
    if (!shouldExpandAssistantReply(output, minimum)) {
      break;
    }

    console.warn(`回覆字數不足 ${minimum} 字，開始第 ${attempt + 1} 次補寫。`);

    try {
      const continuation = await callChatApiCompletion({
        messages: buildContinuationMessagesForMinimumLength(state, output, runtimeUserName),
        purpose: "chat_expand"
      });

      const extra = safeText(continuation).trim();
      if (!extra) {
        break;
      }

      output = `${output}\n${extra}`.trim();
    } catch (error) {
      console.warn(`補寫失敗，保留原回覆：${error.message}`);
      warning = `補寫失敗，已保留原回覆：${safeText(error?.message) || "未知錯誤"}`;
      break;
    }
  }

  if (shouldExpandAssistantReply(output, minimum)) {
    console.warn(`回覆字數仍不足 ${minimum} 字，已達補寫上限。`);
  }
  return { content: output, warning };
}

function getMissingChatApiKeyPlaceholder(purpose = "chat") {
  if (isContextCompressionPurpose(purpose) && !getPrimaryChatApiKey()) {
    return "尚未設定 CHAT_API_KEY / 對話 API Key，這是本地回覆佔位訊息。";
  }
  return "尚未設定 CHAT_API_KEY / 對話 API Key，這是本地回覆佔位訊息。";
}

function getChatApiMaxTokensParamName(provider = getChatApiProvider()) {
  return resolveChatApiMaxTokensParamName(
    provider,
    envFirstText(["CHAT_API_MAX_TOKENS_PARAM", "CONVERSATION_API_MAX_TOKENS_PARAM"], "max_tokens")
  );
}

function getChatApiProviderModelAliases(provider = DEFAULT_CHAT_API_PROVIDER) {
  const normalizedProvider = normalizeChatApiProvider(provider);
  return {
    deepseek: ["DEEPSEEK_MODEL"], openai: ["OPENAI_MODEL"], gemini: ["GEMINI_MODEL"],
    zhipu: ["ZHIPU_MODEL", "GLM_MODEL"], openrouter: ["OPENROUTER_MODEL"],
    qwen: ["QWEN_MODEL", "DASHSCOPE_MODEL"], kimi: ["KIMI_MODEL", "MOONSHOT_MODEL"],
    xai: ["XAI_MODEL", "GROK_MODEL"], mistral: ["MISTRAL_MODEL"],
    byteplus: ["BYTEPLUS_MODEL", "MODELARK_MODEL"], minimax: ["MINIMAX_MODEL"],
    cohere: ["COHERE_MODEL"], perplexity: ["PERPLEXITY_MODEL"],
    meta: ["META_MODEL", "META_API_MODEL"],
    hunyuan: ["HUNYUAN_MODEL", "TENCENT_HUNYUAN_MODEL"],
    tokenhub: ["TOKENHUB_MODEL", "TENCENT_TOKENHUB_MODEL"], custom: ["CUSTOM_MODEL"]
  }[normalizedProvider] || [];
}

function getChatApiProviderBaseUrlAliases(provider = DEFAULT_CHAT_API_PROVIDER) {
  const normalizedProvider = normalizeChatApiProvider(provider);
  return {
    deepseek: ["DEEPSEEK_BASE_URL"], openai: ["OPENAI_BASE_URL"], gemini: ["GEMINI_BASE_URL"],
    zhipu: ["ZHIPU_BASE_URL", "BIGMODEL_BASE_URL"], openrouter: ["OPENROUTER_BASE_URL"],
    qwen: ["QWEN_BASE_URL", "DASHSCOPE_BASE_URL"], kimi: ["KIMI_BASE_URL", "MOONSHOT_BASE_URL"],
    xai: ["XAI_BASE_URL", "GROK_BASE_URL"], mistral: ["MISTRAL_BASE_URL"],
    byteplus: ["BYTEPLUS_BASE_URL", "MODELARK_BASE_URL"], minimax: ["MINIMAX_BASE_URL"],
    cohere: ["COHERE_BASE_URL"], perplexity: ["PERPLEXITY_BASE_URL"],
    meta: ["META_BASE_URL", "META_API_BASE_URL"],
    hunyuan: ["HUNYUAN_BASE_URL", "TENCENT_HUNYUAN_BASE_URL"],
    tokenhub: ["TOKENHUB_BASE_URL", "TENCENT_TOKENHUB_BASE_URL"], custom: ["CUSTOM_API_BASE_URL"]
  }[normalizedProvider] || [];
}

function resolveChatApiTestConfig(envSource = {}) {
  const provider = normalizeChatApiProvider(
    envObjectFirstText(envSource, ["CHAT_API_PROVIDER", "CONVERSATION_API_PROVIDER"], DEFAULT_CHAT_API_PROVIDER)
  );
  const baseUrl = provider !== "custom" ? getDefaultChatApiBaseUrl(provider) : envObjectFirstText(
    envSource,
    ["CHAT_API_BASE_URL", "CONVERSATION_API_BASE_URL", ...getChatApiProviderBaseUrlAliases(provider)],
    getDefaultChatApiBaseUrl(provider)
  );
  const apiKey = getPrimaryChatApiKey(envSource);
  const configuredModel = envObjectFirstText(
    envSource,
    ["CHAT_API_MODEL", "CONVERSATION_API_MODEL", ...getChatApiProviderModelAliases(provider)],
    ""
  );
  const completionsUrl = getChatApiCompletionsUrlFromBaseUrl(baseUrl);
  const model = resolveChatApiModelForEndpoint(configuredModel, provider === "deepseek" ? DEFAULT_CHAT_API_MODEL : "", completionsUrl, provider);
  const requestTimeoutMs = envObjectFirstNumber(
    envSource,
    ["CHAT_API_TEST_TIMEOUT_MS", "CHAT_API_REQUEST_TIMEOUT_MS", "CHAT_API_TIMEOUT_MS", "CONVERSATION_API_TIMEOUT_MS", "DEEPSEEK_REQUEST_TIMEOUT_MS"],
    getChatApiRequestTimeoutMs()
  );
  const maxTokensParamName = resolveChatApiMaxTokensParamName(
    provider,
    envObjectFirstText(envSource, ["CHAT_API_MAX_TOKENS_PARAM", "CONVERSATION_API_MAX_TOKENS_PARAM"], "max_tokens")
  );
  const reasoningEffort = getChatApiReasoningEffort(envSource, provider);
  return {
    provider,
    apiKey,
    baseUrl,
    completionsUrl,
    model,
    requestTimeoutMs,
    maxTokensParamName,
    failureRetryCount: normalizeChatApiRetryCount(envSource.CHAT_API_RETRY_COUNT),
    reasoningEffort,
    openrouterProvider: envObjectFirstText(envSource, ["CHAT_API_OPENROUTER_PROVIDER"], "")
  };
}

async function testChatApiConnection(envSource = {}) {
  const startedAt = Date.now();
  const config = resolveChatApiTestConfig(envSource);
  const publicConfig = {
    provider: config.provider,
    baseUrl: config.baseUrl,
    model: config.model,
    maxTokensParam: config.maxTokensParamName
  };

  if (!config.apiKey) {
    return {
      ok: false,
      message: "連接失敗：未設定對話 API Key。",
      ...publicConfig
    };
  }

  if (!config.completionsUrl) {
    return {
      ok: false,
      message: "連接失敗：Base URL 未設定。custom 供應商必須填 CHAT_API_BASE_URL。",
      ...publicConfig
    };
  }

  if (!config.model && !isDeploymentChatCompletionsUrl(config.completionsUrl)) {
    return {
      ok: false,
      message: "連接失敗：尚未設定目前供應商的 API輸出模型，請取得模型清單後選擇或手動填寫。",
      ...publicConfig
    };
  }

  const requestBody = adaptChatApiRequestBody(buildChatApiRequestBody({
    provider: config.provider,
    openrouterProvider: config.openrouterProvider,
    reasoningEffort: config.reasoningEffort,
    model: config.model,
    maxTokens: ["deepseek", "zhipu"].includes(config.provider) && config.reasoningEffort !== "none" ? 1024
      : config.reasoningEffort !== "none" && ["gemini", "openai", "qwen", "kimi", "xai", "mistral", "byteplus",
        "minimax", "cohere", "perplexity", "meta", "tokenhub", "openrouter"].includes(config.provider) ? 4096 : 8,
    maxTokensParamName: config.maxTokensParamName,
    messages: [
      {
        role: "user",
        content: "Connection test. Reply with OK."
      }
    ]
  }), config.completionsUrl);

  let response;
  const { controller, timeout, timeoutMs: effectiveTimeoutMs } = createTimeoutController(config.requestTimeoutMs);
  try {
    response = await fetchChatApiWithRetry(config.completionsUrl, {
      method: "POST",
      headers: buildChatApiRequestHeaders(config.apiKey, config.completionsUrl),
      signal: controller.signal,
      body: JSON.stringify(requestBody)
    }, {
      retries: config.failureRetryCount,
      fetchImpl: (url, options) => config.provider === "gemini"
        ? fetchGeminiNative(url, options, (target, init) => fetchModelApi(target, init, envSource))
        : fetchModelApi(url, options, envSource)
    });
  } catch (error) {
    clearTimeout(timeout);
    return {
      ok: false,
      message: `連接失敗：${formatFetchErrorMessage(error, null, effectiveTimeoutMs)}`,
      durationMs: Date.now() - startedAt,
      ...publicConfig
    };
  }

  let text = "";
  try {
    text = await response.text();
  } catch (error) {
    clearTimeout(timeout);
    return {
      ok: false,
      message: `連接失敗：回應讀取失敗：${formatFetchErrorMessage(error, null, effectiveTimeoutMs)}`,
      durationMs: Date.now() - startedAt,
      ...publicConfig
    };
  }
  clearTimeout(timeout);

  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const errorText = safeText(payload?.error?.message || text).replace(/\s+/g, " ");
    return {
      ok: false,
      message: `連接失敗：HTTP ${response.status}${errorText ? ` ${errorText.slice(0, 220)}` : ""}`,
      status: response.status,
      durationMs: Date.now() - startedAt,
      ...publicConfig
    };
  }

  const content = extractChatApiMessageText(payload?.choices?.[0]?.message?.content).trim();
  const finishReason = safeText(payload?.choices?.[0]?.finish_reason);
  if (!content) {
    return {
      ok: false,
      message: /^(?:length|max_tokens)$/iu.test(finishReason)
        ? "連接已建立，但模型用盡測試輸出預算，未回傳可見文字；思考模型的預算也包含思考 tokens。"
        : "連接已建立，但 API 未回傳可見文字，無法確認生成成功。",
      status: response.status,
      durationMs: Date.now() - startedAt,
      responsePreview: safeText(text).slice(0, 220),
      ...publicConfig
    };
  }

  return {
    ok: true,
    message: `連接成功（${Date.now() - startedAt}ms）。`,
    status: response.status,
    durationMs: Date.now() - startedAt,
    responsePreview: content.slice(0, 80),
    finishReason,
    usage: normalizeAiUsage(payload?.usage, config.provider, config.openrouterProvider),
    ...publicConfig
  };
}

async function callChatApiCompletionRaw({
  messages,
  temperature = null,
  maxTokens,
  purpose = "chat",
  retryCount = 0,
  emptyRetryCount = 0,
  responseFormat = null,
  aiLogTargetState = null,
  conversationContextId = ""
}) {
  const targetState = aiLogTargetState || state;
  let networkRetryCount = 0;
  const appendAiLog = (entry) => appendAiLogToState({ ...entry, networkRetryCount, lengthRetryCount: retryCount, emptyRetryCount }, targetState);
  const modelApi = useSpecialistModelApi(purpose) ? resolveModelApiConfig() : null;
  const apiProvider = modelApi ? modelApi.provider : getChatApiProvider();
  const apiLabel = modelApi ? "大模型 API" : "對話 API";
  const apiKey = modelApi ? modelApi.apiKey : getChatApiKey(purpose, targetState, conversationContextId);
  if (modelApi && !apiKey) throw new Error("大模型 API 未設定 Key，請先到環境設定填寫。");
  const model = modelApi ? modelApi.model : getChatApiModel(purpose);
  let resolvedTemperature = modelApi ? modelApi.temperature : getChatApiTemperature(purpose, temperature);
  const resolvedMaxTokens = resolveChatApiMaxTokens({
    purpose,
    maxTokens,
    model,
    environmentMaxTokens: modelApi?.maxTokens
  });
  // Preserve the instruction's existing role and prepare from the original messages on every retry.
  const preparedMessages = isContextCompressionPurpose(purpose)
    ? appendAssistantContinuationMessage(
      messages.map((message, index) => index === 0 && typeof message.content === "string"
        ? { ...message, content: composeReasonerSystemPrompt([message.content], targetState.jailbreakContent, apiProvider) }
        : message),
      targetState.assistantContinuation,
      { provider: apiProvider, model }
    )
    : messages;
  const wordRules = normalizeWordReplacements(targetState.wordReplacements);
  const localizedMessages = prepareWordReplacementMessages(localizeChatApiMessages(preparedMessages, getUiLanguage()), wordRules);
  const requestMessages = sanitizeChatApiMessagesForLog(localizedMessages);
  if (!apiKey) {
    const placeholder = getMissingChatApiKeyPlaceholder(purpose);
    appendAiLog({
      purpose,
      model,
      temperature: resolvedTemperature,
      maxTokens: resolvedMaxTokens,
      requestMessages,
      responseText: placeholder,
      usage: null,
      status: "skipped",
      createdAt: nowIso()
    });
    return {
      content: placeholder,
      reasoningContent: "",
      model,
      maxTokens: resolvedMaxTokens,
      usage: null
    };
  }

  const completionsUrl = modelApi ? modelApi.completionsUrl : getChatApiCompletionsUrl();
  if (!completionsUrl) {
    const errorMessage = modelApi ? "大模型 API Base URL 未設定。" : "對話 API Base URL 未設定。使用 custom 供應商時請設定 CHAT_API_BASE_URL。";
    appendAiLog({
      purpose,
      model,
      temperature: resolvedTemperature,
      maxTokens: resolvedMaxTokens,
      requestMessages,
      responseText: "",
      error: errorMessage,
      status: "error",
      createdAt: nowIso()
    });
    throw new Error(errorMessage);
  }

  if (!model && !isDeploymentChatCompletionsUrl(completionsUrl)) {
    throw new Error(modelApi ? "尚未設定大模型 API 的模型。" : "尚未設定目前供應商的 API輸出模型，請取得模型清單後選擇或手動填寫。");
  }
  const route = modelApi ? modelApi.openrouterProvider : envFirstText(["CHAT_API_OPENROUTER_PROVIDER"], "");
  refreshRequestPricing(apiProvider, model, route);
  const requestBody = adaptChatApiRequestBody(buildChatApiRequestBody({
    provider: apiProvider,
    openrouterProvider: route,
    reasoningEffort: modelApi ? modelApi.reasoningEffort : getChatApiReasoningEffort(),
    model,
    temperature: resolvedTemperature,
    maxTokens: resolvedMaxTokens,
    maxTokensParamName: modelApi ? modelApi.maxTokensParamName : getChatApiMaxTokensParamName(apiProvider),
    messages: localizedMessages,
    responseFormat
  }), completionsUrl);
  resolvedTemperature = requestBody.temperature ?? null;
  let response;
  const { controller, generationEntry, cleanup } = createTimeoutController(modelApi?.requestTimeoutMs, {
    trackGeneration: true,
    purpose
  });
  try {
    response = await fetchChatApiWithRetry(completionsUrl, {
      method: "POST",
      headers: buildChatApiRequestHeaders(apiKey, completionsUrl),
      signal: controller.signal,
      body: JSON.stringify(requestBody)
    }, { retries: modelApi ? modelApi.failureRetryCount : normalizeChatApiRetryCount(process.env.CHAT_API_RETRY_COUNT), fetchImpl: apiProvider === "gemini" ? (url, options) => fetchGeminiNative(url, options, fetchModelApi) : fetchModelApi, onRetry: () => { networkRetryCount += 1; } });
  } catch (error) {
    cleanup();
    const message = formatFetchErrorMessage(error, generationEntry);
    if (generationEntry?.stoppedByUser || isGenerationStoppedError(error)) {
      throw createGenerationStoppedError();
    }
    appendAiLog({
      purpose,
      model,
      temperature: resolvedTemperature,
      maxTokens: resolvedMaxTokens,
      requestMessages,
      responseText: "",
      error: `${apiLabel} 請求失敗: ${message}`,
      status: "error",
      createdAt: nowIso()
    });
    throw new Error(`${apiLabel} 請求失敗: ${message}`);
  }

  if (!response.ok) {
    let text = "";
    try {
      text = await response.text();
    } catch (error) {
      cleanup();
      const message = formatFetchErrorMessage(error, generationEntry);
      if (generationEntry?.stoppedByUser || isGenerationStoppedError(error)) {
        throw createGenerationStoppedError();
      }
      appendAiLog({
        purpose,
        model,
        temperature: resolvedTemperature,
        maxTokens: resolvedMaxTokens,
        requestMessages,
        responseText: "",
        error: `${apiLabel} 錯誤回應讀取失敗: ${message}`,
        status: "error",
        createdAt: nowIso()
      });
      throw new Error(`${apiLabel} 錯誤回應讀取失敗: ${message}`);
    }
    cleanup();
    appendAiLog({
      purpose,
      model,
      temperature: resolvedTemperature,
      maxTokens: resolvedMaxTokens,
      requestMessages,
      responseText: text,
      error: `${apiLabel} 失敗: ${response.status} ${text}`,
      status: "error",
      createdAt: nowIso()
    });
    throw new Error(`${apiLabel} 失敗: ${response.status} ${text}`);
  }

  let payload;
  try {
    payload = await response.json();
  } catch (error) {
    cleanup();
    const message = error?.name === "AbortError" || isGenerationStoppedError(error)
      ? formatFetchErrorMessage(error, generationEntry)
      : safeText(error?.message) || "JSON 解析失敗";
    if (generationEntry?.stoppedByUser || isGenerationStoppedError(error)) {
      throw createGenerationStoppedError();
    }
    appendAiLog({
      purpose,
      model,
      temperature: resolvedTemperature,
      maxTokens: resolvedMaxTokens,
      requestMessages,
      responseText: "",
      error: `${apiLabel} 回應解析失敗: ${message}`,
      status: "error",
      createdAt: nowIso()
    });
    throw new Error(`${apiLabel} 回應解析失敗: ${message}`);
  }
  cleanup();
  throwIfGenerationStopped(generationEntry);
  const message = payload?.choices?.[0]?.message || {};
  const finishReason = safeText(payload?.choices?.[0]?.finish_reason);
  const content = restoreReplacedWords(extractChatApiMessageText(message.content), wordRules);
  const reasoningContent = restoreReplacedWords(extractChatApiMessageText(message.reasoning_content), wordRules);
  const trimmed = safeText(content).trim();
  const trimmedReasoning = safeText(reasoningContent).trim();
  const usage = normalizeAiUsage(payload?.usage, apiProvider, apiProvider === "custom" ? normalizeAccountingEndpoint(completionsUrl) : requestBody.provider?.only?.[0]);

  if (trimmed && /^(?:SAFETY|PROHIBITED_CONTENT|BLOCKLIST|SPII|RECITATION|IMAGE_SAFETY|content_filter)$/iu.test(finishReason)) {
    const errorMessage = `模型回覆未完成（finish_reason: ${finishReason}），供應商已停止輸出。`;
    appendAiLog({ purpose, model, temperature: resolvedTemperature, maxTokens: resolvedMaxTokens,
      requestMessages, responseText: trimmed, debugReasoningContent: trimmedReasoning, usage, finishReason,
      error: errorMessage, status: "error", createdAt: nowIso() });
    throw new Error(errorMessage);
  }

  if (shouldRetryChatApiEmptyResponse(trimmed, emptyRetryCount)) {
    appendAiLog({ purpose, model, temperature: resolvedTemperature, maxTokens: resolvedMaxTokens,
      requestMessages, responseText: trimmed, usage, finishReason, retryReason: "empty_response", status: "error", createdAt: nowIso() });
    return callChatApiCompletionRaw({
      messages,
      temperature: resolvedTemperature,
      maxTokens: resolvedMaxTokens,
      purpose,
      retryCount,
      emptyRetryCount: emptyRetryCount + 1,
      responseFormat,
      aiLogTargetState,
      conversationContextId
    });
  }

  if (
    finishReason === "length" &&
    shouldRetryChatApiLength(purpose) &&
    retryCount < CHAT_API_LENGTH_RETRY_LIMIT
  ) {
    appendAiLog({
      purpose,
      model,
      temperature: resolvedTemperature,
      maxTokens: resolvedMaxTokens,
      requestMessages,
      responseText: `${trimmed}\n\n[finish_reason:length - retrying_from_scratch]`,
      debugReasoningContent: trimmedReasoning,
      usage,
      finishReason,
      retryReason: "length",
      status: "success",
      createdAt: nowIso()
    });

    const next = await callChatApiCompletionRaw({
      messages: buildChatApiLengthRetryMessages(messages, trimmed, purpose),
      temperature: resolvedTemperature,
      maxTokens: resolvedMaxTokens,
      purpose,
      retryCount: retryCount + 1,
      aiLogTargetState,
      conversationContextId
    });

    return {
      content: safeText(next.content).trim(),
      reasoningContent: [trimmedReasoning, next.reasoningContent].filter(Boolean).join("\n\n").trim(),
      model: next.model || model,
      maxTokens: next.maxTokens || resolvedMaxTokens,
      usage: next.usage || usage
    };
  }

  if (finishReason === "length" && shouldRetryChatApiLength(purpose)) {
    const errorMessage = "對話 API 回覆因 finish_reason:length 截斷；重跑一次後仍未完成，已停止。";
    appendAiLog({
      purpose,
      model,
      temperature: resolvedTemperature,
      maxTokens: resolvedMaxTokens,
      requestMessages,
      responseText: `${trimmed}\n\n[finish_reason:length - stopped_after_retry]`,
      debugReasoningContent: trimmedReasoning,
      usage,
      finishReason,
      error: errorMessage,
      status: "error",
      createdAt: nowIso()
    });
    throw new Error(errorMessage);
  }

  if (!trimmed) {
    const errorMessage = getChatApiEmptyResponseError(finishReason);
    appendAiLog({
      purpose,
      model,
      temperature: resolvedTemperature,
      maxTokens: resolvedMaxTokens,
      requestMessages,
      responseText: JSON.stringify(payload),
      usage,
      finishReason,
      error: errorMessage,
      status: "error",
      createdAt: nowIso()
    });
    throw new Error(errorMessage);
  }
  appendAiLog({
    purpose,
    model,
    temperature: resolvedTemperature,
    maxTokens: resolvedMaxTokens,
    requestMessages,
    // reasoning_content 僅可進 debug log；預設不要顯示給前端，也不要回灌到下一輪 messages。
    responseText: trimmed,
    debugReasoningContent: trimmedReasoning,
    usage,
    finishReason,
    status: "success",
    createdAt: nowIso()
  });
  return {
    content: trimmed,
    reasoningContent: trimmedReasoning,
    model,
    maxTokens: resolvedMaxTokens,
    usage
  };
}

async function readChatApiStreamBody(response, handlers = {}) {
  const onReasoningDelta = typeof handlers.onReasoningDelta === "function" ? handlers.onReasoningDelta : null;
  const onContentDelta = typeof handlers.onContentDelta === "function" ? handlers.onContentDelta : null;
  const decoder = new TextDecoder("utf-8");
  const reader = response.body?.getReader?.();

  if (!reader) {
    throw new Error("對話 API 串流回應不可讀取");
  }

  let buffer = "";
  let finishReason = "";
  let content = "";
  let reasoningContent = "";
  let rawUsage = {};
  let usage = normalizeAiUsage(null, handlers.apiProvider, handlers.apiEndpoint);

  const processEventBlock = (block) => {
    const dataLines = block
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim());

    if (!dataLines.length) {
      return;
    }

    const payloadText = dataLines.join("\n");
    if (payloadText === "[DONE]") {
      return;
    }

    let payload;
    try {
      payload = JSON.parse(payloadText);
    } catch {
      return;
    }

    const choice = payload?.choices?.[0] || {};
    const delta = choice?.delta || {};
    const reasoningDelta = extractChatApiMessageText(delta.reasoning_content);
    const contentDelta = extractChatApiMessageText(delta.content);
    const nextFinishReason = safeText(choice?.finish_reason);
    if (payload?.usage && (hasUsageTokens(payload.usage) || Object.hasOwn(payload.usage, "cost"))) {
      const previousDetails = rawUsage.prompt_tokens_details;
      const cacheFieldAlreadyPresent = rawUsage.gemini_cache_field_present === true;
      rawUsage = { ...rawUsage, ...payload.usage };
      if (previousDetails && payload.usage.prompt_tokens_details) {
        rawUsage.prompt_tokens_details = { ...previousDetails, ...payload.usage.prompt_tokens_details };
      }
      if (cacheFieldAlreadyPresent) rawUsage.gemini_cache_field_present = true;
      usage = normalizeAiUsage(rawUsage, handlers.apiProvider, handlers.apiEndpoint);
    }

    if (reasoningDelta) {
      reasoningContent += reasoningDelta;
      onReasoningDelta?.(reasoningDelta);
    }
    if (contentDelta) {
      content += contentDelta;
      onContentDelta?.(contentDelta);
    }
    if (nextFinishReason) {
      finishReason = nextFinishReason;
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    let separatorIndex = buffer.indexOf("\n\n");
    while (separatorIndex >= 0) {
      const block = buffer.slice(0, separatorIndex);
      buffer = buffer.slice(separatorIndex + 2);
      processEventBlock(block);
      separatorIndex = buffer.indexOf("\n\n");
    }
  }

  buffer += decoder.decode();
  if (buffer.trim()) {
    processEventBlock(buffer);
  }

  return {
    content: safeText(content),
    reasoningContent: safeText(reasoningContent),
    finishReason: safeText(finishReason),
    usage
  };
}

async function callChatApiCompletionStreamRaw({
  messages,
  temperature = null,
  maxTokens,
  purpose = "chat",
  retryCount = 0,
  emptyRetryCount = 0,
  suppressLog = false,
  onReasoningDelta,
  onContentDelta
}) {
  let networkRetryCount = 0;
  const recordAttemptLog = (entry) => appendAiLog({ ...entry, networkRetryCount, lengthRetryCount: retryCount, emptyRetryCount });
  const apiKey = getChatApiKey(purpose);
  const model = getChatApiModel(purpose);
  let resolvedTemperature = getChatApiTemperature(purpose, temperature);
  const resolvedMaxTokens = resolveChatApiMaxTokens({ purpose, maxTokens, model });
  const wordRules = normalizeWordReplacements(state.wordReplacements);
  const localizedMessages = prepareWordReplacementMessages(localizeChatApiMessages(messages, getUiLanguage()), wordRules);
  const requestMessages = sanitizeChatApiMessagesForLog(localizedMessages);

  if (!apiKey) {
    const placeholder = getMissingChatApiKeyPlaceholder(purpose);
    onContentDelta?.(placeholder);
    if (!suppressLog) {
      recordAttemptLog({
        purpose,
        model,
        temperature: resolvedTemperature,
        maxTokens: resolvedMaxTokens,
        requestMessages,
        responseText: placeholder,
        usage: null,
        status: "skipped",
        createdAt: nowIso()
      });
    }
    return {
      content: placeholder,
      reasoningContent: "",
      model,
      maxTokens: resolvedMaxTokens,
      usage: null
    };
  }

  const completionsUrl = getChatApiCompletionsUrl();
  if (!completionsUrl) {
    const errorMessage = "對話 API Base URL 未設定。使用 custom 供應商時請設定 CHAT_API_BASE_URL。";
    if (!suppressLog) {
      recordAttemptLog({
        purpose,
        model,
        temperature: resolvedTemperature,
        maxTokens: resolvedMaxTokens,
        requestMessages,
        responseText: "",
        error: errorMessage,
        status: "error",
        createdAt: nowIso()
      });
    }
    throw new Error(errorMessage);
  }

  if (!model && !isDeploymentChatCompletionsUrl(completionsUrl)) {
    throw new Error("尚未設定目前供應商的 API輸出模型，請取得模型清單後選擇或手動填寫。");
  }
  const apiProvider = getChatApiProvider();
  const route = envFirstText(["CHAT_API_OPENROUTER_PROVIDER"], "");
  if (!suppressLog) refreshRequestPricing(apiProvider, model, route);
  const requestBody = adaptChatApiRequestBody(buildChatApiRequestBody({
    provider: apiProvider,
    openrouterProvider: route,
    reasoningEffort: getChatApiReasoningEffort(),
    model,
    temperature: resolvedTemperature,
    maxTokens: resolvedMaxTokens,
    maxTokensParamName: getChatApiMaxTokensParamName(apiProvider),
    messages: localizedMessages,
    stream: true
  }), completionsUrl);
  resolvedTemperature = requestBody.temperature ?? null;

  let response;
  const { controller, generationEntry, cleanup } = createTimeoutController(undefined, {
    trackGeneration: true,
    purpose
  });
  try {
    response = await fetchChatApiWithRetry(completionsUrl, {
      method: "POST",
      headers: buildChatApiRequestHeaders(apiKey, completionsUrl),
      signal: controller.signal,
      body: JSON.stringify(requestBody)
    }, { retries: normalizeChatApiRetryCount(process.env.CHAT_API_RETRY_COUNT), fetchImpl: apiProvider === "gemini" ? (url, options) => fetchGeminiNative(url, options, fetchModelApi) : fetchModelApi, onRetry: () => { networkRetryCount += 1; } });
  } catch (error) {
    cleanup();
    const message = formatFetchErrorMessage(error, generationEntry);
    if (generationEntry?.stoppedByUser || isGenerationStoppedError(error)) {
      throw createGenerationStoppedError();
    }
    if (!suppressLog) {
      recordAttemptLog({
        purpose,
        model,
        temperature: resolvedTemperature,
        maxTokens: resolvedMaxTokens,
        requestMessages,
        responseText: "",
        usage: null,
        error: `對話 API 請求失敗: ${message}`,
        status: "error",
        createdAt: nowIso()
      });
    }
    throw new Error(`對話 API 請求失敗: ${message}`);
  }

  if (!response.ok) {
    let text = "";
    try {
      text = await response.text();
    } catch (error) {
      cleanup();
      const message = formatFetchErrorMessage(error, generationEntry);
      if (generationEntry?.stoppedByUser || isGenerationStoppedError(error)) {
        throw createGenerationStoppedError();
      }
      if (!suppressLog) {
        recordAttemptLog({
          purpose,
          model,
          temperature: resolvedTemperature,
          maxTokens: resolvedMaxTokens,
          requestMessages,
          responseText: "",
          usage: null,
          error: `對話 API 錯誤回應讀取失敗: ${message}`,
          status: "error",
          createdAt: nowIso()
        });
      }
      throw new Error(`對話 API 錯誤回應讀取失敗: ${message}`);
    }
    cleanup();
    if (!suppressLog) {
      recordAttemptLog({
        purpose,
        model,
        temperature: resolvedTemperature,
        maxTokens: resolvedMaxTokens,
        requestMessages,
        responseText: text,
        usage: null,
        error: `對話 API 失敗: ${response.status} ${text}`,
        status: "error",
        createdAt: nowIso()
      });
    }
    throw new Error(`對話 API 失敗: ${response.status} ${text}`);
  }

  let streamed;
  try {
    const contentRestorer = createWordRestorer(wordRules, onContentDelta);
    const reasoningRestorer = createWordRestorer(wordRules, onReasoningDelta);
    streamed = await readChatApiStreamBody(response, {
      apiProvider,
      apiEndpoint: apiProvider === "custom" ? normalizeAccountingEndpoint(completionsUrl) : requestBody.provider?.only?.[0],
      onReasoningDelta: (delta) => reasoningRestorer.push(delta),
      onContentDelta: (delta) => contentRestorer.push(delta)
    });
    contentRestorer.flush();
    reasoningRestorer.flush();
    streamed.content = restoreReplacedWords(streamed.content, wordRules);
    streamed.reasoningContent = restoreReplacedWords(streamed.reasoningContent, wordRules);
  } catch (error) {
    cleanup();
    const message = formatFetchErrorMessage(error, generationEntry);
    if (generationEntry?.stoppedByUser || isGenerationStoppedError(error)) {
      throw createGenerationStoppedError();
    }
    if (!suppressLog) {
      recordAttemptLog({
        purpose,
        model,
        temperature: resolvedTemperature,
        maxTokens: resolvedMaxTokens,
        requestMessages,
        responseText: "",
        usage: null,
        error: `對話 API 串流讀取失敗: ${message}`,
        status: "error",
        createdAt: nowIso()
      });
    }
    throw new Error(`對話 API 串流讀取失敗: ${message}`);
  }
  cleanup();
  throwIfGenerationStopped(generationEntry);

  if (streamed.content && /^(?:SAFETY|PROHIBITED_CONTENT|BLOCKLIST|SPII|RECITATION|IMAGE_SAFETY|content_filter)$/iu.test(streamed.finishReason)) {
    const errorMessage = `模型回覆未完成（finish_reason: ${streamed.finishReason}），供應商已停止輸出。`;
    if (!suppressLog) {
      recordAttemptLog({ purpose, model, temperature: resolvedTemperature, maxTokens: resolvedMaxTokens,
        requestMessages, responseText: streamed.content, debugReasoningContent: streamed.reasoningContent,
        usage: streamed.usage, finishReason: streamed.finishReason, error: errorMessage, status: "error", createdAt: nowIso() });
    }
    throw new Error(errorMessage);
  }

  if (shouldRetryChatApiEmptyResponse(streamed.content, emptyRetryCount)) {
    if (!suppressLog) {
      recordAttemptLog({ purpose, model, temperature: resolvedTemperature, maxTokens: resolvedMaxTokens,
        requestMessages, responseText: streamed.content, usage: streamed.usage, finishReason: streamed.finishReason,
        retryReason: "empty_response", status: "error", createdAt: nowIso() });
    }
    return callChatApiCompletionStreamRaw({
      messages,
      temperature: resolvedTemperature,
      maxTokens: resolvedMaxTokens,
      purpose,
      retryCount,
      emptyRetryCount: emptyRetryCount + 1,
      suppressLog,
      onReasoningDelta,
      onContentDelta
    });
  }

  if (
    streamed.finishReason === "length" &&
    shouldRetryChatApiLength(purpose) &&
    retryCount < CHAT_API_LENGTH_RETRY_LIMIT
  ) {
    if (!suppressLog) {
      recordAttemptLog({ purpose, model, temperature: resolvedTemperature, maxTokens: resolvedMaxTokens,
        requestMessages, responseText: streamed.content, debugReasoningContent: streamed.reasoningContent,
        usage: streamed.usage, finishReason: streamed.finishReason, retryReason: "length", status: "success", createdAt: nowIso() });
    }
    const next = await callChatApiCompletionStreamRaw({
      messages: buildChatApiLengthRetryMessages(messages, streamed.content, purpose),
      temperature: resolvedTemperature,
      maxTokens: resolvedMaxTokens,
      purpose,
      retryCount: retryCount + 1,
      suppressLog,
      onReasoningDelta,
      onContentDelta
    });

    const mergedContent = safeText(next.content).trim();
    const mergedReasoning = [streamed.reasoningContent, next.reasoningContent].filter(Boolean).join("\n\n").trim();

    return {
      content: mergedContent,
      reasoningContent: mergedReasoning,
      model: next.model || model,
      maxTokens: next.maxTokens || resolvedMaxTokens,
      usage: next.usage || streamed.usage || null
    };
  }

  if (streamed.finishReason === "length" && shouldRetryChatApiLength(purpose)) {
    const errorMessage = "對話 API 回覆因 finish_reason:length 截斷；重跑一次後仍未完成，已停止。";
    if (!suppressLog) {
      recordAttemptLog({
        purpose,
        model,
        temperature: resolvedTemperature,
        maxTokens: resolvedMaxTokens,
        requestMessages,
        responseText: `${streamed.content}\n\n[finish_reason:length - stopped_after_retry]`,
        debugReasoningContent: streamed.reasoningContent,
        usage: streamed.usage || null,
        finishReason: streamed.finishReason,
        error: errorMessage,
        status: "error",
        createdAt: nowIso()
      });
    }
    throw new Error(errorMessage);
  }

  if (!streamed.content) {
    const errorMessage = getChatApiEmptyResponseError(streamed.finishReason);
    if (!suppressLog) {
      recordAttemptLog({
        purpose,
        model,
        temperature: resolvedTemperature,
        maxTokens: resolvedMaxTokens,
        requestMessages,
        responseText: "",
        usage: streamed.usage || null,
        finishReason: streamed.finishReason,
        error: errorMessage,
        status: "error",
        createdAt: nowIso()
      });
    }
    throw new Error(errorMessage);
  }

  if (!suppressLog) {
    recordAttemptLog({
      purpose,
      model,
      temperature: resolvedTemperature,
      maxTokens: resolvedMaxTokens,
      requestMessages,
      responseText: streamed.content,
      debugReasoningContent: streamed.reasoningContent,
      usage: streamed.usage || null,
      finishReason: streamed.finishReason,
      status: "success",
      createdAt: nowIso()
    });
  }

  return {
    content: streamed.content,
    reasoningContent: streamed.reasoningContent,
    model,
    maxTokens: resolvedMaxTokens,
    usage: streamed.usage || null
  };
}

async function callChatApiCompletion(options) {
  const result = await callChatApiCompletionRaw(options);
  return result.content;
}

async function callChatApiReasonerHistory(state, runtimeUserName = "", options = {}) {
  return callChatApiCompletion({
    messages: buildReasonerHistoryMessages(state, runtimeUserName, options),
    purpose: "reasoner_history_chat"
  });
}

async function callChatApiCharacterCardCreationAssistant(state) {
  return callChatApiCompletion({
    messages: buildCharacterCardCreationAssistantMessages(state),
    purpose: "character_card_creation_assistant_chat"
  });
}

async function runAdvancedConversationTurnParallel(state, runtimeUserName = "", options = {}) {
  const processingResult = await ensureContextCompressionSummary(state, runtimeUserName, {
    ...options,
    phase: "before_reasoner",
    returnDetails: true
  });
  if (processingResult.skipReasoner) {
    return formatModelProcessingCompletionMessage(processingResult.processedActions);
  }
  return callChatApiReasonerHistory(state, runtimeUserName, options)
    .catch((error) => {
      if (isGenerationStoppedError(error)) {
        throw error;
      }
      return `模型呼叫失敗，已改用錯誤訊息回覆：${error.message}`;
    });
}

async function runReasonerHistoryConversationTurn(state, runtimeUserName = "", options = {}) {
  if (hasActiveAssistantTarget(state)) {
    try {
      return await callChatApiCharacterCardCreationAssistant(state);
    } catch (error) {
      if (isGenerationStoppedError(error)) {
        throw error;
      }
      return `模型呼叫失敗，已改用錯誤訊息回覆：${error.message}`;
    }
  }

  return runAdvancedConversationTurnParallel(state, runtimeUserName, options);
}

async function ensureMinimumAssistantLengthStreaming(
  state,
  assistantText,
  runtimeUserName = "",
  handlers = {}
) {
  let output = safeText(assistantText);
  let reasoningOutput = "";
  let warning = "";
  const minimum = getMinimumReplyChars();
  const maxExpandAttempts = 2;
  const onReasoningDelta = typeof handlers.onReasoningDelta === "function" ? handlers.onReasoningDelta : null;
  const onContentDelta = typeof handlers.onContentDelta === "function" ? handlers.onContentDelta : null;

  for (let attempt = 0; attempt < maxExpandAttempts; attempt += 1) {
    if (!shouldExpandAssistantReply(output, minimum)) {
      break;
    }

    try {
      const continuation = await callChatApiCompletionStreamRaw({
        messages: buildContinuationMessagesForMinimumLength(state, output, runtimeUserName),
        purpose: "chat_expand",
        onReasoningDelta: (chunk) => {
          reasoningOutput += chunk;
          onReasoningDelta?.(chunk);
        },
        onContentDelta
      });
      output = safeText([output, continuation.content].join("\n")).trim();
    } catch (error) {
      if (isGenerationStoppedError(error)) {
        throw error;
      }
      console.warn(`串流補寫失敗，保留原回覆：${error.message}`);
      warning = `補寫失敗，已保留原回覆：${safeText(error?.message) || "未知錯誤"}`;
      break;
    }
  }

  return {
    content: output,
    reasoningContent: reasoningOutput,
    warning
  };
}

function isConversationTurnReady(currentState) {
  return Boolean(currentState?.aiSessionStarted && hasActiveConversationTarget(currentState));
}

function handleConversationGenerationError(error, { state: currentState, userMessage } = {}) {
  if (isGenerationStoppedError(error)) {
    throw error;
  }
  const detail = safeText(error?.message) || "未知錯誤";
  const content = getMessageChatImages(userMessage).length > 0
    ? `圖片處理失敗。請確認目前主要模型支援圖片輸入；若不支援，請在環境設定更換支援圖片的模型後再試。原始錯誤：${detail}`
    : `模型呼叫失敗，已改用錯誤訊息回覆：${detail}`;
  return {
    content,
    reasoningContent: "",
    excludeFromModel: true,
    assistantExtra: { excludeFromModel: true, systemError: true },
    modelProcessingResult: getLastModelProcessingResult(currentState)
  };
}

async function generateOneShotConversationAssistant({ state: currentState, runtimeUserName, input, turnExtra = {} }) {
  const compressionBefore = normalizeContextCompressionState(currentState.contextCompression);
  const content = await runReasonerHistoryConversationTurn(currentState, runtimeUserName, {
    turnExtra
  });
  const systemError = isSystemAssistantErrorContent(content);
  const modelProcessingResult = getLastModelProcessingResult(currentState);
  const imageOnlyProcessing = Array.isArray(modelProcessingResult.processedActions) &&
    modelProcessingResult.processedActions.length > 0 &&
    modelProcessingResult.processedActions.every((item) => isImageKeywordFollowupAction(item.keywordFollowupAction));
  const compressionNotice = !imageOnlyProcessing &&
    !hasActiveAssistantTarget(currentState) &&
    didContextCompressionAdvance(compressionBefore, currentState.contextCompression);
  return {
    content,
    reasoningContent: "",
    compressionNotice,
    excludeFromModel: systemError,
    assistantExtra: systemError ? { excludeFromModel: true, systemError: true } : {},
    suppressAssistantMessage: Boolean(modelProcessingResult.suppressAssistantMessage),
    modelProcessingResult
  };
}

async function generateStreamingConversationAssistant({ state: currentState, runtimeUserName, turnExtra = {}, handlers = {} }) {
  const onPhaseStatus = typeof handlers.onPhaseStatus === "function" ? handlers.onPhaseStatus : null;
  const onReasoningDelta = typeof handlers.onReasoningDelta === "function" ? handlers.onReasoningDelta : null;
  const onContentDelta = typeof handlers.onContentDelta === "function" ? handlers.onContentDelta : null;

  if (hasActiveAssistantTarget(currentState)) {
    onPhaseStatus?.("chat");
    const streamed = await callChatApiCompletionStreamRaw({
      messages: buildCharacterCardCreationAssistantMessages(currentState),
      purpose: "character_card_creation_assistant_chat",
      onReasoningDelta,
      onContentDelta
    });
    const systemError = isSystemAssistantErrorContent(streamed.content);
    return {
      ...streamed,
      excludeFromModel: systemError,
      assistantExtra: systemError ? { excludeFromModel: true, systemError: true } : {},
      compressionNotice: false,
      modelProcessingResult: getLastModelProcessingResult(currentState)
    };
  }

  const compressionBefore = normalizeContextCompressionState(currentState.contextCompression);
  const processingResult = await ensureContextCompressionSummary(currentState, runtimeUserName, {
    onStatus: onPhaseStatus,
    phase: "before_reasoner",
    returnDetails: true,
    turnExtra
  });
  const imageOnlyProcessing = Array.isArray(processingResult.processedActions) &&
    processingResult.processedActions.length > 0 &&
    processingResult.processedActions.every((item) => isImageKeywordFollowupAction(item.keywordFollowupAction));
  const compressionNotice = !imageOnlyProcessing &&
    didContextCompressionAdvance(compressionBefore, processingResult.contextCompression);
  if (processingResult.skipReasoner) {
    if (processingResult.suppressAssistantMessage) {
      return {
        content: "",
        reasoningContent: "",
        compressionNotice: false,
        suppressAssistantMessage: true,
        modelProcessingResult: processingResult
      };
    }
    const completionText = formatModelProcessingCompletionMessage(processingResult.processedActions);
    onContentDelta?.(completionText);
    return {
      content: completionText,
      reasoningContent: "",
      compressionNotice,
      modelProcessingResult: processingResult
    };
  }

  onPhaseStatus?.("chat");
  const streamed = await callChatApiCompletionStreamRaw({
    messages: buildReasonerHistoryMessages(currentState, runtimeUserName),
    purpose: "reasoner_history_chat",
    onReasoningDelta,
    onContentDelta
  });
  const systemError = isSystemAssistantErrorContent(streamed.content);
  return {
    ...streamed,
    excludeFromModel: systemError,
    assistantExtra: systemError ? { excludeFromModel: true, systemError: true } : {},
    compressionNotice,
    modelProcessingResult: getLastModelProcessingResult(currentState)
  };
}

function createConversationTurnDeps(options = {}) {
  const streaming = Boolean(options.streaming);
  const handlers = options.handlers || {};
  return {
    isSessionReady: isConversationTurnReady,
    parseInput: parseRoleplayInput,
    getPendingAssistantFeedbackForNextUser,
    prependAssistantFeedbackPrompt,
    ensureTurnExtra: ensureDiscordPlayerAssignmentForTurn,
    captureCheckpoint: captureNarrativeCheckpoint,
    createMessageRecord,
    appendConversationMessage,
    markPendingAssistantFeedbackApplied,
    advanceTimeTrackingFromUserInput,
    resolvePendingTimeTrackingBeforeUserTurn,
    updateTimeTrackingFromMessage,
    resolveRuntimeUserName: (currentState, turnExtra = {}) =>
      resolveUserDisplayName(currentState.userProfile, turnExtra.discordUserName || ""),
    attachTriggeredLorebooksToUserMessage,
    formatNextTurnLorebookNotice,
    formatTimeTrackingTransitionNotice: formatAppliedTimeTransitionNotice,
    handleGenerationError: handleConversationGenerationError,
    rollbackFailedTurn: rollbackFailedConversationTurn,
    clearInvalidConversationMessages,
    generateAssistant: (context) => streaming
      ? generateStreamingConversationAssistant({ ...context, handlers })
      : generateOneShotConversationAssistant(context),
    getLastModelProcessingResult,
    shouldEnsureMinimumAssistantLength: ({ state: currentState, assistantText, modelProcessingResult, generation }) => (
      !hasActiveAssistantTarget(currentState) &&
      !generation?.excludeFromModel &&
      !modelProcessingResult.skipReasoner &&
      shouldExpandAssistantReply(assistantText)
    ),
    ensureMinimumAssistantLength: ({ state: currentState, assistantText, runtimeUserName }) => streaming
      ? ensureMinimumAssistantLengthStreaming(currentState, assistantText, runtimeUserName, handlers)
      : ensureMinimumAssistantLength(currentState, assistantText, runtimeUserName),
    finalizeAssistantOutputContent,
    updateTimeTrackingAfterAssistantTurn,
    updateCompressionAfterAssistantMessage,
    saveState
  };
}

async function runConversationTurnStreaming({
  content,
  source,
  extra = {},
  images = [],
  onPhaseStatus,
  onReasoningDelta,
  onContentDelta
}) {
  return withStateLock(async () => {
    const result = await runConversationTurnWorkflow(
      createConversationTurnDeps({
        streaming: true,
        handlers: {
          onPhaseStatus,
          onReasoningDelta,
          onContentDelta
        }
      }),
      {
        state,
        content,
        source,
        extra,
        userExtra: images.length > 0 ? { images } : {},
        keepTimeDirective: hasKeepTimeDirective(content),
        keepWorldDirective: hasKeepWorldDirective(content),
        emptyInputMessage: "輸入不可空白。",
        notReadyMessage: "尚未開始。請先在網頁選擇角色卡或啟用助手。"
      }
    );
    return {
      assistantMessage: result.assistantMessage,
      modelProcessingResult: result.modelProcessingResult
    };
  });
}

function getWebConversationStateView(currentState) {
  if (
    currentState !== state ||
    !activeConversationExecutionContextId ||
    !displacedWebConversationContext?.snapshot
  ) {
    return currentState;
  }
  const selectedContextId = normalizeConversationContextId(currentState.selectedConversationContextId) ||
    LOCAL_CONVERSATION_CONTEXT_ID;
  if (displacedWebConversationContext.contextId !== selectedContextId) {
    return currentState;
  }
  const viewState = { ...currentState };
  applyConversationContextSnapshot(
    viewState,
    displacedWebConversationContext.snapshot,
    selectedContextId
  );
  return viewState;
}

function statePayload(currentState, options = {}) {
  const payloadState = getWebConversationStateView(currentState);
  const aiLogs = Array.isArray(payloadState.aiLogs) ? payloadState.aiLogs.map((entry) => normalizeAiLog(entry)) : [];
  const compactedAiLogs = options.aiLogDetails === false
    ? {
        logs: aiLogs.map(({ id, purpose, model, usage, status, createdAt }) => ({
          id, purpose, model, usage, status, createdAt, detailsOmitted: true
        })),
        contentStore: {}
      }
    : compactAiLogsForStorage(aiLogs);
  const {
    savedSessions: _savedSessions,
    activeSavedSessionId: _activeSavedSessionId,
    ...publicState
  } = payloadState;
  return {
    ...publicState,
    conversation: normalizeConversationForClient(payloadState.conversation, {
      language: payloadState.uiLanguage
    }),
    aiLogs: compactedAiLogs.logs,
    aiLogContentStore: compactedAiLogs.contentStore,
    modularPromptConfigs: getModularPromptConfigsPayload(),
    contextCompressionPrompt: getContextCompressionPrompt(),
    characterCardCreationAssistantPrompt: getCharacterCardCreationAssistantPrompt(),
    webDisplay: getWebChatDisplayConfig(payloadState),
    savedSessionsMeta: listSavedSessionSummaries(payloadState),
    uiActions: createUiActions(payloadState),
    chatApi: {
      provider: getChatApiProvider(),
      baseUrl: getChatApiBaseUrl(),
      model: getChatApiModel("reasoner_history_chat"),
      maxTokensParam: getChatApiMaxTokensParamName(),
      imageAttachmentMaxBytes: getChatImageAttachmentMaxBytes(),
      imageAttachmentMaxCount: getChatImageAttachmentMaxCount()
    },
    discord: {
      enabled: Boolean(DISCORD_BOT_TOKEN),
      connected: discordConnected,
      clientId: getDiscordClientId(),
      authorizeUrl: getDiscordAuthorizeUrl()
    },
    qqBot: {
      enabled: Boolean(QQ_BOT_APP_ID && QQ_BOT_APP_SECRET),
      connected: qqBotConnected
    },
    conversationContexts: {
      selectedContextId: payloadState.selectedConversationContextId,
      items: listConversationContexts(payloadState)
    }
  };
}

const savedSessionStorageFileMigrationCount = migrateSavedSessionStorageFiles();
state = loadState();
const savedSessionIndexRecoveryCount = reconcileSavedSessionIndexFromStorage(state);
const conversationContextIndexRecoveryCount = reconcileConversationContextIndexFromStorage(state);
const sharedAiLogStorageWasCurrent = state.sharedAiLogStorageVersion >= SHARED_AI_LOG_STORAGE_VERSION;
const sharedAiLogMigrationCount = migrateConversationContextAiLogsToShared(state);
const sharedAiLogStorageMigrated = !sharedAiLogStorageWasCurrent &&
  state.sharedAiLogStorageVersion >= SHARED_AI_LOG_STORAGE_VERSION;
const sharedAiLogFileMissing = !fs.existsSync(AI_LOGS_FILE);
const trailingFailedConversationTurnsSanitized = markTrailingFailedConversationTurnsInvalid(state);
cleanupCurrentConversationImagesAcrossContexts(state);
const imageGenerationCompressionStateSanitized = sanitizeImageGenerationCompressionState(state);
if (
  savedSessionStorageMigrated ||
  savedSessionStorageFileMigrationCount > 0 ||
  savedSessionIndexRecoveryCount > 0 ||
  conversationContextStorageMigrated ||
  conversationContextIndexRecoveryCount > 0 ||
  sharedAiLogMigrationCount > 0 ||
  sharedAiLogStorageMigrated ||
  sharedAiLogFileMissing ||
  imageGenerationCompressionStateSanitized ||
  trailingFailedConversationTurnsSanitized > 0
) {
  saveState(state);
} else {
  persistCardState(state);
}
let discordConnected = false;
let activeDiscordClient = null;
let discordLoginRetryTimer = null;
let qqBotConnected = false;
let activeQqBotClient = null;
const activeDiscordArchiveReplays = new Map();
const DISCORD_ARCHIVE_REPLAY_TTL_MS = 30 * 60 * 1000;
let restartScheduled = false;
let stateWriteQueue = Promise.resolve();
const novelAiVibeEncodeCache = new Map();
const NOVELAI_VIBE_CACHE_MAX_ENTRIES = 64;
const NOVELAI_VIBE_CACHE_MAX_BYTES = 8 * 1024 * 1024;
let novelAiVibeEncodeCacheBytes = 0;

function getUiLanguage() {
  return normalizeUiLanguage(state?.uiLanguage || UI_LANGUAGE_TRADITIONAL);
}

function discordSystemText(value = "") {
  return localizeSystemText(value, getUiLanguage());
}

function clearDiscordLoginRetryTimer() {
  if (!discordLoginRetryTimer) {
    return;
  }
  clearTimeout(discordLoginRetryTimer);
  discordLoginRetryTimer = null;
}

function scheduleServerRestart() {
  if (restartScheduled) {
    return false;
  }
  restartScheduled = true;

  setTimeout(() => {
    let restarted = false;
    const restart = () => {
      if (restarted) {
        return;
      }
      restarted = true;
      const child = spawn(process.execPath, process.argv.slice(1), {
        cwd: process.cwd(),
        env: process.env,
        stdio: "inherit",
        detached: true
      });
      child.unref();
      process.exit(0);
    };

    try {
      clearDiscordLoginRetryTimer();
      activeDiscordClient?.destroy?.();
    } catch (error) {
      console.warn(`Discord bot 關閉失敗：${safeText(error?.message) || "未知錯誤"}`);
    }

    try {
      activeQqBotClient?.stop?.();
    } catch (error) {
      console.warn(`QQ Bot 關閉失敗：${safeText(error?.message) || "未知錯誤"}`);
    }

    try {
      server.close(restart);
      setTimeout(restart, 3000).unref();
    } catch {
      restart();
    }
  }, 600).unref();

  return true;
}

function withStateLock(task, options = {}) {
  const runTask = async () => {
    const requestedContextId = normalizeConversationContextId(options.contextId);
    if (
      options.requireExistingContext &&
      requestedContextId &&
      !hasStoredConversationContext(state, requestedContextId)
    ) {
      return null;
    }
    const selectedContextId = normalizeConversationContextId(state.selectedConversationContextId) ||
      LOCAL_CONVERSATION_CONTEXT_ID;
    const shouldSwitchContext = Boolean(requestedContextId && requestedContextId !== selectedContextId);
    let selectedContextSnapshot = null;
    if (requestedContextId) {
      rememberConversationContextMetadata(state, requestedContextId, options.contextMetadata || {});
    }
    if (shouldSwitchContext) {
      selectedContextSnapshot = captureConversationContextSnapshot(state);
      displacedWebConversationContext = {
        contextId: selectedContextId,
        snapshot: selectedContextSnapshot
      };
      writeConversationContextSnapshot(state, selectedContextId, state.conversationContextIndex?.[selectedContextId]);
      const storedContext = readConversationContextSnapshot(requestedContextId);
      applyConversationContextSnapshot(
        state,
        storedContext?.snapshot || createEmptyConversationContextSnapshot(state, requestedContextId),
        requestedContextId
      );
      activeConversationExecutionContextId = requestedContextId;
    }
    const snapshotBeforeTask = captureRuntimeSnapshot(state);
    try {
      return await task();
    } catch (error) {
      if (isGenerationStoppedError(error)) {
        applyRuntimeSnapshot(state, snapshotBeforeTask);
        saveState(state);
      }
      throw error;
    } finally {
      if (shouldSwitchContext) {
        writeConversationContextSnapshot(
          state,
          requestedContextId,
          state.conversationContextIndex?.[requestedContextId]
        );
        applyConversationContextSnapshot(state, selectedContextSnapshot, selectedContextId);
        activeConversationExecutionContextId = "";
        displacedWebConversationContext = null;
        saveState(state);
      } else if (requestedContextId && options.contextMetadata) {
        saveState(state);
      }
    }
  };
  const chain = stateWriteQueue.then(runTask, runTask);
  stateWriteQueue = chain.catch(() => {});
  return chain;
}

function getDiscordConversationContextOptions(source = {}) {
  const channelId = safeText(source.channelId || source.channel?.id);
  const contextId = getDiscordConversationContextId(channelId);
  const guild = source.guild || source.channel?.guild || null;
  const channel = source.channel || null;
  const user = source.user || source.author || null;
  const isDirectMessage = !safeText(source.guildId || guild?.id);
  return {
    contextId,
    contextMetadata: {
      channelId,
      guildId: safeText(source.guildId || guild?.id),
      guildName: safeText(guild?.name),
      channelName: isDirectMessage
        ? ""
        : safeText(channel?.name) || `頻道 ${channelId}`,
      userName: isDirectMessage
        ? safeText(user?.globalName || user?.displayName || user?.username)
        : ""
    }
  };
}

function getQqConversationContextOptions(source = {}) {
  const userOpenId = safeText(source.userOpenId || source.author?.user_openid);
  return {
    contextId: getQqConversationContextId(userOpenId),
    contextMetadata: {
      qqUserOpenId: userOpenId,
      userName: safeText(source.userName) || (userOpenId ? `QQ ${userOpenId.slice(0, 8)}` : "QQ 使用者")
    }
  };
}

function appendConversationMessage(entry) {
  state.turnState = normalizeTurnState(state.turnState, state);
  if (entry?.role === "user") {
    const explicitTurnNumber = getMessageTurnNumber(entry);
    const nextTurnNumber = explicitTurnNumber || state.turnState.totalUserTurns + 1;
    entry.turnNumber = nextTurnNumber;
    state.turnState = {
      totalUserTurns: Math.max(state.turnState.totalUserTurns, nextTurnNumber),
      updatedAt: nowIso()
    };
  } else {
    const conversationTurnCount = inferTurnCountFromConversation(state.conversation);
    if (conversationTurnCount > state.turnState.totalUserTurns) {
      state.turnState = {
        totalUserTurns: conversationTurnCount,
        updatedAt: nowIso()
      };
    }
  }
  state.conversation.push(entry);
}

function rollbackFailedConversationTurn(currentState, {
  userMessage = null,
  stateBeforeTurnSnapshot = null,
  pendingAssistantFeedback = null
} = {}) {
  const userMessageId = safeText(userMessage?.id);
  if (userMessage) {
    userMessage.excludeFromModel = true;
    userMessage.invalidConversation = true;
    userMessage.systemErrorInput = true;
    delete userMessage.turnNumber;
    if (userMessage.extra && typeof userMessage.extra === "object") {
      userMessage.extra.excludeFromModel = true;
      userMessage.extra.invalidConversation = true;
      userMessage.extra.systemErrorInput = true;
      delete userMessage.extra.turnNumber;
    }
  }
  const feedbackMessage = pendingAssistantFeedback?.assistantMessage;
  if (feedbackMessage && safeText(feedbackMessage.feedbackAppliedToUserMessageId) === userMessageId) {
    feedbackMessage.feedbackPendingForNextUser = true;
    feedbackMessage.feedbackAppliedToUserMessageId = "";
    feedbackMessage.feedbackAppliedAt = "";
    feedbackMessage.updatedAt = nowIso();
  }
  if (stateBeforeTurnSnapshot) {
    applyNarrativeCheckpoint(currentState, stateBeforeTurnSnapshot);
  }
  syncTurnStateFromConversation(currentState);
  setLastModelProcessingResult(currentState, {});
}

function markTrailingFailedConversationTurnsInvalid(currentState) {
  const conversation = Array.isArray(currentState?.conversation) ? currentState.conversation : [];
  let earliestCheckpoint = null;
  let markedCount = 0;
  for (let index = conversation.length - 1; index >= 1; index -= 2) {
    const assistantMessage = conversation[index];
    const userMessage = conversation[index - 1];
    if (
      assistantMessage?.role !== "assistant" ||
      userMessage?.role !== "user" ||
      !isSystemAssistantErrorContent(assistantMessage.content)
    ) {
      break;
    }
    if (userMessage.invalidConversation && assistantMessage.invalidConversation) {
      continue;
    }
    earliestCheckpoint = getMessageStateBeforeTurnSnapshot(userMessage) || earliestCheckpoint;
    userMessage.excludeFromModel = true;
    userMessage.invalidConversation = true;
    userMessage.systemErrorInput = true;
    delete userMessage.turnNumber;
    assistantMessage.excludeFromModel = true;
    assistantMessage.invalidConversation = true;
    assistantMessage.systemError = true;
    markedCount += 1;
  }
  if (markedCount > 0) {
    if (earliestCheckpoint) {
      applyNarrativeCheckpoint(currentState, earliestCheckpoint);
    }
    syncTurnStateFromConversation(currentState);
  }
  return markedCount;
}

function clearInvalidConversationMessages(currentState) {
  const conversation = Array.isArray(currentState?.conversation) ? currentState.conversation : [];
  const filtered = conversation.filter((message) => !message?.invalidConversation && !message?.extra?.invalidConversation);
  if (filtered.length === conversation.length) {
    return 0;
  }
  const removedCount = conversation.length - filtered.length;
  currentState.conversation = filtered;
  syncTurnStateFromConversation(currentState);
  return removedCount;
}

function resetAiNarrativeProgress(currentState) {
  currentState.roleCardRuntimeState = {};
}

function resetGeneratedBackendContextPreservingManual(currentState) {
  currentState.contextCompression = {
    ...normalizeContextCompressionState(currentState.contextCompression),
    summary: "",
    compressedThroughTurnNumber: 0,
    profiles: {},
    updatedAt: nowIso()
  };
  resetAiNarrativeProgress(currentState);
}

function createMessageRecord({ role, content, source, extra = {} }) {
  return {
    id: newId("msg"),
    role,
    content,
    edited: false,
    source,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    ...extra
  };
}

function normalizeAssistantFeedbackType(value = "") {
  const normalized = safeText(value).toLowerCase().replace(/\s+/g, "");
  if (normalized === ASSISTANT_FEEDBACK_LIKE || normalized === "liked" || normalized === "up" || normalized === "thumbsup" || normalized === "👍") {
    return ASSISTANT_FEEDBACK_LIKE;
  }
  if (normalized === ASSISTANT_FEEDBACK_DISLIKE || normalized === "down" || normalized === "thumbsdown" || normalized === "👎") {
    return ASSISTANT_FEEDBACK_DISLIKE;
  }
  return "";
}

function isClearAssistantFeedbackValue(value = "") {
  const normalized = safeText(value).toLowerCase().replace(/\s+/g, "");
  return ["clear", "none", "off", "cancel", "remove", "取消", "清除"].includes(normalized);
}

function getAssistantFeedbackPromptPrefix(feedbackType = "") {
  return ASSISTANT_FEEDBACK_PROMPT_PREFIXES[normalizeAssistantFeedbackType(feedbackType)] || "";
}

function stripAssistantFeedbackPromptPrefixes(content = "") {
  const prefixes = Object.values(ASSISTANT_FEEDBACK_PROMPT_PREFIXES)
    .map((prefix) => prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  if (!prefixes) {
    return safeText(content);
  }
  const pattern = new RegExp(`^(?:\\s*(?:${prefixes})\\s*)+`, "u");
  return safeText(content).replace(pattern, "").trimStart();
}

function prependAssistantFeedbackPrompt(content = "", feedbackType = "") {
  const prefix = getAssistantFeedbackPromptPrefix(feedbackType);
  const base = stripAssistantFeedbackPromptPrefixes(content);
  return [prefix, base].filter(Boolean).join("\n");
}

function findNextUserMessageForAssistantFeedback(currentState, assistantMessage) {
  const conversation = Array.isArray(currentState?.conversation) ? currentState.conversation : [];
  const assistantIndex = conversation.findIndex((item) => item?.id === assistantMessage?.id);
  if (assistantIndex < 0) {
    return null;
  }
  for (let index = assistantIndex + 1; index < conversation.length; index += 1) {
    if (conversation[index]?.role === "user" && !isModelInvisibleMessage(conversation[index])) {
      return conversation[index];
    }
  }
  return null;
}

function applyFeedbackPrefixToUserMessage(userMessage, feedbackType = "") {
  if (!userMessage || userMessage.role !== "user") {
    return null;
  }
  const normalizedFeedback = normalizeAssistantFeedbackType(feedbackType);
  const promptPrefix = getAssistantFeedbackPromptPrefix(normalizedFeedback);
  if (!promptPrefix) {
    return null;
  }

  const fallbackBase = getUserBaseModelContent(userMessage) || safeText(userMessage.content);
  userMessage.baseModelContent = prependAssistantFeedbackPrompt(
    safeText(userMessage.baseModelContent) || fallbackBase,
    normalizedFeedback
  );
  userMessage.modelContent = prependAssistantFeedbackPrompt(
    safeText(userMessage.modelContent || userMessage.extra?.modelContent) || userMessage.baseModelContent,
    normalizedFeedback
  );
  userMessage.assistantOutputFeedback = normalizedFeedback;
  userMessage.assistantOutputFeedbackPrompt = promptPrefix;
  userMessage.feedbackUpdatedAt = nowIso();

  if (userMessage.extra && typeof userMessage.extra === "object") {
    userMessage.extra.baseModelContent = userMessage.baseModelContent;
    userMessage.extra.modelContent = userMessage.modelContent;
    userMessage.extra.assistantOutputFeedback = normalizedFeedback;
    userMessage.extra.assistantOutputFeedbackPrompt = promptPrefix;
    userMessage.extra.feedbackUpdatedAt = userMessage.feedbackUpdatedAt;
  }

  return userMessage;
}

function clearFeedbackPrefixFromUserMessage(userMessage) {
  if (!userMessage || userMessage.role !== "user") {
    return null;
  }
  const fallbackBase = getUserBaseModelContent(userMessage) || safeText(userMessage.content);
  userMessage.baseModelContent = stripAssistantFeedbackPromptPrefixes(
    safeText(userMessage.baseModelContent) || fallbackBase
  );
  userMessage.modelContent = stripAssistantFeedbackPromptPrefixes(
    safeText(userMessage.modelContent || userMessage.extra?.modelContent) || userMessage.baseModelContent
  );
  userMessage.assistantOutputFeedback = "";
  userMessage.assistantOutputFeedbackPrompt = "";
  userMessage.feedbackUpdatedAt = nowIso();

  if (userMessage.extra && typeof userMessage.extra === "object") {
    userMessage.extra.baseModelContent = userMessage.baseModelContent;
    userMessage.extra.modelContent = userMessage.modelContent;
    userMessage.extra.assistantOutputFeedback = "";
    userMessage.extra.assistantOutputFeedbackPrompt = "";
    userMessage.extra.feedbackUpdatedAt = userMessage.feedbackUpdatedAt;
  }

  return userMessage;
}

function getPendingAssistantFeedbackForNextUser(currentState) {
  const conversation = Array.isArray(currentState?.conversation) ? currentState.conversation : [];
  for (let index = conversation.length - 1; index >= 0; index -= 1) {
    const message = conversation[index];
    if (!message || isModelInvisibleMessage(message)) {
      continue;
    }
    if (message.role === "user") {
      break;
    }
    if (message.role !== "assistant") {
      continue;
    }
    const feedback = normalizeAssistantFeedbackType(message.feedback);
    if (feedback && message.feedbackPendingForNextUser !== false && !safeText(message.feedbackAppliedToUserMessageId)) {
      return {
        assistantMessage: message,
        feedback,
        promptPrefix: getAssistantFeedbackPromptPrefix(feedback)
      };
    }
  }
  return null;
}

function markPendingAssistantFeedbackApplied(pendingFeedback = null, userMessage = null) {
  const assistantMessage = pendingFeedback?.assistantMessage;
  if (!assistantMessage || !userMessage) {
    return;
  }
  assistantMessage.feedbackPendingForNextUser = false;
  assistantMessage.feedbackAppliedToUserMessageId = userMessage.id;
  assistantMessage.feedbackAppliedAt = nowIso();
  assistantMessage.updatedAt = assistantMessage.feedbackAppliedAt;
}

function applyAssistantFeedbackToConversation(currentState, { assistantMessageId = "", feedback = "", source = "", userId = "", userName = "" } = {}) {
  const rawFeedback = safeText(feedback);
  const normalizedFeedback = normalizeAssistantFeedbackType(feedback);
  const conversation = Array.isArray(currentState?.conversation) ? currentState.conversation : [];
  const assistantMessage = conversation.find((item) => item?.id === assistantMessageId);
  if (!assistantMessage) {
    return { ok: false, status: 404, error: "訊息不存在" };
  }
  if (assistantMessage.role !== "assistant" || isModelInvisibleMessage(assistantMessage)) {
    return { ok: false, status: 400, error: "僅允許標記 AI 正文輸出" };
  }

  const shouldClear = isClearAssistantFeedbackValue(rawFeedback) ||
    (normalizedFeedback && normalizeAssistantFeedbackType(assistantMessage.feedback) === normalizedFeedback);
  if (shouldClear) {
    const appliedUserMessageId = safeText(assistantMessage.feedbackAppliedToUserMessageId);
    const appliedUserMessage = appliedUserMessageId
      ? conversation.find((item) => item?.id === appliedUserMessageId && item.role === "user")
      : null;
    if (appliedUserMessage) {
      clearFeedbackPrefixFromUserMessage(appliedUserMessage);
    }
    assistantMessage.feedback = "";
    assistantMessage.feedbackPrompt = "";
    assistantMessage.feedbackSource = safeText(source);
    assistantMessage.feedbackUserId = safeText(userId);
    assistantMessage.feedbackUserName = safeText(userName);
    assistantMessage.feedbackPendingForNextUser = false;
    assistantMessage.feedbackAppliedToUserMessageId = "";
    assistantMessage.feedbackAppliedAt = "";
    assistantMessage.feedbackUpdatedAt = nowIso();
    assistantMessage.updatedAt = assistantMessage.feedbackUpdatedAt;
    saveState(currentState);
    return {
      ok: true,
      assistantMessage,
      userMessage: appliedUserMessage,
      feedback: "",
      promptPrefix: "",
      pendingForNextUser: false,
      cleared: true
    };
  }

  if (!normalizedFeedback) {
    return { ok: false, status: 400, error: "未知的回饋類型。" };
  }

  const promptPrefix = getAssistantFeedbackPromptPrefix(normalizedFeedback);
  const nextUserMessage = findNextUserMessageForAssistantFeedback(currentState, assistantMessage);
  if (nextUserMessage) {
    applyFeedbackPrefixToUserMessage(nextUserMessage, normalizedFeedback);
  }
  assistantMessage.feedback = normalizedFeedback;
  assistantMessage.feedbackPrompt = promptPrefix;
  assistantMessage.feedbackSource = safeText(source);
  assistantMessage.feedbackUserId = safeText(userId);
  assistantMessage.feedbackUserName = safeText(userName);
  assistantMessage.feedbackPendingForNextUser = !nextUserMessage;
  assistantMessage.feedbackAppliedToUserMessageId = nextUserMessage?.id || "";
  assistantMessage.feedbackUpdatedAt = nowIso();
  assistantMessage.updatedAt = assistantMessage.feedbackUpdatedAt;

  saveState(currentState);
  return {
    ok: true,
    assistantMessage,
    userMessage: nextUserMessage,
    feedback: normalizedFeedback,
    promptPrefix,
    pendingForNextUser: !nextUserMessage
  };
}

function findAssistantMessageByDiscordReplyId(currentState, discordReplyMessageId = "") {
  const normalizedId = safeText(discordReplyMessageId);
  if (!normalizedId) {
    return null;
  }
  return (Array.isArray(currentState?.conversation) ? currentState.conversation : [])
    .find((item) => item?.role === "assistant" && !isModelInvisibleMessage(item) && getDiscordReplyMessageIds(item).includes(normalizedId)) || null;
}

function normalizeAiLog(entry, { estimateHistorical = true } = {}) {
  const source = entry && typeof entry === "object" ? entry : {};
  const model = safeText(source.model) || "";
  const usage = normalizeAiUsage(source.usage);
  if (estimateHistorical && !usage.cost && safeText(source.createdAt)) {
    usage.cost = calculateAiUsageCost(usage, model, source.createdAt, true);
    if (usage.cost) usage.cost.note = `依紀錄日期及已核實的價格有效期間補估；${usage.cost.note}`;
  }
  if (source.status === "skipped") usage.billingStatus = "not_requested";
  return {
    id: safeText(source.id) || newId("ailog"),
    purpose: safeText(source.purpose) || "chat",
    model,
    temperature: typeof source.temperature === "number" ? source.temperature : null,
    maxTokens: typeof source.maxTokens === "number" ? source.maxTokens : null,
    finishReason: safeText(source.finishReason) || null,
    retryReason: safeText(source.retryReason) || null,
    networkRetryCount: nonNegativeUsageNumber(source.networkRetryCount),
    lengthRetryCount: nonNegativeUsageNumber(source.lengthRetryCount),
    emptyRetryCount: nonNegativeUsageNumber(source.emptyRetryCount),
    requestMessages: Array.isArray(source.requestMessages)
      ? source.requestMessages
          .map((item) =>
            item && typeof item === "object"
              ? {
                  role: safeText(item.role) || "user",
                  content: typeof item.content === "string" ? item.content : JSON.stringify(item.content ?? "")
                }
              : null
          )
          .filter(Boolean)
      : [],
    responseText: typeof source.responseText === "string" ? source.responseText : "",
    debugReasoningContent: typeof source.debugReasoningContent === "string" ? source.debugReasoningContent : "",
    usage,
    error: safeText(source.error),
    status: safeText(source.status) || "success",
    createdAt: safeText(source.createdAt) || nowIso()
  };
}

function appendAiLogToState(entry, targetState = state) {
  if (!targetState || !Array.isArray(targetState.aiLogs)) {
    return;
  }
  const normalizedEntry = normalizeAiLog(entry, { estimateHistorical: false });
  normalizedEntry.usage.cost = calculateAiUsageCost(normalizedEntry.usage, normalizedEntry.model, normalizedEntry.createdAt);
  if (!normalizedEntry.usage.cost) {
    const usage = normalizedEntry.usage;
    const pricing = getAiUsagePricingForModel(normalizedEntry.model, usage.promptTokens, usage.accountingProvider, usage.accountingEndpoint, normalizedEntry.createdAt, false, usage.completionTokens);
    usage.costUnavailableReason = normalizedEntry.status === "skipped" ? "未發送 API 請求，沒有可計算的費用。"
      : usage.promptTokens === null || usage.completionTokens === null ? "上游未回傳完整 token 用量，無法可靠計價；不代表免費。"
        : !usage.accountingProvider ? "舊紀錄未保存供應商，不能依模型名稱套用別家價格。"
          : pricing && usage.promptCacheHitTokens > 0 && !Number.isFinite(pricing.inputCacheHitPerMillion)
            ? "官方或端點價格未提供快取讀取單價，無法可靠計價。"
            : pricing ? "上游輸入與快取 token 用量不一致，無法可靠計價。"
              : "供應商、模型或端點沒有可用牌價，費用未知。";
  } else {
    normalizedEntry.usage.costUnavailableReason = "";
  }
  targetState.aiLogs.push(normalizedEntry);
  if (targetState.aiLogs.length > 200) {
    targetState.aiLogs = targetState.aiLogs.slice(-200);
  }
  if (targetState === state) {
    saveState(state);
  }
}

function appendAiLog(entry) {
  appendAiLogToState(entry, state);
}

function splitForDiscord(text, maxLength = 1800) {
  const output = [];
  let input = safeText(text);
  const limit = Math.max(1, Math.floor(Number(maxLength) || 1800));

  while (input.length > limit) {
    const prefix = input.slice(0, limit);
    const preferredBoundary = prefix.match(/^([\s\S]*[\n。！？!?；;，,、：:）)】\]」』…\s])/u)?.[1].length || 0;
    let splitAt = preferredBoundary >= Math.floor(limit * 0.6) ? preferredBoundary : limit;
    if (/^[\uDC00-\uDFFF]$/u.test(input[splitAt] || "") && /[\uD800-\uDBFF]$/u.test(input.slice(0, splitAt))) {
      splitAt -= 1;
    }
    output.push(input.slice(0, splitAt));
    input = input.slice(splitAt);
  }
  if (input) {
    output.push(input);
  }
  return output.length > 0 ? output : [""];
}

async function replayConversationFromUserIndexLocked({
  targetIndex,
  content,
  source = "discord",
  extra = {},
  userExtra = {},
  assistantExtra = {}
}) {
  if (!state.aiSessionStarted || !hasActiveConversationTarget(state)) {
    throw new Error("尚未開始。請先在網頁選擇角色卡或啟用助手。");
  }
  if (!Number.isInteger(targetIndex) || targetIndex < 0 || state.conversation[targetIndex]?.role !== "user") {
    throw new Error("找不到指定的使用者輸入。");
  }

  const storedUserContent = safeText(content);
  if (!storedUserContent) {
    throw new Error("改寫內容不可空白。");
  }

  const replacedUserMessage = state.conversation[targetIndex];
  const replayImages = Object.prototype.hasOwnProperty.call(userExtra, "images")
    ? userExtra.images
    : getMessageChatImages(replacedUserMessage);
  const removedDiscordReplyMessageIds = state.conversation
    .slice(targetIndex + 1)
    .flatMap((item) => item?.role === "assistant" ? getDiscordReplyMessageIds(item) : []);

  restoreNarrativeStateForReplay(state, targetIndex);
  state.conversation = state.conversation.slice(0, targetIndex);
  syncTurnStateFromConversation(state);
  const result = await runConversationTurnWorkflow(
    createConversationTurnDeps(),
    {
      state,
      content: storedUserContent,
      source,
      extra,
      applyPendingAssistantFeedback: false,
      keepTimeDirective: hasKeepTimeDirective(storedUserContent),
      keepWorldDirective: hasKeepWorldDirective(storedUserContent),
      userExtra: {
        ...userExtra,
        ...(replayImages.length > 0 ? { images: replayImages } : {}),
        rewrittenUserMessageId: safeText(replacedUserMessage?.id)
      },
      assistantExtra: {
        ...assistantExtra,
        rewrittenUserMessageId: safeText(replacedUserMessage?.id),
        replayGenerated: true
      },
      emptyInputMessage: "改寫內容不可空白。",
      notReadyMessage: "尚未開始。請先在網頁選擇角色卡或啟用助手。"
    }
  );

  return {
    assistantMessage: result.assistantMessage,
    userMessage: result.userMessage,
    modelProcessingResult: result.modelProcessingResult,
    failed: result.failed,
    replacedUserMessage,
    removedDiscordReplyMessageIds
  };
}

async function rewriteRecentUserInput({
  num,
  comment,
  source = "discord",
  extra = {},
  contextOptions = {}
}) {
  return withStateLock(async () => {
    const normalizedNumber = normalizeRecentUserInputNumber(num);
    if (!normalizedNumber) {
      throw new Error("num 必須是 1 以上的整數。");
    }

    const targetIndex = findRecentUserMessageIndex(state.conversation, normalizedNumber);
    if (targetIndex < 0) {
      const available = state.conversation.filter((item) => item?.role === "user").length;
      throw new Error(`找不到倒數第 ${normalizedNumber} 次使用者輸入，目前共有 ${available} 次。`);
    }

    return replayConversationFromUserIndexLocked({
      targetIndex,
      content: comment,
      source,
      extra,
      userExtra: {
        reloadRecentUserNumber: normalizedNumber
      },
      assistantExtra: {
        reloadRecentUserNumber: normalizedNumber
      }
    });
  }, contextOptions);
}

async function replayConversationFromMessageNumber({
  messageNumber,
  messageId = "",
  content,
  source = "discord",
  extra = {}
}) {
  return withStateLock(async () => {
    let normalizedMessageNumber = Math.floor(Number(messageNumber));
    if (safeText(messageId)) {
      const targetIndex = state.conversation.findIndex((item) => item?.id === safeText(messageId));
      if (targetIndex < 0) {
        throw new Error("訊息不存在");
      }
      if (state.conversation[targetIndex]?.role !== "user") {
        throw new Error("僅允許用這個方式編輯使用者訊息");
      }
      normalizedMessageNumber = targetIndex + 1;
    } else if (!Number.isFinite(normalizedMessageNumber) || normalizedMessageNumber < 1) {
      throw new Error("請提供有效的訊息編號，從 1 開始。");
    }
    return replayConversationFromUserIndexLocked({
      targetIndex: normalizedMessageNumber - 1,
      content,
      source,
      extra,
      userExtra: {
        replayFromMessageNumber: normalizedMessageNumber
      },
      assistantExtra: {
        replayFromMessageNumber: normalizedMessageNumber
      }
    });
  });
}

async function replayConversationFromDiscordMessageId({
  discordMessageId,
  content,
  images = null,
  source = "discord",
  extra = {},
  contextOptions = {}
}) {
  cancelDiscordArchiveReplays(extra.discordUserId, extra.discordChannelId);
  return withStateLock(async () => {
    if (!state.aiSessionStarted || !hasActiveConversationTarget(state)) {
      throw new Error("尚未開始。請先在網頁選擇角色卡或啟用助手。");
    }

    const normalizedMessageId = safeText(discordMessageId);
    const storedUserContent = safeText(content);
    if (!normalizedMessageId) {
      throw new Error("缺少 Discord 訊息 ID，無法從編輯訊息重算。");
    }
    if (!storedUserContent) {
      throw new Error("重算內容不可空白。");
    }

    const targetIndex = state.conversation.findIndex(
      (item) => item?.role === "user" && safeText(item?.discordMessageId) === normalizedMessageId
    );
    if (targetIndex < 0) {
      throw new Error("找不到對應的原始 Discord 使用者訊息，無法從該訊息重新開始。");
    }
    const replayImages = Array.isArray(images)
      ? images
      : getMessageChatImages(state.conversation[targetIndex]);
    const removedDiscordReplyMessageIds = state.conversation
      .slice(targetIndex + 1)
      .flatMap((item) => item?.role === "assistant" ? getDiscordReplyMessageIds(item) : []);

    restoreNarrativeStateForReplay(state, targetIndex);
    state.conversation = state.conversation.slice(0, targetIndex);
    syncTurnStateFromConversation(state);
    const result = await runConversationTurnWorkflow(
      createConversationTurnDeps(),
      {
        state,
        content: storedUserContent,
        source,
        extra,
        applyPendingAssistantFeedback: false,
        keepTimeDirective: hasKeepTimeDirective(storedUserContent),
        keepWorldDirective: hasKeepWorldDirective(storedUserContent),
        userExtra: {
          discordMessageId: normalizedMessageId,
          replayFromDiscordEdit: true,
          ...(replayImages.length > 0 ? { images: replayImages } : {})
        },
        assistantExtra: {
          discordMessageId: normalizedMessageId,
          replayFromDiscordEdit: true
        },
        emptyInputMessage: "重算內容不可空白。",
        notReadyMessage: "尚未開始。請先在網頁選擇角色卡或啟用助手。"
      }
    );

    return {
      assistantMessage: result.assistantMessage,
      modelProcessingResult: result.modelProcessingResult,
      failed: result.failed,
      removedDiscordReplyMessageIds
    };
  }, contextOptions);
}

async function runConversationTurn({ content, source, extra = {}, images = [], contextOptions = {} }) {
  return withStateLock(async () => {
    const result = await runConversationTurnWorkflow(
      createConversationTurnDeps(),
      {
        state,
        content,
        source,
        extra,
        userExtra: images.length > 0 ? { images } : {},
        keepTimeDirective: hasKeepTimeDirective(content),
        keepWorldDirective: hasKeepWorldDirective(content),
        emptyInputMessage: "輸入不可空白。",
        notReadyMessage: "尚未開始。請先在網頁選擇角色卡或啟用助手。"
      }
    );
    return {
      assistantMessage: result.assistantMessage,
      modelProcessingResult: result.modelProcessingResult,
      failed: result.failed
    };
  }, contextOptions);
}

function getCurrentConversationTargetLabel(currentState) {
  if (hasActiveAssistantTarget(currentState)) {
    return getActiveAssistantName(currentState);
  }
  const card = getActiveRoleCard(currentState);
  return card ? card.name : "未選擇";
}

const server = http.createServer(async (req, res) => {
  try {
    const host = req.headers.host || `localhost:${PORT}`;
    const url = new URL(req.url || "/", `http://${host}`);
    const pathname = url.pathname;
    const method = (req.method || "GET").toUpperCase();

    if (pathname === "/api/discord/events" && method === "POST") {
      const discordPublicKey = getDiscordPublicKey();
      if (!discordPublicKey) {
        sendJson(res, 503, { error: "Discord Bot 尚未連線，且未設定 DISCORD_PUBLIC_KEY。" });
        return;
      }

      const rawBody = await readRawBody(req, 1024 * 1024);
      const signatureValid = verifyDiscordWebhookSignature({
        publicKey: discordPublicKey,
        signature: req.headers["x-signature-ed25519"],
        timestamp: req.headers["x-signature-timestamp"],
        rawBody
      });
      if (!signatureValid) {
        sendJson(res, 401, { error: "Discord Webhook 簽章無效。" });
        return;
      }

      let payload;
      try {
        payload = JSON.parse(rawBody.toString("utf8"));
      } catch {
        sendJson(res, 400, { error: "JSON 格式錯誤" });
        return;
      }

      res.writeHead(204, { "Content-Type": "application/json; charset=utf-8" });
      res.end();
      const authorization = getDiscordUserInstallAuthorization(payload);
      if (authorization && isAllowedDiscordUser(authorization.userId, DISCORD_ALLOWED_USER_ID)) {
        void sendDiscordUserInstallWelcome(authorization).catch((error) => {
          console.warn(`Discord 使用者安裝歡迎私訊失敗（${authorization.userId}）：${error.message || error}`);
        });
      }
      return;
    }

    if (pathname === "/api/state" && method === "GET") {
      sendCachedJson(req, res, statePayload(state, { aiLogDetails: url.searchParams.get("aiLogs") !== "summary" }));
      return;
    }

    const aiLogMatch = pathname.match(/^\/api\/ai-logs\/([^/]+)$/u);
    if (aiLogMatch && method === "GET") {
      const id = decodeURIComponent(aiLogMatch[1]);
      const entry = state.aiLogs.find((log) => log.id === id);
      if (!entry) {
        sendJson(res, 404, { error: "這筆 AI 呼叫紀錄已不在目前的紀錄清單中，請重新整理。" });
        return;
      }
      sendCachedJson(req, res, { log: normalizeAiLog(entry) });
      return;
    }

    if (pathname === "/api/conversation-contexts" && method === "GET") {
      sendJson(res, 200, {
        selectedContextId: state.selectedConversationContextId,
        contexts: listConversationContexts(state)
      });
      return;
    }

    if (pathname === "/api/conversation-contexts" && method === "POST") {
      const body = await readBody(req);
      const result = await withStateLock(() => {
        const created = createLocalConversationContext(state, body?.name);
        return created.ok ? { ...created, state: statePayload(state, { aiLogDetails: false }) } : created;
      });
      sendJson(res, result.ok ? 201 : 400, result);
      return;
    }

    if (pathname === "/api/conversation-context" && method === "PUT") {
      const body = await readBody(req);
      const result = await withStateLock(() => switchSelectedConversationContext(state, body?.contextId));
      if (!result.ok) {
        sendJson(res, 404, { error: result.error });
        return;
      }
      sendJson(res, 200, {
        state: statePayload(state),
        selectedContextId: state.selectedConversationContextId,
        contexts: listConversationContexts(state)
      });
      return;
    }

    if (pathname === "/api/conversation-context" && method === "DELETE") {
      const body = await readBody(req);
      const contextId = normalizeConversationContextId(body?.contextId);
      if (contextId) {
        requestStopActiveGeneration(contextId);
      }
      const result = await withStateLock(() => deleteConversationContext(state, contextId));
      if (!result.ok) {
        sendJson(res, result.status || 400, { error: result.error });
        return;
      }
      sendJson(res, 200, {
        deletedContextId: result.contextId,
        state: statePayload(state),
        selectedContextId: state.selectedConversationContextId,
        contexts: listConversationContexts(state)
      });
      return;
    }

    if (pathname === "/api/ui-language" && method === "GET") {
      sendJson(res, 200, { language: getUiLanguage() });
      return;
    }

    if (pathname === "/api/ui-language" && method === "PUT") {
      const body = await readBody(req);
      const requestedLanguage = safeText(body?.language);
      if (![UI_LANGUAGE_TRADITIONAL, UI_LANGUAGE_SIMPLIFIED].includes(requestedLanguage)) {
        sendJson(res, 400, { error: "language 只接受 zh-Hant 或 zh-Hans。" });
        return;
      }
      const language = normalizeUiLanguage(requestedLanguage);
      await withStateLock(async () => {
        state.uiLanguage = language;
        saveState(state);
      });
      sendJson(res, 200, { language });
      if (activeDiscordClient?.isReady?.()) {
        void registerSlashCommands(activeDiscordClient);
      }
      return;
    }

    if (pathname === "/api/env" && method === "GET") {
      sendJson(res, 200, {
        content: readEnvFileContentForEditor(),
        restartHint: "對話 API key、Base URL、API輸出模型等多數設定會立即同步；Discord／QQ Bot 憑證、Port、Slash 指令註冊等啟動期設定需要重啟 npm start。"
      });
      return;
    }

    if (pathname === "/api/env" && method === "PUT") {
      const body = await readBody(req);
      const previousNovelAiConfigured = Boolean(getNovelAiToken());
      const content = saveEnvFileContent(body?.content);
      const novelAiConfigured = Boolean(getNovelAiToken());
      const promptImageActions = shouldSyncPromptImageActionAvailability(
        previousNovelAiConfigured,
        novelAiConfigured
      )
        ? syncPromptImageActionsWithNovelAiToken(novelAiConfigured)
        : {
            synced: false,
            enabled: novelAiConfigured,
            matchedCount: 0,
            changedCount: 0
          };
      sendJson(res, 200, {
        content,
        chatApiKeyAssignmentsReset: false,
        promptImageActions,
        state: statePayload(state),
        restartHint: "已保存 .env。對話 API key、Base URL、API輸出模型等多數設定會立即同步；Discord／QQ Bot 憑證、Port、Slash 指令註冊等啟動期設定需要重啟 npm start。"
      });
      return;
    }

    if (pathname === "/api/chat-api/test" && method === "POST") {
      const body = await readBody(req);
      const envSource = body?.env && typeof body.env === "object"
        ? body.env
        : parseEnvContent(body?.content || "");
      const result = await testChatApiConnection(envSource);
      sendJson(res, 200, result);
      return;
    }

    if (/^\/api\/chat(?:-model)?-api\/(models|providers|model-endpoints)$/u.test(pathname) && method === "POST") {
      const body = await readBody(req);
      const envSource = body?.env && typeof body.env === "object"
        ? body.env
        : parseEnvContent(body?.content || "");
      const config = pathname.startsWith("/api/chat-model-api/")
        ? resolveModelApiConfig(envSource)
        : resolveChatApiTestConfig(envSource);
      const fetchApi = (url, options) => fetchModelApi(url, options, envSource);
      try {
        if (pathname.endsWith("/providers")) {
          sendJson(res, 200, { ok: true, providers: await listOpenRouterProviders(config, fetchApi) });
        } else if (pathname.endsWith("/model-endpoints")) {
          const catalog = await listOpenRouterModelEndpoints(config, fetchApi);
          cacheOpenRouterEndpointPricing(config, catalog);
          sendJson(res, 200, { ok: true, ...catalog });
        } else {
          sendJson(res, 200, { ok: true, models: await listChatApiModels(config, fetchApi) });
        }
      } catch (error) {
        sendJson(res, 200, { ok: false, message: error.message });
      }
      return;
    }

    if (pathname === "/api/chat-model-api/test" && method === "POST") {
      const body = await readBody(req);
      const envSource = body?.env && typeof body.env === "object" ? body.env : parseEnvContent(body?.content || "");
      const config = resolveModelApiConfig(envSource);
      if (!config.apiKey || !config.completionsUrl || (!config.model && !isDeploymentChatCompletionsUrl(config.completionsUrl))) {
        sendJson(res, 200, { ok: false, message: "連接失敗：請設定大模型 API 的 Key、Base URL 和模型。" });
        return;
      }
      const testEnv = Object.fromEntries(["PROVIDER", "BASE_URL", "MODEL", "KEY", "OPENROUTER_PROVIDER", "REASONING_EFFORT", "REQUEST_TIMEOUT_MS", "RETRY_COUNT", "MAX_TOKENS", "MAX_TOKENS_PARAM", "TEMPERATURE"].map(
        (suffix) => [`CHAT_API_${suffix}`, envSource[`CHAT_MODEL_API_${suffix}`] || ""]
      ));
      for (const key of ["API_PROXY_ENABLED", "API_PROXY_URL", "API_PROXY_USERNAME", "API_PROXY_PASSWORD", "CHAT_API_TEST_TIMEOUT_MS"]) {
        testEnv[key] = envSource[key] || "";
      }
      sendJson(res, 200, await testChatApiConnection(testEnv));
      return;
    }

    if (pathname === "/api/restart" && method === "POST") {
      const started = scheduleServerRestart();
      if (started) recordOperation("server.restart");
      sendJson(res, 202, {
        ok: true,
        message: started ? "正在重啟伺服器，請稍候刷新頁面。" : "重啟已在進行中，請稍候刷新頁面。"
      });
      return;
    }

    if (pathname === "/api/novelai/status" && method === "GET") {
      sendJson(res, 200, await getNovelAiStatus());
      return;
    }

    if (pathname === "/api/novelai/defaults" && method === "GET") {
      sendJson(res, 200, {
        defaults: readNovelAiDefaultsPayload()
      });
      return;
    }

    if (pathname === "/api/novelai/defaults" && (method === "POST" || method === "PUT")) {
      const body = await readBody(req);
      sendJson(res, 200, {
        defaults: saveNovelAiDefaultsPayload(body)
      });
      return;
    }

    if (pathname === "/api/novelai/generate" && method === "POST") {
      const body = await readBody(req);
      sendJson(res, 200, await generateNovelAiImages(body));
      return;
    }

    if (pathname === "/api/novelai/album" && method === "GET") {
      sendJson(res, 200, {
        items: readNovelAiAlbumIndex().map((item) => toNovelAiAlbumSummary(item))
      });
      return;
    }

    if (pathname === "/api/novelai/album" && method === "POST") {
      const body = await readBody(req);
      sendJson(res, 201, {
        item: saveNovelAiAlbumItem(body)
      });
      return;
    }

    const novelAiAlbumImageMatch = pathname.match(/^\/api\/novelai\/album\/([^/]+)\/image$/);
    if (novelAiAlbumImageMatch && method === "GET") {
      const id = decodeURIComponent(novelAiAlbumImageMatch[1]);
      if (!isSafeNovelAiAlbumId(id)) {
        sendJson(res, 400, { error: "相簿 ID 不正確。" });
        return;
      }
      const item = readNovelAiAlbumIndex().find((entry) => entry.id === id);
      if (!item) {
        sendJson(res, 404, { error: "相簿圖片不存在。" });
        return;
      }
      const filePath = getNovelAiAlbumItemFilePath(item);
      if (!fs.existsSync(filePath)) {
        sendJson(res, 404, { error: "相簿圖片檔案不存在。" });
        return;
      }
      res.writeHead(200, {
        "Content-Type": item.mimeType || "image/png",
        "Cache-Control": "no-store"
      });
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    const novelAiAlbumDeleteMatch = pathname.match(/^\/api\/novelai\/album\/([^/]+)$/);
    if (novelAiAlbumDeleteMatch && method === "DELETE") {
      const deleted = deleteNovelAiAlbumItem(decodeURIComponent(novelAiAlbumDeleteMatch[1]));
      if (!deleted) {
        sendJson(res, 404, { error: "相簿圖片不存在。" });
        return;
      }
      sendJson(res, 200, {
        items: readNovelAiAlbumIndex().map((item) => toNovelAiAlbumSummary(item))
      });
      return;
    }

    if (pathname === "/api/conversation-settings" && method === "PUT") {
      const body = await readBody(req);
      state.conversationSettings = normalizeConversationSettings({
        ...state.conversationSettings,
        ...(body || {})
      });
      saveState(state);
      sendJson(res, 200, statePayload(state));
      return;
    }

    if (pathname === "/api/context-compression" && method === "GET") {
      const payload = await withStateLock(() => ({
        contextCompression: normalizeContextCompressionState(state.contextCompression),
        compressionProfiles: getEnabledCompressionProfiles(state),
        state: statePayload(state)
      }));
      sendJson(res, 200, payload);
      return;
    }

    if (pathname === "/api/context-compression" && method === "PUT") {
      const body = await readBody(req);
      const payload = await withStateLock(() => {
        const current = normalizeContextCompressionState(state.contextCompression);
        const profileId = normalizeCompressionProfileId(body?.profileId || STANDARD_COMPRESSION_PROFILE_ID);
        const profileState = getCompressionProfileState(current, profileId);
        const updatedProfileState = {
          ...profileState,
          summary: safeText(body?.summary),
          updatedAt: nowIso()
        };
        state.contextCompression = current;
        setCompressionProfileState(state, profileId, updatedProfileState);
        saveState(state);
        return {
          contextCompression: normalizeContextCompressionState(state.contextCompression),
          compressionProfiles: getEnabledCompressionProfiles(state),
          state: statePayload(state)
        };
      });
      sendJson(res, 200, payload);
      return;
    }

    if (pathname === "/api/time-tracking" && method === "GET") {
      const payload = await withStateLock(() => ({
        timeTracking: normalizeTimeTrackingState(state.timeTracking),
        state: statePayload(state)
      }));
      sendJson(res, 200, payload);
      return;
    }

    if (pathname === "/api/time-tracking" && method === "PUT") {
      const body = await readBody(req);
      const payload = await withStateLock(() => {
        const current = normalizeTimeTrackingState(state.timeTracking);
        const rawYear = body?.currentYear ?? current.currentYear;
        const rawMonth = body?.currentMonth ?? current.currentMonth;
        const rawDate = body?.currentDate ?? current.currentDate;
        const year = normalizeTimeTrackingYear(rawYear, current.currentYear);
        const month = Math.floor(Number(rawMonth));
        const date = Math.floor(Number(rawDate));
        const dateFields = isValidMonthDate(month, date, year)
          ? { currentYear: year, currentMonth: month, currentDate: date }
          : { currentYear: current.currentYear, currentMonth: current.currentMonth, currentDate: current.currentDate };
        state.timeTracking = normalizeTimeTrackingState({
          ...current,
          ...body,
          ...dateFields,
          pendingTransition: null,
          config: normalizeTimeTrackingConfig(body?.config || current.config)
        });
        saveState(state);
        return {
          timeTracking: normalizeTimeTrackingState(state.timeTracking),
          state: statePayload(state)
        };
      });
      sendJson(res, 200, payload);
      return;
    }

    if (pathname === "/api/global-lorebook" && method === "GET") {
      sendJson(res, 200, {
        globalLorebook: normalizeGlobalLorebook(state.globalLorebook)
      });
      return;
    }

    if (pathname === "/api/word-replacements" && method === "GET") {
      sendJson(res, 200, { wordReplacements: normalizeWordReplacements(state.wordReplacements) });
      return;
    }

    if (pathname === "/api/jailbreak-content" && method === "GET") {
      sendJson(res, 200, {
        jailbreakContent: normalizeJailbreakContent(state.jailbreakContent),
        activeProvider: getChatApiProvider()
      });
      return;
    }

    if (pathname === "/api/jailbreak-content" && method === "PUT") {
      const body = await readBody(req);
      let jailbreakContent;
      try {
        jailbreakContent = validateJailbreakContent(body);
      } catch (error) {
        sendJson(res, 400, { error: error.message });
        return;
      }
      await withStateLock(async () => {
        state.jailbreakContent = jailbreakContent;
        saveState(state);
      });
      sendJson(res, 200, { jailbreakContent, activeProvider: getChatApiProvider() });
      return;
    }

    if (pathname === "/api/assistant-continuation" && method === "GET") {
      sendJson(res, 200, {
        assistantContinuation: normalizeAssistantContinuation(state.assistantContinuation)
      });
      return;
    }

    if (pathname === "/api/assistant-continuation" && method === "PUT") {
      const body = await readBody(req);
      let assistantContinuation;
      try {
        assistantContinuation = validateAssistantContinuation(body);
      } catch (error) {
        sendJson(res, 400, { error: error.message });
        return;
      }
      await withStateLock(async () => {
        state.assistantContinuation = assistantContinuation;
        saveState(state);
      });
      sendJson(res, 200, { assistantContinuation });
      return;
    }

    if (pathname === "/api/word-replacements" && method === "PUT") {
      const body = await readBody(req);
      let wordReplacements;
      try {
        wordReplacements = validateWordReplacements(body);
      } catch (error) {
        sendJson(res, 400, { error: error.message });
        return;
      }
      await withStateLock(async () => {
        state.wordReplacements = wordReplacements;
        saveState(state);
      });
      sendJson(res, 200, { wordReplacements });
      return;
    }

    if (pathname === "/api/global-lorebook" && method === "PUT") {
      const body = await readBody(req);
      state.globalLorebook = normalizeGlobalLorebook({
        enabled: body?.enabled === true,
        entries: body?.entries,
        updatedAt: nowIso()
      });
      saveState(state);
      sendJson(res, 200, {
        globalLorebook: state.globalLorebook
      });
      return;
    }

    if (pathname === "/api/global-lorebook/entries" && method === "POST") {
      const body = await readBody(req);
      if (!Array.isArray(body?.entries)) {
        sendJson(res, 400, { error: "世界書條目必須是陣列。" });
        return;
      }
      const result = await withStateLock(() => {
        const previous = state.globalLorebook;
        const appended = appendGlobalLorebookEntries(state, body.entries);
        if (appended.addedCount) {
          try {
            saveState(state);
          } catch (error) {
            state.globalLorebook = previous;
            throw error;
          }
        }
        return appended;
      });
      sendJson(res, 200, result);
      return;
    }

    if (pathname === "/api/character-card-creation-assistant-prompt" && method === "GET") {
      sendJson(res, 200, {
        prompt: getCharacterCardCreationAssistantPrompt(),
        state: statePayload(state)
      });
      return;
    }

    if (pathname === "/api/character-card-creation-assistant-prompt" && method === "PUT") {
      const body = await readBody(req);
      const prompt = saveCharacterCardCreationAssistantPrompt(body?.prompt);
      state.assistantCards = getAssistantCards(state).map((card) =>
        card.id === CHARACTER_CARD_CREATION_ASSISTANT_MODE
          ? { ...card, name: card.name || DEFAULT_ASSISTANT_CARD_NAME, prompt, updatedAt: nowIso() }
          : card
      );
      saveState(state);
      sendJson(res, 200, {
        prompt,
        state: statePayload(state)
      });
      return;
    }

    const modularPromptPreviewMatch = pathname.match(/^\/api\/modular-prompts\/([^/]+)\/preview$/);
    if (modularPromptPreviewMatch && method === "POST") {
      const body = await readBody(req);
      const mode = normalizeRoleCardMode(modularPromptPreviewMatch[1]);
      const configInput = {
        ...(body?.config || body || {}),
        ...(body?.contextCompressionPrompt !== undefined
          ? { contextCompressionPrompt: body.contextCompressionPrompt }
          : {})
      };
      sendJson(res, 200, buildModularPromptPreview(state, mode, configInput));
      return;
    }

    const modularPromptUpdateMatch = pathname.match(/^\/api\/modular-prompts\/([^/]+)$/);
    if (modularPromptUpdateMatch && method === "PUT") {
      const body = await readBody(req);
      const mode = normalizeRoleCardMode(modularPromptUpdateMatch[1]);
      const configInput = {
        ...(body?.config || body || {}),
        ...(body?.contextCompressionPrompt !== undefined
          ? { contextCompressionPrompt: body.contextCompressionPrompt }
          : {})
      };
      const config = saveModularPromptConfig(mode, configInput);
      sendJson(res, 200, {
        mode,
        config,
        state: statePayload(state)
      });
      return;
    }

    if (modularPromptUpdateMatch && method === "DELETE") {
      const result = deleteModularPromptConfig(modularPromptUpdateMatch[1]);
      if (!result.ok) {
        sendJson(res, 400, { error: result.error || "無法刪除 Prompt 模式" });
        return;
      }
      sendJson(res, 200, {
        mode: result.mode,
        state: statePayload(state)
      });
      return;
    }

    const currentConversationImageMatch = pathname.match(/^\/api\/conversation-images\/([^/]+)$/u);
    if (currentConversationImageMatch && method === "GET") {
      const fileName = normalizeConversationImageFileName(
        decodeConversationImageUrlSegment(currentConversationImageMatch[1])
      );
      const filePath = getCurrentConversationImageFilePath(fileName);
      if (!filePath || !fs.existsSync(filePath)) {
        sendJson(res, 404, { error: "對話圖片不存在。" });
        return;
      }
      const stat = fs.statSync(filePath);
      res.writeHead(200, {
        "Content-Type": getContentType(filePath),
        "Content-Length": stat.size,
        "Cache-Control": "no-store"
      });
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    const savedSessionImageMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/images\/([^/]+)$/u);
    if (savedSessionImageMatch && method === "GET") {
      const sessionId = decodeConversationImageUrlSegment(savedSessionImageMatch[1]);
      const fileName = normalizeConversationImageFileName(
        decodeConversationImageUrlSegment(savedSessionImageMatch[2])
      );
      const session = getSavedSessionById(state, sessionId);
      const filePath = session ? getSavedSessionImageFilePath(sessionId, fileName) : "";
      if (!filePath || !fs.existsSync(filePath)) {
        sendJson(res, 404, { error: "存檔對話圖片不存在。" });
        return;
      }
      const stat = fs.statSync(filePath);
      res.writeHead(200, {
        "Content-Type": getContentType(filePath),
        "Content-Length": stat.size,
        "Cache-Control": "no-store"
      });
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    if (pathname === "/api/sessions" && method === "GET") {
      sendJson(res, 200, {
        sessions: listSavedSessionSummaries(state)
      });
      return;
    }

    if (pathname === "/api/sessions/save" && method === "POST") {
      const body = await readBody(req);
      const payload = await withStateLock(() => {
        const created = createSavedSessionFromCurrentState(state, body.name);
        saveState(state);
        return {
          session: buildSavedSessionSummary(created),
          state: statePayload(state)
        };
      });
      sendJson(res, 201, payload);
      return;
    }

    const sessionLoadMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/load$/);
    if (sessionLoadMatch && method === "POST") {
      const result = await withStateLock(() => {
        const loaded = loadSavedSessionIntoRuntime(state, sessionLoadMatch[1]);
        if (!loaded) {
          return null;
        }
        saveState(state);
        return {
          session: buildSavedSessionSummary(loaded),
          state: statePayload(state)
        };
      });
      if (!result) {
        sendJson(res, 404, { error: "對話存檔不存在" });
        return;
      }
      sendJson(res, 200, result);
      return;
    }

    const sessionDetailMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/);
    if (sessionDetailMatch && method === "GET") {
      const session = getSavedSessionById(state, sessionDetailMatch[1]);
      if (!session) {
        sendJson(res, 404, { error: "對話存檔不存在" });
        return;
      }
      sendJson(res, 200, {
        session: buildSavedSessionDetail(session)
      });
      return;
    }

    if (sessionDetailMatch && method === "DELETE") {
      const deleted = deleteSavedSession(state, sessionDetailMatch[1]);
      if (!deleted) {
        sendJson(res, 404, { error: "對話存檔不存在" });
        return;
      }
      saveState(state);
      sendJson(res, 200, { state: statePayload(state) });
      return;
    }

    if (pathname === "/api/user-profile" && method === "PUT") {
      const body = await readBody(req);

      const normalized = normalizeUserProfile(body);
      state.userProfile = normalized;

      saveState(state);
      sendJson(res, 200, statePayload(state));
      return;
    }

    if (pathname === "/api/defaults/export" && method === "GET") {
      const defaults = await withStateLock(() => createGlobalSettingsExport(state));
      sendJson(res, 200, { defaults });
      return;
    }

    if (pathname === "/api/defaults/import" && method === "POST") {
      const body = await readBody(req, 128 * 1024 * 1024);
      let imported;
      try {
        imported = normalizeGlobalSettingsImport(body?.defaults ?? body);
      } catch (error) {
        sendJson(res, 400, { error: safeText(error?.message) || "全局設定檔格式無效。" });
        return;
      }
      const payload = await withStateLock(() => ({
        defaults: applyGlobalSettingsImport(state, imported),
        state: statePayload(state)
      }));
      sendJson(res, 200, payload);
      return;
    }

    if (pathname === "/api/defaults/author" && method === "POST") {
      const bundledDefaults = readBundledAppDefaults();
      if (!bundledDefaults) {
        sendJson(res, 404, { error: "找不到目前版本的作者預設。" });
        return;
      }
      const payload = await withStateLock(() => ({
        defaults: applyGlobalSettingsImport(state, bundledDefaults, "author_defaults.apply"),
        state: statePayload(state)
      }));
      sendJson(res, 200, payload);
      return;
    }

    if (pathname === "/api/role-cards" && method === "GET") {
      const viewState = getWebConversationStateView(state);
      sendJson(res, 200, { roleCards: viewState.roleCards, activeRoleCardId: viewState.activeRoleCardId });
      return;
    }

    if (pathname === "/api/assistant-modes/character-card-creation/start" && method === "POST") {
      const result = await withStateLock(async () => {
        if (!getPrimaryChatApiKey()) {
          return { error: "目前對話 API 供應商沒有已設定的 Key，請先到環境設定填寫。", status: 409 };
        }
        const assistant = startAssistantCard(state, CHARACTER_CARD_CREATION_ASSISTANT_MODE);
        const openingMessage = appendAssistantOpeningMessage(state, assistant, { platform: "web" });
        saveState(state);
        recordConversationStart("web");
        return { openingMessage, state: statePayload(state), status: 200 };
      });

      if (result.error) {
        sendJson(res, result.status || 400, { error: result.error });
        return;
      }
      sendJson(res, 200, { openingMessage: result.openingMessage, state: result.state });
      return;
    }

    if (pathname === "/api/assistant-cards" && method === "GET") {
      const viewState = getWebConversationStateView(state);
      sendJson(res, 200, {
        assistantCards: getAssistantCards(viewState),
        activeAssistantMode: viewState.activeAssistantMode
      });
      return;
    }

    if (pathname === "/api/assistant-cards" && method === "POST") {
      const body = await readBody(req);
      const now = nowIso();
      const card = normalizeAssistantCard({
        id: newId("assistant"),
        name: safeText(body?.name) || "新助手",
        description: safeText(body?.description) || "自訂助手卡。",
        prompt: safeText(body?.prompt) || getCharacterCardCreationAssistantPrompt(),
        openingDialogue: safeText(body?.openingDialogue),
        createdAt: now,
        updatedAt: now
      }, getAssistantCards(state).length);
      state.assistantCards = [...getAssistantCards(state), card];
      saveState(state);
      sendJson(res, 201, { assistantCard: card, state: statePayload(state) });
      return;
    }

    const assistantCardMatch = pathname.match(/^\/api\/assistant-cards\/([^/]+)$/);
    if (assistantCardMatch && method === "PUT") {
      const assistantId = assistantCardMatch[1];
      const body = await readBody(req);
      state.assistantCards = getAssistantCards(state);
      const card = state.assistantCards.find((item) => item.id === normalizeAssistantMode(assistantId));
      if (!card) {
        sendJson(res, 404, { error: "助手不存在" });
        return;
      }
      card.name = safeText(body?.name) || card.name || DEFAULT_ASSISTANT_CARD_NAME;
      card.description = safeText(body?.description) || card.description || DEFAULT_ASSISTANT_CARD_DESCRIPTION;
      card.prompt = safeText(body?.prompt) || card.prompt || getCharacterCardCreationAssistantPrompt();
      if (Object.prototype.hasOwnProperty.call(body || {}, "openingDialogue")) {
        card.openingDialogue = safeText(body.openingDialogue);
      }
      card.updatedAt = nowIso();
      if (card.id === CHARACTER_CARD_CREATION_ASSISTANT_MODE) {
        saveCharacterCardCreationAssistantPrompt(card.prompt, {
          openingDialogue: card.openingDialogue
        });
      }
      saveState(state);
      sendJson(res, 200, { assistantCard: card, state: statePayload(state) });
      return;
    }

    if (assistantCardMatch && method === "DELETE") {
      const deleted = deleteAssistantCard(state, assistantCardMatch[1]);
      if (!deleted) {
        sendJson(res, 404, { error: "助手不存在或不可刪除" });
        return;
      }
      saveState(state);
      sendJson(res, 200, { state: statePayload(state) });
      return;
    }

    const assistantStartMatch = pathname.match(/^\/api\/assistant-cards\/([^/]+)\/start$/);
    if (assistantStartMatch && method === "POST") {
      const result = await withStateLock(async () => {
        if (!getAssistantCardById(state, assistantStartMatch[1])) {
          return { error: "助手不存在", status: 404 };
        }
        if (!getPrimaryChatApiKey()) {
          return { error: "目前對話 API 供應商沒有已設定的 Key，請先到環境設定填寫。", status: 409 };
        }
        const assistant = startAssistantCard(state, assistantStartMatch[1]);
        const openingMessage = appendAssistantOpeningMessage(state, assistant, { platform: "web" });
        saveState(state);
        recordConversationStart("web");
        return { openingMessage, state: statePayload(state), status: 200 };
      });
      if (result.error) {
        sendJson(res, result.status || 400, { error: result.error });
        return;
      }
      sendJson(res, 200, { openingMessage: result.openingMessage, state: result.state });
      return;
    }

    if (pathname === "/api/role-cards" && method === "POST") {
      const body = await readBody(req);
      const source = getRoleCardInputSource(body);
      const name = safeText(source.name);
      const mode = normalizeRoleCardMode(source.mode);
      const coverImage = safeText(source.coverImage || source.avatar);
      const coverPosition = normalizeCoverPosition(source.coverPosition);
      const customSections = normalizeRoleCardCustomSections(source.customSections, source);
      const fallbackOpeningDialogue = safeText(source.openingDialogue || source.first_mes);
      const openingDialogues = normalizeRoleCardOpeningDialogues(
        source.openingDialogues || source.opening_dialogues || source.alternateGreetings || source.alternate_greetings,
        fallbackOpeningDialogue
      );
      const activeOpeningDialogueId = safeText(source.activeOpeningDialogueId || source.active_opening_dialogue_id) ||
        openingDialogues[0]?.id ||
        "";
      const openingDialogue = resolveActiveOpeningDialogue(openingDialogues, activeOpeningDialogueId, fallbackOpeningDialogue);
      const lorebooks = normalizeRoleCardLorebooks(getRoleCardLorebookInput(source));
      const corruptedFields = findRoleCardCorruptedFields({
        name,
        coverImage,
        coverPosition,
        customSections: JSON.stringify(customSections),
        openingDialogue,
        openingDialogues: JSON.stringify(openingDialogues),
        lorebooks: JSON.stringify(lorebooks)
      });

      if (corruptedFields.length > 0) {
        sendJson(res, 400, {
          error: `偵測到疑似已損壞文字（${corruptedFields.join("、")}）包含「�」。請重新貼上原文後再保存。`
        });
        return;
      }

      const now = nowIso();
      const card = {
        id: newId("card"),
        name,
        mode,
        coverImage,
        coverPosition,
        customSections,
        personality: getRoleCardCustomSectionValue({ customSections }, "性格"),
        scene: getRoleCardCustomSectionValue({ customSections }, "場景"),
        systemInstruction: getRoleCardCustomSectionValue({ customSections }, "系統指令"),
        description: getRoleCardCustomSectionValue({ customSections }, "詳細描述"),
        relationships: getRoleCardCustomSectionValue({ customSections }, "人物關係（純文字）"),
        openingDialogue,
        openingDialogues,
        activeOpeningDialogueId,
        lorebooks,
        createdAt: now,
        updatedAt: now
      };

      state.roleCards.push(card);
      saveState(state);
      const persistedCheck = verifyPersistedRoleCard(card.id, {
        name,
        coverImage,
        coverPosition,
        customSections: JSON.stringify(customSections),
        openingDialogue,
        openingDialogues: JSON.stringify(openingDialogues),
        lorebooks: JSON.stringify(lorebooks)
      });
      if (!persistedCheck.ok) {
        sendJson(res, 500, { error: persistedCheck.reason });
        return;
      }
      sendJson(res, 201, { roleCard: card, state: statePayload(state) });
      return;
    }

    const roleUpdateMatch = pathname.match(/^\/api\/role-cards\/([^/]+)$/);
    if (roleUpdateMatch && method === "PUT") {
      const cardId = roleUpdateMatch[1];
      const body = await readBody(req);
      const source = getRoleCardInputSource(body);
      const card = state.roleCards.find((item) => item.id === cardId);

      if (!card) {
        sendJson(res, 404, { error: "角色卡不存在" });
        return;
      }

      const hasSourceField = (field) => Object.prototype.hasOwnProperty.call(source, field);
      const hasOpeningDialogueField = hasSourceField("openingDialogue") || hasSourceField("first_mes");
      const hasOpeningDialoguesField = hasSourceField("openingDialogues") ||
        hasSourceField("opening_dialogues") ||
        hasSourceField("alternateGreetings") ||
        hasSourceField("alternate_greetings");
      const name = safeText(source.name);
      const mode = normalizeRoleCardMode(source.mode);
      const coverImage = safeText(source.coverImage || source.avatar);
      const coverPosition = normalizeCoverPosition(source.coverPosition);
      const customSections = normalizeRoleCardCustomSections(source.customSections, source);
      const fallbackOpeningDialogue = hasOpeningDialogueField
        ? safeText(source.openingDialogue || source.first_mes)
        : safeText(card.openingDialogue);
      const openingDialogues = hasOpeningDialoguesField || hasOpeningDialogueField
        ? normalizeRoleCardOpeningDialogues(
            source.openingDialogues || source.opening_dialogues || source.alternateGreetings || source.alternate_greetings,
            fallbackOpeningDialogue
          )
        : normalizeRoleCardOpeningDialogues(card.openingDialogues, card.openingDialogue);
      const activeOpeningDialogueId = safeText(source.activeOpeningDialogueId || source.active_opening_dialogue_id) ||
        card.activeOpeningDialogueId ||
        openingDialogues[0]?.id ||
        "";
      const openingDialogue = resolveActiveOpeningDialogue(openingDialogues, activeOpeningDialogueId, fallbackOpeningDialogue);
      const lorebooks = normalizeRoleCardLorebooks(getRoleCardLorebookInput(source));
      const corruptedFields = findRoleCardCorruptedFields({
        ...(hasSourceField("name") ? { name } : {}),
        ...(hasSourceField("coverImage") || hasSourceField("avatar") ? { coverImage } : {}),
        ...(hasSourceField("coverPosition") ? { coverPosition } : {}),
        ...(hasSourceField("customSections") ? { customSections: JSON.stringify(customSections) } : {}),
        ...(hasOpeningDialogueField ? { openingDialogue } : {}),
        ...(hasOpeningDialoguesField ? { openingDialogues: JSON.stringify(openingDialogues) } : {}),
        ...(hasSourceField("lorebooks") || hasSourceField("lorebook") || hasSourceField("characterBook") || hasSourceField("character_book")
          ? { lorebooks: JSON.stringify(lorebooks) }
          : {})
      });

      if (corruptedFields.length > 0) {
        sendJson(res, 400, {
          error: `偵測到疑似已損壞文字（${corruptedFields.join("、")}）包含「�」。請重新貼上原文後再保存。`
        });
        return;
      }
      if (hasSourceField("name")) {
        card.name = name;
      }
      if (hasSourceField("mode")) {
        card.mode = mode;
      }
      if (hasSourceField("coverImage") || hasSourceField("avatar")) {
        card.coverImage = coverImage;
      }
      if (hasSourceField("coverPosition")) {
        card.coverPosition = coverPosition;
      }
      if (hasSourceField("customSections")) {
        card.customSections = customSections;
        card.personality = getRoleCardCustomSectionValue({ customSections }, "性格");
        card.scene = getRoleCardCustomSectionValue({ customSections }, "場景");
        card.systemInstruction = getRoleCardCustomSectionValue({ customSections }, "系統指令");
        card.description = getRoleCardCustomSectionValue({ customSections }, "詳細描述");
        card.relationships = getRoleCardCustomSectionValue({ customSections }, "人物關係（純文字）");
      }
      if (hasOpeningDialogueField || hasOpeningDialoguesField || hasSourceField("activeOpeningDialogueId") || hasSourceField("active_opening_dialogue_id")) {
        card.openingDialogue = openingDialogue;
        card.openingDialogues = openingDialogues;
        card.activeOpeningDialogueId = activeOpeningDialogueId;
      }
      if (hasSourceField("lorebooks") || hasSourceField("lorebook") || hasSourceField("characterBook") || hasSourceField("character_book")) {
        card.lorebooks = lorebooks;
      }
      card.updatedAt = nowIso();

      saveState(state);
      const persistedCheck = verifyPersistedRoleCard(card.id, {
        name: card.name,
        coverImage: card.coverImage,
        coverPosition: card.coverPosition,
        customSections: JSON.stringify(normalizeRoleCardCustomSections(card.customSections, card)),
        openingDialogue: card.openingDialogue,
        openingDialogues: JSON.stringify(normalizeRoleCardOpeningDialogues(card.openingDialogues, card.openingDialogue)),
        lorebooks: JSON.stringify(normalizeRoleCardLorebooks(card.lorebooks))
      });
      if (!persistedCheck.ok) {
        sendJson(res, 500, { error: persistedCheck.reason });
        return;
      }
      sendJson(res, 200, { roleCard: card, state: statePayload(state) });
      return;
    }

    const roleDeleteMatch = pathname.match(/^\/api\/role-cards\/([^/]+)$/);
    if (roleDeleteMatch && method === "DELETE") {
      const deleted = deleteRoleCard(state, roleDeleteMatch[1]);
      if (!deleted) {
        sendJson(res, 404, { error: "角色卡不存在" });
        return;
      }
      saveState(state);
      sendJson(res, 200, { state: statePayload(state) });
      return;
    }

    const roleStartMatch = pathname.match(/^\/api\/role-cards\/([^/]+)\/start$/);
    if (roleStartMatch && method === "POST") {
      const result = await withStateLock(async () => {
        const cardId = roleStartMatch[1];
        const card = state.roleCards.find((item) => item.id === cardId);

        if (!card) {
          return { error: "角色卡不存在", status: 404 };
        }

        if (!getPrimaryChatApiKey()) {
          return { error: "目前對話 API 供應商沒有已設定的 Key，請先到環境設定填寫。", status: 409 };
        }

        state.activeRoleCardId = cardId;
        state.activeAssistantMode = null;
        state.activeSavedSessionId = null;
        state.aiSessionStarted = true;
        state.pendingOpeningBroadcast = true;
        state.selectedOpeningDialogueId = safeText(card.activeOpeningDialogueId) ||
          normalizeRoleCardOpeningDialogues(card.openingDialogues, card.openingDialogue)[0]?.id ||
          "";
        state.lastDiscordChannelId = "";
        resetDiscordPlayerAssignments(state, "");
        resetConversationProgress(state);
        state.roleCardRuntimeState = {};
        resetGeneratedBackendContextPreservingManual(state);
        const resolvedUserName = resolveUserDisplayName(state.userProfile, "");
        const openingDialogue = injectUserPlaceholder(card.openingDialogue, resolvedUserName, card.name);
        let openingMessage = null;
        state.pendingOpeningBroadcast = false;
        if (openingDialogue) {
          updateTimeTrackingFromText(state, openingDialogue, {
            allowBareTimeExpressions: true
          });
          openingMessage = createMessageRecord({
            role: "assistant",
            content: openingDialogue,
            source: "opening",
            extra: {
              roleCardId: card.id,
              platform: "web",
              stateAfterTurnSnapshot: captureNarrativeCheckpoint(state)
            }
          });
          appendConversationMessage(openingMessage);
        }

        saveState(state);
        recordConversationStart("web");
        return { openingMessage, state: statePayload(state), status: 200 };
      });

      if (result.error) {
        sendJson(res, result.status, { error: result.error });
        return;
      }

      sendJson(res, 200, { openingMessage: result.openingMessage, state: result.state });
      return;
    }

    const messageFeedbackMatch = pathname.match(/^\/api\/messages\/([^/]+)\/feedback$/);
    if (messageFeedbackMatch && method === "POST") {
      const body = await readBody(req);
      const result = await withStateLock(() => applyAssistantFeedbackToConversation(state, {
        assistantMessageId: messageFeedbackMatch[1],
        feedback: body.feedback || body.type || body.value,
        source: "web"
      }));
      if (!result.ok) {
        sendJson(res, result.status || 400, { error: result.error || "回饋標記失敗" });
        return;
      }
      sendJson(res, 200, {
        message: result.assistantMessage,
        userMessage: result.userMessage,
        feedback: result.feedback,
        pendingForNextUser: result.pendingForNextUser,
        cleared: Boolean(result.cleared),
        state: statePayload(state)
      });
      return;
    }

    const messageEditMatch = pathname.match(/^\/api\/messages\/([^/]+)$/);
    if (messageEditMatch && method === "PUT") {
      const messageId = messageEditMatch[1];
      const body = await readBody(req);
      const newContent = safeText(body.content);
      if (!newContent) {
        sendJson(res, 400, { error: "內容不可空白" });
        return;
      }
      const result = await withStateLock(() => {
        const message = state.conversation.find((item) => item.id === messageId);
        if (!message) {
          return { error: "訊息不存在", status: 404 };
        }
        if (message.role !== "assistant") {
          return { error: "僅允許編輯 AI 輸出對話", status: 400 };
        }
        message.content = newContent;
        message.edited = true;
        message.updatedAt = nowIso();
        saveState(state);
        return { message, state: statePayload(state), status: 200 };
      });
      if (result.error) {
        sendJson(res, result.status, { error: result.error });
        return;
      }
      sendJson(res, 200, { message: result.message, state: result.state });
      return;
    }

    const messageReplayEditMatch = pathname.match(/^\/api\/messages\/([^/]+)\/replay-edit$/);
    if (messageReplayEditMatch && method === "POST") {
      const messageId = messageReplayEditMatch[1];
      const body = await readBody(req);
      const newContent = safeText(body.content);
      if (!newContent) {
        sendJson(res, 400, { error: "內容不可空白" });
        return;
      }
      let result;
      try {
        result = await replayConversationFromMessageNumber({
          messageId,
          content: newContent,
          source: "web",
          extra: {
            platform: "web",
            replayFromWebEdit: true,
            editedMessageId: messageId
          }
        });
      } catch (error) {
        if (error?.message === "訊息不存在") {
          sendJson(res, 404, { error: error.message });
          return;
        }
        if (error?.message === "僅允許用這個方式編輯使用者訊息") {
          sendJson(res, 400, { error: error.message });
          return;
        }
        throw error;
      }
      sendJson(res, 200, {
        ...result,
        backgroundImageGeneration: hasPendingModelImageGeneration(result.modelProcessingResult),
        state: statePayload(state)
      });
      return;
    }

    if (pathname === "/api/chat/send" && method === "POST") {
      const body = await readBody(req);
      let images;
      try {
        images = normalizeIncomingChatImages(body.images);
      } catch (error) {
        sendJson(res, 400, { error: error.message || "圖片格式錯誤。" });
        return;
      }
      const content = safeText(body.content) || (images.length > 0 ? DEFAULT_IMAGE_ONLY_USER_CONTENT : "");
      if (!content) {
        sendJson(res, 400, { error: "請輸入內容或附加圖片。" });
        return;
      }
      const result = await runConversationTurn({
        content,
        images,
        source: "web",
        extra: {
          platform: "web"
        }
      });
      sendJson(res, 200, {
        ...result,
        backgroundImageGeneration: hasPendingModelImageGeneration(result.modelProcessingResult),
        state: statePayload(state)
      });
      return;
    }

    if (pathname === "/api/chat/stop" && method === "POST") {
      const result = stopConversationGeneration(state.selectedConversationContextId);
      sendJson(res, 200, {
        ...result,
        message: getStopActionMessage(result)
      });
      return;
    }

    if (pathname === "/api/chat/reload" && method === "POST") {
      const body = await readBody(req);
      const result = await rewriteRecentUserInput({
        num: body?.num,
        comment: body?.comment,
        source: "web",
        extra: {
          platform: "web"
        }
      });
      sendJson(res, 200, {
        ...result,
        backgroundImageGeneration: hasPendingModelImageGeneration(result.modelProcessingResult),
        state: statePayload(state)
      });
      return;
    }

    if (pathname === "/api/chat/send-stream" && method === "POST") {
      const body = await readBody(req);
      let images;
      try {
        images = normalizeIncomingChatImages(body.images);
      } catch (error) {
        sendJson(res, 400, { error: error.message || "圖片格式錯誤。" });
        return;
      }
      const content = safeText(body.content) || (images.length > 0 ? DEFAULT_IMAGE_ONLY_USER_CONTENT : "");
      if (!content) {
        sendJson(res, 400, { error: "請輸入內容或附加圖片。" });
        return;
      }

      beginNdjsonStream(res);
      writeNdjsonEvent(res, { type: "status", phase: "start" });
      try {
        const result = await runConversationTurnStreaming({
          content,
          images,
          source: "web",
          extra: {
            platform: "web"
          },
          onPhaseStatus: (phase) => writeNdjsonEvent(res, { type: "status", phase }),
          onReasoningDelta: (delta) => writeNdjsonEvent(res, { type: "reasoning_delta", delta }),
          onContentDelta: (delta) => writeNdjsonEvent(res, { type: "content_delta", delta })
        });
        writeNdjsonEvent(res, {
          type: "done",
          assistantMessage: result.assistantMessage,
          backgroundImageGeneration: hasPendingModelImageGeneration(result.modelProcessingResult),
          state: statePayload(state)
        });
      } catch (error) {
        writeNdjsonEvent(res, {
          type: "error",
          error: error.message || "伺服器錯誤"
        });
      } finally {
        res.end();
      }
      return;
    }

    if (method === "GET") {
      if (pathname === "/vendor/opencc-t2cn.js" || pathname === "/vendor/opencc-cn2t.js") {
        const moduleFile = pathname === "/vendor/opencc-cn2t.js"
          ? OPENCC_BROWSER_TRADITIONAL_MODULE_FILE
          : OPENCC_BROWSER_MODULE_FILE;
        if (!fs.existsSync(moduleFile)) {
          sendJson(res, 404, { error: "OpenCC browser module is unavailable." });
          return;
        }
        const stat = fs.statSync(moduleFile);
        await sendStaticFile(req, res, moduleFile, stat);
        return;
      }
      const relativePath = pathname === "/"
        ? "index.html"
        : pathname.replace(/^\/+/, "");
      const normalizedPath = path.normalize(relativePath).replace(/^([.][.][/\\])+/, "");
      const basePath = path.resolve(PUBLIC_DIR);
      const filePath = path.resolve(basePath, normalizedPath);

      if (!filePath.startsWith(basePath)) {
        sendText(res, 403, "Forbidden");
        return;
      }

      if (fs.existsSync(filePath)) {
        const stat = fs.statSync(filePath);
        if (!stat.isFile()) {
          sendJson(res, 404, { error: "Not Found" });
          return;
        }
        await sendStaticFile(req, res, filePath, stat);
        return;
      }
    }

    sendJson(res, 404, { error: "Not Found" });
  } catch (error) {
    sendJson(res, isGenerationStoppedError(error) ? 499 : error.statusCode === 413 ? 413 : 500, { error: error.message || "伺服器錯誤" });
  }
});

function isDiscordConversationContextReady(channelId = "") {
  const contextId = getDiscordConversationContextId(channelId);
  if (!contextId) {
    return false;
  }
  const selectedContextId = normalizeConversationContextId(state.selectedConversationContextId) ||
    LOCAL_CONVERSATION_CONTEXT_ID;
  if (contextId === selectedContextId) {
    return Boolean(state.aiSessionStarted && hasActiveConversationTarget(state));
  }
  const stored = readConversationContextSnapshot(contextId)?.snapshot;
  return Boolean(stored?.aiSessionStarted && (safeText(stored.activeRoleCardId) || normalizeAssistantMode(stored.activeAssistantMode)));
}

function extractDiscordInput(message) {
  const raw = safeText(message.content);
  const hasTextAttachment = hasSupportedDiscordTextAttachment(message.attachments);
  const hasImageAttachment = hasSupportedDiscordImageAttachment(message.attachments);
  if (!raw && !hasTextAttachment && !hasImageAttachment) {
    return null;
  }

  if (!message.guildId) {
    return raw;
  }

  if (!raw && (hasTextAttachment || hasImageAttachment)) {
    return isDiscordConversationContextReady(message.channelId) ? "" : null;
  }

  if (isDiscordConversationContextReady(message.channelId)) {
    return raw;
  }

  return null;
}

function isSupportedDiscordTextAttachment(attachment) {
  const name = safeText(attachment?.name || attachment?.filename).toLowerCase();
  const contentType = safeText(attachment?.contentType).toLowerCase();
  return (
    name.endsWith(".txt") ||
    contentType.startsWith("text/") ||
    contentType.includes("plain")
  );
}

function hasSupportedDiscordTextAttachment(attachments) {
  return Array.from(attachments?.values?.() || attachments || [])
    .some((attachment) => isSupportedDiscordTextAttachment(attachment));
}

function hasSupportedDiscordImageAttachment(attachments) {
  return Array.from(attachments?.values?.() || attachments || [])
    .some((attachment) => isSupportedChatImageAttachment(attachment));
}

function getDiscordImageContentType(attachment = {}, responseContentType = "") {
  const explicit = safeText(attachment?.contentType || responseContentType).split(";")[0].toLowerCase();
  if (["image/png", "image/jpeg", "image/webp", "image/gif"].includes(explicit)) {
    return explicit;
  }
  const name = safeText(attachment?.name || attachment?.filename).toLowerCase();
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".webp")) return "image/webp";
  if (name.endsWith(".gif")) return "image/gif";
  if (/\.jpe?g$/u.test(name)) return "image/jpeg";
  return "";
}

async function readDiscordTextAttachment(attachment) {
  if (!attachment?.url) {
    return "";
  }
  if (!isSupportedDiscordTextAttachment(attachment)) {
    throw new Error("目前只支援讀取 .txt 或 text/plain 附件。");
  }
  const size = Number(attachment.size || 0);
  if (Number.isFinite(size) && size > DISCORD_TEXT_ATTACHMENT_MAX_BYTES) {
    throw new Error(`txt 附件太大，目前上限是 ${Math.round(DISCORD_TEXT_ATTACHMENT_MAX_BYTES / 1024)} KB。`);
  }

  const response = await fetch(attachment.url);
  if (!response.ok) {
    throw new Error(`txt 附件下載失敗 (${response.status})。`);
  }

  const contentLength = Number(response.headers.get("content-length") || size || 0);
  if (Number.isFinite(contentLength) && contentLength > DISCORD_TEXT_ATTACHMENT_MAX_BYTES) {
    throw new Error(`txt 附件太大，目前上限是 ${Math.round(DISCORD_TEXT_ATTACHMENT_MAX_BYTES / 1024)} KB。`);
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > DISCORD_TEXT_ATTACHMENT_MAX_BYTES) {
    throw new Error(`txt 附件太大，目前上限是 ${Math.round(DISCORD_TEXT_ATTACHMENT_MAX_BYTES / 1024)} KB。`);
  }
  return buffer.toString("utf8").replace(/^\uFEFF/u, "").trim();
}

async function readDiscordTextAttachments(attachments) {
  const items = Array.from(attachments?.values?.() || attachments || []);
  const textAttachments = items.filter((attachment) => isSupportedDiscordTextAttachment(attachment));
  if (textAttachments.length === 0) {
    return "";
  }
  const parts = [];
  for (const attachment of textAttachments) {
    const content = await readDiscordTextAttachment(attachment);
    if (content) {
      parts.push([
        `【Discord txt 附件: ${safeText(attachment.name || attachment.filename) || "未命名.txt"}】`,
        content
      ].join("\n"));
    }
  }
  return parts.join("\n\n");
}

async function buildDiscordInputWithTextAttachments(baseContent = "", attachments = null) {
  const base = safeText(baseContent);
  const attachmentText = await readDiscordTextAttachments(attachments);
  return [base, attachmentText].filter(Boolean).join("\n\n");
}

async function readDiscordImageAttachments(attachments = null) {
  const imageAttachments = Array.from(attachments?.values?.() || attachments || [])
    .filter((attachment) => isSupportedChatImageAttachment(attachment));
  if (imageAttachments.length === 0) {
    return [];
  }
  if (imageAttachments.length > getChatImageAttachmentMaxCount()) {
    throw new Error(`每次最多上傳 ${getChatImageAttachmentMaxCount()} 張圖片。`);
  }

  const images = [];
  for (const attachment of imageAttachments) {
    const size = Number(attachment?.size || 0);
    if (Number.isFinite(size) && size > getChatImageAttachmentMaxBytes()) {
      throw new Error(`圖片 ${safeText(attachment?.name) || "附件"} 超過 ${Math.ceil(getChatImageAttachmentMaxBytes() / 1024 / 1024)} MB 上限。`);
    }
    const response = await fetch(attachment.url);
    if (!response.ok) {
      throw new Error(`圖片附件下載失敗 (${response.status})。`);
    }
    const contentLength = Number(response.headers.get("content-length") || size || 0);
    if (Number.isFinite(contentLength) && contentLength > getChatImageAttachmentMaxBytes()) {
      throw new Error(`圖片 ${safeText(attachment?.name) || "附件"} 超過 ${Math.ceil(getChatImageAttachmentMaxBytes() / 1024 / 1024)} MB 上限。`);
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    const contentType = getDiscordImageContentType(attachment, response.headers.get("content-type"));
    images.push({
      imageUrl: `data:${contentType};base64,${buffer.toString("base64")}`,
      fileName: safeText(attachment?.name || attachment?.filename)
    });
  }
  return normalizeIncomingChatImages(images);
}

async function buildDiscordChatInput(baseContent = "", attachments = null) {
  const content = await buildDiscordInputWithTextAttachments(baseContent, attachments);
  const images = await readDiscordImageAttachments(attachments);
  return {
    content: content || (images.length > 0 ? DEFAULT_IMAGE_ONLY_USER_CONTENT : ""),
    images
  };
}

async function sendDiscordLongMessage(message, text) {
  const chunks = splitForDiscord(text, 1800);
  let first = true;
  const sentMessages = [];

  for (const chunk of chunks) {
    const content = chunk || " ";
    if (first) {
      const sent = await message.reply(content);
      if (sent) {
        sentMessages.push(sent);
      }
      first = false;
      continue;
    }
    const sent = await message.channel.send(content);
    if (sent) {
      sentMessages.push(sent);
    }
  }
  return sentMessages;
}

function scheduleDiscordErrorMessageDeletion(sentMessages = [], delaySeconds = 15) {
  const messages = (Array.isArray(sentMessages) ? sentMessages : []).filter((item) => item?.delete);
  if (messages.length === 0) {
    return;
  }
  const timer = setTimeout(() => {
    messages.forEach((item) => {
      void item.delete().catch((error) => {
        const code = String(error?.code || error?.rawError?.code || "");
        if (code !== "10008") {
          console.warn(`Discord 頻道錯誤訊息自動刪除失敗：${error?.message || error}`);
        }
      });
    });
  }, delaySeconds * 1000);
  timer.unref?.();
}

function getDiscordReplyMessageIds(record = {}) {
  const source = record && typeof record === "object" ? record : {};
  const value = source.discordReplyMessageIds || source.extra?.discordReplyMessageIds;
  return (Array.isArray(value) ? value : [])
    .map((item) => safeText(item))
    .filter(Boolean);
}

function rememberDiscordReplyMessageIds(assistantMessage = null, sentMessages = []) {
  if (!assistantMessage || assistantMessage.role !== "assistant") {
    return;
  }
  const ids = (Array.isArray(sentMessages) ? sentMessages : [])
    .map((item) => safeText(item?.id || item))
    .filter(Boolean);
  if (ids.length === 0) {
    return;
  }
  assistantMessage.discordReplyMessageIds = ids;
  assistantMessage.updatedAt = nowIso();
  const stored = state.conversation.find((item) => item?.id === assistantMessage.id);
  if (stored) {
    stored.discordReplyMessageIds = ids;
    stored.updatedAt = assistantMessage.updatedAt;
    saveState(state);
  }
}

async function addDiscordFeedbackReactions(sentMessages = []) {
  const lastMessage = (Array.isArray(sentMessages) ? sentMessages : []).filter(Boolean).at(-1);
  if (!lastMessage) {
    return;
  }
  for (const emoji of Object.values(ASSISTANT_FEEDBACK_EMOJIS)) {
    try {
      await lastMessage.react(emoji);
    } catch {
      // Missing reaction permissions should not block the正文 itself.
    }
  }
}

async function rememberDiscordReplyAndFeedback(assistantMessage = null, sentMessages = [], contextOptions = {}) {
  await withStateLock(() => {
    const stored = state.conversation.find((item) => item?.id === assistantMessage?.id);
    rememberDiscordReplyMessageIds(stored || assistantMessage, sentMessages);
  }, contextOptions);
  if (!isModelInvisibleMessage(assistantMessage)) {
    await addDiscordFeedbackReactions(sentMessages);
  }
}

async function applyDiscordReactionFeedback(reaction, user) {
  const feedback = normalizeAssistantFeedbackType(reaction?.emoji?.name || reaction?.emoji?.toString?.() || "");
  if (!feedback || user?.bot) {
    return null;
  }

  return withStateLock(() => {
    const discordMessageId = safeText(reaction?.message?.id);
    const assistantMessage = findAssistantMessageByDiscordReplyId(state, discordMessageId);
    if (!assistantMessage) {
      return null;
    }
    return applyAssistantFeedbackToConversation(state, {
      assistantMessageId: assistantMessage.id,
      feedback,
      source: "discord",
      userId: user?.id,
      userName: user?.username || user?.globalName || ""
    });
  }, getDiscordConversationContextOptions({
    channel: reaction?.message?.channel,
    channelId: reaction?.message?.channelId,
    guildId: reaction?.message?.guildId,
    user
  }));
}

async function clearDiscordReactionFeedback(reaction, user) {
  const feedback = normalizeAssistantFeedbackType(reaction?.emoji?.name || reaction?.emoji?.toString?.() || "");
  if (!feedback || user?.bot) {
    return null;
  }

  return withStateLock(() => {
    const discordMessageId = safeText(reaction?.message?.id);
    const assistantMessage = findAssistantMessageByDiscordReplyId(state, discordMessageId);
    if (!assistantMessage || normalizeAssistantFeedbackType(assistantMessage.feedback) !== feedback) {
      return null;
    }
    const feedbackUserId = safeText(assistantMessage.feedbackUserId);
    if (feedbackUserId && feedbackUserId !== safeText(user?.id)) {
      return null;
    }
    return applyAssistantFeedbackToConversation(state, {
      assistantMessageId: assistantMessage.id,
      feedback: "clear",
      source: "discord",
      userId: user?.id,
      userName: user?.username || user?.globalName || ""
    });
  }, getDiscordConversationContextOptions({
    channel: reaction?.message?.channel,
    channelId: reaction?.message?.channelId,
    guildId: reaction?.message?.guildId,
    user
  }));
}

async function deleteDiscordMessagesByIds(channel, messageIds = []) {
  const uniqueIds = Array.from(new Set((Array.isArray(messageIds) ? messageIds : []).map((id) => safeText(id)).filter(Boolean)));
  const deleted = [];
  for (const messageId of uniqueIds) {
    try {
      const target = await channel.messages.fetch(messageId);
      await target.delete();
      deleted.push(messageId);
    } catch {
      // Missing permissions, already-deleted messages, or old unknown messages should not block replay.
    }
  }
  return deleted;
}

function getDiscordUserAvatarUrl(user) {
  try {
    return safeText(user?.displayAvatarURL?.({ extension: "png", size: 128 }));
  } catch {
    return "";
  }
}

async function getInteractionFallbackChannel(interaction) {
  if (interaction?.channel && typeof interaction.channel.send === "function") {
    return interaction.channel;
  }
  const channelId = safeText(interaction?.channelId);
  if (!channelId || !activeDiscordClient) {
    return null;
  }
  try {
    const channel = await activeDiscordClient.channels.fetch(channelId);
    return channel && typeof channel.send === "function" ? channel : null;
  } catch {
    return null;
  }
}

function formatInteractionExpiryLog(interaction, fallbackSent = false) {
  const commandName = safeText(interaction?.commandName) || "unknown";
  const ageMs = Number(interaction?.createdTimestamp)
    ? Math.max(0, Date.now() - Number(interaction.createdTimestamp))
    : null;
  const ageText = Number.isFinite(ageMs) ? `，age=${Math.round(ageMs / 1000)}s` : "";
  return fallbackSent
    ? `Discord interaction 已過期，已改用頻道訊息補發。command=${commandName}${ageText}`
    : `Discord interaction 已過期，訊息無法送出。command=${commandName}${ageText}`;
}

async function sendInteractionChannelFallback(interaction, text) {
  const channel = await getInteractionFallbackChannel(interaction);
  if (!channel) {
    return [];
  }
  const sentMessages = [];
  const chunks = splitForDiscord(text, 1800);
  for (const chunk of chunks) {
    const sent = await channel.send({
      content: chunk || " ",
      allowedMentions: { parse: [] }
    });
    if (sent) {
      sentMessages.push(sent);
    }
  }
  return sentMessages;
}

async function sendInteractionLongReply(interaction, text) {
  const chunks = splitForDiscord(text, 1800);
  const sentMessages = [];
  try {
    if (!interaction.deferred && !interaction.replied) {
      await interaction.deferReply();
    }
    const firstMessage = interaction.replied
      ? await interaction.followUp(chunks[0] || " ")
      : await interaction.editReply(chunks[0] || " ");
    if (firstMessage) {
      sentMessages.push(firstMessage);
    }
    for (let i = 1; i < chunks.length; i += 1) {
      const sent = await interaction.followUp(chunks[i] || " ");
      if (sent) {
        sentMessages.push(sent);
      }
    }
    return sentMessages;
  } catch (error) {
    if (!isUnknownInteractionError(error)) {
      throw error;
    }
    const remainingText = chunks.slice(sentMessages.length).join("\n");
    const fallbackMessages = await sendInteractionChannelFallback(interaction, remainingText || text);
    console.warn(formatInteractionExpiryLog(interaction, fallbackMessages.length > 0));
    return [...sentMessages, ...fallbackMessages];
  }
}

async function sendInteractionPublicLongReply(interaction, text) {
  const chunks = splitForDiscord(text, 1800);
  const sentMessages = [];
  try {
    if (!interaction.deferred && !interaction.replied) {
      await interaction.deferReply();
    }
    if (interaction.deferred && !interaction.replied && interaction.ephemeral === true) {
      await interaction.editReply({ content: discordSystemText("已完成。"), allowedMentions: { parse: [] } });
    }
    for (const [index, chunk] of chunks.entries()) {
      const payload = { content: chunk || " ", allowedMentions: { parse: [] } };
      const sent = index === 0 && interaction.deferred && !interaction.replied
        ? await interaction.editReply(payload)
        : await interaction.followUp(payload);
      if (sent) {
        sentMessages.push(sent);
      }
    }
    return sentMessages;
  } catch (error) {
    if (!isUnknownInteractionError(error)) {
      throw error;
    }
    const remainingText = chunks.slice(sentMessages.length).join("\n");
    const fallbackMessages = await sendInteractionChannelFallback(interaction, remainingText || text);
    console.warn(formatInteractionExpiryLog(interaction, fallbackMessages.length > 0));
    return [...sentMessages, ...fallbackMessages];
  }
}

function isUnknownInteractionError(error) {
  return (
    safeText(error?.code) === "10062" ||
    safeText(error?.rawError?.code) === "10062" ||
    /Unknown interaction/i.test(safeText(error?.message))
  );
}

function shouldDeferSlashCommandEarly(commandName = "") {
  return ["ai_start", "reload", "quick_send"].includes(safeText(commandName));
}

async function safeSendInteractionError(interaction, content) {
  for (const chunk of splitForDiscord(content, 1800)) {
    await safeSendInteractionText(interaction, chunk, { ephemeral: true });
  }
}

async function safeSendInteractionText(interaction, content, options = {}) {
  const ephemeral = Boolean(options.ephemeral);
  const payload = { content, allowedMentions: { parse: [] } };
  if (ephemeral) {
    payload.flags = MessageFlags.Ephemeral;
  }
  try {
    if (interaction.deferred && !interaction.replied) {
      if (ephemeral && interaction.ephemeral === false) {
        await interaction.editReply({ content: discordSystemText("處理未完成，詳細資訊僅對你可見。"), allowedMentions: payload.allowedMentions });
        await interaction.followUp(payload);
        return;
      }
      await interaction.editReply({ content, allowedMentions: payload.allowedMentions });
      return;
    }
    if (interaction.replied) {
      await interaction.followUp(payload);
      return;
    }
    await interaction.reply(payload);
  } catch (error) {
    if (isUnknownInteractionError(error)) {
      if (!ephemeral) {
        const fallbackMessages = await sendInteractionChannelFallback(interaction, content);
        console.warn(formatInteractionExpiryLog(interaction, fallbackMessages.length > 0));
        return;
      }
      console.warn(formatInteractionExpiryLog(interaction));
      return;
    }
    throw error;
  }
}

function getFailedConversationReplyText(result = {}) {
  if (!result?.failed) {
    return "";
  }
  return safeText(result.assistantMessage?.content) || "模型呼叫失敗，請稍後再試。";
}

async function sendDiscordMessageError(message, content) {
  const delaySeconds = message?.guildId
    ? Math.max(1, Math.min(envFirstNumber(["DISCORD_ERROR_AUTO_DELETE_SECONDS"], 15), 300))
    : 0;
  const text = discordSystemText(delaySeconds
    ? `${content}\n\n此訊息將於 ${delaySeconds} 秒後自動刪除。`
    : content);
  const sentMessages = [];
  for (const chunk of splitForDiscord(text, 1800)) {
    const payload = { content: chunk || " ", allowedMentions: { parse: [], repliedUser: false } };
    const sent = sentMessages.length === 0
      ? await message.reply(payload)
      : await message.channel.send(payload);
    sentMessages.push(sent);
    if (delaySeconds) {
      // Schedule each chunk immediately, even if a later send fails.
      scheduleDiscordErrorMessageDeletion([sent], delaySeconds);
    }
  }
  return sentMessages;
}

function startTypingIndicator(channel) {
  if (!channel || typeof channel.sendTyping !== "function") {
    return () => {};
  }
  const tick = async () => {
    try {
      await channel.sendTyping();
    } catch {
      return;
    }
  };
  void tick();
  const timer = setInterval(() => {
    void tick();
  }, 7000);
  return () => clearInterval(timer);
}

async function consumePendingOpening(channelId, fallbackUserName = "", contextOptions = {}) {
  return withStateLock(async () => {
    if (!state.aiSessionStarted || !state.activeRoleCardId || !state.pendingOpeningBroadcast) {
      return "";
    }

    const card = getActiveRoleCard(state);
    if (!card) {
      return "";
    }

    const resolvedUserName = resolveUserDisplayName(state.userProfile, fallbackUserName);
    const openingDialogue = injectUserPlaceholder(card.openingDialogue, resolvedUserName, card.name);
    state.pendingOpeningBroadcast = false;
    state.lastDiscordChannelId = channelId;
    if (!safeText(state.discordPlayers?.channelId)) {
      resetDiscordPlayerAssignments(state, channelId);
    }
    updateTimeTrackingFromText(state, openingDialogue, {
      allowBareTimeExpressions: true
    });
    appendConversationMessage(
      createMessageRecord({
        role: "assistant",
        content: openingDialogue,
        source: "opening",
        extra: {
          roleCardId: card.id,
          platform: "discord",
          discordChannelId: channelId,
          stateAfterTurnSnapshot: captureNarrativeCheckpoint(state)
        }
      })
    );
    saveState(state);
    return openingDialogue;
  }, {
    ...contextOptions,
    contextId: getDiscordConversationContextId(channelId)
  });
}

async function startSessionFromDiscord(
  channelId,
  userInfo,
  requestedRoleCardNumber = 0,
  requestedOpeningNumber = null,
  contextOptions = {}
) {
  return withStateLock(async () => {
    const roleCardNumber = normalizeDiscordRoleCardNumber(requestedRoleCardNumber, { allowCurrent: true });
    if (roleCardNumber === null) {
      return { ok: false, error: "角色卡編號必須是 0 或正整數。" };
    }
    let requestedCard = null;
    if (roleCardNumber > 0) {
      requestedCard = getDiscordRoleCardByNumber(state.roleCards, roleCardNumber);
      if (!requestedCard) {
        const cardCount = Array.isArray(state.roleCards) ? state.roleCards.length : 0;
        return {
          ok: false,
          error: cardCount > 0
            ? `找不到角色卡 ${roleCardNumber}，目前可用編號為 1 至 ${cardCount}。`
            : "目前沒有可使用的角色卡。"
        };
      }
    }

    const card = requestedCard || getActiveRoleCard(state);
    const useAssistant = !requestedCard && hasActiveAssistantTarget(state);
    if (!card && !useAssistant) {
      return {
        ok: false,
        error: "尚未選擇角色卡或助手模式。請先到網頁建立角色卡，或啟用助手。"
      };
    }
    const hasRequestedOpening = requestedOpeningNumber !== null && requestedOpeningNumber !== undefined;
    if (useAssistant && hasRequestedOpening) {
      return { ok: false, error: "助手模式沒有角色卡開場，請不要輸入 opening。" };
    }

    let selectedOpening = null;
    if (card) {
      const openings = normalizeRoleCardOpeningDialogues(card.openingDialogues, card.openingDialogue)
        .filter((entry) => safeText(entry.content));
      const openingNumber = hasRequestedOpening
        ? normalizeDiscordRoleCardNumber(requestedOpeningNumber)
        : getDefaultDiscordOpeningNumber(card);
      if (!openingNumber || !openings[openingNumber - 1]) {
        return {
          ok: false,
          error: openings.length > 0
            ? `找不到開場 ${hasRequestedOpening ? requestedOpeningNumber : openingNumber}，這張角色卡可用開場為 1 至 ${openings.length}。`
            : "這張角色卡沒有可使用的開場內容。"
        };
      }
      selectedOpening = openings[openingNumber - 1];
    }

    if (!getPrimaryChatApiKey()) {
      return { ok: false, error: "目前對話 API 供應商沒有已設定的 Key，請先到環境設定填寫。" };
    }

    if (requestedCard) {
      state.activeRoleCardId = requestedCard.id;
      state.activeAssistantMode = null;
    }
    state.selectedOpeningDialogueId = selectedOpening?.id || "";
    state.aiSessionStarted = true;
    state.pendingOpeningBroadcast = false;
    state.lastDiscordChannelId = channelId;
    resetDiscordPlayerAssignments(state, channelId);
    state.activeSavedSessionId = null;
    resetConversationProgress(state, {
      resetTimeTracking: !useAssistant
    });
    state.roleCardRuntimeState = {};
    resetGeneratedBackendContextPreservingManual(state);
    if (useAssistant) {
      const assistant = getActiveAssistantCard(state);
      const openingMessage = appendAssistantOpeningMessage(state, assistant, {
        platform: "discord",
        discordChannelId: channelId,
        discordUserId: userInfo.userId,
        discordUserName: userInfo.userName
      });
      saveState(state);
      recordConversationStart("discord");
      return {
        ok: true,
        openingDialogue: openingMessage?.content || `${getActiveAssistantName(state)} 已啟用，請直接輸入你的需求。`,
        roleCardName: getActiveAssistantName(state)
      };
    }

    const resolvedUserName = resolveUserDisplayName(state.userProfile, userInfo.userName);
    const openingDialogue = injectUserPlaceholder(selectedOpening?.content, resolvedUserName, card.name);
    updateTimeTrackingFromText(state, openingDialogue, {
      allowBareTimeExpressions: true
    });
    appendConversationMessage(
      createMessageRecord({
        role: "assistant",
        content: openingDialogue,
        source: "opening",
        extra: {
          roleCardId: card.id,
          platform: "discord",
          discordChannelId: channelId,
          discordUserId: userInfo.userId,
          discordUserName: userInfo.userName,
          stateAfterTurnSnapshot: captureNarrativeCheckpoint(state)
        }
      })
    );

    saveState(state);
    recordConversationStart("discord");
    return {
      ok: true,
      openingDialogue,
      roleCardName: card.name
    };
  }, {
    ...contextOptions,
    contextId: getDiscordConversationContextId(channelId)
  });
}

function buildDiscordStatusText() {
  const activeConfig = getActiveModularPromptConfig(state);
  const playerState = normalizeDiscordPlayerState(state.discordPlayers);
  const playerLines = Object.entries(playerState.assignments)
    .map(([userId, slot]) => `${slot}: <@${userId}>`);
  const lines = [
    `${discordSystemText("Discord連線: ")}${discordSystemText(discordConnected ? "已連線" : "未連線")}`,
    discordSystemText("主對話: /ai_start 後，該頻道可直接輸入對話"),
    discordSystemText("玩家座位: /player_set number:2"),
    `${discordSystemText("AI狀態: ")}${discordSystemText(state.aiSessionStarted ? "已開始" : "未開始")}`,
    `${discordSystemText("生成狀態: ")}${discordSystemText(isActiveGenerationRunning(getCurrentConversationContextId()) ? "生成中，可用 /stop 停止" : "閒置")}`,
    `${discordSystemText("自動對話頻道: ")}${state.lastDiscordChannelId ? `<#${state.lastDiscordChannelId}>` : discordSystemText("未指定")}`,
    `${discordSystemText("對話設定: 正式模式（API輸出模型=")}${getChatApiModel("reasoner_history_chat")}${discordSystemText("｜目前模式上下文=")}${normalizeDialogueContextRounds(activeConfig?.dialogueContextRounds)}${discordSystemText(" 輪｜模型內容=")}${discordSystemText(isContextCompressionEnabled(state) ? "啟用" : "停用")}${discordSystemText("）")}`,
    `${discordSystemText("目前模式: ")}${discordSystemText(getCurrentConversationTargetLabel(state))}`,
    `${discordSystemText("待播開場: ")}${discordSystemText(state.pendingOpeningBroadcast ? "是" : "否")}`,
    `${discordSystemText("玩家分配: ")}${playerLines.length > 0 ? playerLines.join("｜") : discordSystemText("尚未分配")}`
  ];
  return lines.join("\n");
}

async function sendDiscordRoleCardBrowser(interaction) {
  const payload = await withStateLock(() => {
    const roleCardNumber = getInitialDiscordRoleCardNumber(state);
    return buildDiscordRoleCardBrowserPayload(
      state,
      roleCardNumber,
      getInitialDiscordOpeningNumber(state, roleCardNumber),
      getUiLanguage()
    );
  }, getDiscordConversationContextOptions(interaction));
  await interaction.reply({
    ...payload,
    flags: MessageFlags.Ephemeral
  });
}

async function handleDiscordRoleCardBrowserButton(interaction) {
  const target = parseDiscordRoleCardBrowserCustomId(interaction.customId);
  if (!target) {
    return false;
  }
  const payload = await withStateLock(() => buildDiscordRoleCardBrowserPayload(
    state,
    target.cardNumber,
    target.openingNumber,
    getUiLanguage()
  ), getDiscordConversationContextOptions(interaction));
  await interaction.update(payload);
  return true;
}

function getDiscordArchiveBrowserPayload(sessionId = "") {
  const ordered = getDiscordArchiveSessionsNewestFirst(state.savedSessions);
  if (!ordered.length) {
    return buildDiscordArchiveBrowserPayload({ sessions: [], language: getUiLanguage() });
  }
  const requestedId = safeText(sessionId);
  const session = ordered.find((item) => safeText(item?.id) === requestedId) || ordered[0];
  const detail = buildSavedSessionDetail(session);
  return buildDiscordArchiveBrowserPayload({
    sessions: state.savedSessions,
    sessionId: session.id,
    conversation: detail.conversation,
    language: getUiLanguage()
  });
}

async function handleDiscordArchiveBrowserButton(interaction) {
  const sessionId = parseDiscordArchiveBrowserCustomId(interaction.customId);
  if (!sessionId) {
    return false;
  }
  if (!getSavedSessionById(state, sessionId)) {
    await interaction.update({ components: [] });
    await safeSendInteractionText(interaction, discordSystemText("這個對話存檔已不存在。"), { ephemeral: true });
    return true;
  }
  await interaction.update(getDiscordArchiveBrowserPayload(sessionId));
  return true;
}

function cancelDiscordArchiveReplays(userId = "", channelId = "") {
  const normalizedUserId = safeText(userId);
  const normalizedChannelId = safeText(channelId);
  for (const [token, replay] of activeDiscordArchiveReplays.entries()) {
    if (
      (!normalizedUserId || safeText(replay.userId) === normalizedUserId) &&
      (!normalizedChannelId || safeText(replay.channelId) === normalizedChannelId)
    ) {
      activeDiscordArchiveReplays.delete(token);
    }
  }
}

function createDiscordArchiveReplay({ sessionId, nextOffset, userId, channelId }) {
  const now = Date.now();
  for (const [storedToken, replay] of activeDiscordArchiveReplays.entries()) {
    if (Number(replay.expiresAt) <= now) {
      activeDiscordArchiveReplays.delete(storedToken);
    }
  }
  const token = newId("archive");
  activeDiscordArchiveReplays.set(token, {
    sessionId: safeText(sessionId),
    nextOffset: Math.max(0, Number.parseInt(nextOffset, 10) || 0),
    userId: safeText(userId),
    channelId: safeText(channelId),
    expiresAt: now + DISCORD_ARCHIVE_REPLAY_TTL_MS
  });
  return token;
}

async function sendDiscordArchivePublicChunks(interaction, text, components = [], { fromButton = false } = {}) {
  const chunks = splitForDiscord(text, 1800);
  const payloadFor = (content, index) => ({
    content: content || " ",
    components: index === chunks.length - 1 ? components : [],
    allowedMentions: { parse: [] }
  });

  if (fromButton) {
    await interaction.update({ components: [] });
    for (let index = 0; index < chunks.length; index += 1) {
      await interaction.followUp(payloadFor(chunks[index], index));
    }
    return;
  }

  if (interaction.deferred && !interaction.replied && interaction.ephemeral) {
    // Complete the private defer before publishing follow-ups with different visibility.
    await interaction.editReply({ content: discordSystemText("存檔已載入。"), allowedMentions: { parse: [] } });
    for (let index = 0; index < chunks.length; index += 1) {
      await interaction.followUp(payloadFor(chunks[index], index));
    }
    return;
  }

  const firstPayload = payloadFor(chunks[0], 0);
  if (interaction.deferred && !interaction.replied) {
    await interaction.editReply(firstPayload);
  } else if (!interaction.replied) {
    await interaction.reply(firstPayload);
  } else {
    await interaction.followUp(firstPayload);
  }
  for (let index = 1; index < chunks.length; index += 1) {
    await interaction.followUp(payloadFor(chunks[index], index));
  }
}

function loadDiscordArchiveIntoCurrentChannel(sessionId, archiveNumber, channelId = "") {
  const session = getSavedSessionById(state, sessionId);
  if (!session) {
    return null;
  }
  const detail = buildSavedSessionDetail(session);
  const loaded = loadSavedSessionIntoRuntime(state, session.id);
  if (!loaded) {
    return null;
  }
  const canContinue = Boolean(state.aiSessionStarted && hasActiveConversationTarget(state));
  const normalizedChannelId = safeText(channelId);
  if (canContinue) {
    state.lastDiscordChannelId = normalizedChannelId;
    state.discordPlayers = {
      ...normalizeDiscordPlayerState(state.discordPlayers),
      channelId: normalizedChannelId,
      updatedAt: nowIso()
    };
  }
  saveState(state);
  return {
    session: buildSavedSessionSummary(loaded),
    conversation: detail.conversation,
    number: archiveNumber,
    canContinue
  };
}

function buildDiscordArchiveLoadedHeader(result, mode) {
  const sessionName = safeText(result.session?.name)
    ? discordSystemText(result.session.name)
    : discordSystemText("未命名存檔");
  const lines = [
    `**${discordSystemText("已載入對話存檔")} ${result.number}：${sessionName}**`,
    discordSystemText(mode === 0
      ? "以下從開場開始回放；實際對話狀態已位於存檔末端。"
      : "以下是存檔最後五回合，可以直接繼續對話。")
  ];
  if (!result.canContinue) {
    lines.push(discordSystemText("原角色卡或助手已不存在；目前只能回放，請先在網頁重新選擇角色或使用 `/ai_start`。"));
  }
  return lines.join("\n").trim();
}

async function handleDiscordArchiveReplayButton(interaction) {
  const token = parseDiscordArchiveReplayCustomId(interaction.customId);
  if (!token) {
    return false;
  }
  const replay = activeDiscordArchiveReplays.get(token);
  if (
    !replay ||
    Number(replay.expiresAt) <= Date.now() ||
    safeText(replay.userId) !== safeText(interaction.user?.id) ||
    safeText(replay.channelId) !== safeText(interaction.channelId)
  ) {
    activeDiscordArchiveReplays.delete(token);
    await interaction.update({ components: [] });
    await safeSendInteractionText(interaction, discordSystemText("這次存檔回放已結束，請重新使用 `/archive_return`。"), { ephemeral: true });
    return true;
  }

  const session = getSavedSessionById(state, replay.sessionId);
  if (!session) {
    activeDiscordArchiveReplays.delete(token);
    await interaction.update({ components: [] });
    await safeSendInteractionText(interaction, discordSystemText("這個對話存檔已不存在。"), { ephemeral: true });
    return true;
  }
  const detail = buildSavedSessionDetail(session);
  const page = buildDiscordArchiveReplayPage(detail.conversation, replay.nextOffset, getUiLanguage());
  const components = page.hasMore ? buildDiscordArchiveContinueComponents(token, getUiLanguage()) : [];
  if (page.hasMore) {
    replay.nextOffset = page.nextOffset;
  } else {
    activeDiscordArchiveReplays.delete(token);
  }
  const text = page.hasMore ? page.text : `${page.text}\n\n**${discordSystemText("已到存檔末端。")}**`;
  await sendDiscordArchivePublicChunks(interaction, text, components, { fromButton: true });
  return true;
}

function isActiveDiscordAutoChatChannel(messageOrChannelId) {
  const channelId = typeof messageOrChannelId === "string"
    ? messageOrChannelId
    : messageOrChannelId?.channelId;
  const activeContextChannelId = getConversationContextChannelId(getCurrentConversationContextId());
  return Boolean(
    state.aiSessionStarted &&
    hasActiveConversationTarget(state) &&
    activeContextChannelId &&
    safeText(channelId) === activeContextChannelId
  );
}

function getNextAvailableDiscordPlayerSlot(assignments = {}) {
  const usedNumbers = new Set(
    Object.values(assignments)
      .map((slot) => safeText(slot).match(/^user(\d+)$/u)?.[1])
      .filter(Boolean)
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value) && value > 0)
  );
  let index = 1;
  while (usedNumbers.has(index)) {
    index += 1;
  }
  return `user${index}`;
}

function setDiscordPlayerAssignment(currentState, {
  channelId = "",
  userId = "",
  slot = "",
  uniqueSlot = true
} = {}) {
  const normalizedUserId = safeText(userId);
  if (!normalizedUserId) {
    return "";
  }
  const currentPlayerState = normalizeDiscordPlayerState(currentState.discordPlayers);
  const assignments = { ...currentPlayerState.assignments };
  const normalizedSlot = normalizeDiscordPlayerSlot(slot) || getNextAvailableDiscordPlayerSlot(assignments);

  if (uniqueSlot) {
    Object.entries(assignments).forEach(([assignedUserId, assignedSlot]) => {
      if (assignedUserId !== normalizedUserId && assignedSlot === normalizedSlot) {
        delete assignments[assignedUserId];
      }
    });
  }

  assignments[normalizedUserId] = normalizedSlot;
  currentState.discordPlayers = {
    channelId: safeText(channelId) || currentPlayerState.channelId || safeText(currentState.lastDiscordChannelId),
    assignments,
    updatedAt: nowIso()
  };
  return normalizedSlot;
}

function ensureDiscordPlayerAssignmentForTurn(currentState, extra = {}) {
  const guildId = safeText(extra.discordGuildId || extra.guildId);
  const channelId = safeText(extra.discordChannelId || extra.channelId);
  const userId = safeText(extra.discordUserId || extra.userId);
  if (!guildId || !channelId || !userId || !isActiveDiscordAutoChatChannel(channelId)) {
    return { ...extra };
  }

  const playerState = normalizeDiscordPlayerState(currentState.discordPlayers);
  const existingSlot = normalizeDiscordPlayerSlot(playerState.assignments[userId]);
  const discordPlayerSlot = existingSlot ||
    setDiscordPlayerAssignment(currentState, { channelId, userId });
  return {
    ...extra,
    discordPlayerSlot
  };
}

async function setDiscordPlayerSlotFromCommand({
  channelId = "",
  guildId = "",
  userId = "",
  slot = "",
  contextOptions = {}
} = {}) {
  return withStateLock(async () => {
    if (!safeText(guildId)) {
      return { ok: false, error: "/player_set 只在伺服器頻道中使用。" };
    }
    if (!state.aiSessionStarted || !hasActiveConversationTarget(state)) {
      return { ok: false, error: "尚未開始。請先使用 /ai_start。" };
    }
    if (!isActiveDiscordAutoChatChannel(channelId)) {
      return { ok: false, error: "這個頻道尚未啟用對話。請先在此頻道使用 /ai_start。" };
    }
    const normalizedSlot = normalizeDiscordPlayerSlot(slot);
    if (!normalizedSlot || normalizedSlot === MODEL_APPEND_PLAYER_OTHER) {
      return { ok: false, error: "請提供有效玩家編號，例如 /player_set 2。" };
    }
    const playerSlot = setDiscordPlayerAssignment(state, {
      channelId,
      userId,
      slot: normalizedSlot,
      uniqueSlot: false
    });
    saveState(state);
    return { ok: true, playerSlot };
  }, {
    ...contextOptions,
    contextId: getDiscordConversationContextId(channelId)
  });
}

async function processDiscordChatTurn({
  channel,
  channelId,
  guildId = "",
  userId,
  userName,
  userAvatarUrl = "",
  discordMessageId,
  userContent,
  images = [],
  contextOptions = {}
}) {
  cancelDiscordArchiveReplays(userId, channelId);
  const stopTyping = startTypingIndicator(channel);
  try {
    const pendingOpening = await consumePendingOpening(channelId, userName, contextOptions);
    const result = await runConversationTurn({
      content: userContent,
      images,
      source: "discord",
      contextOptions: {
        ...contextOptions,
        contextId: getDiscordConversationContextId(channelId)
      },
      extra: {
        platform: "discord",
        discordChannelId: channelId,
        discordGuildId: guildId,
        discordUserId: userId,
        discordUserName: userName,
        discordUserAvatarUrl: userAvatarUrl,
        discordMessageId
      }
    });

    return {
      pendingOpening: discordSystemText(pendingOpening),
      replyText: formatAssistantMessageForUserDisplay(result.assistantMessage),
      assistantMessage: result.assistantMessage,
      failed: result.failed
    };
  } finally {
    stopTyping();
  }
}

function resolveQqStartTarget(requestedRoleCardNumber = 0) {
  const roleCardNumber = normalizeDiscordRoleCardNumber(requestedRoleCardNumber, { allowCurrent: true });
  if (roleCardNumber === null) {
    return { error: "角色卡編號必須是 0 或正整數。" };
  }
  if (roleCardNumber > 0) {
    const card = getDiscordRoleCardByNumber(state.roleCards, roleCardNumber);
    if (!card) {
      return {
        error: state.roleCards.length > 0
          ? `找不到角色卡 ${roleCardNumber}，目前可用編號為 1 至 ${state.roleCards.length}。`
          : "目前沒有可使用的角色卡。"
      };
    }
    return { card, assistant: null };
  }

  let card = getActiveRoleCard(state);
  let assistant = getActiveAssistantCard(state);
  if (!card && !assistant && displacedWebConversationContext?.snapshot) {
    const webSnapshot = displacedWebConversationContext.snapshot;
    assistant = getAssistantCardById(state, normalizeAssistantMode(webSnapshot.activeAssistantMode));
    card = assistant
      ? null
      : state.roleCards.find((item) => item.id === safeText(webSnapshot.activeRoleCardId)) || null;
  }
  if (!card && !assistant) {
    return { error: "尚未選擇角色卡或助手。請先到網頁選擇，或輸入 !ai_start 角色卡編號。" };
  }
  return { card, assistant };
}

function startQqSessionLocked({
  contextId,
  userOpenId,
  userName,
  requestedRoleCardNumber = 0,
  requestedOpeningNumber = null
} = {}) {
  const target = resolveQqStartTarget(requestedRoleCardNumber);
  if (target.error) {
    return { ok: false, error: target.error };
  }
  const { card, assistant } = target;
  const hasRequestedOpening = requestedOpeningNumber !== null && requestedOpeningNumber !== undefined;
  if (assistant && hasRequestedOpening) {
    return { ok: false, error: "助手模式沒有角色卡開場，請不要輸入開場編號。" };
  }

  let selectedOpening = null;
  if (card) {
    const openings = normalizeRoleCardOpeningDialogues(card.openingDialogues, card.openingDialogue)
      .filter((entry) => safeText(entry.content));
    if (openings.length > 0) {
      const openingNumber = hasRequestedOpening
        ? normalizeDiscordRoleCardNumber(requestedOpeningNumber)
        : getDefaultDiscordOpeningNumber(card);
      if (!openingNumber || !openings[openingNumber - 1]) {
        return {
          ok: false,
          error: `找不到開場 ${hasRequestedOpening ? requestedOpeningNumber : openingNumber}，這張角色卡可用開場為 1 至 ${openings.length}。`
        };
      }
      selectedOpening = openings[openingNumber - 1];
    } else if (hasRequestedOpening) {
      return { ok: false, error: "這張角色卡沒有可選擇的開場內容。" };
    }
  }

  if (!getPrimaryChatApiKey()) {
    return { ok: false, error: "目前對話 API 供應商沒有已設定的 Key，請先到環境設定填寫。" };
  }

  state.activeRoleCardId = card?.id || null;
  state.activeAssistantMode = assistant?.id || null;
  state.aiSessionStarted = true;
  state.pendingOpeningBroadcast = false;
  state.selectedOpeningDialogueId = selectedOpening?.id || "";
  state.lastDiscordChannelId = "";
  state.activeSavedSessionId = null;
  resetDiscordPlayerAssignments(state, "");
  resetConversationProgress(state, { resetTimeTracking: !assistant });
  state.roleCardRuntimeState = {};
  resetGeneratedBackendContextPreservingManual(state);

  if (assistant) {
    const openingMessage = appendAssistantOpeningMessage(state, assistant, {
      platform: "qq",
      qqUserOpenId: userOpenId,
      qqUserName: userName
    });
    saveState(state);
    recordConversationStart("qq");
    return {
      ok: true,
      openingDialogue: openingMessage?.content || "",
      targetName: assistant.name
    };
  }

  const resolvedUserName = resolveUserDisplayName(state.userProfile, userName);
  const openingDialogue = injectUserPlaceholder(selectedOpening?.content, resolvedUserName, card.name);
  if (openingDialogue) {
    updateTimeTrackingFromText(state, openingDialogue, { allowBareTimeExpressions: true });
    appendConversationMessage(createMessageRecord({
      role: "assistant",
      content: openingDialogue,
      source: "opening",
      extra: {
        roleCardId: card.id,
        platform: "qq",
        qqUserOpenId: userOpenId,
        qqUserName: userName,
        stateAfterTurnSnapshot: captureNarrativeCheckpoint(state)
      }
    }));
  }
  saveState(state);
  recordConversationStart("qq");
  return { ok: true, openingDialogue, targetName: card.name };
}

async function startQqSession(options = {}) {
  const contextId = getQqConversationContextId(options.userOpenId);
  return withStateLock(() => startQqSessionLocked({ ...options, contextId }), {
    ...options.contextOptions,
    contextId
  });
}

async function ensureQqConversationStarted({ userOpenId, userName, contextOptions = {} } = {}) {
  const contextId = getQqConversationContextId(userOpenId);
  return withStateLock(() => {
    if (state.aiSessionStarted && hasActiveConversationTarget(state)) {
      return { ok: true, openingDialogue: "" };
    }
    return startQqSessionLocked({ contextId, userOpenId, userName });
  }, {
    ...contextOptions,
    contextId
  });
}

async function readQqImageAttachments(attachments = []) {
  const normalized = (Array.isArray(attachments) ? attachments : [])
    .filter((attachment) => isSupportedChatImageAttachment(attachment))
    .map((attachment, index) => ({
      url: safeText(attachment.url),
      name: safeText(attachment.filename || attachment.name) || `qq-image-${index + 1}`,
      filename: safeText(attachment.filename || attachment.name),
      contentType: safeText(attachment.content_type || attachment.contentType),
      size: Number(attachment.size || 0)
    }));
  return readDiscordImageAttachments(normalized);
}

function startQqTypingIndicator(client, userOpenId, replyToMessageId) {
  if (!client || !userOpenId || !replyToMessageId) {
    return () => {};
  }
  const tick = () => client.sendTyping({ userOpenId, replyToMessageId }).catch(() => {});
  void tick();
  const timer = setInterval(tick, 50_000);
  timer.unref?.();
  return () => clearInterval(timer);
}

function qqSystemText(value = "") {
  return localizeSystemText(value, getUiLanguage());
}

function parseQqPositiveInteger(value, fallback = null) {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function buildQqCurrentStatusText() {
  const targetName = getCurrentConversationTargetLabel(state);
  const totalTurns = normalizeTurnState(state.turnState, state).totalUserTurns;
  return [
    `${qqSystemText("目前角色：")}${qqSystemText(targetName)}`,
    `${qqSystemText("故事狀態：")}${qqSystemText(state.aiSessionStarted ? "已開始" : "未開始")}`,
    `${qqSystemText("目前回合：")}${totalTurns}`
  ].join("\n");
}

function buildQqRoleCardListText(pageInput = 1) {
  const pageSize = 10;
  const cards = Array.isArray(state.roleCards) ? state.roleCards : [];
  if (cards.length === 0) {
    return qqSystemText("目前沒有角色卡，請先到網頁建立或匯入角色卡。");
  }
  const pageCount = Math.max(1, Math.ceil(cards.length / pageSize));
  const page = Math.min(Math.max(1, pageInput), pageCount);
  const start = (page - 1) * pageSize;
  const lines = [
    `${qqSystemText("角色卡列表")} ${page} / ${pageCount}`,
    ...cards.slice(start, start + pageSize).map((card, index) => {
      const number = start + index + 1;
      const openingCount = normalizeRoleCardOpeningDialogues(card.openingDialogues, card.openingDialogue)
        .filter((entry) => safeText(entry.content)).length;
      const current = card.id === state.activeRoleCardId ? ` ${qqSystemText("（目前使用）")}` : "";
      const cardName = safeText(card.name) ? qqSystemText(card.name) : qqSystemText("未命名角色卡");
      return `${number}. ${cardName}${current} · ${qqSystemText("開場")} ${openingCount}`;
    }),
    qqSystemText("開始方式：!ai_start 角色卡編號 開場編號")
  ];
  if (pageCount > 1) {
    lines.push(`${qqSystemText("換頁：!ai_status 2 頁數（1 至")} ${pageCount}）`);
  }
  return lines.join("\n");
}

function buildQqArchivePageText(conversation = [], { latest = false } = {}) {
  const transcript = buildDiscordArchiveTranscript(conversation);
  const startOffset = latest ? Math.max(0, transcript.rounds.length - 5) : 0;
  const rounds = transcript.rounds.slice(startOffset, startOffset + 5);
  const blocks = [];
  if (!latest) {
    transcript.openings.forEach((message) => {
      blocks.push(`${qqSystemText("開場白")}\n${safeText(message.content) ? qqSystemText(message.content) : qqSystemText("（空白訊息）")}`);
    });
  }
  rounds.forEach((round, index) => {
    const turnNumber = Number(round.user?.turnNumber ?? round.user?.extra?.turnNumber) || startOffset + index + 1;
    const messages = [
      `${qqSystemText(`使用者｜第 ${turnNumber} 回合`)}\n${safeText(round.user?.content) ? qqSystemText(round.user.content) : qqSystemText("（空白訊息）")}`
    ];
    if (round.assistant) {
      messages.push(`${qqSystemText("AI")}\n${safeText(round.assistant.content) ? qqSystemText(round.assistant.content) : qqSystemText("（空白訊息）")}`);
    }
    blocks.push(messages.join("\n\n"));
  });
  return blocks.join("\n\n────────\n\n") || qqSystemText("這個存檔沒有可回放的文字對話。");
}

function buildQqArchivePreviewText(archiveNumber = 1) {
  const resolved = getDiscordArchiveByNumber(state.savedSessions, archiveNumber);
  if (!resolved) {
    const total = Array.isArray(state.savedSessions) ? state.savedSessions.length : 0;
    return {
      ok: false,
      error: total > 0
        ? `${qqSystemText("找不到存檔")} ${archiveNumber}，${qqSystemText("目前可用編號為 1 至")} ${total}。`
        : qqSystemText("目前沒有對話存檔。")
    };
  }
  const detail = buildSavedSessionDetail(resolved.session);
  return {
    ok: true,
    text: [
      `${qqSystemText("對話存檔")} ${resolved.number} / ${state.savedSessions.length}`,
      `${qqSystemText("名稱：")}${safeText(detail.name) ? qqSystemText(detail.name) : qqSystemText("未命名存檔")}`,
      `${qqSystemText("角色：")}${safeText(detail.roleCardName) ? qqSystemText(detail.roleCardName) : qqSystemText("未指定角色")}`,
      `${qqSystemText("最後對話：")}\n${buildQqArchivePageText(detail.conversation, { latest: true })}`,
      `${qqSystemText("從最後繼續：")}!archive_return 1 ${resolved.number}`,
      `${qqSystemText("查看開頭：")}!archive_return 0 ${resolved.number}`
    ].join("\n\n")
  };
}

async function handleQqTextCommand(command, { userOpenId, userName, qqMessageId, contextOptions }) {
  const reply = (content) => activeQqBotClient.sendText({
    userOpenId,
    content,
    replyToMessageId: qqMessageId
  });
  if (!command.known) {
    await reply(`${qqSystemText("未知的 QQ 指令。")}\n\n${qqSystemText(buildQqHelpText())}`);
    return;
  }
  if (command.name === "help") {
    await reply(qqSystemText(buildQqHelpText()));
    return;
  }

  const contextId = getQqConversationContextId(userOpenId);
  if (command.name === "stop") {
    const result = stopConversationGeneration(contextId);
    await reply(qqSystemText(getStopActionMessage(result)));
    return;
  }
  if (command.name === "close") {
    requestStopActiveGeneration(contextId);
    const result = await withStateLock(() => deleteConversationContext(state, contextId));
    await reply(qqSystemText(result.ok
      ? "已關閉並刪除目前 QQ 故事；已建立的對話存檔仍然保留。"
      : result.error));
    return;
  }
  if (command.name === "ai_start") {
    const roleCardNumber = command.args[0] === undefined ? 0 : Number(command.args[0]);
    const openingNumber = command.args[1] === undefined ? null : Number(command.args[1]);
    requestStopActiveGeneration(contextId);
    const result = await startQqSession({
      userOpenId,
      userName,
      requestedRoleCardNumber: roleCardNumber,
      requestedOpeningNumber: openingNumber,
      contextOptions
    });
    if (!result.ok) {
      await reply(qqSystemText(result.error));
      return;
    }
    await reply(result.openingDialogue
      ? qqSystemText(result.openingDialogue)
      : `${qqSystemText("已開始：")}${qqSystemText(result.targetName)}`);
    return;
  }
  if (command.name === "ai_status") {
    const mode = Number(command.args[0] ?? 1);
    if (![1, 2].includes(mode)) {
      await reply(qqSystemText("請輸入 !ai_status 1 查看狀態，或 !ai_status 2 [頁數] 查看角色卡。"));
      return;
    }
    const text = await withStateLock(() => mode === 1
      ? buildQqCurrentStatusText()
      : buildQqRoleCardListText(parseQqPositiveInteger(command.args[1], 1) || 1), contextOptions);
    await reply(text);
    return;
  }
  if (command.name === "archive") {
    const action = Number(command.args[0]);
    if (![0, 1].includes(action)) {
      await reply(qqSystemText("請輸入 !archive 0 [名稱] 保存，或 !archive 1 [存檔編號] 查看存檔。"));
      return;
    }
    if (action === 0) {
      const inputName = safeText(command.rawArguments.replace(/^\S+\s*/u, ""));
      const defaultName = `${qqSystemText("對話存檔")} ${new Date().toLocaleString(getUiLanguage() === "zh-Hans" ? "zh-CN" : "zh-Hant")}`;
      const created = await withStateLock(() => {
        const session = createSavedSessionFromCurrentState(state, inputName || defaultName);
        saveState(state);
        return buildSavedSessionSummary(session);
      }, contextOptions);
      await reply(`${qqSystemText("已保存對話存檔：")}${qqSystemText(created.name)}`);
      return;
    }
    const archiveNumber = parseQqPositiveInteger(command.args[1], 1);
    if (!archiveNumber) {
      await reply(qqSystemText("存檔編號必須是 1 以上的整數。"));
      return;
    }
    const preview = await withStateLock(() => buildQqArchivePreviewText(archiveNumber), contextOptions);
    await reply(preview.ok ? preview.text : preview.error);
    return;
  }
  if (command.name === "archive_return") {
    const mode = Number(command.args[0]);
    const archiveNumber = parseQqPositiveInteger(command.args[1]);
    if (![0, 1].includes(mode) || !archiveNumber) {
      await reply(qqSystemText("請輸入 !archive_return <0|1> <存檔編號>。"));
      return;
    }
    requestStopActiveGeneration(contextId);
    const loaded = await withStateLock(() => {
      const resolved = getDiscordArchiveByNumber(state.savedSessions, archiveNumber);
      if (!resolved) {
        return null;
      }
      const detail = buildSavedSessionDetail(resolved.session);
      const session = loadSavedSessionIntoRuntime(state, resolved.session.id);
      if (!session) {
        return null;
      }
      state.lastDiscordChannelId = "";
      resetDiscordPlayerAssignments(state, "");
      saveState(state);
      return {
        session: buildSavedSessionSummary(session),
        conversation: detail.conversation,
        canContinue: Boolean(state.aiSessionStarted && hasActiveConversationTarget(state))
      };
    }, contextOptions);
    if (!loaded) {
      await reply(qqSystemText("找不到指定的對話存檔。"));
      return;
    }
    const lines = [
      `${qqSystemText("已載入對話存檔：")}${qqSystemText(loaded.session.name)}`,
      qqSystemText(mode === 0
        ? "以下顯示開場及最初五回合；故事狀態已位於存檔末端。"
        : "以下顯示最後五回合，可以直接繼續對話。"),
      buildQqArchivePageText(loaded.conversation, { latest: mode === 1 })
    ];
    if (!loaded.canContinue) {
      lines.push(qqSystemText("原角色卡或助手已不存在；請先使用 !ai_start 選擇角色。"));
    }
    await reply(lines.filter(Boolean).join("\n\n"));
  }
}

async function handleQqC2cMessage(message = {}) {
  const userOpenId = safeText(message.author?.user_openid);
  const qqMessageId = safeText(message.id);
  if (!userOpenId || !qqMessageId || !activeQqBotClient) {
    return;
  }
  const userName = `QQ ${userOpenId.slice(0, 8)}`;
  const contextOptions = getQqConversationContextOptions({ userOpenId, userName });
  const command = parseQqTextCommand(message.content);
  if (command) {
    await handleQqTextCommand(command, {
      userOpenId,
      userName,
      qqMessageId,
      contextOptions
    });
    return;
  }
  const images = await readQqImageAttachments(message.attachments);
  const content = safeText(message.content) || (images.length > 0 ? DEFAULT_IMAGE_ONLY_USER_CONTENT : "");
  if (!content) {
    await activeQqBotClient.sendText({
      userOpenId,
      content: qqSystemText("請輸入對話內容，或附加 PNG、JPEG、WebP、GIF 圖片。"),
      replyToMessageId: qqMessageId
    });
    return;
  }

  const stopTyping = startQqTypingIndicator(activeQqBotClient, userOpenId, qqMessageId);
  try {
    const started = await ensureQqConversationStarted({ userOpenId, userName, contextOptions });
    if (!started.ok) {
      await activeQqBotClient.sendText({
        userOpenId,
        content: qqSystemText(started.error),
        replyToMessageId: qqMessageId
      });
      return;
    }
    if (started.openingDialogue) {
      await activeQqBotClient.sendText({
        userOpenId,
        content: qqSystemText(started.openingDialogue),
        replyToMessageId: qqMessageId
      });
    }

    const result = await runConversationTurn({
      content,
      images,
      source: "qq",
      contextOptions,
      extra: {
        platform: "qq",
        qqUserOpenId: userOpenId,
        qqUserName: userName,
        qqMessageId
      }
    });
    const failureText = getFailedConversationReplyText(result);
    const replyText = failureText || formatAssistantMessageForUserDisplay(result.assistantMessage);
    if (replyText) {
      await activeQqBotClient.sendText({
        userOpenId,
        content: qqSystemText(replyText),
        replyToMessageId: qqMessageId
      });
    }
  } finally {
    stopTyping();
  }
}

async function handleDiscordChat(message, userContent) {
  const chatInput = await buildDiscordChatInput(userContent, message.attachments);
  if (!chatInput.content) {
    await message.reply(discordSystemText("請輸入對話內容，或附加 .txt／圖片檔。支援 PNG、JPEG、WebP 與 GIF。"));
    return;
  }

  const turn = await processDiscordChatTurn({
    channel: message.channel,
    channelId: message.channelId,
    guildId: message.guildId,
    userId: message.author.id,
    userName: message.author.username,
    userAvatarUrl: getDiscordUserAvatarUrl(message.author),
    discordMessageId: message.id,
    userContent: chatInput.content,
    images: chatInput.images,
    contextOptions: getDiscordConversationContextOptions(message)
  });

  const pendingOpening = turn.pendingOpening;
  if (pendingOpening) {
    await sendDiscordLongMessage(message, pendingOpening);
  }
  const failureText = getFailedConversationReplyText(turn);
  if (failureText) {
    await sendDiscordMessageError(message, failureText);
    return;
  }
  if (turn.replyText) {
    const sentMessages = await sendDiscordLongMessage(message, turn.replyText);
    await rememberDiscordReplyAndFeedback(
      turn.assistantMessage,
      sentMessages,
      getDiscordConversationContextOptions(message)
    );
  }
}

async function registerSlashCommands(discordClient) {
  const app = discordClient.application;
  if (!app) {
    return;
  }

  const language = getUiLanguage();
  const globalCommands = localizeDiscordSlashCommands(DISCORD_GLOBAL_SLASH_COMMANDS, language);

  try {
    await app.commands.set(globalCommands);
    console.log("Slash 指令已註冊到全域應用程式");
  } catch (error) {
    console.error("全域 Slash 指令註冊失敗：", error);
  }

  const guilds = Array.from(discordClient.guilds.cache.values());
  let clearedGuilds = 0;
  for (const guild of guilds) {
    try {
      await guild.commands.set([]);
      clearedGuilds += 1;
    } catch (error) {
      console.error(`Guild Slash 指令清理失敗（${guild.id}）：`, error);
    }
  }

  if (guilds.length > 0) {
    console.log(`已清除 ${clearedGuilds}/${guilds.length} 個 Discord 伺服器的重複 Slash 指令`);
  }
}

const recentDiscordUserInstallEvents = new Map();

function rememberDiscordUserInstallEvent({ userId, eventTimestamp }) {
  const now = Date.now();
  for (const [key, recordedAt] of recentDiscordUserInstallEvents) {
    if (now - recordedAt > 24 * 60 * 60 * 1000) {
      recentDiscordUserInstallEvents.delete(key);
    }
  }
  const key = `${userId}:${eventTimestamp || "unknown"}`;
  if (recentDiscordUserInstallEvents.has(key)) {
    return false;
  }
  recentDiscordUserInstallEvents.set(key, now);
  return true;
}

async function discordBotApiRequest(pathname, options = {}) {
  const response = await fetch(`https://discord.com/api/v10${pathname}`, {
    ...options,
    headers: {
      Authorization: `Bot ${DISCORD_BOT_TOKEN}`,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : {};
  if (!response.ok) {
    throw new Error(data?.message || `Discord API ${response.status}`);
  }
  return data;
}

async function sendDiscordUserInstallWelcome(authorization) {
  if (!DISCORD_BOT_TOKEN || !rememberDiscordUserInstallEvent(authorization)) {
    return;
  }
  const dmChannel = await discordBotApiRequest("/users/@me/channels", {
    method: "POST",
    body: JSON.stringify({ recipient_id: authorization.userId })
  });
  if (!dmChannel?.id) {
    throw new Error("Discord 未回傳私人頻道 ID。");
  }
  await discordBotApiRequest(`/channels/${dmChannel.id}/messages`, {
    method: "POST",
    body: JSON.stringify({ content: discordSystemText(DISCORD_USER_INSTALL_WELCOME_MESSAGE) })
  });
}

function canSendDiscordGuildWelcome(channel, member) {
  if (
    !channel ||
    !member ||
    ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type) ||
    typeof channel.send !== "function"
  ) {
    return false;
  }
  const permissions = channel.permissionsFor(member);
  return Boolean(
    permissions?.has(PermissionFlagsBits.ViewChannel) &&
    permissions.has(PermissionFlagsBits.SendMessages)
  );
}

async function findDiscordGuildWelcomeChannel(guild) {
  const member = guild.members.me || await guild.members.fetchMe();
  if (canSendDiscordGuildWelcome(guild.systemChannel, member)) {
    return guild.systemChannel;
  }
  const channels = await guild.channels.fetch();
  return Array.from(channels.values())
    .filter((channel) => canSendDiscordGuildWelcome(channel, member))
    .sort((left, right) => (left.rawPosition || 0) - (right.rawPosition || 0))[0] || null;
}

async function welcomeNewDiscordGuild(guild) {
  try {
    await guild.commands.set([]);
  } catch (error) {
    console.warn(`新 Discord 伺服器重複 Slash 指令清理失敗（${guild.id}）：${error.message || error}`);
  }

  const channel = await findDiscordGuildWelcomeChannel(guild);
  if (!channel) {
    console.warn(`Discord Bot 已加入伺服器 ${guild.id}，但找不到可發送歡迎訊息的文字頻道。`);
    return;
  }
  await channel.send(buildDiscordGuildWelcomeMessage(getDiscordClientId(), getUiLanguage()));
}

async function handleSlashCommand(interaction) {
  const name = interaction.commandName;

  if (name === "archive") {
    const action = interaction.options.getInteger("action");
    if (action !== 0 && action !== 1) {
      await safeSendInteractionText(interaction, discordSystemText("請選擇 0 保存目前對話，或選擇 1 瀏覽存檔。"), { ephemeral: true });
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (action === 0) {
      const inputName = safeText(interaction.options.getString("name"));
      const defaultName = `${discordSystemText("對話存檔")} ${new Date().toLocaleString(getUiLanguage() === "zh-Hans" ? "zh-CN" : "zh-Hant")}`;
      const created = await withStateLock(() => {
        const session = createSavedSessionFromCurrentState(state, inputName || defaultName);
        saveState(state);
        return buildSavedSessionSummary(session);
      }, getDiscordConversationContextOptions(interaction));
      await interaction.editReply({
        content: `${discordSystemText("已保存對話存檔：")}${discordSystemText(created.name)}`,
        allowedMentions: { parse: [] }
      });
      return;
    }
    await interaction.editReply(getDiscordArchiveBrowserPayload());
    return;
  }

  if (name === "archive_return") {
    const mode = interaction.options.getInteger("mode");
    const archiveNumber = interaction.options.getInteger("num");
    if (mode !== 0 && mode !== 1) {
      await safeSendInteractionText(interaction, discordSystemText("mode 只接受 0 從頭回放，或 1 從最後對話繼續。"), { ephemeral: true });
      return;
    }
    const resolved = getDiscordArchiveByNumber(state.savedSessions, archiveNumber);
    if (!resolved) {
      const total = Array.isArray(state.savedSessions) ? state.savedSessions.length : 0;
      const error = total > 0
        ? `找不到存檔 ${archiveNumber}，目前可用編號為 1 至 ${total}。`
        : "目前沒有對話存檔。";
      await safeSendInteractionText(interaction, discordSystemText(error), { ephemeral: true });
      return;
    }

    cancelDiscordArchiveReplays(interaction.user?.id, interaction.channelId);
    await interaction.deferReply();
    const result = await withStateLock(
      () => loadDiscordArchiveIntoCurrentChannel(
        resolved.session.id,
        resolved.number,
        interaction.channelId
      ),
      getDiscordConversationContextOptions(interaction)
    );
    if (!result) {
      await safeSendInteractionError(interaction, discordSystemText("這個對話存檔已不存在。"));
      return;
    }
    const header = buildDiscordArchiveLoadedHeader(result, mode);
    if (mode === 1) {
      const latestPage = buildDiscordArchiveLatestPage(result.conversation, getUiLanguage());
      await sendDiscordArchivePublicChunks(interaction, `${header}\n\n${latestPage.text}`);
      return;
    }

    const firstPage = buildDiscordArchiveReplayPage(result.conversation, 0, getUiLanguage());
    const token = firstPage.hasMore
      ? createDiscordArchiveReplay({
        sessionId: result.session.id,
        nextOffset: firstPage.nextOffset,
        userId: interaction.user?.id,
        channelId: interaction.channelId
      })
      : "";
    const components = token ? buildDiscordArchiveContinueComponents(token, getUiLanguage()) : [];
    const endText = firstPage.hasMore ? "" : `\n\n**${discordSystemText("已到存檔末端。")}**`;
    await sendDiscordArchivePublicChunks(
      interaction,
      `${header}\n\n${firstPage.text}${endText}`,
      components
    );
    return;
  }

  if (name === "ai_status") {
    const option = interaction.options.getInteger("num");
    if (option === 2) {
      await sendDiscordRoleCardBrowser(interaction);
      return;
    }
    if (option !== 1) {
      await safeSendInteractionText(interaction, discordSystemText("請選擇 1 查看狀態，或選擇 2 瀏覽角色卡。"), { ephemeral: true });
      return;
    }
    const statusText = await withStateLock(
      () => buildDiscordStatusText(),
      getDiscordConversationContextOptions(interaction)
    );
    await safeSendInteractionText(interaction, statusText, { ephemeral: true });
    return;
  }

  if (name === "stop") {
    const result = stopConversationGeneration(
      getDiscordConversationContextId(interaction.channelId)
    );
    await safeSendInteractionText(
      interaction,
      discordSystemText(getStopActionMessage(result)),
      { ephemeral: true }
    );
    return;
  }

  if (name === "close") {
    const contextId = getDiscordConversationContextId(interaction.channelId);
    requestStopActiveGeneration(contextId);
    cancelDiscordArchiveReplays("", interaction.channelId);
    const result = await withStateLock(() => deleteConversationContext(state, contextId));
    await safeSendInteractionText(
      interaction,
      discordSystemText(
        result.ok
          ? "已關閉並刪除目前頻道的故事；已建立的對話存檔仍然保留。"
          : result.error
      ),
      { ephemeral: true }
    );
    return;
  }

  if (name === "player_set") {
    const number = interaction.options.getInteger("number");
    const result = await setDiscordPlayerSlotFromCommand({
      channelId: interaction.channelId,
      guildId: interaction.guildId,
      userId: interaction.user.id,
      slot: String(number || ""),
      contextOptions: getDiscordConversationContextOptions(interaction)
    });
    await safeSendInteractionText(
      interaction,
      discordSystemText(result.ok ? `已把你設定為 ${result.playerSlot}` : result.error),
      { ephemeral: true }
    );
    return;
  }

  if (name === "reload") {
    const num = interaction.options.getInteger("num");
    const comment = safeText(interaction.options.getString("comment") || "");
    if (!interaction.deferred && !interaction.replied) {
      await interaction.deferReply();
    }
    cancelDiscordArchiveReplays(interaction.user?.id, interaction.channelId);
    const result = await rewriteRecentUserInput({
      num,
      comment,
      source: "discord",
      contextOptions: getDiscordConversationContextOptions(interaction),
      extra: {
        platform: "discord",
        discordChannelId: interaction.channelId,
        discordGuildId: interaction.guildId,
        discordUserId: interaction.user.id,
        discordUserName: interaction.user.username
      }
    });
    await deleteDiscordMessagesByIds(interaction.channel, result.removedDiscordReplyMessageIds || []);
    const replyText = formatAssistantMessageForUserDisplay(result.assistantMessage);
    const failureText = getFailedConversationReplyText(result);
    if (failureText) {
      await safeSendInteractionError(interaction, discordSystemText(failureText));
      return;
    }
    if (replyText) {
      const sentMessages = await sendInteractionPublicLongReply(interaction, replyText);
      await rememberDiscordReplyAndFeedback(
        result.assistantMessage,
        sentMessages,
        getDiscordConversationContextOptions(interaction)
      );
    } else {
      await safeSendInteractionText(interaction, discordSystemText("已完成，沒有文字回覆。"));
    }
    return;
  }

  if (name === "quick_send") {
    const templateId = interaction.options.getString("template") || "";
    const inside = interaction.options.getString("inside") || "";
    const message = interaction.options.getString("message") || "";
    const built = buildQuickSendContent(templateId, inside, message, getUiLanguage());
    if (!built.ok) {
      await safeSendInteractionText(interaction, discordSystemText(built.error), { ephemeral: true });
      return;
    }
    if (!interaction.deferred && !interaction.replied) {
      await interaction.deferReply();
    }
    const turn = await processDiscordChatTurn({
      channel: interaction.channel,
      channelId: interaction.channelId,
      guildId: interaction.guildId,
      userId: interaction.user.id,
      userName: interaction.user.username,
      userContent: built.content,
      contextOptions: getDiscordConversationContextOptions(interaction)
    });
    const combinedReply = [turn.pendingOpening, turn.replyText].filter(Boolean).join("\n\n");
    const failureText = getFailedConversationReplyText(turn);
    if (failureText) {
      await safeSendInteractionError(interaction, discordSystemText(failureText));
      if (turn.pendingOpening) {
        await sendInteractionPublicLongReply(interaction, turn.pendingOpening);
      }
      return;
    }
    if (combinedReply) {
      const sentMessages = await sendInteractionPublicLongReply(interaction, combinedReply);
      await rememberDiscordReplyAndFeedback(
        turn.assistantMessage,
        sentMessages,
        getDiscordConversationContextOptions(interaction)
      );
    } else {
      await safeSendInteractionText(interaction, discordSystemText("已完成，沒有文字回覆。"));
    }
    return;
  }

  if (name === "ai_start") {
    if (!interaction.deferred && !interaction.replied) {
      await interaction.deferReply();
    }
    cancelDiscordArchiveReplays(interaction.user?.id, interaction.channelId);
    const roleCardNumber = interaction.options.getInteger("num") ?? 0;
    const openingNumber = interaction.options.getInteger("opening");
    const result = await startSessionFromDiscord(interaction.channelId, {
      userId: interaction.user.id,
      userName: interaction.user.username
    }, roleCardNumber, openingNumber, getDiscordConversationContextOptions(interaction));
    if (!result.ok) {
      await safeSendInteractionError(interaction, discordSystemText(result.error));
      return;
    }
    await sendInteractionPublicLongReply(interaction, discordSystemText(result.openingDialogue || "已開始對話。"));
    return;
  }

}

function getDiscordErrorCodes(error) {
  return [
    error?.code,
    error?.cause?.code,
    error?.rawError?.code,
    error?.status,
    error?.statusCode,
    error?.rawError?.status
  ].filter((value) => value !== undefined && value !== null && value !== "").map((value) => String(value));
}

function getDiscordErrorText(error) {
  return [
    error?.name,
    error?.message,
    error?.cause?.name,
    error?.cause?.message,
    error?.rawError?.message
  ].filter(Boolean).join(" ");
}

function isRetryableDiscordLoginError(error) {
  const codes = getDiscordErrorCodes(error);
  const text = getDiscordErrorText(error);
  if (
    codes.some((code) => /^(401|403|TokenInvalid|DISALLOWED_INTENTS)$/iu.test(code)) ||
    /invalid token|unauthori[sz]ed|forbidden|disallowed intents|privileged intent/iu.test(text)
  ) {
    return false;
  }

  const status = Number(error?.status ?? error?.statusCode ?? error?.rawError?.status);
  if (Number.isFinite(status) && status >= 500) {
    return true;
  }

  return codes.some((code) =>
    /^(UND_ERR_|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH)/iu.test(code)
  ) || /timeout|timed out|network|fetch failed|socket|temporarily unavailable|aborted/iu.test(text);
}

function getDiscordLoginRetryDelayMs(attempt) {
  const initial = Number.isFinite(DISCORD_LOGIN_RETRY_INITIAL_MS) && DISCORD_LOGIN_RETRY_INITIAL_MS > 0
    ? DISCORD_LOGIN_RETRY_INITIAL_MS
    : 15_000;
  const max = Number.isFinite(DISCORD_LOGIN_RETRY_MAX_MS) && DISCORD_LOGIN_RETRY_MAX_MS > 0
    ? Math.max(initial, DISCORD_LOGIN_RETRY_MAX_MS)
    : 300_000;
  const exponent = Math.max(0, Math.min(Math.floor(Number(attempt || 1)) - 1, 8));
  return Math.min(max, initial * (2 ** exponent));
}

function formatDiscordRetryDelay(ms) {
  const seconds = Math.max(1, Math.round(Number(ms || 0) / 1000));
  if (seconds < 60) {
    return `${seconds} 秒`;
  }
  const minutes = Math.floor(seconds / 60);
  const restSeconds = seconds % 60;
  return restSeconds ? `${minutes} 分 ${restSeconds} 秒` : `${minutes} 分鐘`;
}

function startDiscordLoginWithRetry(discordClient) {
  let attempt = 0;
  const maxAttempts = Math.max(0, Math.floor(Number(DISCORD_LOGIN_RETRY_MAX_ATTEMPTS || 0)));

  const login = async () => {
    if (activeDiscordClient !== discordClient || discordClient.isReady?.()) {
      return;
    }
    attempt += 1;
    try {
      await discordClient.login(DISCORD_BOT_TOKEN);
    } catch (error) {
      discordConnected = false;
      const retryable = isRetryableDiscordLoginError(error);
      const reachedAttemptLimit = maxAttempts > 0 && attempt >= maxAttempts;
      console.error(`Discord bot 登入失敗（第 ${attempt} 次）：`, error);
      if (!retryable) {
        console.error("Discord bot 登入錯誤看起來不是暫時性網路問題，已停止自動重試。請檢查 Bot Token、Intents 或權限設定。");
        return;
      }
      if (reachedAttemptLimit) {
        console.error(`Discord bot 登入重試已達上限 ${maxAttempts} 次，已停止自動重試。`);
        return;
      }

      const delayMs = getDiscordLoginRetryDelayMs(attempt);
      console.warn(`Discord bot 會在 ${formatDiscordRetryDelay(delayMs)} 後重試登入。`);
      clearDiscordLoginRetryTimer();
      discordLoginRetryTimer = setTimeout(login, delayMs);
      discordLoginRetryTimer.unref?.();
    }
  };

  void login();
}

function setupQqBot() {
  if (!QQ_BOT_APP_ID && !QQ_BOT_APP_SECRET) {
    console.log("QQ Bot 未啟用：未設定 QQ_BOT_APP_ID 與 QQ_BOT_APP_SECRET。");
    return;
  }
  if (!QQ_BOT_APP_ID || !QQ_BOT_APP_SECRET) {
    console.error("QQ Bot 設定不完整：QQ_BOT_APP_ID 與 QQ_BOT_APP_SECRET 必須同時填寫。");
    return;
  }

  const qqClient = createQqBotClient({
    appId: QQ_BOT_APP_ID,
    appSecret: QQ_BOT_APP_SECRET,
    onStatus({ connected, detail }) {
      const changed = qqBotConnected !== connected;
      qqBotConnected = connected;
      if (changed || detail) {
        console.log(`QQ Bot ${connected ? "已連線" : "未連線"}${detail ? `：${detail}` : ""}`);
      }
    },
    async onMessage(message) {
      const userOpenId = safeText(message.author?.user_openid);
      if (!isAllowedQqUser(userOpenId, QQ_ALLOWED_USER_OPENID)) {
        return;
      }
      try {
        await handleQqC2cMessage(message);
      } catch (error) {
        console.error(`QQ Bot 私聊處理失敗（user=${userOpenId || "unknown"}）：${error.message || error}`);
        if (userOpenId && safeText(message.id)) {
          try {
            await qqClient.sendText({
              userOpenId,
              content: `處理失敗：${error.message || "未知錯誤"}`,
              replyToMessageId: message.id
            });
          } catch (sendError) {
            console.warn(`QQ Bot 私聊錯誤回覆失敗：${sendError.message || sendError}`);
          }
        }
      }
    }
  });
  activeQqBotClient = qqClient;
  void qqClient.start().catch((error) => {
    qqBotConnected = false;
    console.error(`QQ Bot 啟動失敗：${error.message || error}`);
  });
}

function setupDiscordBot() {
  if (!DISCORD_BOT_TOKEN) {
    console.log("Discord bot 未啟用：缺少 DISCORD_BOT_TOKEN，僅啟動網頁管理端。");
    return;
  }

  const discordClient = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.GuildMessageReactions,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.DirectMessages,
      GatewayIntentBits.DirectMessageReactions
    ],
    partials: [Partials.Channel, Partials.Message, Partials.Reaction, Partials.User]
  });
  activeDiscordClient = discordClient;

  discordClient.on("clientReady", async () => {
    clearDiscordLoginRetryTimer();
    try {
      await discordClient.application?.fetch();
    } catch (error) {
      console.warn(`Discord 應用程式資料讀取失敗，Webhook 可能需要 DISCORD_PUBLIC_KEY 備援：${error.message || error}`);
    }
    discordConnected = true;
    console.log(`Discord bot 已上線：${discordClient.user?.tag || "unknown"}`);
    void registerSlashCommands(discordClient);
  });

  discordClient.on("guildCreate", (guild) => {
    void welcomeNewDiscordGuild(guild).catch((error) => {
      console.warn(`Discord 新伺服器歡迎訊息發送失敗（${guild.id}）：${error.message || error}`);
    });
  });

  discordClient.on("channelDelete", (channel) => {
    void deleteDiscordConversationContextForChannel(channel.id, "剛刪除").catch((error) => {
      console.warn(`Discord 已刪除頻道故事清理失敗（${channel.id}）：${error.message || error}`);
    });
  });

  discordClient.on("messageCreate", async (message) => {
    if (message.author.bot || !isAllowedDiscordUser(message.author.id, DISCORD_ALLOWED_USER_ID)) {
      return;
    }

    if (isLegacyDiscordTextCommand(message.content)) {
      await message.reply(discordSystemText(LEGACY_DISCORD_TEXT_COMMAND_NOTICE));
      return;
    }

    const extractedInput = extractDiscordInput(message);
    if (extractedInput === null) {
      return;
    }

    try {
      await handleDiscordChat(message, extractedInput);
    } catch (error) {
      if (isGenerationStoppedError(error)) {
        await sendDiscordMessageError(message, GENERATION_STOPPED_MESSAGE);
        return;
      }
      await sendDiscordMessageError(message, `處理失敗：${error.message || "未知錯誤"}`);
    }
  });

  discordClient.on("messageUpdate", async (_, updatedMessage) => {
    const message = updatedMessage.partial ? await updatedMessage.fetch() : updatedMessage;
    if (
      !message ||
      message.author?.bot ||
      !isAllowedDiscordUser(message.author?.id, DISCORD_ALLOWED_USER_ID)
    ) {
      return;
    }

    if (isLegacyDiscordTextCommand(message.content)) {
      return;
    }

    const extractedInput = extractDiscordInput(message);
    if (extractedInput === null) {
      return;
    }

    try {
      const stopTyping = startTypingIndicator(message.channel);
      try {
        const chatInput = await buildDiscordChatInput(extractedInput, message.attachments);
        if (!chatInput.content) {
          return;
        }
        cancelDiscordArchiveReplays(message.author.id, message.channelId);
        const result = await replayConversationFromDiscordMessageId({
          discordMessageId: message.id,
          content: chatInput.content,
          images: chatInput.images,
          source: "discord",
          contextOptions: getDiscordConversationContextOptions(message),
          extra: {
            platform: "discord",
            discordChannelId: message.channelId,
            discordGuildId: message.guildId,
            discordUserId: message.author.id,
            discordUserName: message.author.username,
            discordUserAvatarUrl: getDiscordUserAvatarUrl(message.author)
          }
        });

        await deleteDiscordMessagesByIds(message.channel, result.removedDiscordReplyMessageIds || []);
        if (!result.assistantMessage) {
          return;
        }
        const failureText = getFailedConversationReplyText(result);
        if (failureText) {
          await sendDiscordMessageError(message, `編輯後重算失敗：${failureText}`);
          return;
        }
        const sentMessages = await sendDiscordLongMessage(
          message,
          [
            [
              "```",
              discordSystemText("已依照你編輯後的訊息，從該則對話重新開始。"),
              "```"
            ].filter(Boolean).join("\n"),
            formatAssistantMessageForUserDisplay(result.assistantMessage)
          ].filter(Boolean).join("\n\n")
        );
        await rememberDiscordReplyAndFeedback(
          result.assistantMessage,
          sentMessages,
          getDiscordConversationContextOptions(message)
        );
      } finally {
        stopTyping();
      }
    } catch (error) {
      if (isGenerationStoppedError(error)) {
        await sendDiscordMessageError(message, GENERATION_STOPPED_MESSAGE);
        return;
      }
      await sendDiscordMessageError(message, `編輯後重算失敗：${error.message || "未知錯誤"}`);
    }
  });

  discordClient.on("messageReactionAdd", async (reaction, user) => {
    try {
      const fullReaction = reaction.partial ? await reaction.fetch() : reaction;
      const fullUser = user?.partial ? await user.fetch() : user;
      if (fullUser?.bot || !isAllowedDiscordUser(fullUser?.id, DISCORD_ALLOWED_USER_ID)) {
        return;
      }
      await applyDiscordReactionFeedback(fullReaction, fullUser);
    } catch (error) {
      console.warn(`Discord 回饋反應處理失敗：${error.message || error}`);
    }
  });

  discordClient.on("messageReactionRemove", async (reaction, user) => {
    try {
      const fullReaction = reaction.partial ? await reaction.fetch() : reaction;
      const fullUser = user?.partial ? await user.fetch() : user;
      if (fullUser?.bot || !isAllowedDiscordUser(fullUser?.id, DISCORD_ALLOWED_USER_ID)) {
        return;
      }
      await clearDiscordReactionFeedback(fullReaction, fullUser);
    } catch (error) {
      console.warn(`Discord 回饋反應取消處理失敗：${error.message || error}`);
    }
  });

  discordClient.on("interactionCreate", async (interaction) => {
    const isChatInputCommand = interaction.isChatInputCommand();
    const isRoleCardBrowserButton = interaction.isButton() &&
      parseDiscordRoleCardBrowserCustomId(interaction.customId) !== null;
    const isArchiveBrowserButton = interaction.isButton() &&
      parseDiscordArchiveBrowserCustomId(interaction.customId) !== null;
    const isArchiveReplayButton = interaction.isButton() &&
      parseDiscordArchiveReplayCustomId(interaction.customId) !== null;
    if (!isChatInputCommand && !isRoleCardBrowserButton && !isArchiveBrowserButton && !isArchiveReplayButton) {
      return;
    }
    if (!isAllowedDiscordUser(interaction.user?.id, DISCORD_ALLOWED_USER_ID)) {
      await safeSendInteractionText(interaction, discordSystemText("你沒有權限使用此 Bot。"), { ephemeral: true });
      return;
    }

    try {
      if (isRoleCardBrowserButton) {
        await handleDiscordRoleCardBrowserButton(interaction);
        return;
      }
      if (isArchiveBrowserButton) {
        await handleDiscordArchiveBrowserButton(interaction);
        return;
      }
      if (isArchiveReplayButton) {
        await handleDiscordArchiveReplayButton(interaction);
        return;
      }
      if (shouldDeferSlashCommandEarly(interaction.commandName) && !interaction.deferred && !interaction.replied) {
        await interaction.deferReply();
      }
      await handleSlashCommand(interaction);
    } catch (error) {
      if (isUnknownInteractionError(error)) {
        console.warn("Discord interaction 已過期，訊息無法送出。");
        return;
      }
      if (isGenerationStoppedError(error)) {
        await safeSendInteractionError(interaction, discordSystemText(GENERATION_STOPPED_MESSAGE));
        return;
      }
      const content = `處理失敗：${error.message || "未知錯誤"}`;
      await safeSendInteractionError(interaction, discordSystemText(content));
    }
  });

  discordClient.on("error", (error) => {
    discordConnected = false;
    console.error("Discord bot 錯誤：", error);
  });

  discordClient.on("shardDisconnect", () => {
    discordConnected = false;
  });

  startDiscordLoginWithRetry(discordClient);
}

server.listen(PORT, () => {
  pruneOperationLog();
  setInterval(pruneOperationLog, 60 * 60 * 1000).unref();
  recordOperation("server.start", {
    api: getOperationApiSettings(),
    compression: getCompressionOperationSchedules(getModularPromptConfigStore())
  });
  const localUrl = `http://localhost:${PORT}`;
  const networkUrls = getLocalNetworkUrls(PORT);
  const lines = [
    "Server running:",
    `- Local: ${localUrl}`,
    ...networkUrls.map((url) => `- IP: ${url}`)
  ];
  console.log(lines.join("\n"));
  setupDiscordBot();
  setupQqBot();
});
