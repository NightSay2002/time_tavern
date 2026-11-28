const MAX_ASSISTANT_CONTINUATION_LENGTH = 50000;

export function normalizeAssistantContinuation(value = {}) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return {
    enabled: source.enabled === true,
    content: typeof source.content === "string" ? source.content.trim() : ""
  };
}

export function validateAssistantContinuation(value = {}) {
  const normalized = normalizeAssistantContinuation(value);
  if (normalized.content.length > MAX_ASSISTANT_CONTINUATION_LENGTH) {
    throw new Error(`assistant續寫最多 ${MAX_ASSISTANT_CONTINUATION_LENGTH} 個字元。`);
  }
  return normalized;
}

export function appendAssistantContinuationMessage(messages = [], value = {}) {
  const result = Array.isArray(messages) ? [...messages] : [];
  const continuation = normalizeAssistantContinuation(value);
  if (continuation.enabled && continuation.content) {
    result.push({ role: "assistant", content: continuation.content });
  }
  return result;
}
