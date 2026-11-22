import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { QUICK_SEND_TEMPLATES, buildQuickSendContent } from "../src/quick-send.js";

import {
  isLegacyDiscordTextCommand,
  LEGACY_DISCORD_TEXT_COMMAND_NOTICE
} from "../src/discord-message.js";

const serverSource = fs.readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
const webSource = fs.readFileSync(new URL("../src/public/app.js", import.meta.url), "utf8");
const envExample = fs.readFileSync(new URL("../.env.example", import.meta.url), "utf8");
const details = fs.readFileSync(new URL("../docs/DETAILS.md", import.meta.url), "utf8");

function getTopLevelNames(source, declaration) {
  const block = source.match(new RegExp(`const ${declaration} = \\[([\\s\\S]*?)\\n\\];`, "u"))?.[1] || "";
  return Array.from(block.matchAll(/^ {4}name:\s*"([^"]+)"/gmu), (match) => match[1]);
}

test("Discord exposes exactly the nine supported Slash commands", () => {
  assert.deepEqual(getTopLevelNames(serverSource, "DISCORD_SLASH_COMMANDS"), [
    "ai_start",
    "ai_status",
    "stop",
    "close",
    "player_set",
    "reload",
    "quick_send",
    "archive",
    "archive_return"
  ]);
  assert.doesNotMatch(serverSource, /interaction\.commandName\s*===?\s*"ai(?:_help)?"/u);
  assert.match(serverSource, /name:\s*"ai_start",[\s\S]*?name:\s*"num",[\s\S]*?required:\s*false,[\s\S]*?minValue:\s*0/u);
  assert.match(serverSource, /name:\s*"ai_start",[\s\S]*?name:\s*"opening",[\s\S]*?required:\s*false,[\s\S]*?minValue:\s*1/u);
  const statusCommand = serverSource.match(/name:\s*"ai_status",[\s\S]*?\n  \},\n  \{\n    name:\s*"stop"/u)?.[0] || "";
  assert.match(statusCommand, /description:\s*"1 查看狀態；2 瀏覽角色卡"/u);
  assert.match(statusCommand, /minValue:\s*1/u);
  assert.match(statusCommand, /maxValue:\s*2/u);
  assert.doesNotMatch(statusCommand, /choices:/u);
  assert.match(serverSource, /handleDiscordRoleCardBrowserButton\(interaction\)/u);
  assert.match(serverSource, /name:\s*"archive",[\s\S]*?name:\s*"action"/u);
  assert.match(serverSource, /name:\s*"archive_return",[\s\S]*?name:\s*"mode",[\s\S]*?name:\s*"num"/u);
  const archiveCommand = serverSource.match(/name:\s*"archive",[\s\S]*?\n  \},\n  \{\n    name:\s*"archive_return"/u)?.[0] || "";
  const archiveReturnCommand = serverSource.match(/name:\s*"archive_return",[\s\S]*?\n  \}\n\];/u)?.[0] || "";
  assert.match(archiveCommand, /choices:\s*\[\s*\{ name: "0", value: 0 \},\s*\{ name: "1", value: 1 \}/u);
  assert.match(archiveReturnCommand, /choices:\s*\[\s*\{ name: "0", value: 0 \},\s*\{ name: "1", value: 1 \}/u);
  assert.doesNotMatch(archiveCommand, /name:\s*"[01] [^"]+"/u);
  assert.doesNotMatch(archiveReturnCommand, /name:\s*"[01] [^"]+"/u);
  assert.match(serverSource, /if \(name === "close"\)[\s\S]*?deleteConversationContext\(state, contextId\)/u);
  assert.match(serverSource, /handleDiscordArchiveBrowserButton\(interaction\)/u);
  assert.match(serverSource, /handleDiscordArchiveReplayButton\(interaction\)/u);
});

test("Discord registers one global command set and clears legacy guild duplicates", () => {
  const registerBlock = serverSource.match(/async function registerSlashCommands[\s\S]*?\n\}\n\nconst recentDiscordUserInstallEvents/u)?.[0] || "";
  const welcomeBlock = serverSource.match(/async function welcomeNewDiscordGuild[\s\S]*?\n\}\n\nasync function handleSlashCommand/u)?.[0] || "";

  assert.match(registerBlock, /app\.commands\.set\(globalCommands\)/u);
  assert.match(registerBlock, /guild\.commands\.set\(\[\]\)/u);
  assert.doesNotMatch(registerBlock, /guild\.commands\.set\(guildCommands\)/u);
  assert.match(welcomeBlock, /guild\.commands\.set\(\[\]\)/u);
  assert.doesNotMatch(serverSource, /DISCORD_GUILD_ID/u);
});

test("quick-send choice labels use consistent braces without changing sent content", () => {
  const block = serverSource.match(/choices: QUICK_SEND_TEMPLATES\.map\(\(template\) => \(\{[\s\S]*?\}\)\)/u)?.[0];
  assert.ok(block);
  const scope = vm.createContext({ QUICK_SEND_TEMPLATES });
  const choices = vm.runInContext(`(${block.replace(/^choices:\s*/u, "")})`, scope);
  assert.deepEqual(Array.from(choices, choice => choice.name), [
    "{{保持時間}}", "{{保持世界}}", "{{進行清潔後}}", "{推進劇情到下一個場景}", "{時間流逝——}", "{繼續}"
  ]);
  for (const choice of choices) {
    assert.equal(buildQuickSendContent(choice.value).content,
      QUICK_SEND_TEMPLATES.find(template => template.id === choice.value).label);
  }
});

test("web exposes exactly four slash command menu entries", () => {
  const block = webSource.match(/const CHAT_COMMAND_MENU_ITEMS = \[([\s\S]*?)\n\];/u)?.[1] || "";
  const commands = Array.from(block.matchAll(/^\s+command:\s*"([^"]+)"/gmu), (match) => match[1])
    .filter((command) => command.startsWith("/"));
  assert.deepEqual(commands, ["/ai_start", "/ai_status", "/stop", "/reload"]);
  assert.doesNotMatch(webSource, /command === "ai_help"|command === "help"/u);
});

test("legacy !ai text commands are rejected without matching similar chat text", () => {
  assert.equal(isLegacyDiscordTextCommand("!ai"), true);
  assert.equal(isLegacyDiscordTextCommand("!AI help"), true);
  assert.equal(isLegacyDiscordTextCommand("  !ai status"), true);
  assert.equal(isLegacyDiscordTextCommand("!air"), false);
  assert.equal(isLegacyDiscordTextCommand("hello !ai"), false);
  assert.match(LEGACY_DISCORD_TEXT_COMMAND_NOTICE, /文字指令已移除/u);
  assert.match(
    serverSource,
    /if \(isLegacyDiscordTextCommand\(message\.content\)\) \{\s+await message\.reply\(discordSystemText\(LEGACY_DISCORD_TEXT_COMMAND_NOTICE\)\);/u
  );
  assert.match(serverSource, /await handleDiscordChat\(message, extractedInput\);/u);
});

test("configurable Discord text command prefixes are no longer exposed", () => {
  for (const source of [serverSource, webSource, envExample, details]) {
    assert.doesNotMatch(source, /COMMAND_PREFIX/u);
  }
});
