import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("..", import.meta.url));
const defaults = JSON.parse(fs.readFileSync(path.join(root, "defaults/app-defaults.json"), "utf8"));

test("fresh startup and global settings import preserve author word rules and prompts", { timeout: 30000 }, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "tavern-defaults-test-"));
  fs.cpSync(path.join(root, "src"), path.join(directory, "src"), { recursive: true });
  fs.cpSync(path.join(root, "defaults"), path.join(directory, "defaults"), {
    recursive: true, filter: (file) => !file.endsWith("gemini-argon-preset.json")
  });
  fs.copyFileSync(path.join(root, "package.json"), path.join(directory, "package.json"));
  fs.symlinkSync(path.join(root, "node_modules"), path.join(directory, "node_modules"), "dir");
  fs.mkdirSync(path.join(directory, "data"));
  const operationsFile = path.join(directory, "data", "operation-logs.jsonl");
  const hoursAgo = (hours) => new Date(Date.now() - hours * 3600000).toISOString();
  fs.writeFileSync(operationsFile, [
    JSON.stringify({ at: hoursAgo(73), action: "expired" }),
    JSON.stringify({ at: hoursAgo(71), action: "retained" }),
    "invalid line",
    ""
  ].join("\n"));
  const listener = net.createServer();
  await new Promise((resolve, reject) => { listener.once("error", reject); listener.listen(0, "127.0.0.1", resolve); });
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  const server = spawn(process.execPath, ["src/index.js"], {
    cwd: directory, env: { PATH: process.env.PATH, HOME: directory, PORT: String(port), NODE_ENV: "test" },
    stdio: ["ignore", "pipe", "pipe"]
  });
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) {
      server.kill("SIGTERM");
      await once(server, "exit");
    }
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (server.exitCode !== null) throw new Error(`Test server exited: ${server.exitCode}`);
    try { ready = (await fetch(`${base}/api/word-replacements`)).ok; } catch {}
    if (ready) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(ready, true, "test server must start");
  const get = async (url) => (await fetch(`${base}${url}`)).json();
  const send = async (url, method, body) => {
    const response = await fetch(`${base}${url}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    assert.equal(response.ok, true, `${url}: ${response.status}`);
    return response.json();
  };
  assert.deepEqual((await get("/api/word-replacements")).wordReplacements, defaults.wordReplacements);
  assert.deepEqual((await get("/api/jailbreak-content")).jailbreakContent, defaults.jailbreakContent);
  assert.deepEqual((await get("/api/assistant-continuation")).assistantContinuation, defaults.assistantContinuation);
  const exported = (await get("/api/defaults/export")).defaults;
  assert.deepEqual(exported.wordReplacements, defaults.wordReplacements);
  assert.deepEqual(exported.jailbreakContent, defaults.jailbreakContent);
  assert.deepEqual(exported.assistantContinuation, defaults.assistantContinuation);
  assert.deepEqual(exported.modularPromptConfigs, defaults.modularPromptConfigs);
  const changed = { enabled: true, prompt: "測試 Prompt", entries: [{ from: "測試原詞", to: "測試替換", enabled: true }] };
  await send("/api/word-replacements", "PUT", changed);
  const providerJailbreak = {
    providers: {
      deepseek: { position: "tail", content: "測試 DeepSeek 破甲內容" },
      gemini: { position: "head", content: "測試 Gemini 破甲內容" }
    }
  };
  await send("/api/jailbreak-content", "PUT", providerJailbreak);
  const changedContinuation = { enabled: true, content: "測試續寫開頭" };
  await send("/api/assistant-continuation", "PUT", changedContinuation);
  const preview = await send("/api/modular-prompts/single/preview", "POST", {
    reasonerHistory: { mainRules: "主要規則正文", contextRules: "輸出規則正文" }
  });
  assert.ok(preview.reasonerHistorySystemPrompt.endsWith("測試 DeepSeek 破甲內容"));
  assert.ok(preview.contextCompressionPrompt.endsWith("測試 DeepSeek 破甲內容"));
  assert.doesNotMatch(preview.reasonerHistorySystemPrompt, /測試 Gemini 破甲內容/u);
  assert.doesNotMatch(preview.reasonerHistorySystemPrompt, /【主要規則】|【多角色卡列表】|^#1$|【輸出規則】|【處理要求】/mu);
  const legacy = { ...exported };
  delete legacy.wordReplacements;
  delete legacy.assistantContinuation;
  delete legacy.modularPromptConfigs;
  const scheduleByMode = { single: [20], multi: [20], no_role: [20], no_role_import: [0] };
  for (const [mode, turns] of Object.entries(scheduleByMode)) {
    const config = structuredClone(exported.modularPromptConfigs[mode]);
    config.compressionProfiles.find((profile) => profile.id === "standard").triggerActions[0].triggers.turns = turns;
    await send(`/api/modular-prompts/${mode}`, "PUT", { config });
  }
  const exportPromptConfigs = async () => (await get("/api/defaults/export")).defaults.modularPromptConfigs;
  const readSchedules = async () => Object.fromEntries(
    Object.entries(await exportPromptConfigs()).map(([mode, config]) => [
      mode, config.compressionProfiles.find((profile) => profile.id === "standard").triggerActions[0].triggers.turns
    ])
  );
  const savedSchedules = await readSchedules();
  for (const [mode, turns] of Object.entries(scheduleByMode)) assert.deepEqual(savedSchedules[mode], turns);
  await send("/api/defaults/import", "POST", { defaults: legacy });
  assert.deepEqual((await get("/api/word-replacements")).wordReplacements, changed);
  assert.deepEqual((await get("/api/assistant-continuation")).assistantContinuation, changedContinuation);
  assert.deepEqual(await readSchedules(), savedSchedules);
  await send("/api/defaults/author", "POST", {});
  assert.deepEqual((await get("/api/word-replacements")).wordReplacements, defaults.wordReplacements);
  assert.deepEqual((await get("/api/jailbreak-content")).jailbreakContent, defaults.jailbreakContent);
  assert.deepEqual((await get("/api/assistant-continuation")).assistantContinuation, defaults.assistantContinuation);
  assert.deepEqual((await get("/api/defaults/export")).defaults.modularPromptConfigs, defaults.modularPromptConfigs);

  const calls = [];
  const upstream = http.createServer((req, res) => {
    const parts = [];
    req.on("data", chunk => parts.push(chunk));
    req.on("end", () => {
      calls.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: Buffer.concat(parts).toString() });
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(req.method === "GET" ? { data: [{ id: "fake-model" }] } : { choices: [{ message: { content: "OK" }, finish_reason: "stop" }] }));
    });
  });
  await new Promise((resolve, reject) => { upstream.once("error", reject); upstream.listen(0, "127.0.0.1", resolve); });
  t.after(() => new Promise(resolve => upstream.close(resolve)));
  const env = { CHAT_MODEL_API_PROVIDER: "custom", CHAT_MODEL_API_BASE_URL: `http://127.0.0.1:${upstream.address().port}/v1`, CHAT_MODEL_API_MODEL: "fake-model", CHAT_MODEL_API_KEY: "isolated-model-key", CHAT_API_KEY: "unrelated-main-key" };
  const catalog = await send("/api/chat-model-api/models", "POST", { env });
  assert.equal(catalog.ok, true);
  assert.equal(catalog.models[0].id, "fake-model");
  const connection = await send("/api/chat-model-api/test", "POST", { env });
  assert.equal(connection.ok, true);
  assert.deepEqual(calls.map(call => [call.method, call.url, call.auth]), [["GET", "/v1/models", "Bearer isolated-model-key"], ["POST", "/v1/chat/completions", "Bearer isolated-model-key"]]);
  assert.equal(JSON.parse(calls[1].body).model, "fake-model");
  const missingKey = await send("/api/chat-model-api/test", "POST", { env: { ...env, CHAT_MODEL_API_KEY: "" } });
  assert.equal(missingKey.ok, false);
  assert.equal(calls.length, 2);
  const retiredSettings = {
    CHAT_IMAGE_INPUT_MODE: "specialist",
    CHAT_IMAGE_API_PROVIDER: "custom",
    CHAT_IMAGE_API_BASE_URL: "http://127.0.0.1",
    CHAT_IMAGE_API_MODEL: "retired-model",
    API_PRICING_OVERRIDES: "[]"
  };
  const envValues = {
    ...retiredSettings, CHAT_IMAGE_ATTACHMENT_MAX_COUNT: "2",
    CHAT_MODEL_API_MODE: "specialist", CHAT_MODEL_API_PROVIDER: "custom", CHAT_MODEL_API_KEY: "isolated-model-key",
    CHAT_API_PROVIDER: "gemini", CHAT_API_KEY: "isolated-chat-key",
    CHAT_MODEL_API_BASE_URL: "https://example.test/isolated-private-url"
  };
  await send("/api/env", "PUT", { content: Object.entries(envValues).map(([k, v]) => `${k}=${v}\n`).join("") });
  const assistant = (await send("/api/assistant-cards", "POST", {
    name: "isolated-assistant-name",
    prompt: "isolated-assistant-prompt",
    openingDialogue: "isolated-opening-text"
  })).assistantCard;
  await send(`/api/assistant-cards/${assistant.id}/start`, "POST", {});
  const exportAfterSettings = (await get("/api/defaults/export")).defaults;
  assert.equal(JSON.stringify(exportAfterSettings).includes("isolated-model-key"), false);
  assert.equal(exportAfterSettings.environment.values.CHAT_MODEL_API_KEY, undefined);
  assert.equal(exportAfterSettings.environment.values.CHAT_IMAGE_ATTACHMENT_MAX_COUNT, "2");
  for (const key of Object.keys(retiredSettings)) assert.equal(Object.hasOwn(exportAfterSettings.environment.values, key), false);

  Object.assign(exportAfterSettings.environment.values, retiredSettings);
  await send("/api/defaults/import", "POST", { defaults: exportAfterSettings });
  const importedEnv = fs.readFileSync(path.join(directory, ".env"), "utf8");
  assert.doesNotMatch(importedEnv, /^(?:CHAT_IMAGE_INPUT_MODE|CHAT_IMAGE_API_\w+|API_PRICING_OVERRIDES)=/mu);
  assert.match(importedEnv, /^CHAT_IMAGE_ATTACHMENT_MAX_COUNT=2$/mu);
  assert.match(importedEnv, /^CHAT_MODEL_API_KEY=isolated-model-key$/mu);

  const log = fs.readFileSync(operationsFile, "utf8");
  assert.doesNotMatch(log, /isolated-|invalid line/u);
  const entries = log.trim().split("\n").map((line) => JSON.parse(line));
  assert.ok(entries.some((entry) => entry.action === "retained"));
  assert.ok(!entries.some((entry) => entry.action === "expired"));
  assert.ok(entries.some((entry) => entry.action === "server.start" && entry.compression.single));
  const promptSave = entries.find((entry) => entry.action === "prompt.save" && entry.mode === "single");
  assert.deepEqual(promptSave.before.standardActions[0].turns, defaults.modularPromptConfigs.single.compressionProfiles[0].triggers.turns);
  assert.deepEqual(promptSave.after.standardActions[0].turns, [20]);
  const legacyImport = entries.find((entry) => entry.action === "global_settings.import" && !entry.includesPromptConfigs);
  assert.deepEqual(legacyImport.before, legacyImport.after);
  assert.ok(entries.some((entry) => entry.action === "author_defaults.apply"));
  const envSave = entries.find((entry) => entry.action === "environment.save" && entry.source === "web");
  assert.equal(envSave.after.chatProvider, "gemini");
  assert.equal(envSave.after.modelProvider, "custom");
  assert.equal(envSave.after.modelApiMode, "specialist");
  assert.ok(envSave.changedApiFields.includes("CHAT_MODEL_API_BASE_URL"));
  assert.ok(entries.some((entry) => entry.action === "conversation.start" &&
    entry.platform === "web" && entry.target === "assistant" && entry.compressedThroughTurn === 0));
});
