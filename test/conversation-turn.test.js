import test from "node:test";
import assert from "node:assert/strict";

import {
  hasActiveAssistantTarget,
  hasActiveConversationTarget,
  hasTimePeriodAdvanceWord,
  runConversationTurnWorkflow
} from "../src/conversation-turn.js";

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function createWorkflowDeps(events = []) {
  return {
    isSessionReady: () => true,
    parseInput: (content) => ({ rawInput: content, modelContent: content, inputKind: "dialogue" }),
    ensureTurnExtra: () => ({}),
    captureCheckpoint: (state) => ({ timeTracking: clone(state.timeTracking) }),
    createMessageRecord: ({ role, content, source, extra }) => ({ role, content, source, ...extra }),
    appendConversationMessage: (message) => events.push({ type: "append", message }),
    resolvePendingTimeTrackingBeforeUserTurn: (state, content) => {
      events.push({ type: "resolve", period: state.timeTracking.currentPeriod });
      if (!state.timeTracking.pendingTransition) {
        return;
      }
      if (content.includes("{保持時間}")) {
        state.timeTracking.pendingTransition = null;
        state.timeTracking.autoPeriod.turnsSinceChange = 0;
        return;
      }
      state.timeTracking.currentPeriod = state.timeTracking.pendingTransition.currentPeriod;
      state.timeTracking.pendingTransition = null;
      state.timeTracking.autoPeriod.turnsSinceChange = 0;
    },
    updateTimeTrackingFromMessage: (state) => {
      events.push({ type: "update-user-time", period: state.timeTracking.currentPeriod });
    },
    formatTimeTrackingTransitionNotice: (before, after) => before?.currentPeriod !== after?.currentPeriod
      ? `已從${before.currentPeriod}跳到${after.currentPeriod}`
      : "",
    resolveRuntimeUserName: () => "tester",
    attachTriggeredLorebooksToUserMessage: (_message, state) => {
      events.push({ type: "prepare-model", period: state.timeTracking.currentPeriod });
    },
    generateAssistant: ({ state }) => {
      events.push({ type: "generate", period: state.timeTracking.currentPeriod });
      return { content: "assistant reply", modelProcessingResult: { skipReasoner: true } };
    },
    shouldEnsureMinimumAssistantLength: () => false,
    finalizeAssistantOutputContent: (content) => ({ content }),
    updateTimeTrackingAfterAssistantTurn: () => ({ autoTimeWarning: "即將切換時間" }),
    saveState: () => events.push({ type: "save" })
  };
}

function createPendingState() {
  return {
    timeTracking: {
      currentPeriod: "morning",
      autoPeriod: { turnsSinceChange: 2 },
      pendingTransition: { currentPeriod: "noon" }
    }
  };
}

test("custom assistants count as active conversation targets", () => {
  const state = {
    aiSessionStarted: true,
    activeRoleCardId: null,
    activeAssistantMode: "assistant_custom_123"
  };

  assert.equal(hasActiveAssistantTarget(state), true);
  assert.equal(hasActiveConversationTarget(state), true);
  assert.equal(hasActiveConversationTarget({ activeAssistantMode: "  " }), false);
});

test("time period advance words match normalized user text", () => {
  assert.equal(hasTimePeriodAdvanceWord("現在時間流逝了", ["時間流逝"]), true);
  assert.equal(hasTimePeriodAdvanceWord("现在时间流逝了", ["時間流逝"]), true);
  assert.equal(hasTimePeriodAdvanceWord("現在時間流逝了", ["时间流逝"]), true);
  assert.equal(hasTimePeriodAdvanceWord("ＴＩＭＥ ＳＫＩＰ", ["time skip"]), true);
  assert.equal(hasTimePeriodAdvanceWord("繼續對話", ["時間流逝"]), false);
  assert.equal(hasTimePeriodAdvanceWord("任意內容", []), false);
});

test("applies a pending time transition before generating the current reply", async () => {
  const events = [];
  const state = createPendingState();
  const result = await runConversationTurnWorkflow(createWorkflowDeps(events), {
    state,
    content: "繼續對話",
    source: "web"
  });

  assert.equal(result.userMessage.stateBeforeTurnSnapshot.timeTracking.currentPeriod, "morning");
  assert.equal(result.userMessage.stateBeforeTurnSnapshot.timeTracking.pendingTransition.currentPeriod, "noon");
  assert.equal(state.timeTracking.currentPeriod, "noon");
  assert.equal(state.timeTracking.pendingTransition, null);
  assert.deepEqual(
    events.filter((event) => ["resolve", "update-user-time", "prepare-model", "generate"].includes(event.type)),
    [
      { type: "resolve", period: "morning" },
      { type: "update-user-time", period: "noon" },
      { type: "prepare-model", period: "noon" },
      { type: "generate", period: "noon" }
    ]
  );
  assert.equal(result.assistantMessage.autoTimeWarning, "即將切換時間");
  assert.equal(result.userMessage.timeTransitionNotice, "已從morning跳到noon");
  assert.equal(result.assistantMessage.timeTransitionNotice, "已從morning跳到noon");
});

test("keeps the current time when the current user turn contains the keep directive", async () => {
  const events = [];
  const state = createPendingState();
  const result = await runConversationTurnWorkflow(createWorkflowDeps(events), {
    state,
    content: "{保持時間}",
    source: "web",
    keepTimeDirective: true
  });

  assert.equal(state.timeTracking.currentPeriod, "morning");
  assert.equal(state.timeTracking.pendingTransition, null);
  assert.equal(state.timeTracking.autoPeriod.turnsSinceChange, 0);
  assert.equal(events.find((event) => event.type === "generate")?.period, "morning");
  assert.equal(result.userMessage.timeTransitionNotice, undefined);
  assert.equal(result.assistantMessage.timeTransitionNotice, "");
});

test("assistant conversations do not create time transition notices", async () => {
  const events = [];
  const state = {
    activeAssistantMode: "assistant_custom_1",
    timeTracking: {
      currentPeriod: "noon",
      autoPeriod: { turnsSinceChange: 0 },
      pendingTransition: null
    }
  };
  const result = await runConversationTurnWorkflow(createWorkflowDeps(events), {
    state,
    content: "繼續對話",
    source: "web"
  });

  assert.equal(result.userMessage.timeTransitionNotice, undefined);
  assert.equal(result.assistantMessage.timeTransitionNotice, "");
});

test("a user period-advance word moves one period before generation", async () => {
  const events = [];
  const state = createPendingState();
  const deps = createWorkflowDeps(events);
  deps.advanceTimeTrackingFromUserInput = (currentState, content) => {
    if (!content.includes("時間流逝")) {
      return false;
    }
    currentState.timeTracking.currentPeriod = "noon";
    currentState.timeTracking.pendingTransition = null;
    currentState.timeTracking.autoPeriod.turnsSinceChange = 0;
    events.push({ type: "advance-user-time", period: "noon" });
    return true;
  };

  const result = await runConversationTurnWorkflow(deps, {
    state,
    content: "時間流逝",
    source: "web"
  });

  assert.equal(state.timeTracking.currentPeriod, "noon");
  assert.equal(state.timeTracking.pendingTransition, null);
  assert.equal(events.some((event) => event.type === "resolve"), false);
  assert.equal(events.some((event) => event.type === "update-user-time"), false);
  assert.equal(events.find((event) => event.type === "generate")?.period, "noon");
  assert.equal(result.assistantMessage.timeTransitionNotice, "已從morning跳到noon");
});

test("copies lorebook head and tail notices onto the assistant message", async () => {
  const events = [];
  const state = createPendingState();
  const deps = createWorkflowDeps(events);
  deps.attachTriggeredLorebooksToUserMessage = (message) => {
    message.lorebookTriggerNotice = "【!! 世界書觸發了 校園、雨天】";
    message.lorebookKeepReminder = "如果不想觸發世界書，請在下一次對話中加入 {{保持世界}}";
  };

  const result = await runConversationTurnWorkflow(deps, {
    state,
    content: "觸發世界書",
    source: "web",
    keepWorldDirective: false
  });

  assert.equal(result.assistantMessage.lorebookTriggerNotice, "【!! 世界書觸發了 校園、雨天】");
  assert.equal(
    result.assistantMessage.lorebookKeepReminder,
    "如果不想觸發世界書，請在下一次對話中加入 {{保持世界}}"
  );
});

test("saves an image-only turn without creating or post-processing an assistant message", async () => {
  const events = [];
  const state = createPendingState();
  const deps = createWorkflowDeps(events);
  deps.generateAssistant = () => {
    events.push({ type: "generate-image-only" });
    return {
      content: "",
      suppressAssistantMessage: true,
      modelProcessingResult: {
        skipReasoner: true,
        suppressAssistantMessage: true
      }
    };
  };
  deps.shouldEnsureMinimumAssistantLength = () => {
    events.push({ type: "minimum-length" });
    return true;
  };
  deps.ensureMinimumAssistantLength = () => {
    events.push({ type: "expand" });
    return { content: "expanded reply" };
  };
  deps.finalizeAssistantOutputContent = () => {
    events.push({ type: "finalize" });
    return { content: "final reply" };
  };
  deps.updateTimeTrackingAfterAssistantTurn = () => {
    events.push({ type: "update-assistant-time" });
    return {};
  };
  deps.updateCompressionAfterAssistantMessage = () => {
    events.push({ type: "after-assistant" });
    return {};
  };

  const result = await runConversationTurnWorkflow(deps, {
    state,
    content: "只建立圖片",
    source: "web"
  });

  assert.equal(result.assistantMessage, null);
  assert.equal(result.modelProcessingResult.suppressAssistantMessage, true);
  assert.deepEqual(
    events.filter((event) => event.type === "append").map((event) => event.message.role),
    ["user"]
  );
  assert.equal(events.filter((event) => event.type === "save").length, 1);
  assert.equal(events.some((event) => [
    "minimum-length",
    "expand",
    "finalize",
    "update-assistant-time",
    "after-assistant"
  ].includes(event.type)), false);
});

test("a successful turn clears older invalid conversation records", async () => {
  const events = [];
  const state = createPendingState();
  const deps = createWorkflowDeps(events);
  deps.clearInvalidConversationMessages = () => events.push({ type: "clear-invalid" });

  const result = await runConversationTurnWorkflow(deps, {
    state,
    content: "重新發送",
    source: "web"
  });

  assert.equal(result.failed, false);
  assert.equal(events.filter((event) => event.type === "clear-invalid").length, 1);
});

test("rolls back a failed user turn while keeping the error available for display", async () => {
  const events = [];
  const state = createPendingState();
  const deps = createWorkflowDeps(events);
  deps.generateAssistant = () => ({
    content: "模型呼叫失敗，已改用錯誤訊息回覆：測試錯誤",
    excludeFromModel: true,
    assistantExtra: { excludeFromModel: true, systemError: true },
    modelProcessingResult: { skipReasoner: false }
  });
  deps.rollbackFailedTurn = (_state, { userMessage, stateBeforeTurnSnapshot }) => {
    userMessage.excludeFromModel = true;
    userMessage.invalidConversation = true;
    events.push({
      type: "rollback-failed-turn",
      content: userMessage.content,
      period: stateBeforeTurnSnapshot.timeTracking.currentPeriod
    });
  };
  deps.shouldEnsureMinimumAssistantLength = ({ generation }) => {
    events.push({ type: "minimum-check", excluded: generation.excludeFromModel });
    return !generation.excludeFromModel;
  };
  deps.ensureMinimumAssistantLength = () => {
    events.push({ type: "expand" });
    return { content: "不應補寫" };
  };
  deps.updateTimeTrackingAfterAssistantTurn = () => {
    events.push({ type: "update-assistant-time" });
    return {};
  };
  deps.updateCompressionAfterAssistantMessage = () => {
    events.push({ type: "after-assistant" });
    return {};
  };

  const result = await runConversationTurnWorkflow(deps, {
    state,
    content: "使用者內容",
    source: "discord"
  });

  assert.equal(result.assistantMessage.excludeFromModel, true);
  assert.equal(result.assistantMessage.systemError, true);
  assert.equal(result.assistantMessage.invalidConversation, true);
  assert.equal(result.userMessage.invalidConversation, true);
  assert.equal(result.userMessage.excludeFromModel, true);
  assert.equal(result.failed, true);
  assert.match(result.assistantMessage.content, /模型呼叫失敗/u);
  assert.deepEqual(events.find((event) => event.type === "rollback-failed-turn"), {
    type: "rollback-failed-turn",
    content: "使用者內容",
    period: "morning"
  });
  assert.deepEqual(events.find((event) => event.type === "minimum-check"), {
    type: "minimum-check",
    excluded: true
  });
  assert.equal(events.some((event) => ["expand", "update-assistant-time", "after-assistant"].includes(event.type)), false);
});

test("a thrown streaming failure uses the same invalid-turn rollback", async () => {
  const events = [];
  const state = createPendingState();
  const deps = createWorkflowDeps(events);
  deps.generateAssistant = () => {
    throw new Error("stream failed");
  };
  deps.handleGenerationError = (error) => ({
    content: `模型呼叫失敗，已改用錯誤訊息回覆：${error.message}`,
    excludeFromModel: true,
    modelProcessingResult: { skipReasoner: false }
  });
  deps.rollbackFailedTurn = (_state, { userMessage }) => {
    userMessage.excludeFromModel = true;
    userMessage.invalidConversation = true;
    events.push({ type: "rollback-stream-failure" });
  };
  deps.shouldEnsureMinimumAssistantLength = () => false;

  const result = await runConversationTurnWorkflow(deps, {
    state,
    content: "串流輸入",
    source: "web"
  });

  assert.equal(result.failed, true);
  assert.equal(result.userMessage.invalidConversation, true);
  assert.equal(result.assistantMessage.invalidConversation, true);
  assert.match(result.assistantMessage.content, /stream failed/u);
  assert.equal(events.filter((event) => event.type === "rollback-stream-failure").length, 1);
});

test("failed expansion keeps the generated answer and stores a separate warning", async () => {
  const events = [];
  const state = createPendingState();
  const deps = createWorkflowDeps(events);
  deps.generateAssistant = () => ({ content: "已生成的正文", modelProcessingResult: { skipReasoner: false } });
  deps.shouldEnsureMinimumAssistantLength = () => true;
  deps.ensureMinimumAssistantLength = () => ({ content: "已生成的正文", warning: "補寫失敗：供應商停止輸出" });
  const result = await runConversationTurnWorkflow(deps, { state, content: "使用者內容", source: "web" });
  assert.equal(result.assistantMessage.content, "已生成的正文");
  assert.equal(result.assistantMessage.generationWarning, "補寫失敗：供應商停止輸出");
  assert.equal(result.failed, false);
});

test("prepares specialist image context before calling the main model", async () => {
  const events = [];
  const state = createPendingState();
  const deps = createWorkflowDeps(events);
  deps.prepareUserImagesForModel = async ({ userMessage }) => {
    events.push({ type: "prepare-images" });
    userMessage.modelContent = `${userMessage.modelContent}\n\n【圖片處理模型辨識結果】\n圖片描述`;
  };
  deps.generateAssistant = ({ userMessage }) => {
    events.push({ type: "generate", content: userMessage.modelContent });
    return { content: "assistant reply", modelProcessingResult: { skipReasoner: true } };
  };

  await runConversationTurnWorkflow(deps, {
    state,
    content: "看這張圖",
    source: "web",
    userExtra: { images: [{ imageUrl: "data:image/png;base64,AA==" }] }
  });

  assert.deepEqual(
    events.filter((event) => ["prepare-images", "generate"].includes(event.type)).map((event) => event.type),
    ["prepare-images", "generate"]
  );
  assert.match(events.find((event) => event.type === "generate")?.content || "", /圖片處理模型辨識結果/u);
});

test("a specialist image failure rolls back the turn without calling the main model", async () => {
  const events = [];
  const state = createPendingState();
  const deps = createWorkflowDeps(events);
  deps.prepareUserImagesForModel = async () => {
    events.push({ type: "prepare-images" });
    throw new Error("圖片處理 API 回傳空白內容");
  };
  deps.generateAssistant = () => {
    events.push({ type: "generate" });
    return { content: "不應呼叫" };
  };
  deps.handleGenerationError = (error) => ({
    content: `模型呼叫失敗，已改用錯誤訊息回覆：${error.message}`,
    excludeFromModel: true,
    modelProcessingResult: { skipReasoner: false }
  });
  deps.rollbackFailedTurn = (_state, { userMessage }) => {
    userMessage.excludeFromModel = true;
    userMessage.invalidConversation = true;
    events.push({ type: "rollback" });
  };
  deps.shouldEnsureMinimumAssistantLength = () => false;

  const result = await runConversationTurnWorkflow(deps, {
    state,
    content: "看圖",
    source: "discord"
  });

  assert.equal(events.some((event) => event.type === "generate"), false);
  assert.equal(events.filter((event) => event.type === "rollback").length, 1);
  assert.equal(result.failed, true);
  assert.match(result.assistantMessage.content, /圖片處理 API 回傳空白內容/u);
});
