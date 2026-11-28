import { getChatApiReasoningEfforts, getChatApiTemperatureRange, normalizeGlmModelEffort } from "./public/chat-api-provider-settings.js";

const DEEPSEEK_REASONING_EFFORTS = new Set(["none", "low", "high", "max"]);

export function normalizeChatApiMaxTokensParamName(value = "") {
  return value === "max_completion_tokens" ? "max_completion_tokens" : "max_tokens";
}

export function resolveChatApiMaxTokensParamName(provider = "", value = "") {
  return String(provider || "").trim().toLowerCase() === "openai"
    ? "max_completion_tokens"
    : normalizeChatApiMaxTokensParamName(value);
}

export function normalizeDeepSeekReasoningEffort(value = "") {
  const normalized = String(value || "").trim().toLowerCase();
  return DEEPSEEK_REASONING_EFFORTS.has(normalized) ? normalized : "";
}

export function canDisableChatApiReasoning(provider = "", model = "") {
  return getChatApiReasoningEfforts(String(provider || "").trim().toLowerCase(), model).includes("none");
}

export function canSetChatApiReasoningStrength(provider = "", model = "") {
  return getChatApiReasoningEfforts(String(provider || "").trim().toLowerCase(), model).some((effort) => effort !== "none");
}

export function resolveChatApiReasoningEffort(provider = "", value = "", model = "") {
  const normalizedProvider = String(provider || "").trim().toLowerCase();
  if (normalizedProvider === "deepseek") {
    return normalizeDeepSeekReasoningEffort(value) || "high";
  }
  let normalized = String(value || "").trim().toLowerCase();
  if (normalizedProvider === "zhipu") normalized = normalizeGlmModelEffort(model, normalized);
  return getChatApiReasoningEfforts(normalizedProvider, model).includes(normalized) ? normalized : "";
}

export function shouldIncludeUserCustomSupplement(reasoningEffort = "") {
  return String(reasoningEffort || "").trim().toLowerCase() !== "none";
}

export function normalizeChatApiRetryCount(value = 3) {
  if (value === null || String(value).trim() === "") return 3;
  const count = Number(value);
  return Number.isFinite(count) ? Math.min(20, Math.max(0, Math.floor(count))) : 3;
}

function waitForChatApiRetry(ms, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      reject(signal?.reason || new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
  });
}

export async function fetchChatApiWithRetry(url, options, {
  retries = 0,
  fetchImpl = fetch,
  wait = waitForChatApiRetry,
  onRetry = null
} = {}) {
  const limit = normalizeChatApiRetryCount(retries);
  for (let attempt = 0; ; attempt += 1) {
    options.signal?.throwIfAborted();
    let response;
    let retryAfterMs = 0;
    try {
      response = await fetchImpl(url, options);
    } catch (error) {
      const code = String(error?.cause?.code || error?.code || "");
      const retryable = error?.message === "fetch failed" ||
        /^(?:ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET)$/u.test(code);
      if (options.signal?.aborted || error?.name === "AbortError" ||
          /CERT|TLS|SSL|INVALID|UNABLE_TO_VERIFY_LEAF_SIGNATURE/iu.test(code) || !retryable || attempt >= limit) throw error;
    }
    if (response) {
      if (options.signal?.aborted || ![408, 429, 500, 502, 503, 504].includes(response.status) || attempt >= limit) return response;
      const header = response.headers.get("retry-after");
      if (header) {
        const seconds = Number(header);
        retryAfterMs = Number.isFinite(seconds) ? Math.max(0, seconds * 1000) : Math.max(0, Date.parse(header) - Date.now());
      }
      // Release failed responses before retrying; never consume a successful stream here.
      try { await response.body?.cancel(); } catch { /* The failed body may already be closed. */ }
    }
    const delay = Math.max(Math.min(1000 * 2 ** attempt, 10000), Number.isFinite(retryAfterMs) ? retryAfterMs : 0);
    await wait(Math.min(delay, 2147483647), options.signal);
    options.signal?.throwIfAborted();
    onRetry?.({ attempt: attempt + 1, status: response?.status ?? null });
  }
}

export function normalizeOpenRouterProvider(value = "") {
  const slug = String(value || "").trim().toLowerCase();
  if (slug && !/^[a-z0-9][a-z0-9._/-]{0,199}$/u.test(slug)) {
    throw new Error("OpenRouter 推理供應商識別碼無效。");
  }
  return slug;
}

export function buildChatApiRequestBody({
  provider = "",
  openrouterProvider = "",
  reasoningEffort = "",
  model,
  temperature,
  maxTokens,
  messages,
  stream = false,
  responseFormat = null,
  maxTokensParamName = "max_tokens"
}) {
  const normalizedProvider = String(provider || "").trim().toLowerCase();
  const effort = resolveChatApiReasoningEffort(normalizedProvider, reasoningEffort, model);
  const temperatureRange = getChatApiTemperatureRange(normalizedProvider, model, effort);
  const requestBody = {
    model,
    messages
  };
  if (normalizedProvider === "openrouter") {
    const slug = normalizeOpenRouterProvider(openrouterProvider);
    if (slug) {
      requestBody.provider = { only: [slug], order: [slug], allow_fallbacks: false };
    }
  }

  if (Number.isFinite(temperature) && temperatureRange) {
    const [min, max] = temperatureRange;
    const adjusted = Math.min(max, Math.max(min, temperature));
    requestBody.temperature = normalizedProvider === "zhipu" ? Math.round(adjusted * 100) / 100 : adjusted;
  }

  if (effort) {
    if (normalizedProvider === "openrouter") {
      requestBody.reasoning = { effort };
    } else if ((normalizedProvider === "qwen" && ["none", "enabled"].includes(effort) &&
        getChatApiReasoningEfforts("qwen", model).includes("enabled")) ||
        (normalizedProvider === "tokenhub" && String(model).trim().toLowerCase() === "qwen3.5-plus")) {
      requestBody.enable_thinking = effort !== "none";
    } else if (["deepseek", "zhipu", "byteplus"].includes(normalizedProvider) ||
        (["kimi", "tokenhub", "minimax"].includes(normalizedProvider) && ["none", "enabled"].includes(effort))) {
      requestBody.thinking = { type: effort === "none" ? "disabled" : "enabled" };
      if (effort !== "none" && effort !== "enabled") requestBody.reasoning_effort = effort;
    } else {
      requestBody.reasoning_effort = effort;
    }
  }

  requestBody[resolveChatApiMaxTokensParamName(normalizedProvider, maxTokensParamName)] = maxTokens;
  if (stream) {
    requestBody.stream = true;
    requestBody.stream_options = {
      include_usage: true
    };
  }
  if (responseFormat && typeof responseFormat === "object") {
    requestBody.response_format = responseFormat;
  }
  return requestBody;
}
