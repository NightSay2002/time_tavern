import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const serverSource = fs.readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
const webSource = fs.readFileSync(new URL("../src/public/app.js", import.meta.url), "utf8");

test("chat images always use the selected main conversation model", () => {
  assert.match(serverSource, /return buildMultimodalMessageContent\(content, message\);/u);
  assert.match(serverSource, /請確認目前主要模型支援圖片輸入/u);
  assert.doesNotMatch(serverSource, /requestChatImageUnderstanding|resolveChatImageApiConfig|prepareUserMessageImagesForModel/u);
  assert.doesNotMatch(serverSource, /\/api\/chat-image-api/u);
});

test("environment UI no longer exposes a separate image API", () => {
  assert.doesNotMatch(webSource, /title: "圖片處理 API"/u);
  assert.doesNotMatch(webSource, /testChatImageApiConnectionBtn|\/api\/chat-image-api\/test/u);
  assert.match(webSource, /key === "CHAT_IMAGE_INPUT_MODE" \|\| key\.startsWith\("CHAT_IMAGE_API_"\)/u);
});
