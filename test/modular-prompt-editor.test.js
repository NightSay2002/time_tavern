import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../src/public/app.js", import.meta.url), "utf8");

function extract(start, end) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first);
  return source.slice(first, last);
}

test("refreshing the active story cannot change which Prompt mode receives the open draft", async () => {
  const el = {
    modularPromptDialog: { open: true },
    modularPromptModeSelect: { value: "multi" },
    roleCardMode: { value: "no_role" }
  };
  const standard = { id: "standard", triggers: { turns: [20] }, contextCompression: {} };
  const scope = vm.createContext({
    el,
    STANDARD_COMPRESSION_PROFILE_ID: standard.id,
    normalizeRoleCardMode: (x) => x,
    normalizeDialogueContextRounds: Number,
    getActivePromptMode: (state) => state.activeMode,
    renderPromptModeOptions: (select, mode) => { select.value = mode; },
    compressionProfilesDraft: [standard],
    normalizeCompressionProfileConfig: (profile) => profile,
    getDefaultPromptModeDisplayName: (mode) => mode,
    pendingRoleCardStartId: "",
    appState: {},
    uiLanguageController: { setLanguage() {} },
    normalizeUiLanguage: (x) => x,
    ...Object.fromEntries([
      "updateUiLanguageToggleButton", "applyWebDisplaySettings", "fillProfile",
      "renderConversationModelSettings", "renderRoleCards", "renderSessionPicker",
      "renderConversationContextPicker", "renderMessages", "renderAiLogs",
      "renderStatus", "refreshAssistantSelector", "applyMobilePage", "resizeChatInput",
      "playDailyWelcomeAudio", "applyUiLanguage", "syncSelectedCompressionProfileFromEditor"
    ].map((name) => [name, () => {}]))
  });
  vm.runInContext([
    extract("function renderAllPromptModeSelects(", "\nfunction getModularConfig("),
    extract("function collectModularPromptConfig(", "\nfunction getModularPromptImportSource("),
    extract("async function refresh(", "\nfunction scheduleBackgroundImageRefresh(")
  ].join("\n"), scope);

  await vm.runInContext('refresh({ activeMode: "single" })', scope);
  const config = vm.runInContext("collectModularPromptConfig()", scope);
  assert.equal(config.mode, "multi");
  assert.deepEqual(config.compressionProfiles[0].triggers.turns, [20]);
  assert.equal(el.roleCardMode.value, "no_role");

  el.modularPromptDialog.open = false;
  await vm.runInContext('refresh({ activeMode: "single" })', scope);
  assert.equal(el.modularPromptModeSelect.value, "single");
});
