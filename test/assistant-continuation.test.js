import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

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

test("role-card正文 appends the continuation only after composing its initial request", () => {
  const source = fs.readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  const builder = source.match(
    /function buildSimpleCompressedReasonerMessages[\s\S]*?\n\}\n\nfunction buildModularPromptPreview/u
  )?.[0] || "";

  assert.match(builder, /appendAssistantContinuationMessage\([\s\S]*currentState\.assistantContinuation/u);
});
