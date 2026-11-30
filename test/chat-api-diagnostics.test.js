import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { fetchChatApiWithRetry } from "../src/chat-api-request.js";
import { fetchGeminiNative } from "../src/gemini-native.js";
import { composeReasonerSystemPrompt } from "../src/jailbreak-content.js";
import { appendAssistantContinuationMessage } from "../src/assistant-continuation.js";
import { normalizeWordReplacements, prepareWordReplacementMessages, restoreReplacedWords, createWordRestorer } from "../src/word-replacements.js";

const source = fs.readFileSync(new URL("../src/index.js", import.meta.url), "utf8");

function createScope(responses) {
  const logs = [];
  const scope = vm.createContext({
    composeReasonerSystemPrompt, appendAssistantContinuationMessage,
    normalizeWordReplacements, prepareWordReplacementMessages, restoreReplacedWords, createWordRestorer,
    useSpecialistModelApi: () => false,
    process: { env: {} }, state: {}, AbortController, CHAT_API_LENGTH_RETRY_LIMIT: 1,
    getChatApiKey: () => "test", getChatApiModel: () => "test-model", getChatApiTemperature: () => 1,
    resolveChatApiMaxTokens: () => 64000, localizeChatApiMessages: x => x, getUiLanguage: () => "zh-TW",
    sanitizeChatApiMessagesForLog: x => [...x], getChatApiCompletionsUrl: () => "https://example.test",
    getChatApiProvider: () => "deepseek", envFirstText: () => "", getChatApiReasoningEffort: () => "",
    getChatApiMaxTokensParamName: () => "max_tokens",
    buildChatApiRequestBody: x => x, adaptChatApiRequestBody: x => x, buildChatApiRequestHeaders: () => ({}),
    isDeploymentChatCompletionsUrl: () => false, normalizeChatApiRetryCount: () => 1,
    createTimeoutController: () => ({ controller: new AbortController(), cleanup() {} }),
    fetchChatApiWithRetry: async (_, __, options) => { options.onRetry?.({ attempt: 1, status: 503 }); return responses.shift(); },
    fetchModelApi() {}, refreshRequestPricing() {}, throwIfGenerationStopped() {}, isGenerationStoppedError: () => false,
    normalizeAiUsage: x => x || null, safeText: x => typeof x === "string" ? x : "",
    extractChatApiMessageText: x => x || "", shouldRetryChatApiLength: () => true,
    shouldRetryChatApiEmptyResponse: (content, count) => !content && count < 1,
    buildChatApiLengthRetryMessages: x => x, nowIso: () => "2026-10-28",
    appendAiLogToState: x => logs.push(x), appendAiLog: x => logs.push(x),
    readChatApiStreamBody: async response => response.streamed
  });
  const compressionPurpose = source.indexOf("function isContextCompressionPurpose(");
  vm.runInContext(source.slice(compressionPurpose, source.indexOf("\n}\n", compressionPurpose) + 2), scope);
  for (const name of ["callChatApiCompletionRaw", "callChatApiCompletionStreamRaw"]) {
    const start = source.indexOf(`async function ${name}(`);
    vm.runInContext(source.slice(start, source.indexOf("\n}\n", start) + 2), scope);
  }
  return { scope, logs };
}

for (const stream of [false, true]) {
  test(`${stream ? "streaming" : "non-streaming"} matches simplified input and restores simplified output`, async () => {
    const response = {
      ok: true,
      streamed: { content: "画家", reasoningContent: "", finishReason: "stop", usage: null },
      json: async () => ({ choices: [{ message: { content: "画家" }, finish_reason: "stop" }] })
    };
    const { scope } = createScope([response]);
    scope.state.wordReplacements = { enabled: true, entries: [{ from: "頭髮", to: "畫家" }] };
    let sent;
    scope.fetchChatApiWithRetry = async (_url, options) => { sent = JSON.parse(options.body); return response; };
    scope.readChatApiStreamBody = async (res, options) => { options.onContentDelta("画"); options.onContentDelta("家"); return res.streamed; };
    let deltas = "";
    const method = stream ? scope.callChatApiCompletionStreamRaw : scope.callChatApiCompletionRaw;
    const result = await method({ messages: [{ role: "user", content: "头发" }], onContentDelta: part => { deltas += part; } });
    assert.match(sent.messages[0].content, /^畫家/u);
    assert.equal(result.content, "頭髮");
    if (stream) assert.equal(deltas, "頭髮");
  });

  test(`${stream ? "streaming" : "non-streaming"} applies global word rules to the real request and restores the reply`, async () => {
    const response = {
      ok: true,
      streamed: { content: "錒郗", reasoningContent: "", finishReason: "stop", usage: null },
      json: async () => ({ choices: [{ message: { content: "錒郗" }, finish_reason: "stop" }] })
    };
    const { scope } = createScope([response]);
    scope.state.wordReplacements = { enabled: true, entries: [{ from: "操", to: "錒" }, { from: "射", to: "郗" }] };
    let sent;
    scope.fetchChatApiWithRetry = async (_url, options) => { sent = JSON.parse(options.body); return response; };
    scope.readChatApiStreamBody = async (res, options) => {
      options.onContentDelta("錒");
      options.onContentDelta("郗");
      return res.streamed;
    };
    let deltas = "";
    const method = stream ? scope.callChatApiCompletionStreamRaw : scope.callChatApiCompletionRaw;
    const original = [{ role: "user", content: "操射" }];
    const result = await method({ messages: original, onContentDelta: (part) => { deltas += part; } });
    assert.match(sent.messages[0].content, /^錒郗/u);
    assert.match(sent.messages[0].content, /操改為錒/u);
    assert.equal(result.content, "操射");
    assert.equal(original[0].content, "操射");
    if (stream) assert.equal(deltas, "操射");
  });

  test(`${stream ? "streaming" : "non-streaming"} logs every length retry and its usage`, async () => {
    const makeResponse = (content, finishReason, tokens) => ({
      ok: true,
      streamed: { content, reasoningContent: "", finishReason, usage: { completionTokens: tokens } },
      json: async () => ({ choices: [{ message: { content }, finish_reason: finishReason }], usage: { completionTokens: tokens } })
    });
    const { scope, logs } = createScope([makeResponse("partial", "length", 42), makeResponse("complete", "stop", 17)]);
    const method = stream ? scope.callChatApiCompletionStreamRaw : scope.callChatApiCompletionRaw;
    const result = await method({ messages: [{ role: "user", content: "test" }] });
    assert.equal(result.content, "complete");
    assert.equal(logs.length, 2);
    assert.deepEqual(logs.map(x => [x.finishReason, x.usage.completionTokens, x.lengthRetryCount, x.networkRetryCount, x.retryReason || null]),
      [["length", 42, 0, 1, "length"], ["stop", 17, 1, 1, null]]);
  });

  test(`${stream ? "streaming" : "non-streaming"} records empty and missing-finish responses`, async () => {
    const makeResponse = (content, finishReason) => ({
      ok: true, streamed: { content, reasoningContent: "", finishReason, usage: null },
      json: async () => ({ choices: [{ message: { content }, finish_reason: finishReason }] })
    });
    const { scope, logs } = createScope([makeResponse("", "stop"), makeResponse("answer", "")]);
    await (stream ? scope.callChatApiCompletionStreamRaw : scope.callChatApiCompletionRaw)({ messages: [] });
    assert.equal(logs.length, 2);
    assert.equal(logs[0].retryReason, "empty_response");
    assert.equal(logs[0].finishReason, "stop");
    assert.equal(logs[1].emptyRetryCount, 1);
    assert.equal(logs[1].finishReason, "");
    assert.equal(logs[1].usage, null);
  });

  test(`${stream ? "streaming" : "non-streaming"} treats safety-blocked partial output as a failure`, async () => {
    const response = {
      ok: true,
      streamed: { content: "partial", reasoningContent: "", finishReason: "PROHIBITED_CONTENT", usage: null },
      json: async () => ({ choices: [{ message: { content: "partial" }, finish_reason: "PROHIBITED_CONTENT" }] })
    };
    const { scope, logs } = createScope([response]);
    await assert.rejects((stream ? scope.callChatApiCompletionStreamRaw : scope.callChatApiCompletionRaw)({ messages: [] }), /PROHIBITED_CONTENT/u);
    assert.equal(logs[0].status, "error");
    assert.equal(logs[0].finishReason, "PROHIBITED_CONTENT");
  });
}

test("compression and image-prompt models apply global replacement rules and restore their output", async () => {
  const purposes = ["context_compression", "context_compression:custom-model", "context_compression:custom-model:image_prompt"];
  const rules = { enabled: true, entries: [{ from: "操", to: "錒" }] };
  const response = { ok: true, json: async () => ({ choices: [{ message: { content: "錒作結果" }, finish_reason: "stop" }] }) };
  const { scope } = createScope([]);
  scope.state.wordReplacements = rules;
  const requests = [];
  scope.fetchChatApiWithRetry = async (_url, options) => { requests.push(JSON.parse(options.body)); return response; };
  for (const purpose of purposes) {
    const result = await scope.callChatApiCompletionRaw({
      purpose,
      messages: [{ role: "system", content: "操作規則" }, { role: "user", content: "操作內容" }],
      ...(purpose.endsWith(":image_prompt") ? { aiLogTargetState: { wordReplacements: rules } } : {})
    });
    assert.equal(result.content, "操作結果");
  }
  for (const request of requests) {
    assert.equal(request.messages[0].content, "錒作規則");
    assert.match(request.messages[1].content, /^錒作內容/u);
    assert.match(request.messages[1].content, /操改為錒/u);
  }
});

test("all model purposes use the independent provider and key without affecting main chat", async () => {
  const { scope } = createScope([]);
  const specialist = { provider: "openrouter", apiKey: "special-key", model: "vendor/model", completionsUrl: "https://special.test/chat/completions", openrouterProvider: "selected/route", reasoningEffort: "", temperature: 0.3 };
  scope.useSpecialistModelApi = purpose => purpose.startsWith("context_compression");
  scope.resolveModelApiConfig = () => specialist;
  scope.buildChatApiRequestHeaders = key => ({ key });
  const requests = [];
  scope.fetchChatApiWithRetry = async (url, options) => {
    requests.push({ url, headers: options.headers, body: JSON.parse(options.body) });
    return { ok: true, json: async () => ({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] }) };
  };
  for (const purpose of ["reasoner_history_chat", "context_compression", "context_compression:custom", "context_compression:custom:image_prompt"]) {
    await scope.callChatApiCompletionRaw({ purpose, messages: [{ role: "user", content: "test" }] });
  }
  assert.equal(requests[0].headers.key, "test");
  assert.equal(requests[0].body.provider, "deepseek");
  for (const request of requests.slice(1)) {
    assert.equal(request.url, specialist.completionsUrl);
    assert.equal(request.headers.key, "special-key");
    assert.equal(request.body.provider, "openrouter");
    assert.equal(request.body.model, "vendor/model");
    assert.equal(request.body.openrouterProvider, "selected/route");
  }
  specialist.apiKey = "";
  await assert.rejects(scope.callChatApiCompletionRaw({ purpose: "context_compression", messages: [] }), /大模型 API 未設定 Key/u);
  assert.equal(requests.length, 4);
});

test("model requests apply the actual provider's Prompt, continuation, and word replacements together", async () => {
  const { scope, logs } = createScope([]);
  const wordReplacements = { enabled: true, entries: [{ from: "碼頭", to: "港口" }] };
  const jailbreakContent = { providers: {
    deepseek: { position: "head", content: "正文供應商：碼頭" },
    zhipu: { position: "tail", content: "大模型供應商：碼頭" }
  } };
  Object.assign(scope.state, {
    wordReplacements, jailbreakContent, assistantContinuation: { enabled: true, content: "碼頭續寫" }
  });
  let specialistEnabled = false;
  scope.useSpecialistModelApi = () => specialistEnabled;
  scope.resolveModelApiConfig = () => ({
    provider: "zhipu", apiKey: "test-key", model: "test-glm",
    completionsUrl: "https://model.test/chat/completions", temperature: 0.3
  });
  const requests = [];
  let retryOnce = false;
  scope.fetchChatApiWithRetry = async (_url, options) => {
    requests.push(JSON.parse(options.body));
    const content = retryOnce ? "" : "港口結果";
    retryOnce = false;
    return { ok: true, json: async () => ({ choices: [{ message: { content }, finish_reason: "stop" }] }) };
  };
  for (const [purpose, firstRole, specialist, snapshot] of [
    ["context_compression", "user", false, null],
    ["context_compression:custom", "user", true, null],
    ["context_compression:custom:image_prompt", "system", true, {
      jailbreakContent, wordReplacements, assistantContinuation: { enabled: true, content: "繪圖碼頭續寫" }
    }]
  ]) {
    specialistEnabled = specialist;
    retryOnce = Boolean(snapshot);
    const initialRequestCount = requests.length;
    const messages = [{ role: firstRole, content: "原有規則" }, { role: "user", content: "碼頭上下文" }];
    const result = await scope.callChatApiCompletionRaw({ purpose, messages, aiLogTargetState: snapshot });
    assert.equal(result.content, "碼頭結果");
    assert.equal(messages.length, 2);
    assert.equal(messages[0].content, "原有規則");
    const attempts = requests.slice(initialRequestCount);
    assert.equal(attempts.length, snapshot ? 2 : 1);
    for (const { provider, messages: sent } of attempts) {
      assert.equal(provider, specialist ? "zhipu" : "deepseek");
      assert.deepEqual(sent.map(message => message.role), [firstRole, "user", "assistant"]);
      assert.equal(sent[0].content, specialist ? "原有規則\n大模型供應商：港口" : "正文供應商：港口\n原有規則");
      assert.match(sent[1].content, /^港口上下文/u);
      assert.match(sent[1].content, /碼頭改為港口/u);
      assert.equal(sent[2].content, snapshot ? "繪圖港口續寫" : "港口續寫");
    }
    assert.deepEqual(logs.at(-1).requestMessages, attempts.at(-1).messages);
  }
});

test("Gemini大模型 skips continuation but keeps the other prompt settings", async () => {
  const { scope } = createScope([]);
  Object.assign(scope.state, {
    jailbreakContent: { providers: { gemini: { position: "tail", content: "Gemini 碼頭" } } },
    assistantContinuation: { enabled: true, content: "續寫開頭" },
    wordReplacements: { enabled: true, entries: [{ from: "碼頭", to: "港口" }] }
  });
  scope.useSpecialistModelApi = () => true;
  scope.resolveModelApiConfig = () => ({
    provider: "gemini", apiKey: "test-key", model: "gemini-2.5-flash", completionsUrl: "https://model.test"
  });
  let request;
  scope.fetchChatApiWithRetry = async (_url, options) => {
    request = JSON.parse(options.body);
    return { ok: true, json: async () => ({ choices: [{ message: { content: "港口" }, finish_reason: "stop" }] }) };
  };
  const result = await scope.callChatApiCompletionRaw({
    purpose: "context_compression",
    messages: [{ role: "user", content: "原有規則" }, { role: "user", content: "上下文" }]
  });
  assert.equal(request.messages.length, 2);
  assert.equal(request.messages[0].content, "原有規則\nGemini 港口");
  assert.match(request.messages[1].content, /碼頭改為港口/u);
  assert.equal(result.content, "碼頭");
  assert.equal(scope.state.assistantContinuation.enabled, true);
});

test("network retry callback only reports retries that will be attempted", async () => {
  const retries = [];
  let calls = 0;
  await fetchChatApiWithRetry("https://example.test", {}, {
    retries: 2, wait: async () => {}, onRetry: info => retries.push(info),
    fetchImpl: async () => ++calls === 1 ? new Response("error", { status: 503 }) : new Response("ok")
  });
  assert.deepEqual(retries, [{ attempt: 1, status: 503 }]);
});

test("Gemini chat emits native stream deltas before completion and retains diagnostics", async () => {
  const { scope, logs } = createScope([]);
  scope.fetchGeminiNative = fetchGeminiNative;
  scope.getChatApiProvider = () => "gemini";
  scope.getChatApiCompletionsUrl = () => "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
  scope.buildChatApiRequestBody = ({ model, messages, maxTokens, stream }) => ({ model, messages, max_tokens: maxTokens, stream });
  scope.fetchChatApiWithRetry = (url, options, config) => config.fetchImpl(url, options);
  scope.TextDecoder = TextDecoder;
  scope.hasUsageTokens = () => true;
  const start = source.indexOf("async function readChatApiStreamBody(");
  vm.runInContext(source.slice(start, source.indexOf("\n}\n", start) + 2), scope);
  let release;
  let firstDelivered;
  const firstChunk = new Promise(resolve => { firstDelivered = resolve; });
  const encoder = new TextEncoder();
  let requests = 0;
  scope.fetchModelApi = async (url, options) => {
    requests += 1;
    assert.match(url, /:streamGenerateContent\?alt=sse$/u);
    assert.ok(JSON.parse(options.body).safetySettings.every(item => item.threshold === "OFF"));
    const stream = new ReadableStream({ start(controller) {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "first" }] } }] })}\n\n`));
      release = () => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: " second" }] }, finishReason: "STOP" }], usageMetadata: { candidatesTokenCount: 5 } })}\n\n`));
        controller.close();
      };
    } });
    return new Response(stream);
  };
  const deltas = [];
  let complete = false;
  const request = scope.callChatApiCompletionStreamRaw({ messages: [{ role: "user", content: "hi" }],
    onContentDelta: chunk => { deltas.push(chunk); firstDelivered(); }, onReasoningDelta: chunk => deltas.push(chunk) }).then(result => { complete = true; return result; });
  await firstChunk;
  assert.equal(requests, 1);
  assert.equal(complete, false);
  assert.deepEqual(deltas, ["first"]);
  release();
  assert.equal((await request).content, "first second");
  assert.deepEqual(deltas, ["first", " second"]);
  assert.equal(logs[0].finishReason, "stop");
  assert.deepEqual(logs[0].requestMessages.map(message => [message.role, message.content]), [["user", "hi"]]);
});
