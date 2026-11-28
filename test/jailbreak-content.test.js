import assert from "node:assert/strict";
import test from "node:test";
import {
  composeReasonerSystemPrompt,
  normalizeJailbreakContent,
  resolveJailbreakContent,
  validateJailbreakContent
} from "../src/jailbreak-content.js";

test("jailbreak content is added verbatim at the selected edge", () => {
  const parts = ["主要規則", "角色卡", "輸出規則"];
  assert.equal(
    composeReasonerSystemPrompt(parts, { position: "head", content: "HEAD" }, "deepseek"),
    "HEAD\n主要規則\n角色卡\n輸出規則"
  );
  assert.equal(
    composeReasonerSystemPrompt(parts, { position: "tail", content: "TAIL" }, "gemini"),
    "主要規則\n角色卡\n輸出規則\nTAIL"
  );
  assert.equal(composeReasonerSystemPrompt(parts), "主要規則\n角色卡\n輸出規則");
});

test("jailbreak content normalizes legacy values for every provider", () => {
  assert.deepEqual(resolveJailbreakContent(normalizeJailbreakContent(null), "openai"), { position: "head", content: "" });
  assert.deepEqual(
    resolveJailbreakContent({ position: "tail", content: "  exact content  " }, "qwen"),
    { position: "tail", content: "exact content" }
  );
  assert.deepEqual(
    resolveJailbreakContent({ position: "middle", content: "text" }, "custom"),
    { position: "head", content: "text" }
  );
});

test("each provider uses its own jailbreak prompt", () => {
  const value = normalizeJailbreakContent({ providers: {
    deepseek: { position: "head", content: "DEEPSEEK" },
    gemini: { position: "tail", content: "GEMINI" }
  } });
  assert.equal(composeReasonerSystemPrompt(["BODY"], value, "deepseek"), "DEEPSEEK\nBODY");
  assert.equal(composeReasonerSystemPrompt(["BODY"], value, "gemini"), "BODY\nGEMINI");
  assert.equal(composeReasonerSystemPrompt(["BODY"], value, "openai"), "BODY");
  assert.throws(
    () => validateJailbreakContent({ providers: { openai: { content: "x".repeat(50001) } } }),
    /50000/u
  );
});
