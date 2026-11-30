import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { listChatApiModels, listOpenRouterProviders, listOpenRouterModelEndpoints, normalizeOpenRouterPricing, buildChatApiCompletionsUrl, isDeploymentChatCompletionsUrl, resolveChatApiModelForEndpoint, adaptChatApiRequestBody, buildChatApiRequestHeaders } from "../src/chat-api-endpoint.js";
import { buildChatApiRequestBody, fetchChatApiWithRetry, normalizeChatApiRetryCount, resolveChatApiMaxTokensParamName } from "../src/chat-api-request.js";
import { KNOWN_CHAT_API_PROVIDER_OPTIONS, createChatApiProviderDrafts, getChatApiProviderEnvEntries, getOfficialChatApiBaseUrl } from "../src/public/chat-api-provider-settings.js";
import { resolveChatApiKey } from "../src/chat-api-key-config.js";

const config = { provider: "openrouter", baseUrl: "https://openrouter.ai/api/v1", apiKey: "test-only-key" };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
const routerChatPath = "/api/v1/chat/completions";
const providerIds = KNOWN_CHAT_API_PROVIDER_OPTIONS.map(([provider]) => provider);

test("model list uses GET with the selected key and only returns unique model metadata", async () => {
  const result = await listChatApiModels(config, async (url, options) => {
    const catalogUrl = new URL(url);
    assert.equal(catalogUrl.origin + catalogUrl.pathname, "https://openrouter.ai/api/v1/models");
    assert.equal(catalogUrl.searchParams.get("endpoints"), routerChatPath);
    assert.equal(catalogUrl.searchParams.get("output_modalities"), "text");
    assert.equal(options.headers.Authorization, "Bearer test-only-key");
    assert.equal(options.body, undefined);
    assert.equal(options.redirect, "error");
    return json({ data: [{ id: "z/model", name: "Z", other: "private" }, { id: "a/model" }, { id: "a/model" }, {}] });
  });
  assert.deepEqual(result, [{ id: "a/model", name: "a/model", pricing: {}, inputModalities: [], contextLength: null }, { id: "z/model", name: "Z", pricing: {}, inputModalities: [], contextLength: null }]);
});

test("model listing handles provider base paths, full completions URLs and query parameters", async () => {
  for (const provider of ["deepseek", "openai"]) {
    const baseUrl = getOfficialChatApiBaseUrl(provider);
    await listChatApiModels({ ...config, provider, baseUrl }, async (url) => {
      assert.equal(url, `${baseUrl}/models`);
      return json({ data: [] });
    });
  }
  await listChatApiModels({ ...config, provider: "custom", baseUrl: "https://example.test/v1/chat/completions?api-version=v1" }, async (url) => {
    assert.equal(url, "https://example.test/v1/models?api-version=v1");
    return json({ data: [] });
  });
});

test("official provider model catalogs use their documented paths and response formats", async () => {
  let qwenPage = 0;
  const qwen = await listChatApiModels({ ...config, provider: "qwen", baseUrl: getOfficialChatApiBaseUrl("qwen") }, async (url, options) => {
    const target = new URL(url);
    assert.equal(target.origin + target.pathname, "https://dashscope-intl.aliyuncs.com/api/v1/models");
    assert.equal(target.searchParams.get("page_size"), "100");
    assert.equal(options.headers.Authorization, "Bearer test-only-key");
    if (qwenPage++ === 0) {
      assert.equal(target.searchParams.get("page_no"), "1");
      return json({ success: true, output: { total: 4, page_no: 1, page_size: 3, models: [
        { model: "qwen-text", name: "Qwen Text", inference_metadata: { request_modality: ["Text"], response_modality: ["Text"] } },
        { model: "decision-model", name: "Decision Model", inference_metadata: { request_modality: ["Text"], response_modality: ["Text"] } },
        { model: "wan-image", name: "Wan Image", inference_metadata: { request_modality: ["Text"], response_modality: ["Image"] } }
      ] } });
    }
    assert.equal(target.searchParams.get("page_no"), "2");
    return json({ success: true, output: { total: 4, page_no: 2, page_size: 3, models: [
      { model: "qwen-vision", name: "Qwen Vision", inference_metadata: { request_modality: ["Text", "Image"], response_modality: ["Text"] } }
    ] } });
  });
  assert.deepEqual(qwen.map((item) => item.id), ["qwen-text", "qwen-vision"]);

  let coherePage = 0;
  const cohere = await listChatApiModels({ ...config, provider: "cohere", baseUrl: getOfficialChatApiBaseUrl("cohere") }, async (url) => {
    const target = new URL(url);
    assert.equal(target.origin + target.pathname, "https://api.cohere.ai/v1/models");
    assert.equal(target.searchParams.get("endpoint"), "chat");
    assert.equal(target.searchParams.get("page_size"), "1000");
    if (coherePage++ === 0) {
      assert.equal(target.searchParams.get("page_token"), null);
      return json({ models: [
        { name: "command-a", endpoints: ["chat"] },
        { name: "embed-v4", endpoints: ["embed"] }
      ], next_page_token: "second" });
    }
    assert.equal(target.searchParams.get("page_token"), "second");
    return json({ models: [{ name: "command-r", endpoints: ["chat"] }] });
  });
  assert.deepEqual(cohere.map((item) => item.id), ["command-a", "command-r"]);

  const mistral = await listChatApiModels({ ...config, provider: "mistral", baseUrl: getOfficialChatApiBaseUrl("mistral") }, async (url) => {
    assert.equal(url, "https://api.mistral.ai/v1/models");
    return json({ data: [
      { id: "mistral-large", capabilities: { completion_chat: true, vision: false } },
      { id: "pixtral", capabilities: { completion_chat: true, vision: true } },
      { id: "mistral-embed", capabilities: { completion_chat: false } }
    ] });
  });
  assert.deepEqual(mistral.map((item) => item.id), ["mistral-large", "pixtral"]);
});

test("Gemini model listing uses the native API, pagination and generateContent capability", async () => {
  const result = await listChatApiModels({ ...config, provider: "gemini", baseUrl: getOfficialChatApiBaseUrl("gemini") }, async (url, options) => {
    assert.equal(options.headers["x-goog-api-key"], "test-only-key");
    assert.equal(options.headers.Authorization, undefined);
    const model = (name, displayName) => ({ name, displayName, supportedGenerationMethods: ["generateContent"] });
    if (url.endsWith("?pageToken=second")) return json({ models: [
      model("models/gemini-2.5-flash", "Gemini 2.5 Flash"),
      model("models/gemini-3.1-flash-image", "Nano Banana 2"),
      model("models/gemini-3.8-flash-tts", "Gemini TTS"),
      model("models/gemini-3.8-live", "Gemini Live"),
      model("models/gemini-3.5-transcribe", "Gemini Transcribe"),
      model("models/gemini-nano-banana-2.1", "Nano Banana 2.1"),
      model("models/gemini-omni-1.2-flash", "Gemini Omni Flash"),
      model("models/veo-3", "Veo")
    ] });
    assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/models");
    return json({ nextPageToken: "second", models: [
      model("models/gemini-2.5-pro", "Gemini 2.5 Pro"), { name: "models/embedding", supportedGenerationMethods: ["embedContent"] }
    ] });
  });
  assert.deepEqual(result, [
    { id: "gemini-2.5-flash", name: "Gemini 2.5 Flash" },
    { id: "gemini-2.5-pro", name: "Gemini 2.5 Pro" }
  ]);
});

test("OpenAI model list retains chat and fine-tuned models but excludes other API surfaces", async () => {
  const data = [
    "gpt-5.4-mini", "gpt-6.1-sol", "gpt-4o", "o3", "ft:gpt-4o-mini-2024-07-18:team:story:id",
    "gpt-4o-realtime-preview", "gpt-4o-mini-tts", "gpt-4o-mini-transcribe", "gpt-4o-audio-preview",
    "gpt-5.4-pro", "o3-pro", "gpt-5.3-codex", "gpt-3.5-turbo-instruct",
    "text-embedding-3-small", "omni-moderation-latest", "dall-e-3", "gpt-image-1", "sora-2", "whisper-1"
  ].map(id => ({ id }));
  const result = await listChatApiModels({ ...config, provider: "openai", baseUrl: getOfficialChatApiBaseUrl("openai") },
    async () => json({ data }));
  assert.deepEqual(new Set(result.map(model => model.id)), new Set(data.slice(0, 5).map(model => model.id)));
});

test("OpenRouter excludes models that return images or require a different route", async () => {
  const item = (id, output, input, endpoints = [routerChatPath]) => ({
    id, architecture: { input_modalities: input, output_modalities: output }, endpoints
  });
  const data = [
    item("test/text", ["text"], ["text"]),
    item("test/vision", ["text"], ["image", "text"]),
    item("test/image-generator", ["text", "image"], ["image", "text"]),
    item("test/embeddings", ["embeddings"], ["text"]),
    item("test/audio", ["text"], ["audio"]),
    item("test/rerank", ["text"], ["text"], ["/api/v1/rerank"])
  ];
  const fetchImpl = async () => json({ data });
  assert.deepEqual((await listChatApiModels(config, fetchImpl)).map(model => model.id), ["test/text", "test/vision"]);
  assert.deepEqual((await listChatApiModels({ ...config, imageOnly: true }, fetchImpl)).map(model => model.id), ["test/vision"]);
});

test("compatible catalogs hide obvious specialist models without assuming private names", async () => {
  const result = await listChatApiModels({ ...config, provider: "custom" }, async () => json({ data: [
    { id: "internal/private-story-v2" },
    { id: "qwen3-vl-32b", input_modalities: ["text", "image"], output_modalities: ["text"] },
    { id: "BAAI/bge-m3" },
    { id: "deepseek-ocr-2" },
    { id: "private-item", output_modalities: ["image"] },
    { id: "flux.1-dev" }
  ] }));
  assert.deepEqual(result.map(model => model.id), ["internal/private-story-v2", "qwen3-vl-32b"]);
});

test("Gemini region failures explain proxy settings without exposing upstream response text", async () => {
  const gemini = { ...config, provider: "gemini", baseUrl: getOfficialChatApiBaseUrl("gemini") };
  await assert.rejects(listChatApiModels(gemini, async () => json({ error: { message: "User location is not supported for the API use. secret-key" } }, 400)), error => {
    assert.match(error.message, /HTTP 400.*地區.*API Proxy/u);
    assert.doesNotMatch(error.message, /secret-key/u);
    return true;
  });
  await assert.rejects(listChatApiModels(gemini, async () => json({ error: { message: "secret-key" } }, 400)), /HTTP 400/u);
  await assert.rejects(listChatApiModels(gemini, async () => new Response("not json", { status: 400 })), /HTTP 400/u);
});

test("both web model catalogs include unsaved proxy credentials and invalidate their snapshot when changed", () => {
  const source = fs.readFileSync(new URL("../src/public/app.js", import.meta.url), "utf8");
  const fields = {
    envField_API_PROXY_ENABLED: "1",
    envField_API_PROXY_URL: "http://127.0.0.1:7890",
    envField_API_PROXY_USERNAME: "unsaved-user",
    envField_API_PROXY_PASSWORD: "unsaved-password",
    envField_CHAT_API_PROVIDER: "gemini",
    envField_CHAT_API_MODEL: "",
    chatApiPrimaryKeyInput: "gemini-test-key",
    envField_CHAT_MODEL_API_PROVIDER: "openrouter",
    envField_CHAT_MODEL_API_KEY: "model-test-key"
  };
  const scope = vm.createContext({
    getEnvControlValue: input => input?.value || "",
    document: { getElementById: id => Object.hasOwn(fields, id) ? { value: fields[id] } : null }
  });
  const start = source.indexOf("function getApiModelListDraft(");
  vm.runInContext(source.slice(start, source.indexOf("\n}", start) + 2), scope);
  for (const provider of providerIds) {
    for (const prefix of ["CHAT_API", "CHAT_MODEL_API"]) {
      fields[`envField_${prefix}_PROVIDER`] = provider;
      const before = scope.getApiModelListDraft(prefix);
      assert.equal(before[`${prefix}_PROVIDER`], provider);
      assert.equal(before.API_PROXY_URL, fields.envField_API_PROXY_URL);
      assert.equal(before.API_PROXY_USERNAME, fields.envField_API_PROXY_USERNAME);
      assert.equal(before.API_PROXY_PASSWORD, fields.envField_API_PROXY_PASSWORD);
      assert.equal(before[`${prefix}_KEY`], prefix === "CHAT_API" ? "gemini-test-key" : "model-test-key");
      assert.equal(before[`${prefix}_MODEL`], "");
      for (const key of ["API_PROXY_ENABLED", "API_PROXY_URL", "API_PROXY_USERNAME", "API_PROXY_PASSWORD"]) {
        const original = fields[`envField_${key}`];
        fields[`envField_${key}`] += "changed";
        assert.notEqual(JSON.stringify(scope.getApiModelListDraft(prefix)), JSON.stringify(before));
        fields[`envField_${key}`] = original;
      }
    }
  }
});

test("model listing follows bounded cursor pagination", async () => {
  let calls = 0;
  const result = await listChatApiModels(config, async (url) => {
    calls += 1;
    if (calls === 1) return json({ data: [{ id: "a" }], has_more: true, last_id: "a" });
    assert.equal(new URL(url).searchParams.get("after"), "a");
    return json({ data: [{ id: "b" }] });
  });
  assert.equal(calls, 2);
  assert.deepEqual(result.map((item) => item.id), ["a", "b"]);
  await assert.rejects(listChatApiModels(config, async () => json({ data: [{ id: "a" }], has_more: true })), /分頁異常/u);
});

test("automatic model choices respect credentials and ignore a late response from another provider", async () => {
  const web = fs.readFileSync(new URL("../src/public/app.js", import.meta.url), "utf8");
  const values = { CHAT_API_PROVIDER: "gemini", CHAT_API_KEY: "", CHAT_API_MODEL: "my-manual-model" };
  const button = { dataset: {}, isConnected: true };
  const status = {};
  const choices = { replaceChildren(...items) { this.items = items; } };
  const waiting = [];
  const calls = [];
  const scope = vm.createContext({
    document: {
      querySelector: () => button,
      getElementById: id => ({ CHAT_API_modelsStatus: status, CHAT_API_modelChoices: choices,
        CHAT_API_models: { replaceChildren() {} }, envField_CHAT_API_MODEL: { value: values.CHAT_API_MODEL } })[id],
      createElement: () => ({})
    },
    Option: function Option(label, value) { Object.assign(this, { label, value }); },
    getApiModelListDraft: () => ({ ...values }),
    clearApiModelList() {}, syncApiCatalogControls() {},
    requestApiCatalog: (prefix, action, env) => {
      calls.push(env.CHAT_API_PROVIDER);
      return new Promise(resolve => waiting.push(resolve));
    }
  });
  const start = web.indexOf("async function loadApiModelList(");
  vm.runInContext(web.slice(start, web.indexOf("\n}", start) + 2), scope);
  await scope.loadApiModelList("CHAT_API", true);
  assert.deepEqual(calls, []);
  values.CHAT_API_KEY = "test-key";
  const previous = scope.loadApiModelList("CHAT_API", true);
  values.CHAT_API_PROVIDER = "zhipu";
  values.CHAT_API_KEY = "";
  const current = scope.loadApiModelList("CHAT_API", true);
  waiting[1]({ models: [{ id: "glm-5.3", name: "GLM-5.3" }] });
  await current;
  waiting[0]({ models: [{ id: "gemini-old", name: "Gemini" }] });
  await previous;
  assert.deepEqual(calls, ["gemini", "zhipu"]);
  assert.deepEqual(choices.items.map(item => item.value), ["", "glm-5.3"]);
  assert.match(status.textContent, /公開目錄.*設定未變更/u);
  assert.equal(choices.value, "");
  assert.equal(values.CHAT_API_MODEL, "my-manual-model");
});

test("model listing does not fetch with missing credentials or guess deployment model endpoints", async () => {
  const noFetch = async () => assert.fail("must not fetch");
  await assert.rejects(listChatApiModels({ ...config, provider: "openai", apiKey: "" }, noFetch), /API Key/u);
  await assert.rejects(listChatApiModels({ ...config, baseUrl: "https://example.test/deployments/a/chat/completions" }, noFetch), /deployment/u);
  await assert.rejects(listChatApiModels({ ...config, baseUrl: "file:///tmp/x" }, noFetch), /有效/u);
  await listChatApiModels({ ...config, apiKey: "" }, async (_, options) => {
    assert.equal(options.headers.Authorization, undefined);
    return json({ data: [] });
  });
});

test("model list errors never echo upstream secrets or silently invent a list", async () => {
  await assert.rejects(listChatApiModels(config, async () => json({ error: "secret-key" }, 401)), (error) => {
    assert.match(error.message, /HTTP 401/u);
    assert.doesNotMatch(error.message, /secret-key/u);
    return true;
  });
  await assert.rejects(listChatApiModels(config, async () => new Response("not json")), /JSON/u);
  await assert.rejects(listChatApiModels(config, async () => json({ models: [] })), /標準模型清單/u);
  await assert.rejects(listChatApiModels(config, async () => { throw new Error("secret-key"); }), /無法連接/u);
});

test("model list aborts a slow upstream after 15 seconds", async () => {
  const listWithFastTimer = vm.runInNewContext(`(${listChatApiModels.toString()})`, {
    text: (value) => typeof value === "string" ? value.trim() : "",
    OPENROUTER_CHAT_ENDPOINT: routerChatPath,
    buildChatApiCompletionsUrl, isDeploymentChatCompletionsUrl, URL, AbortController,
    setTimeout(callback, milliseconds) {
      assert.equal(milliseconds, 15000);
      queueMicrotask(callback);
      return 1;
    },
    clearTimeout() {}
  });
  const pending = listWithFastTimer(config, (_, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
  }));
  await assert.rejects(pending, /逾時/u);
});

test("OpenRouter primary key and model survive switching without retaining old groups", () => {
  const { drafts } = createChatApiProviderDrafts({
    CHAT_API_PROVIDER: "openrouter", OPENROUTER_API_KEY: "router-1", OPENROUTER_API_KEY2: "router-processing",
    OPENROUTER_API_KEY_GROUP2: "router-2", OPENROUTER_MODEL: "openai/gpt-4.1", DEEPSEEK_API_KEY: "deepseek-1"
  });
  const env = Object.fromEntries(getChatApiProviderEnvEntries(drafts));
  assert.equal(env.OPENROUTER_MODEL, "openai/gpt-4.1");
  assert.equal(env.OPENROUTER_API_KEY2, undefined);
  assert.equal(env.OPENROUTER_API_KEY_GROUP2, undefined);
  assert.equal(resolveChatApiKey(env, "openrouter"), "router-1");
  assert.equal(resolveChatApiKey({ DEEPSEEK_API_KEY: "other" }, "openrouter"), "");
  assert.equal(resolveChatApiKey(env, "deepseek"), "deepseek-1");
});

test("new official providers never borrow another provider's key", () => {
  const env = {
    CHAT_API_PROVIDER: "qwen",
    CHAT_API_KEY: "active-qwen",
    KIMI_API_KEY: "kimi-key",
    META_API_KEY: "meta-key",
    TOKENHUB_API_KEY: "tokenhub-key"
  };
  assert.equal(resolveChatApiKey(env, "qwen"), "active-qwen");
  assert.equal(resolveChatApiKey(env, "kimi"), "kimi-key");
  assert.equal(resolveChatApiKey(env, "meta"), "meta-key");
  assert.equal(resolveChatApiKey(env, "tokenhub"), "tokenhub-key");
  assert.equal(resolveChatApiKey(env, "xai"), "");
});

test("OpenRouter provider catalog and provider-filtered vision models use separate official APIs", async () => {
  const providers = await listOpenRouterProviders(config, async (url) => {
    assert.equal(url, "https://openrouter.ai/api/v1/providers");
    return json({ data: [{ name: "Z", slug: "z" }, { name: "DeepInfra", slug: "deepinfra" }, {}] });
  });
  assert.deepEqual(providers, [{ name: "DeepInfra", slug: "deepinfra" }, { name: "Z", slug: "z" }]);
  const models = await listChatApiModels({ ...config, openrouterProvider: "deepinfra/fp8", imageOnly: true }, async (url) => {
    assert.equal(new URL(url).searchParams.get("providers"), "deepinfra");
    assert.equal(new URL(url).searchParams.get("input_modalities"), "image");
    return json({ data: [{ id: "author/vision", pricing: { prompt: "0", completion: "0.000002" }, architecture: { input_modalities: ["text", "image"] }, context_length: 65536 }] });
  });
  assert.equal(models[0].contextLength, 65536);
  assert.equal(models[0].pricing.prompt, "0");
  assert.deepEqual(models[0].inputModalities, ["text", "image"]);
});

test("OpenRouter endpoint prices preserve exact routes, zero, missing rates and health status", async () => {
  const result = await listOpenRouterModelEndpoints({ ...config, model: "author/model:free" }, async (url) => {
    assert.equal(url, "https://openrouter.ai/api/v1/models/author/model%3Afree/endpoints");
    return json({ data: { id: "author/model:free", architecture: { input_modalities: ["image"] }, endpoints: [
      { tag: "deepinfra/fp8", provider_name: "DeepInfra", pricing: { prompt: "0", completion: "0.000001", request: "0.01", input_cache_read: null }, status: -2 },
      { tag: "azure/us", provider_name: "Azure", pricing: { prompt: "0.000003" }, status: 0 }
    ] } });
  });
  assert.equal(result.endpoints.length, 2);
  assert.equal(result.endpoints[0].tag, "deepinfra/fp8");
  assert.equal(result.endpoints[0].status, -2);
  assert.deepEqual(result.endpoints[0].pricing, { prompt: "0", completion: "0.000001", request: "0.01" });
  assert.deepEqual(normalizeOpenRouterPricing({ prompt: -1, completion: "secret", image: "", request: false }), {});
  await assert.rejects(listOpenRouterModelEndpoints({ ...config, model: "../models" }, async () => assert.fail()), /完整/u);
  await assert.rejects(listOpenRouterProviders({ provider: "deepseek" }, async () => assert.fail()), /僅適用/u);
  await assert.rejects(listOpenRouterProviders(config, async () => json({ error: "secret" }, 401)), /HTTP 401/u);
  await assert.rejects(listOpenRouterProviders(config, async () => new Response("secret")), /無法讀取/u);
});

test("OpenRouter routing is strict only when selected and never leaks to direct providers", () => {
  for (const stream of [true, false]) {
    for (const slug of ["deepinfra", "deepinfra/fp8", "azure/us"]) {
      const body = buildChatApiRequestBody({ provider: "openrouter", openrouterProvider: slug, model: "author/model", messages: [], stream });
      assert.deepEqual(body.provider, { only: [slug], order: [slug], allow_fallbacks: false });
    }
  }
  assert.equal(buildChatApiRequestBody({ provider: "openrouter", messages: [] }).provider, undefined);
  assert.equal(buildChatApiRequestBody({ provider: "deepseek", openrouterProvider: "deepinfra", messages: [] }).provider, undefined);
  assert.throws(() => buildChatApiRequestBody({ provider: "openrouter", openrouterProvider: "bad value", messages: [] }), /無效/u);
  const source = fs.readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  const calls = [...source.matchAll(/buildChatApiRequestBody\(\{([\s\S]*?)\}\),/gu)];
  assert.equal(calls.length, 3);
  assert.ok(calls.every((call) => call[1].includes("openrouterProvider:")), "test, nonstream and stream all receive routing");
});

test("OpenRouter usage keeps actual USD charges including free usage without direct-provider estimation", async () => {
  const source = fs.readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  const scope = vm.createContext({ safeText: (value) => String(value ?? "").trim(), TextDecoder, openRouterEndpointPricing: new Map(), CHAT_API_COST_PRICING: [] });
  for (const name of ["nonNegativeUsageNumber", "normalizeAiUsageCost", "normalizeAiUsage", "getAiUsagePricingForModel", "calculateAiUsageCost", "extractChatApiMessageText", "hasUsageTokens", "readChatApiStreamBody"]) {
    const start = source.indexOf(`${name === "readChatApiStreamBody" ? "async " : ""}function ${name}(`);
    vm.runInContext(source.slice(start, source.indexOf("\n}", start) + 2), scope);
  }
  for (const amount of [0, 0.0023]) {
    const usage = scope.normalizeAiUsage({ prompt_tokens: 500, completion_tokens: 20, cost: amount }, "openrouter");
    assert.equal(usage.cost.amount, amount);
    assert.equal(usage.cost.currency, "USD");
    const reloaded = scope.normalizeAiUsage(JSON.parse(JSON.stringify(usage)));
    assert.equal(scope.calculateAiUsageCost(reloaded, "deepseek/deepseek-v4-pro").amount, amount);
  }
  const missing = scope.normalizeAiUsage({ prompt_tokens: 100 }, "openrouter");
  assert.equal(scope.calculateAiUsageCost(missing, "deepseek/deepseek-v4-pro"), null);
  const streamed = await scope.readChatApiStreamBody(new Response('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":1,"cost":0.001}}\n\ndata: [DONE]\n\n'), { apiProvider: "openrouter" });
  assert.equal(streamed.usage.cost.amount, 0.001);
});

test("all three real request paths send the selected inference route", async () => {
  const { normalizeWordReplacements, prepareWordReplacementMessages, restoreReplacedWords, createWordRestorer } = await import("../src/word-replacements.js");
  const source = fs.readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  const sent = [];
  const mainConfig = { ...config, model: "author/model", completionsUrl: `${config.baseUrl}/chat/completions`, openrouterProvider: "deepinfra/fp8" };
  const scope = vm.createContext({
    normalizeWordReplacements, prepareWordReplacementMessages, restoreReplacedWords, createWordRestorer,
    useSpecialistModelApi: () => false,
    isContextCompressionPurpose: () => false,
    process: { env: {} }, state: {},
    buildChatApiRequestBody, adaptChatApiRequestBody, buildChatApiRequestHeaders, isDeploymentChatCompletionsUrl, clearTimeout,
    normalizeChatApiRetryCount,
    fetchGeminiNative: (url, options, fetchImpl) => fetchImpl(url, options),
    fetchChatApiWithRetry: (url, options, config) => fetchChatApiWithRetry(url, options, { ...config, fetchImpl: scope.fetch }),
    resolveChatApiTestConfig: () => mainConfig,
    getChatApiProvider: () => mainConfig.provider,
    envFirstText: () => mainConfig.openrouterProvider,
    getChatApiKey: () => "mock-key", getChatApiModel: () => "author/model",
    getChatApiCompletionsUrl: () => mainConfig.completionsUrl,
    getChatApiTemperature: () => 0.5, resolveChatApiMaxTokens: () => 1024,
    getChatApiMaxTokensParamName: () => "max_tokens",
    getChatApiReasoningEffort: () => "", getUiLanguage: () => "zh-TW",
    localizeChatApiMessages: (messages) => messages,
    sanitizeChatApiMessagesForLog: (messages) => [...messages],
    appendAiLogToState() {}, appendAiLog() {}, refreshRequestPricing() {}, nowIso: () => "2026-09-08T00:00:00Z",
    createTimeoutController: () => ({ controller: new AbortController(), cleanup() {} }),
    isGenerationStoppedError: () => false, formatFetchErrorMessage: () => "mock transport stopped",
    safeText: (value) => String(value ?? "").trim(),
    fetch: async (url, options) => { sent.push({ url, body: JSON.parse(options.body) }); throw new Error("mock transport stopped"); }
  });
  scope.fetchModelApi = scope.fetch;
  for (const name of ["testChatApiConnection", "callChatApiCompletionRaw", "callChatApiCompletionStreamRaw"]) {
    const start = source.indexOf(`async function ${name}(`);
    vm.runInContext(source.slice(start, source.indexOf("\n}\n", start) + 2), scope);
  }
  assert.equal((await scope.testChatApiConnection()).ok, false);
  await assert.rejects(scope.callChatApiCompletionRaw({ messages: [] }), /mock transport stopped/u);
  await assert.rejects(scope.callChatApiCompletionStreamRaw({ messages: [] }), /mock transport stopped/u);
  assert.equal(sent.length, 3);
  for (const [index, slug] of ["deepinfra/fp8", "deepinfra/fp8", "deepinfra/fp8"].entries()) {
    assert.deepEqual(sent[index].body.provider, { only: [slug], order: [slug], allow_fallbacks: false });
  }
  mainConfig.provider = "deepseek";
  await scope.testChatApiConnection();
  assert.equal(sent.at(-1).body.provider, undefined);

  mainConfig.provider = "gemini";
  mainConfig.model = "";
  scope.getChatApiModel = () => "";
  const requestsBefore = sent.length;
  const missing = await scope.testChatApiConnection();
  assert.equal(missing.ok, false);
  assert.match(missing.message, /尚未設定.*模型/u);
  await assert.rejects(scope.callChatApiCompletionRaw({ messages: [] }), /尚未設定.*模型/u);
  await assert.rejects(scope.callChatApiCompletionStreamRaw({ messages: [] }), /尚未設定.*模型/u);
  assert.equal(sent.length, requestsBefore, "missing model must not send or bill any request");

  mainConfig.completionsUrl = "https://gateway.test/deployments/gemini-2.5-pro/chat/completions?api-version=v1";
  await scope.testChatApiConnection();
  await assert.rejects(scope.callChatApiCompletionRaw({ messages: [] }), /mock transport stopped/u);
  await assert.rejects(scope.callChatApiCompletionStreamRaw({ messages: [] }), /mock transport stopped/u);
  assert.equal(sent.length, requestsBefore + 3, "deployment URL may omit the model");
  assert.ok(sent.slice(requestsBefore).every(request => !Object.hasOwn(request.body, "model")));

  Object.assign(mainConfig, { provider: "gemini", model: "gemini-4-argon", reasoningEffort: "medium", completionsUrl: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions" });
  scope.getChatApiModel = () => mainConfig.model;
  scope.getChatApiReasoningEffort = () => mainConfig.reasoningEffort;
  const googleRequestsBefore = sent.length;
  await scope.testChatApiConnection();
  await assert.rejects(scope.callChatApiCompletionRaw({ messages: [] }), /mock transport stopped/u);
  await assert.rejects(scope.callChatApiCompletionStreamRaw({ messages: [] }), /mock transport stopped/u);
  assert.equal(sent.length, googleRequestsBefore + 3);
  assert.ok(sent.slice(googleRequestsBefore).every(request => request.body.reasoning_effort === "medium" && request.body.model === "gemini-4-argon"));
});

test("all provider credentials are excluded from global and author defaults", () => {
  const source = fs.readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  const scope = vm.createContext({ safeText: (value) => String(value ?? "").trim() });
  const constants = source.indexOf("const DEFAULT_ENV_SECRET_KEY_PATTERN");
  vm.runInContext(source.slice(constants, source.indexOf("\n]);", constants) + 4), scope);
  const start = source.indexOf("function isDefaultEnvSecretKey(");
  vm.runInContext(source.slice(start, source.indexOf("\n}", start) + 2), scope);
  for (const key of ["OPENROUTER_API_KEY", "OPENROUTER_API_KEY2", "OPENROUTER_API_KEY_GROUP2", "OPENROUTER_API_KEY_GROUP2_2", "OPENROUTER_API_KEY_GROUP10", "CHAT_API_KEY_GROUP10_12", "deepseek_key12", "QWEN_API_KEY", "META_API_KEY", "TOKENHUB_API_KEY", "CHAT_IMAGE_API_KEY", "CHAT_MODEL_API_DEEPSEEK_KEY", "CHAT_IMAGE_API_OPENAI_KEY", "API_PROXY_ENABLED", "API_PROXY_URL", "API_PROXY_USERNAME", "API_PROXY_PASSWORD"]) {
    assert.equal(scope.isDefaultEnvSecretKey(key), true, key);
  }
  assert.equal(scope.isDefaultEnvSecretKey("OPENROUTER_MODEL"), false);
});

test("runtime and connection tests enforce official URLs but preserve custom URLs", () => {
  const source = fs.readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  const env = {};
  const scope = vm.createContext({
    process: { env }, DEFAULT_CHAT_API_PROVIDER: "deepseek", DEFAULT_CHAT_API_MODEL: "default",
    state: { conversationSettings: { chatOutputModel: "legacy-deepseek-model" } },
    normalizeConversationSettings: value => value, getAppDefaultEnvText: key => key === "CHAT_API_MODEL" ? "author-deepseek-model" : "",
    normalizeChatApiRetryCount,
    safeText: (value) => String(value ?? "").trim(), buildChatApiCompletionsUrl, resolveChatApiModelForEndpoint,
    resolveChatApiKey, resolveChatApiReasoningEffort: () => "", getChatApiRequestTimeoutMs: () => 30000,
    getChatApiReasoningEffort: () => "", resolveChatApiMaxTokensParamName
  });
  for (const name of ["envFirstText", "envObjectFirstText", "envObjectFirstNumber", "normalizeChatApiProvider", "getChatApiProvider", "getDefaultChatApiBaseUrl", "getChatApiBaseUrl", "getChatApiCompletionsUrlFromBaseUrl", "getChatApiCompletionsUrl", "getChatApiProviderBaseUrlAliases", "getChatApiProviderModelAliases", "getPrimaryChatApiKey", "getChatApiModel", "resolveChatApiTestConfig"]) {
    const start = source.indexOf(`function ${name}(`);
    assert.ok(start >= 0, name);
    vm.runInContext(source.slice(start, source.indexOf("\n}", start) + 2), scope);
  }
  for (const provider of providerIds) {
    const base = "https://proxy.example.test/v1";
    Object.assign(env, { CHAT_API_PROVIDER: provider, CHAT_API_BASE_URL: base });
    const expected = provider === "custom" ? base : getOfficialChatApiBaseUrl(provider);
    assert.equal(scope.getChatApiBaseUrl(), expected);
    assert.equal(scope.resolveChatApiTestConfig(env).baseUrl, expected);
    assert.equal(scope.resolveChatApiTestConfig(env).model, provider === "deepseek" ? "default" : "");
    assert.equal(scope.getChatApiModel(), provider === "deepseek" ? "author-deepseek-model" : "");
    const modelKey = scope.getChatApiProviderModelAliases(provider)[0];
    const selectedModel = `${provider}-test-model`;
    env[modelKey] = selectedModel;
    assert.equal(scope.getChatApiModel(), selectedModel);
    assert.equal(scope.resolveChatApiTestConfig(env).model, selectedModel);
    delete env[modelKey];
  }
  assert.equal(scope.resolveChatApiTestConfig({ CHAT_API_PROVIDER: "openrouter", CHAT_API_OPENROUTER_PROVIDER: "deepinfra/fp8" }).openrouterProvider, "deepinfra/fp8");
  Object.assign(env, { CHAT_API_PROVIDER: "gemini", CHAT_API_MODEL: "models/gemini-2.5-flash" });
  assert.equal(scope.getChatApiModel(), "gemini-2.5-flash");
  assert.equal(scope.resolveChatApiTestConfig(env).model, "gemini-2.5-flash");
  Object.assign(env, { CHAT_API_PROVIDER: "deepseek", CHAT_API_MODEL: "" });
  assert.equal(scope.getChatApiModel(), "legacy-deepseek-model");
});
