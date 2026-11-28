import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import {
  CHAT_API_PROVIDER_OPTIONS,
  canDisableChatApiReasoning,
  createChatApiProviderDrafts,
  createSpecialistApiProviderDrafts,
  getChatApiProviderEnvEntries,
  getChatApiReasoningEfforts,
  getOfficialChatApiBaseUrl,
  getSpecialistApiProviderEnvEntries,
  normalizeChatApiProviderSetting,
  resolveChatApiReasoningEffort
} from "../src/public/chat-api-provider-settings.js";

const webSource = fs.readFileSync(new URL("../src/public/app.js", import.meta.url), "utf8");
const serverSource = fs.readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
const providerIds = CHAT_API_PROVIDER_OPTIONS.map(([provider]) => provider);
const officialBaseUrls = {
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
};

test("chat API provider drafts preserve each provider key, model, and base URL", () => {
  const { activeProvider, drafts } = createChatApiProviderDrafts({
    CHAT_API_PROVIDER: "deepseek",
    CHAT_API_KEY: "current-deepseek-key",
    CHAT_API_KEY2: "current-deepseek-processing-2",
    CHAT_API_KEY3: "current-deepseek-processing-3",
    CHAT_API_MODEL: "deepseek-v4-pro",
    CHAT_API_BASE_URL: "https://api.deepseek.com",
    ZHIPU_API_KEY: "saved-zhipu-key",
    ZHIPU_API_KEY2: "saved-zhipu-processing-2",
    ZHIPU_MODEL: "glm-5.3-flash",
    ZHIPU_BASE_URL: "https://open.bigmodel.cn/api/paas/v4"
  });

  assert.equal(activeProvider, "deepseek");
  assert.deepEqual(drafts.deepseek, {
    key: "current-deepseek-key",
    model: "deepseek-v4-pro",
    baseUrl: "https://api.deepseek.com"
  });
  assert.deepEqual(drafts.zhipu, {
    key: "saved-zhipu-key",
    model: "glm-5.3-flash",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4"
  });

  const entries = Object.fromEntries(getChatApiProviderEnvEntries(drafts));
  assert.equal(entries.DEEPSEEK_API_KEY, "current-deepseek-key");
  assert.equal(entries.DEEPSEEK_API_KEY2, undefined);
  assert.equal(entries.DEEPSEEK_API_KEY3, undefined);
  assert.equal(entries.DEEPSEEK_MODEL, "deepseek-v4-pro");
  assert.equal(entries.ZHIPU_API_KEY, "saved-zhipu-key");
  assert.equal(entries.ZHIPU_API_KEY2, undefined);
  assert.equal(entries.ZHIPU_MODEL, "glm-5.3-flash");
});

test("provider aliases and custom provider settings normalize without crossing providers", () => {
  assert.equal(normalizeChatApiProviderSetting("GLM"), "zhipu");
  assert.equal(normalizeChatApiProviderSetting("Moonshot"), "kimi");
  assert.equal(normalizeChatApiProviderSetting("Grok"), "xai");
  assert.equal(normalizeChatApiProviderSetting("Tencent TokenHub"), "tokenhub");
  assert.equal(normalizeChatApiProviderSetting("unknown"), "deepseek");

  const { activeProvider, drafts } = createChatApiProviderDrafts({
    CHAT_API_PROVIDER: "custom",
    CHAT_API_KEY: "active-custom-key",
    CHAT_API_MODEL: "custom-model",
    CUSTOM_API_BASE_URL: "https://example.test/v1",
    DEEPSEEK_API_KEY: "saved-deepseek-key"
  });
  assert.equal(activeProvider, "custom");
  assert.equal(drafts.custom.key, "active-custom-key");
  assert.equal(drafts.custom.model, "custom-model");
  assert.equal(drafts.custom.baseUrl, "https://example.test/v1");
  assert.equal(drafts.deepseek.key, "saved-deepseek-key");
});

test("the selectors offer only supported choices while preserving legacy provider drafts", () => {
  assert.deepEqual(providerIds, [
    "deepseek", "openai", "gemini", "zhipu", "openrouter", "custom"
  ]);
  const { activeProvider, drafts } = createChatApiProviderDrafts({
    CHAT_API_PROVIDER: "tokenhub", CHAT_API_KEY: "active-tokenhub", CHAT_API_MODEL: "hunyuan-test",
    QWEN_API_KEY: "qwen-key", QWEN_MODEL: "qwen-test", META_API_KEY: "meta-key", META_MODEL: "muse-test"
  });
  assert.equal(activeProvider, "tokenhub");
  assert.deepEqual(drafts.qwen, { key: "qwen-key", model: "qwen-test", baseUrl: "" });
  assert.deepEqual(drafts.meta, { key: "meta-key", model: "muse-test", baseUrl: "" });
  assert.equal(drafts.tokenhub.key, "active-tokenhub");
  const saved = Object.fromEntries(getChatApiProviderEnvEntries(drafts));
  assert.equal(saved.QWEN_API_KEY, "qwen-key");
  assert.equal(saved.META_API_KEY, "meta-key");
  assert.equal(saved.TOKENHUB_API_KEY, "active-tokenhub");
  assert.equal((webSource.match(/options:\s*CHAT_API_PROVIDER_OPTIONS/gu) || []).length, 2);
  for (const [provider, baseUrl] of Object.entries(officialBaseUrls)) {
    assert.equal(getOfficialChatApiBaseUrl(provider), baseUrl, provider);
  }
});

test("legacy processing keys do not replace a missing primary provider key", () => {
  const { activeProvider, drafts } = createChatApiProviderDrafts({
    CHAT_API_PROVIDER: "zhipu",
    CHAT_API_KEY2: "active-glm-processing-2",
    DEEPSEEK_API_KEY2: "saved-deepseek-processing-2",
    OPENAI_API_KEY2: "saved-openai-processing-2",
    ZHIPU_API_KEY2: "saved-glm-processing-2"
  });

  assert.equal(activeProvider, "zhipu");
  assert.equal(drafts.zhipu.key, "");
  assert.equal(drafts.deepseek.key, "");
  assert.equal(drafts.openai.key, "");
});

test("one reasoning field migrates the old provider-specific values", () => {
  assert.equal(resolveChatApiReasoningEffort({ CHAT_API_REASONING_EFFORT: "high" }, "deepseek"), "high");
  assert.equal(resolveChatApiReasoningEffort({ DEEPSEEK_REASONING_EFFORT: "none" }, "deepseek"), "none");
  assert.equal(resolveChatApiReasoningEffort({ GLM_REASONING_EFFORT: "max" }, "zhipu"), "max");
  assert.equal(resolveChatApiReasoningEffort({
    DEEPSEEK_REASONING_EFFORT: "none",
    GLM_REASONING_EFFORT: "low"
  }, "zhipu"), "low");
  assert.equal(resolveChatApiReasoningEffort({ DEEPSEEK_REASONING_EFFORT: "none" }, "qwen"), "");

  assert.equal((webSource.match(/label:\s*"思考模式強度"/gu) || []).length, 1);
  assert.match(webSource, /saveCurrentChatApiProviderDraft\(\);\s+showChatApiProviderDraft\(event\.target\.value\);/u);
  assert.match(webSource, /prefix === "CHAT_API" && property === "key"[\s\S]*?chatApiPrimaryKeyInput/u);
  assert.doesNotMatch(webSource, /activeChatApiKeyGroupIndex|chatApiProcessingKeyList/u);
  assert.match(webSource, /getChatApiProviderEnvEntries\(chatApiProviderDrafts\)/u);
  assert.match(webSource, /Object\.keys\(ENV_ALIAS_KEYS\)\.forEach\(\(key\) => ENV_KNOWN_KEYS\.add\(key\)\)/u);
  assert.match(serverSource, /"CHAT_API_REASONING_EFFORT", "DEEPSEEK_REASONING_EFFORT"/u);
  assert.match(serverSource, /"CHAT_API_REASONING_EFFORT", "GLM_REASONING_EFFORT"/u);
  assert.match(serverSource, /resolveChatApiKey\(envSource, provider\)/u);
});

test("provider drafts keep the primary key and drop old group credentials on save", () => {
  const { drafts } = createChatApiProviderDrafts({
    CHAT_API_PROVIDER: "deepseek",
    CHAT_API_KEY: "story-key-1",
    CHAT_API_KEY2: "model-key-1",
    CHAT_API_KEY_GROUP2: "story-key-2",
    CHAT_API_KEY_GROUP2_2: "model-key-2"
  });
  assert.equal(drafts.deepseek.key, "story-key-1");
  const entries = Object.fromEntries(getChatApiProviderEnvEntries(drafts));
  assert.equal(entries.DEEPSEEK_API_KEY, "story-key-1");
  assert.equal(entries.DEEPSEEK_API_KEY_GROUP2, undefined);
  assert.equal(entries.DEEPSEEK_API_KEY_GROUP2_2, undefined);
});

test("provider keys remain isolated after saving and switching providers", () => {
  const initial = createChatApiProviderDrafts({
    CHAT_API_PROVIDER: "deepseek",
    CHAT_API_KEY: "stale-generic-1",
    CHAT_API_KEY_GROUP2: "stale-generic-2",
    DEEPSEEK_API_KEY: "deepseek-active-1",
    DEEPSEEK_API_KEY_GROUP2: "deepseek-active-2",
    ZHIPU_API_KEY: "zhipu-saved-1",
    ZHIPU_API_KEY_GROUP2: "zhipu-saved-2"
  });
  const providerEntries = Object.fromEntries(getChatApiProviderEnvEntries(initial.drafts));
  const switched = createChatApiProviderDrafts({
    ...providerEntries,
    CHAT_API_PROVIDER: "zhipu",
    CHAT_API_KEY: "another-stale-generic-1",
    CHAT_API_KEY_GROUP2: "another-stale-generic-2"
  });

  assert.equal(switched.drafts.deepseek.key, "deepseek-active-1");
  assert.equal(switched.drafts.zhipu.key, "zhipu-saved-1");
});

test("every API area keeps generation settings isolated by provider", () => {
  const main = createChatApiProviderDrafts({
    CHAT_API_PROVIDER: "deepseek",
    CHAT_API_KEY: "deepseek-key",
    CHAT_API_TEMPERATURE: "0.4",
    CHAT_API_MAX_TOKENS: "32000",
    CHAT_API_MAX_TOKENS_PARAM: "max_tokens",
    CHAT_API_RETRY_COUNT: "5",
    CHAT_API_GEMINI_TEMPERATURE: "1",
    CHAT_API_GEMINI_MAX_TOKENS: "65536",
    CHAT_API_GEMINI_MAX_TOKENS_PARAM: "max_completion_tokens"
  });
  assert.equal(main.drafts.deepseek.temperature, "0.4");
  assert.equal(main.drafts.deepseek.maxTokens, "32000");
  assert.equal(main.drafts.deepseek.retryCount, "5");
  assert.equal(main.drafts.gemini.temperature, "1");
  assert.equal(main.drafts.gemini.maxTokens, "65536");
  assert.equal(main.drafts.gemini.maxTokensParam, "max_completion_tokens");
  const mainEntries = Object.fromEntries(getChatApiProviderEnvEntries(main.drafts));
  assert.equal(mainEntries.CHAT_API_DEEPSEEK_TEMPERATURE, "0.4");
  assert.equal(mainEntries.CHAT_API_GEMINI_MAX_TOKENS, "65536");

  const model = createSpecialistApiProviderDrafts({
    CHAT_MODEL_API_PROVIDER: "openai",
    CHAT_MODEL_API_KEY: "openai-model-key",
    CHAT_MODEL_API_TEMPERATURE: "0.8",
    CHAT_MODEL_API_MAX_TOKENS_PARAM: "max_completion_tokens",
    CHAT_MODEL_API_DEEPSEEK_KEY: "deepseek-model-key",
    CHAT_MODEL_API_DEEPSEEK_TEMPERATURE: "0.2"
  }, "CHAT_MODEL_API");
  assert.equal(model.drafts.openai.key, "openai-model-key");
  assert.equal(model.drafts.openai.temperature, "0.8");
  assert.equal(model.drafts.deepseek.key, "deepseek-model-key");
  assert.equal(model.drafts.deepseek.temperature, "0.2");
  const modelEntries = Object.fromEntries(getSpecialistApiProviderEnvEntries("CHAT_MODEL_API", model.drafts));
  assert.equal(modelEntries.CHAT_MODEL_API_OPENAI_MAX_TOKENS_PARAM, "max_completion_tokens");
  assert.equal(modelEntries.CHAT_MODEL_API_DEEPSEEK_KEY, "deepseek-model-key");
});

test("web reasoning controls use the same provider and model capability matrix", () => {
  assert.equal(canDisableChatApiReasoning("deepseek", "deepseek-v4-pro"), true);
  assert.equal(canDisableChatApiReasoning("zhipu", "glm-5.3-flash"), false);
  assert.equal(canDisableChatApiReasoning("zhipu", "glm-5.2"), true);
  assert.equal(canDisableChatApiReasoning("zhipu", "glm-4-air"), false);
  assert.equal(canDisableChatApiReasoning("gemini", "gemini-2.5-flash"), true);
  assert.equal(canDisableChatApiReasoning("gemini", "gemini-2.5-pro"), false);
  assert.equal(canDisableChatApiReasoning("openai", "gpt-5.1"), true);
  assert.equal(canDisableChatApiReasoning("openai", "gpt-5-pro"), false);
  assert.equal(canDisableChatApiReasoning("custom", "gpt-5.4"), false);
  assert.equal(canDisableChatApiReasoning("cohere", "command-a"), false);
  assert.equal(canDisableChatApiReasoning("cohere", "command-a-plus-05-2026"), true);
  assert.deepEqual(getChatApiReasoningEfforts("qwen", "qwen4-max"), ["none", "minimal", "low", "medium", "high", "xhigh", "max"]);
  assert.deepEqual(getChatApiReasoningEfforts("qwen", "qwen3.8-27b"), ["none", "low", "medium", "xhigh"]);
  assert.deepEqual(getChatApiReasoningEfforts("qwen", "qwen3.8-2.4t-a95b"), ["low", "medium", "xhigh"]);
  assert.deepEqual(getChatApiReasoningEfforts("qwen", "qwen3.7-max-preview"), []);
  assert.deepEqual(getChatApiReasoningEfforts("qwen", "qwen3.5-27b"), []);
  assert.deepEqual(getChatApiReasoningEfforts("xai", "grok-4.7"), ["low", "medium", "high", "xhigh"]);
  assert.match(webSource, /getChatApiReasoningEfforts\(provider, model\)/u);
  assert.match(webSource, /efforts\.includes\(option\.value\)/u);
});

test("active .env generation settings override stale drafts without changing other providers", () => {
  const { drafts } = createChatApiProviderDrafts({
    CHAT_API_PROVIDER: "qwen",
    CHAT_API_TEMPERATURE: "",
    CHAT_API_REASONING_EFFORT: "none",
    CHAT_API_QWEN_TEMPERATURE: "1.2",
    CHAT_API_QWEN_REASONING_EFFORT: "xhigh",
    CHAT_API_DEEPSEEK_TEMPERATURE: "0.2"
  });
  assert.equal(drafts.qwen.temperature, "");
  assert.equal(drafts.qwen.reasoningEffort, "none");
  assert.equal(drafts.deepseek.temperature, "0.2");
});
