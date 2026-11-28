import assert from "node:assert/strict";
import fs from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const serverSource = fs.readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
const webSource = fs.readFileSync(new URL("../src/public/app.js", import.meta.url), "utf8");
const htmlSource = fs.readFileSync(new URL("../src/public/index.html", import.meta.url), "utf8");

test("conversation contexts persist runtime separately from app state", () => {
  const captureStart = serverSource.indexOf("function captureConversationContextSnapshot");
  const captureEnd = serverSource.indexOf("function createEmptyConversationContextSnapshot", captureStart);
  const captureSource = serverSource.slice(captureStart, captureEnd);
  assert.match(serverSource, /CONVERSATION_CONTEXTS_DIR/u);
  assert.match(serverSource, /function captureConversationContextSnapshot/u);
  assert.match(captureSource, /conversation: cloneData\(currentState\.conversation/u);
  assert.doesNotMatch(captureSource, /aiLogs/u);
  assert.match(serverSource, /writeConversationContextSnapshot/u);
  assert.match(serverSource, /conversation: _conversation/u);
  assert.match(serverSource, /aiLogs: _aiLogs/u);
});

test("AI logs are global and migrate out of channel context files", () => {
  assert.match(serverSource, /const AI_LOGS_FILE = path\.join\(DATA_DIR, "ai-logs\.json"\)/u);
  assert.match(serverSource, /function migrateConversationContextAiLogsToShared/u);
  assert.match(serverSource, /delete snapshot\.aiLogs/u);
  assert.match(serverSource, /persistSharedAiLogs\(state\.aiLogs\)/u);
  assert.match(serverSource, /全局 AI 呼叫紀錄檔讀取失敗，已停止載入以避免覆蓋原資料/u);
  const applyStart = serverSource.indexOf("function applyConversationContextSnapshot");
  const applyEnd = serverSource.indexOf("function readConversationContextSnapshot", applyStart);
  assert.doesNotMatch(serverSource.slice(applyStart, applyEnd), /currentState\.aiLogs\s*=/u);
});

test("legacy shared conversation migrates to its last Discord channel", () => {
  assert.match(serverSource, /getDiscordConversationContextId\(merged\.lastDiscordChannelId\)/u);
  assert.match(serverSource, /merged\.selectedConversationContextId = legacyContextId/u);
  assert.match(serverSource, /conversationContextStorageMigrated = true/u);
});

test("Discord work swaps channel runtime and restores the web-selected story", () => {
  assert.match(serverSource, /requestedContextId !== selectedContextId/u);
  assert.match(serverSource, /selectedContextSnapshot = captureConversationContextSnapshot\(state\)/u);
  assert.match(serverSource, /displacedWebConversationContext = \{[\s\S]*snapshot: selectedContextSnapshot/u);
  assert.match(serverSource, /function getWebConversationStateView/u);
  assert.match(serverSource, /applyConversationContextSnapshot\([\s\S]*requestedContextId/u);
  assert.match(serverSource, /applyConversationContextSnapshot\(state, selectedContextSnapshot, selectedContextId\)/u);
});

test("web conversation mutations are serialized with Discord context work", () => {
  assert.match(serverSource, /pathname === "\/api\/sessions\/save"[\s\S]*?withStateLock\(\(\) =>/u);
  assert.match(serverSource, /pathname === "\/api\/context-compression"[\s\S]*?method === "PUT"[\s\S]*?withStateLock/u);
  assert.match(serverSource, /pathname === "\/api\/time-tracking"[\s\S]*?method === "PUT"[\s\S]*?withStateLock/u);
  assert.match(serverSource, /messageFeedbackMatch[\s\S]*?withStateLock/u);
  assert.match(serverSource, /messageEditMatch[\s\S]*?withStateLock/u);
  assert.match(serverSource, /replayConversationFromMessageNumber\(\{[\s\S]*?messageId/u);
});

test("web exposes and controls the selected conversation context", () => {
  assert.match(serverSource, /pathname === "\/api\/conversation-contexts" && method === "GET"/u);
  assert.match(serverSource, /pathname === "\/api\/conversation-contexts" && method === "POST"/u);
  assert.match(serverSource, /pathname === "\/api\/conversation-context" && method === "PUT"/u);
  assert.match(serverSource, /pathname === "\/api\/conversation-context" && method === "DELETE"/u);
  assert.match(htmlSource, /id="conversationContextSelect"/u);
  assert.match(htmlSource, /id="createConversationContextBtn"/u);
  assert.match(htmlSource, /id="deleteConversationContextBtn"/u);
  assert.match(webSource, /function renderConversationContextPicker/u);
  assert.match(webSource, /PUT[\s\S]*contextId/u);
  assert.match(webSource, /DELETE[\s\S]*contextId/u);
});

test("named local channels have separate runtime, survive restart, and keep archives on deletion", { timeout: 30000 }, async t => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "tavern-local-channels-"));
  fs.cpSync(path.join(root, "src"), path.join(directory, "src"), { recursive: true });
  fs.cpSync(path.join(root, "defaults"), path.join(directory, "defaults"), { recursive: true });
  fs.copyFileSync(path.join(root, "package.json"), path.join(directory, "package.json"));
  fs.symlinkSync(path.join(root, "node_modules"), path.join(directory, "node_modules"), "dir");

  const portProbe = net.createServer().listen(0, "127.0.0.1");
  await once(portProbe, "listening");
  const port = portProbe.address().port;
  await new Promise(resolve => portProbe.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  let server;
  const stop = async () => {
    if (server?.exitCode === null && server.signalCode === null) {
      server.kill();
      await once(server, "exit");
    }
  };
  t.after(async () => {
    await stop();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  async function start() {
    server = spawn(process.execPath, ["src/index.js"], {
      cwd: directory,
      env: { PATH: process.env.PATH, HOME: directory, PORT: String(port), NODE_ENV: "test", CHAT_API_KEY: "test-only" },
      stdio: ["ignore", "ignore", "pipe"]
    });
    let stderr = "";
    server.stderr.on("data", chunk => { stderr += chunk; });
    for (let attempt = 0; attempt < 100 && server.exitCode === null; attempt++) {
      if (await fetch(`${base}/api/conversation-contexts`).then(response => response.ok, () => false)) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.fail(`Test server did not start: ${stderr}`);
  }
  async function request(route, method = "GET", body, expected = 200) {
    const response = await fetch(base + route, {
      method,
      ...(body && { body: JSON.stringify(body), headers: { "content-type": "application/json" } })
    });
    const data = await response.json();
    assert.equal(response.status, expected, data?.error || route);
    return data;
  }
  const list = "/api/conversation-contexts";
  const selection = "/api/conversation-context";
  await start();
  await request(list, "POST", { name: "  " }, 400);
  await request(list, "POST", { name: "長".repeat(41) }, 400);
  const first = await request(list, "POST", { name: "  第一頻道  " }, 201);
  assert.match(first.contextId, /^local:[a-f0-9]{32}$/u);
  assert.equal(first.state.selectedConversationContextId, first.contextId);
  assert.deepEqual(first.state.conversation, []);
  const { roleCard } = await request("/api/role-cards", "POST", {
    name: "測試角色", mode: "single", openingDialogue: "第一頻道的開場。"
  }, 201);
  const started = await request(`/api/role-cards/${roleCard.id}/start`, "POST", {});
  assert.equal(started.openingMessage.content, "第一頻道的開場。");
  await request("/api/sessions/save", "POST", { name: "測試存檔" }, 201);

  const second = await request(list, "POST", { name: "第二頻道" }, 201);
  assert.notEqual(second.contextId, first.contextId);
  assert.equal(second.state.activeRoleCardId, null);
  assert.deepEqual(second.state.conversation, []);
  assert.ok(second.state.roleCards.some(card => card.id === roleCard.id));
  let { state } = await request(selection, "PUT", { contextId: first.contextId });
  assert.equal(state.activeRoleCardId, roleCard.id);
  assert.deepEqual(state.conversation.map(message => message.content), ["第一頻道的開場。"]);
  await stop();
  await start();
  const restored = await request(list);
  assert.equal(restored.selectedContextId, first.contextId);
  assert.equal(restored.contexts.find(context => context.id === first.contextId)?.label, "第一頻道");
  assert.equal(restored.contexts.find(context => context.id === second.contextId)?.label, "第二頻道");
  state = await request("/api/state?aiLogs=summary");
  assert.equal(state.conversation[0].content, "第一頻道的開場。");
  await request(selection, "DELETE", { contextId: "local" }, 400);
  const deleted = await request(selection, "DELETE", { contextId: first.contextId });
  assert.equal(deleted.selectedContextId, "local");
  assert.equal(deleted.contexts.some(context => context.id === first.contextId), false);
  assert.equal(deleted.contexts.some(context => context.id === second.contextId), true);
  assert.ok(deleted.state.savedSessionsMeta.some(session => session.name === "測試存檔"));
});

test("deleting a Discord story preserves archives and shared credentials", () => {
  const startIndex = serverSource.indexOf("function deleteConversationContext");
  const endIndex = serverSource.indexOf("function ensureSavedSessionsDir", startIndex);
  const deleteSource = serverSource.slice(startIndex, endIndex);
  assert.match(deleteSource, /本地對話不可刪除/u);
  assert.match(deleteSource, /delete currentState\.conversationContextIndex\[contextId\]/u);
  assert.doesNotMatch(deleteSource, /ApiKeySlot|process\.env|API_KEY/u);
  assert.match(deleteSource, /fs\.rmSync\(getConversationContextFilePath\(contextId\)/u);
  assert.doesNotMatch(deleteSource, /savedSessions|SAVED_SESSIONS/u);
  assert.match(serverSource, /requireExistingContext: true/u);
});

test("Discord stories survive restart and only explicit deletion removes them", () => {
  assert.match(serverSource, /function reconcileConversationContextIndexFromStorage/u);
  assert.match(serverSource, /conversationContextIndexRecoveryCount = reconcileConversationContextIndexFromStorage\(state\)/u);
  assert.match(serverSource, /discordClient\.on\("channelDelete"/u);
  assert.match(serverSource, /deleteDiscordConversationContextForChannel\(channel\.id/u);
  assert.doesNotMatch(serverSource, /cleanupDeletedDiscordChannelContexts/u);
  assert.doesNotMatch(serverSource, /discordClient\.channels\.fetch\(metadata\.channelId/u);
});

test("QQ private chats use isolated hashed conversation contexts", () => {
  assert.match(serverSource, /function getQqConversationContextId/u);
  assert.match(serverSource, /createHash\("sha256"\)[\s\S]*?`qq:c2c:\$\{digest\}`/u);
  assert.match(serverSource, /\^qq:c2c:\[a-f0-9\]\{32\}\$/u);
  assert.match(serverSource, /qq-c2c-\$\{normalizedId\.slice/u);
  assert.match(serverSource, /function getQqConversationContextOptions/u);
  assert.match(serverSource, /source: "qq"[\s\S]*?qqUserOpenId/u);
  assert.match(serverSource, /displacedWebConversationContext\?\.snapshot[\s\S]*?activeRoleCardId/u);
  assert.match(serverSource, /parseQqTextCommand\(message\.content\)[\s\S]*?handleQqTextCommand/u);
});

test("conversation contexts share the primary chat API key without leases", () => {
  assert.doesNotMatch(serverSource, /assignConversationApiKeyGroup|conversationApiKeyAssignments|claimConversationApiKeySlot/u);
  assert.match(serverSource, /getChatApiKey\(purpose, targetState, conversationContextId\)/u);
  assert.doesNotMatch(webSource, /Key 組切換|keyGroupLabel|activeChatApiKeyGroupIndex/u);
});

test("stop only cancels generation in the requested story", () => {
  assert.match(serverSource, /function stopConversationGeneration/u);
  assert.match(serverSource, /requestStopActiveGeneration\(normalizedContextId\)/u);
  assert.doesNotMatch(
    serverSource.slice(
      serverSource.indexOf("function stopConversationGeneration"),
      serverSource.indexOf("function getStopActionMessage")
    ),
    /deleteConversationContext|rmSync|saveState|ApiKeyLease/u
  );
});

test("Discord start requires the primary key before changing the active story", () => {
  const startIndex = serverSource.indexOf("async function startSessionFromDiscord");
  const endIndex = serverSource.indexOf("function buildDiscordStatusText", startIndex);
  const startSource = serverSource.slice(startIndex, endIndex);
  const assignmentIndex = startSource.indexOf("if (!getPrimaryChatApiKey())");
  const roleMutationIndex = startSource.indexOf("state.activeRoleCardId = requestedCard.id");
  assert.ok(assignmentIndex >= 0);
  assert.ok(roleMutationIndex > assignmentIndex);
  assert.match(startSource, /if \(!getPrimaryChatApiKey\(\)\) \{[\s\S]*return \{ ok: false/u);
});
