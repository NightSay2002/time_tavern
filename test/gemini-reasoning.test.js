import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { buildChatApiRequestBody, canDisableChatApiReasoning, canSetChatApiReasoningStrength, resolveChatApiMaxTokensParamName, resolveChatApiReasoningEffort } from "../src/chat-api-request.js";
import { canDisableChatApiReasoning as webCanDisable, getChatApiReasoningEfforts, getChatApiTemperatureRange, getGeminiReasoningEfforts, normalizeChatApiProviderSetting, normalizeGlmModelEffort } from "../src/public/chat-api-provider-settings.js";
import { buildChatApiCompletionsUrl, resolveChatApiModelForEndpoint } from "../src/chat-api-endpoint.js";

const web = fs.readFileSync(new URL("../src/public/app.js", import.meta.url), "utf8");
const server = fs.readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
const matrix = [
  ["gemini-4-carbon", ["low", "medium", "high"]],
  ["models/gemini-4-carbon", ["low", "medium", "high"]],
  ["gemini-4-hydrogen", ["low", "medium", "high", "xhigh"]],
  ["gemini-4-neon", ["low", "medium", "high", "xhigh"]],
  ["gemini-4-argon", ["low", "medium", "high"]],
  ["models/gemini-4-argon", ["low", "medium", "high"]],
  ["gemini-3.8-flash", ["low", "medium", "high"]],
  ["gemini-3.1-pro-preview", ["low", "medium", "high"]],
  ["gemini-3-pro-preview", ["low", "high"]],
  ["gemini-3-flash-preview", ["minimal", "low", "medium", "high"]],
  ["gemini-3.1-flash-lite-preview", ["minimal", "low", "medium", "high"]],
  ["gemini-3.5-flash-lite", ["minimal", "low", "medium", "high"]],
  ["gemini-3.6-flash", ["minimal", "low", "medium", "high"]],
  ["gemini-3.1-flash-lite-image", ["minimal", "high"]],
  ["gemini-robotics-er-2-preview", ["minimal", "low", "medium", "high"]],
  ["gemini-2.5-pro", ["low", "medium", "high"]],
  ["gemini-2.5-flash", ["none", "low", "medium", "high"]],
  ["gemini-2.5-flash-lite", ["none", "low", "medium", "high"]],
  ["gemini-2.5-flash-preview-09-2025", ["none", "low", "medium", "high"]],
  ["gemini-2.5-flash-image", []],
  ["gemini-2.5-flash-preview-tts", []],
  ["gemini-2.0-flash", []],
  ["gemini-unknown", []],
  ["other/gemini-4-argon", []]
];

function loadFunctions(scope, source, names) {
  for (const name of names) {
    const start = source.indexOf(`function ${name}(`);
    assert.ok(start >= 0, name);
    vm.runInContext(source.slice(start, source.indexOf("\n}", start) + 2), scope);
  }
}

test("Google model capabilities are shared by web and server and reject unsupported strengths", () => {
  for (const [model, efforts] of matrix) {
    assert.deepEqual(getGeminiReasoningEfforts(model), efforts, model);
    assert.equal(webCanDisable("gemini", model), efforts.includes("none"), model);
    assert.equal(canDisableChatApiReasoning("gemini", model), efforts.includes("none"), model);
    assert.equal(canSetChatApiReasoningStrength("gemini", model), efforts.some(value => value !== "none"), model);
    for (const value of ["", "none", "minimal", "low", "medium", "high", "xhigh", "max", "invalid"]) {
      assert.equal(resolveChatApiReasoningEffort("gemini", value, model), efforts.includes(value) ? value : "", `${model}: ${value}`);
    }
  }
});

test("Google request bodies send only the selected supported effort for text, images and streaming", () => {
  for (const [model, efforts] of matrix) {
    for (const stream of [false, true]) {
      for (const effort of [...efforts, "", "max"]) {
        const messages = [{ role: "user", content: [{ type: "text", text: "fixture" }, { type: "image_url", image_url: { url: "data:image/png;base64,test" } }] }];
        const body = buildChatApiRequestBody({ provider: "gemini", model, reasoningEffort: effort, messages, maxTokens: 4096, stream });
        assert.equal(body.model, model);
        assert.equal(body.reasoning_effort, efforts.includes(effort) ? effort : undefined);
        assert.equal(body.thinking, undefined);
        assert.equal(body.extra_body, undefined);
        assert.equal(body.messages, messages);
      }
    }
  }
  assert.equal(resolveChatApiReasoningEffort("gemini", " MEDIUM ", "gemini-4-argon"), "medium");
});

function uiScope() {
  const makeField = (value = "") => ({ value, disabled: false, closest: () => ({ classList: { toggle() {} } }) });
  const fields = new Map();
  const efforts = ["", "none", "enabled", "minimal", "low", "medium", "high", "xhigh", "max"];
  for (const prefix of ["CHAT_API", "CHAT_MODEL_API"]) {
    fields.set(`envField_${prefix}_PROVIDER`, makeField("gemini"));
    fields.set(`envField_${prefix}_MODEL`, makeField("gemini-4-argon"));
    fields.set(`envField_${prefix}_REASONING_EFFORT`, { ...makeField(), options: efforts.map(value => ({ value })) });
    fields.set(`envField_${prefix}_BASE_URL`, makeField());
    fields.set(`envField_${prefix}_KEY`, makeField("test-only-key"));
    fields.set(`envField_${prefix}_TEMPERATURE`, makeField("0.7"));
  }
  fields.set("envField_CHAT_MODEL_API_MODE", makeField("specialist"));
  const scope = vm.createContext({
    activeChatApiProviderSetting: "gemini", canDisableChatApiReasoning: webCanDisable,
    getChatApiReasoningEfforts, getChatApiTemperatureRange, normalizeChatApiProviderSetting, normalizeGlmModelEffort,
    document: { getElementById: id => fields.get(id), querySelector: () => null },
    syncApiBaseUrlField() {}, syncApiCatalogControls() {}
  });
  loadFunctions(scope, web, ["syncApiGenerationFields", "syncChatApiReasoningField", "syncModelApiFields"]);
  return { scope, fields };
}

test("all Google selectors expose the strengths supported by each model", () => {
  const { scope, fields } = uiScope();
  for (const [model, efforts] of matrix) {
    for (const prefix of ["CHAT_API", "CHAT_MODEL_API"]) {
      fields.get(`envField_${prefix}_MODEL`).value = model;
      const input = fields.get(`envField_${prefix}_REASONING_EFFORT`);
      input.value = "max";
      if (prefix === "CHAT_API") scope.syncChatApiReasoningField();
      else scope.syncModelApiFields();
      assert.equal(input.disabled, efforts.length === 0, `${prefix}: ${model}`);
      assert.deepEqual(input.options.filter(option => !option.hidden).map(option => option.value), ["", ...efforts]);
      assert.equal(input.value, "", "unsupported values reset to API default");
    }
  }
});

test("both GLM selectors migrate a legacy off value and leave temperature active", () => {
  const { scope, fields } = uiScope();
  scope.activeChatApiProviderSetting = "zhipu";
  for (const [prefix, sync] of [
    ["CHAT_API", scope.syncChatApiReasoningField], ["CHAT_MODEL_API", scope.syncModelApiFields]
  ]) {
    fields.get(`envField_${prefix}_PROVIDER`).value = "zhipu";
    fields.get(`envField_${prefix}_MODEL`).value = "glm-5.3-flash";
    const input = fields.get(`envField_${prefix}_REASONING_EFFORT`);
    input.value = "none";
    sync();
    assert.deepEqual(input.options.filter(option => !option.hidden).map(option => option.value), ["", "low", "high", "max"]);
    assert.equal(input.value, "low");
    assert.equal(fields.get(`envField_${prefix}_TEMPERATURE`)?.disabled ?? false, false);
  }
});

test("both API areas show Qwen 27b levels and disable irrelevant temperature without clearing it", () => {
  const { scope, fields } = uiScope();
  for (const prefix of ["CHAT_API", "CHAT_MODEL_API"]) {
    const reasoning = fields.get(`envField_${prefix}_REASONING_EFFORT`);
    const model = fields.get(`envField_${prefix}_MODEL`);
    const temperature = fields.get(`envField_${prefix}_TEMPERATURE`);
    model.value = "qwen3.8-27b";
    scope.syncApiGenerationFields(prefix, "qwen");
    assert.deepEqual(reasoning.options.filter(item => !item.hidden).map(item => item.value), ["", "none", "low", "medium", "xhigh"]);
    assert.equal(temperature.disabled, false);
    model.value = "deepseek-v4-pro";
    scope.syncApiGenerationFields(prefix, "deepseek");
    assert.equal(temperature.disabled, true);
    reasoning.value = "none";
    scope.syncApiGenerationFields(prefix, "deepseek");
    assert.equal(temperature.disabled, false);
    model.value = "kimi-k2.6";
    scope.syncApiGenerationFields(prefix, "kimi");
    assert.equal(temperature.disabled, true);
    assert.equal(temperature.value, "0.7");
  }
});

test("real server config resolvers keep main and large-model reasoning separate", () => {
  const scope = vm.createContext({
    process: { env: {} }, DEFAULT_CHAT_API_PROVIDER: "deepseek", DEFAULT_CHAT_API_MODEL: "deepseek-v4-pro",
    normalizeChatApiRetryCount: value => Number(value || 3),
    safeText: value => typeof value === "string" ? value.trim() : "", resolveChatApiMaxTokensParamName, resolveChatApiReasoningEffort,
    getChatApiProvider: () => "gemini", getChatApiRequestTimeoutMs: () => 600000,
    getChatApiCompletionsUrlFromBaseUrl: buildChatApiCompletionsUrl, resolveChatApiModelForEndpoint
  });
  loadFunctions(scope, server, ["envObjectFirstText", "envObjectFirstNumber", "normalizeChatApiProvider", "getDefaultChatApiBaseUrl", "getChatApiProviderModelAliases", "getChatApiReasoningEffort", "resolveModelApiConfig", "isContextCompressionPurpose", "useSpecialistModelApi"]);
  const env = { CHAT_API_PROVIDER: "gemini", CHAT_API_MODEL: "gemini-4-argon", CHAT_API_REASONING_EFFORT: "high" };
  assert.equal(scope.getChatApiReasoningEffort(env, "gemini"), "high");
  const modelEnv = { ...env, CHAT_MODEL_API_MODE: "specialist", CHAT_MODEL_API_PROVIDER: "openrouter", CHAT_MODEL_API_KEY: "model-key", CHAT_MODEL_API_MODEL: "vendor/model", CHAT_MODEL_API_OPENROUTER_PROVIDER: "vendor/route", CHAT_MODEL_API_TEMPERATURE: "0.4", CHAT_MODEL_API_REQUEST_TIMEOUT_MS: "90000", CHAT_MODEL_API_MAX_TOKENS: "24000", CHAT_MODEL_API_MAX_TOKENS_PARAM: "max_completion_tokens", CHAT_API_REQUEST_TIMEOUT_MS: "120000" };
  const model = scope.resolveModelApiConfig(modelEnv);
  assert.equal(model.provider, "openrouter");
  assert.equal(model.apiKey, "model-key");
  assert.equal(model.model, "vendor/model");
  assert.equal(model.openrouterProvider, "vendor/route");
  assert.equal(model.temperature, 0.4);
  assert.equal(model.requestTimeoutMs, 90000);
  assert.equal(model.maxTokens, 24000);
  assert.equal(model.maxTokensParamName, "max_completion_tokens");
  assert.equal(scope.useSpecialistModelApi("context_compression:custom:image_prompt", modelEnv), true);
  assert.equal(scope.useSpecialistModelApi("reasoner_history_chat", modelEnv), false);
  assert.equal(scope.useSpecialistModelApi("context_compression", {}), false);
  assert.equal(scope.resolveModelApiConfig({ ...modelEnv, CHAT_MODEL_API_KEY: "", CHAT_API_KEY: "main-key" }).apiKey, "");
});

test("main temperature uses a project default for blanks but preserves explicit zero", () => {
  const scope = vm.createContext({
    process: { env: {} }, CHAT_API_TEMPERATURE: 0.5, CHARACTER_CARD_CREATION_ASSISTANT_TEMPERATURE: 0.9,
    safeText: value => typeof value === "string" ? value.trim() : "", getAppDefaultEnvText: () => ""
  });
  loadFunctions(scope, server, ["getChatApiTemperature"]);
  for (const value of [undefined, "", "  ", "not-a-number"]) {
    scope.process.env = { CHAT_API_TEMPERATURE: value };
    assert.equal(scope.getChatApiTemperature(), 0.5);
  }
  scope.process.env.CHAT_API_TEMPERATURE = "0";
  assert.equal(scope.getChatApiTemperature(), 0);
  assert.equal(scope.getChatApiTemperature("character_card_creation_assistant_chat"), 0.9);
});

test("each API output token setting acts as an upper limit", () => {
  const scope = vm.createContext({
    process: { env: { CHAT_API_MAX_TOKENS: "1200" } },
    safeText: value => typeof value === "string" ? value.trim() : "",
    getAppDefaultEnvText: () => "",
    getChatApiModel: () => "test-model",
    isContextCompressionPurpose: purpose => purpose.startsWith("context_compression"),
    isModelImagePromptPurpose: () => false
  });
  loadFunctions(scope, server, ["envFirstNumber", "getChatApiMaxTokensCap", "resolveChatApiMaxTokens"]);
  assert.equal(scope.resolveChatApiMaxTokens({ purpose: "reasoner_history_chat", maxTokens: 5000, model: "test-model" }), 1200);
  assert.equal(scope.resolveChatApiMaxTokens({ purpose: "reasoner_history_chat", maxTokens: 5000, model: "test-model", environmentMaxTokens: 900 }), 900);
  assert.equal(scope.resolveChatApiMaxTokens({ purpose: "reasoner_history_chat", model: "test-model", environmentMaxTokens: 24000 }), 24000);
});
