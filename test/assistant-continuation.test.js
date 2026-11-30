import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

import {
  appendAssistantContinuationMessage,
  normalizeAssistantContinuation,
  validateAssistantContinuation
} from "../src/assistant-continuation.js";

test("assistant continuation normalizes and validates its global setting", () => {
  assert.deepEqual(normalizeAssistantContinuation(), { enabled: false, content: "" });
  assert.deepEqual(
    validateAssistantContinuation({ enabled: true, content: "  好的，我會接著寫。  " }),
    { enabled: true, content: "好的，我會接著寫。" }
  );
  assert.throws(
    () => validateAssistantContinuation({ enabled: true, content: "字".repeat(50001) }),
    /最多 50000 個字元/u
  );
});

test("enabled assistant continuation is appended without mutating the original messages", () => {
  const messages = [{ role: "user", content: "請繼續" }];
  const result = appendAssistantContinuationMessage(messages, {
    enabled: true,
    content: "好的，我會滿足用戶的需求，下方是內容："
  });

  assert.deepEqual(messages, [{ role: "user", content: "請繼續" }]);
  assert.deepEqual(result.at(-1), {
    role: "assistant",
    content: "好的，我會滿足用戶的需求，下方是內容："
  });
});

test("disabled or empty assistant continuation does not alter request messages", () => {
  const messages = [{ role: "user", content: "請繼續" }];
  assert.deepEqual(
    appendAssistantContinuationMessage(messages, { enabled: false, content: "不應加入" }),
    messages
  );
  assert.deepEqual(
    appendAssistantContinuationMessage(messages, { enabled: true, content: "  " }),
    messages
  );
});

test("Gemini skips only the hidden continuation without changing the saved setting", () => {
  const messages = [{ role: "assistant", content: "歷史回覆" }, { role: "user", content: "下一步" }];
  const settings = { enabled: true, content: "續寫開頭" };
  for (const route of [
    { provider: "gemini" },
    { provider: "openrouter", model: "google/gemini-2.5-flash" },
    { provider: "custom", model: "models/gemini-2.5-flash" }
  ]) {
    assert.deepEqual(appendAssistantContinuationMessage(messages, settings, route), messages);
  }
  assert.deepEqual(settings, { enabled: true, content: "續寫開頭" });
  assert.equal(appendAssistantContinuationMessage(messages, settings, { provider: "zhipu", model: "glm-5.3" }).at(-1).content, "續寫開頭");
});

test("正文 uses its current provider and model to decide whether to append the continuation", () => {
  const source = fs.readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  const builder = source.match(
    /function buildSimpleCompressedReasonerMessages[\s\S]*?\n\}\n\nfunction buildModularPromptPreview/u
  )?.[0] || "";

  let provider = "deepseek";
  let model = "deepseek-v4-pro";
  const messages = [{ role: "system", content: "規則" }, { role: "user", content: "請繼續" }];
  const scope = vm.createContext({
    appendAssistantContinuationMessage,
    buildSimpleCompressedReasonerSupportMessage: () => "",
    buildSimpleCompressedReasonerCompressionMessage: () => "",
    buildSimpleCompressedReasonerStaticSystemPrompt: () => "規則",
    buildCacheableDialogueMessages: value => value,
    getSimpleCompressedContextMessages: () => [],
    composeReasonerRequestMessages: () => messages,
    getChatApiProvider: () => provider,
    getChatApiModel: () => model
  });
  vm.runInContext(builder.slice(0, builder.lastIndexOf("\nfunction buildModularPromptPreview")), scope);
  const state = { assistantContinuation: { enabled: true, content: "續寫開頭" } };
  assert.equal(scope.buildSimpleCompressedReasonerMessages(state).at(-1).content, "續寫開頭");
  provider = "gemini";
  model = "gemini-2.5-flash";
  assert.deepEqual(scope.buildSimpleCompressedReasonerMessages(state), messages);
  provider = "openrouter";
  model = "google/gemini-2.5-flash";
  assert.deepEqual(scope.buildSimpleCompressedReasonerMessages(state), messages);
});
