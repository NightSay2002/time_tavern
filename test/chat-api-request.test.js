import assert from "node:assert/strict";
import test from "node:test";

import {
  buildChatApiRequestBody,
  canDisableChatApiReasoning,
  canSetChatApiReasoningStrength,
  normalizeDeepSeekReasoningEffort,
  resolveChatApiMaxTokensParamName,
  resolveChatApiReasoningEffort,
  shouldIncludeUserCustomSupplement
} from "../src/chat-api-request.js";

const baseRequest = {
  provider: "deepseek",
  model: "deepseek-v4-pro",
  temperature: 0.5,
  maxTokens: 32000,
  messages: [{ role: "user", content: "test" }]
};

test("DeepSeek reasoning effort accepts supported values only", () => {
  assert.equal(normalizeDeepSeekReasoningEffort(" LOW "), "low");
  assert.equal(normalizeDeepSeekReasoningEffort("max"), "max");
  assert.equal(normalizeDeepSeekReasoningEffort("medium"), "");
});

test("DeepSeek API default resolves to high while explicit none remains disabled", () => {
  assert.equal(resolveChatApiReasoningEffort("deepseek", ""), "high");
  assert.equal(resolveChatApiReasoningEffort("deepseek", "none"), "none");
  assert.equal(resolveChatApiReasoningEffort("zhipu", ""), "");
  assert.equal(resolveChatApiReasoningEffort("openai", "high"), "");

  const body = buildChatApiRequestBody({
    ...baseRequest,
    reasoningEffort: resolveChatApiReasoningEffort("deepseek", "")
  });
  assert.deepEqual(body.thinking, { type: "enabled" });
  assert.equal(body.reasoning_effort, "high");
  assert.equal(body.temperature, undefined);
});

test("DeepSeek reasoning can be disabled so temperature remains active", () => {
  const body = buildChatApiRequestBody({
    ...baseRequest,
    reasoningEffort: "none"
  });

  assert.deepEqual(body.thinking, { type: "disabled" });
  assert.equal(body.reasoning_effort, undefined);
  assert.equal(body.temperature, 0.5);
});

test("explicitly disabling DeepSeek reasoning omits the user custom supplement", () => {
  assert.equal(shouldIncludeUserCustomSupplement("none"), false);
  assert.equal(shouldIncludeUserCustomSupplement("high"), true);
  assert.equal(shouldIncludeUserCustomSupplement(""), true);
});

test("DeepSeek explicit reasoning strength enables thinking and omits temperature", () => {
  for (const effort of ["low", "high", "max"]) {
    const body = buildChatApiRequestBody({
      ...baseRequest,
      reasoningEffort: effort
    });

    assert.deepEqual(body.thinking, { type: "enabled" });
    assert.equal(body.reasoning_effort, effort);
    assert.equal(body.temperature, undefined);
  }
});

test("DeepSeek applies its thinking default while an unrelated model keeps its request shape", () => {
  const defaultBody = buildChatApiRequestBody(baseRequest);
  assert.deepEqual(defaultBody.thinking, { type: "enabled" });
  assert.equal(defaultBody.reasoning_effort, "high");
  assert.equal(defaultBody.temperature, undefined);

  const openAiBody = buildChatApiRequestBody({
    ...baseRequest,
    provider: "openai",
    reasoningEffort: "max"
  });
  assert.equal(openAiBody.thinking, undefined);
  assert.equal(openAiBody.reasoning_effort, undefined);
  assert.equal(openAiBody.temperature, 0.5);
});

test("optional temperature is omitted when a caller needs the model default", () => {
  const body = buildChatApiRequestBody({
    ...baseRequest,
    provider: "custom",
    temperature: null
  });

  assert.equal(Object.hasOwn(body, "temperature"), false);
});

test("GLM 5.3 uses the selected model directly and keeps native thinking enabled", () => {
  const messages = [{
    role: "user",
    content: [
      { type: "text", text: "看看這張圖" },
      { type: "image_url", image_url: { url: "data:image/png;base64,AA==" } }
    ]
  }];
  const body = buildChatApiRequestBody({
    provider: "zhipu",
    model: "glm-5.3-flash",
    reasoningEffort: "high",
    temperature: 0.5,
    maxTokens: 32000,
    messages
  });

  assert.equal(body.model, "glm-5.3-flash");
  assert.equal(body.temperature, 0.5);
  assert.deepEqual(body.thinking, { type: "enabled" });
  assert.equal(body.reasoning_effort, "high");
  assert.deepEqual(body.messages, messages);
});

test("reasoning disable capability follows provider and model support", () => {
  assert.equal(canDisableChatApiReasoning("deepseek", "deepseek-v4-pro"), true);
  assert.equal(canDisableChatApiReasoning("zhipu", "glm-4.5"), true);
  assert.equal(canDisableChatApiReasoning("zhipu", "glm-4-air"), false);
  assert.equal(canDisableChatApiReasoning("gemini", "gemini-2.5-flash"), true);
  assert.equal(canDisableChatApiReasoning("gemini", "gemini-2.5-pro"), false);
  assert.equal(canDisableChatApiReasoning("gemini", "gemini-3-pro"), false);
  assert.equal(canDisableChatApiReasoning("openai", "gpt-5.1"), true);
  assert.equal(canDisableChatApiReasoning("openai", "gpt-5"), false);
  assert.equal(canDisableChatApiReasoning("openai", "gpt-5.4-mini"), true);
  assert.equal(canDisableChatApiReasoning("openai", "gpt-5-pro"), false);
  assert.equal(canDisableChatApiReasoning("openai", "gpt-4.1"), false);
  assert.equal(canDisableChatApiReasoning("custom", "gpt-5.4"), false);
  assert.equal(canSetChatApiReasoningStrength("deepseek", "deepseek-v4-pro"), true);
  assert.equal(canSetChatApiReasoningStrength("zhipu", "glm-5.3-flash"), true);
  assert.equal(canSetChatApiReasoningStrength("openai", "gpt-5"), true);
  assert.equal(canSetChatApiReasoningStrength("zhipu", "glm-4.5"), false);
});

test("supported non-DeepSeek models can explicitly disable reasoning", () => {
  const glmBody = buildChatApiRequestBody({
    ...baseRequest,
    provider: "zhipu",
    model: "glm-5.2",
    reasoningEffort: "none"
  });
  assert.deepEqual(glmBody.thinking, { type: "disabled" });
  assert.equal(glmBody.reasoning_effort, undefined);

  const geminiBody = buildChatApiRequestBody({
    ...baseRequest,
    provider: "gemini",
    model: "gemini-2.5-flash",
    reasoningEffort: "none"
  });
  assert.equal(geminiBody.reasoning_effort, "none");

  const openAiBody = buildChatApiRequestBody({
    ...baseRequest,
    provider: "openai",
    model: "gpt-5.1",
    reasoningEffort: "none"
  });
  assert.equal(openAiBody.reasoning_effort, "none");
});

test("GLM API default omits explicit thinking controls", () => {
  const body = buildChatApiRequestBody({
    ...baseRequest,
    provider: "zhipu",
    model: "glm-5.3-flash",
    reasoningEffort: ""
  });
  assert.equal(body.thinking, undefined);
  assert.equal(body.reasoning_effort, undefined);
  assert.equal(body.temperature, 0.5);
});

test("GLM sends supported efforts, migrates legacy values and keeps temperature", () => {
  for (const model of ["glm-5.3", "glm-5.3-flash", "glm-5.3-flashx", "glm-5.3-flashx-legal"]) {
    assert.equal(canDisableChatApiReasoning("zhipu", model), false);
    const options = { ...baseRequest, provider: "zhipu", model, temperature: 1.3 };
    const body = buildChatApiRequestBody({ ...options, reasoningEffort: "none" });
    assert.deepEqual(body.thinking, { type: "enabled" });
    assert.equal(body.reasoning_effort, "low");
    assert.equal(body.temperature, 1);
    assert.equal(buildChatApiRequestBody({ ...options, reasoningEffort: "max" }).reasoning_effort, "max");
    assert.equal(buildChatApiRequestBody({ ...options, reasoningEffort: "medium" }).reasoning_effort, undefined);
  }
  assert.equal(resolveChatApiReasoningEffort("zhipu", "low", "glm-5.2"), "high");
  assert.equal(resolveChatApiReasoningEffort("zhipu", "minimal", "glm-5.2"), "none");
  assert.equal(resolveChatApiReasoningEffort("zhipu", "xhigh", "glm-5.2"), "max");
});

test("OpenAI sends explicit strength only for confirmed models with a compatible token limit", () => {
  const body = buildChatApiRequestBody({ ...baseRequest, provider: "openai", model: "gpt-5.4-mini", reasoningEffort: "xhigh" });
  assert.equal(body.reasoning_effort, "xhigh");
  assert.equal(body.temperature, undefined);
  assert.equal(body.max_tokens, undefined);
  assert.equal(body.max_completion_tokens, 32000);
  assert.equal(resolveChatApiReasoningEffort("openai", "xhigh", "gpt-5.1"), "");
});

test("OpenAI always uses max_completion_tokens and omits temperature for GPT-5 default reasoning", () => {
  for (const model of ["gpt-5", "gpt-5-mini", "gpt-5-nano", "gpt-5-2025-08-07"]) {
    const body = buildChatApiRequestBody({
      ...baseRequest,
      provider: "openai",
      model,
      reasoningEffort: "",
      maxTokensParamName: "max_tokens"
    });
    assert.equal(body.max_tokens, undefined, model);
    assert.equal(body.max_completion_tokens, 32000, model);
    assert.equal(body.temperature, undefined, model);
  }

  const olderModel = buildChatApiRequestBody({
    ...baseRequest,
    provider: "openai",
    model: "gpt-4.1",
    maxTokensParamName: "max_tokens"
  });
  assert.equal(olderModel.max_completion_tokens, 32000);
  assert.equal(olderModel.temperature, 0.5);

  const compatibleApi = buildChatApiRequestBody({
    ...baseRequest,
    provider: "custom",
    model: "gpt-5",
    maxTokensParamName: "max_tokens"
  });
  assert.equal(compatibleApi.max_tokens, 32000);
  assert.equal(compatibleApi.max_completion_tokens, undefined);
  assert.equal(resolveChatApiMaxTokensParamName("openai", "max_tokens"), "max_completion_tokens");
});

test("official compatible providers send only supported reasoning controls", () => {
  for (const [provider, model, effort] of [
    ["qwen", "qwen4-max", "xhigh"],
    ["xai", "grok-4.7", "high"],
    ["cohere", "command-a-plus-05-2026", "none"]
  ]) {
    const body = buildChatApiRequestBody({ ...baseRequest, provider, model, reasoningEffort: effort });
    assert.equal(body.reasoning_effort, effort, provider);
    assert.equal(body.temperature, 0.5, provider);
  }
  assert.equal(buildChatApiRequestBody({ ...baseRequest, provider: "mistral", model: "mistral-large", reasoningEffort: "high" }).reasoning_effort, undefined);
});

test("provider-specific thinking formats and temperature rules match the selected model", () => {
  const cases = [
    ["qwen", "qwen3.8-27b", "none", { reasoning_effort: "none", temperature: 0.5 }],
    ["qwen", "qwen3.8-2.4t-a95b", "xhigh", { reasoning_effort: "xhigh", temperature: 0.5 }],
    ["qwen", "qwen3.8-2.4t-a95b", "none", { temperature: 0.5 }],
    ["qwen", "qwen3.7-max-preview", "none", { temperature: 0.5 }],
    ["qwen", "qwen3.6-plus", "enabled", { enable_thinking: true, temperature: 0.5 }],
    ["qwen", "qwen3.7-max", "none", { enable_thinking: false, temperature: 0.5 }],
    ["kimi", "kimi-k2.6", "none", { thinking: { type: "disabled" } }],
    ["kimi", "kimi-k3.1-pro", "high", { reasoning_effort: "high" }],
    ["kimi", "kimi-k2.7-code", "none", {}],
    ["mistral", "mistral-small-2603", "none", { reasoning_effort: "none", temperature: 0.5 }],
    ["mistral", "mistral-large-4", "medium", { reasoning_effort: "medium", temperature: 0.5 }],
    ["byteplus", "seed-2-0-pro-260328", "low", { thinking: { type: "enabled" }, reasoning_effort: "low" }],
    ["byteplus", "dola-seed-2-1-turbo-260628", "none", { thinking: { type: "disabled" }, temperature: 0.5 }],
    ["minimax", "MiniMax-M3.1-Flash", "max", { reasoning_effort: "max" }],
    ["minimax", "MiniMax-M3", "none", { thinking: { type: "disabled" } }],
    ["meta", "muse-spark-1.3", "max", { reasoning_effort: "max", temperature: 0.5 }],
    ["tokenhub", "hy3", "none", { thinking: { type: "disabled" }, temperature: 0.5 }],
    ["tokenhub", "hy4-flash", "high", { reasoning_effort: "high", temperature: 0.5 }],
    ["tokenhub", "qwen3.5-plus", "none", { enable_thinking: false, temperature: 0.5 }],
    ["hunyuan", "hunyuan-t1-latest", "high", { temperature: 0.5 }],
    ["perplexity", "openai/gpt-5.5", "low", { reasoning_effort: "low" }],
    ["openrouter", "openai/gpt-5.5", "medium", { reasoning: { effort: "medium" } }],
    ["openrouter", "openrouter/auto", "none", { temperature: 0.5 }],
    ["openai", "gpt-5.5-2026-04-23", "xhigh", { reasoning_effort: "xhigh" }],
    ["openai", "gpt-5.5", "none", { reasoning_effort: "none", temperature: 0.5 }],
    ["openai", "gpt-6.2-sol", "none", {}],
    ["xai", "grok-4.5", "none", { temperature: 0.5 }],
    ["xai", "grok-4.3", "high", { temperature: 0.5 }],
    ["custom", "qwen3.8-27b", "high", { temperature: 0.5 }]
  ];
  for (const [provider, model, reasoningEffort, expected] of cases) {
    for (const stream of [true, false]) {
      const { temperature, thinking, reasoning, reasoning_effort, enable_thinking } =
        buildChatApiRequestBody({ ...baseRequest, provider, model, reasoningEffort, stream });
      assert.deepEqual(
        Object.fromEntries(Object.entries({ temperature, thinking, reasoning, reasoning_effort, enable_thinking }).filter(([, value]) => value !== undefined)),
        expected, `${provider}/${model}`
      );
    }
  }
  const body = (options) => buildChatApiRequestBody({ ...baseRequest, ...options });
  assert.equal(body({ provider: "qwen", model: "qwen3.8-27b", temperature: 2 }).temperature < 2, true);
  assert.equal(body({ provider: "qwen", model: "qwen3.8-max", temperature: 0 }).temperature, 0.6);
  assert.equal(body({ provider: "qwen", model: "qwen3.8-flash", reasoningEffort: "none", temperature: 0 }).temperature, 0);
  assert.equal(body({ provider: "qwen", model: "mimo-v2.5-pro", temperature: 2 }).temperature, 1.5);
  assert.equal(body({ provider: "qwen", model: "xiaomi/mimo-v2.6-pro-ultraspeed", temperature: 0 }).temperature, undefined);
  assert.equal(body({ provider: "xai", model: "grok-4.7", temperature: 1.5 }).temperature, 1);
  assert.equal(body({ provider: "gemini", model: "gemini-4-neon", reasoningEffort: "xhigh", temperature: 0 }).temperature, 0);
});

test("unsupported models ignore a stale reasoning disable value", () => {
  assert.equal(resolveChatApiReasoningEffort("zhipu", "none", "glm-4-air"), "");
  assert.equal(resolveChatApiReasoningEffort("zhipu", "high", "glm-4.5"), "");
  assert.equal(resolveChatApiReasoningEffort("gemini", "none", "gemini-2.5-pro"), "");
  assert.equal(resolveChatApiReasoningEffort("openai", "none", "gpt-4.1"), "");

  const body = buildChatApiRequestBody({
    ...baseRequest,
    provider: "openai",
    model: "gpt-4.1",
    reasoningEffort: "none"
  });
  assert.equal(body.reasoning_effort, undefined);
  assert.equal(body.temperature, 0.5);
});
