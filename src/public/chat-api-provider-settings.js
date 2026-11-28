const PROVIDER_DEFINITIONS = {
  deepseek: {
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    catalogUrl: "https://api-docs.deepseek.com/quick_start/pricing/",
    key: ["DEEPSEEK_API_KEY"],
    model: ["DEEPSEEK_MODEL"],
    baseUrlFields: ["DEEPSEEK_BASE_URL"]
  },
  openai: {
    label: "OpenAI / ChatGPT",
    baseUrl: "https://api.openai.com/v1",
    catalogUrl: "https://developers.openai.com/api/docs/pricing",
    key: ["OPENAI_API_KEY"],
    model: ["OPENAI_MODEL"],
    baseUrlFields: ["OPENAI_BASE_URL"]
  },
  gemini: {
    label: "Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    catalogUrl: "https://ai.google.dev/gemini-api/docs/pricing",
    key: ["GEMINI_API_KEY"],
    model: ["GEMINI_MODEL"],
    baseUrlFields: ["GEMINI_BASE_URL"]
  },
  zhipu: {
    label: "智譜 GLM / BigModel",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    catalogUrl: "https://docs.bigmodel.cn/cn/guide/start/pricing",
    key: ["ZHIPU_API_KEY", "BIGMODEL_API_KEY"],
    model: ["ZHIPU_MODEL", "GLM_MODEL"],
    baseUrlFields: ["ZHIPU_BASE_URL", "BIGMODEL_BASE_URL"]
  },
  openrouter: {
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    catalogUrl: "https://openrouter.ai/models",
    key: ["OPENROUTER_API_KEY"],
    model: ["OPENROUTER_MODEL"],
    baseUrlFields: ["OPENROUTER_BASE_URL"]
  },
  qwen: {
    label: "阿里雲百煉",
    baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    catalogUrl: "https://docs.modelstudio.console.alibabacloud.com/zh/model-studio/models",
    key: ["QWEN_API_KEY", "DASHSCOPE_API_KEY"],
    model: ["QWEN_MODEL", "DASHSCOPE_MODEL"],
    baseUrlFields: ["QWEN_BASE_URL", "DASHSCOPE_BASE_URL"]
  },
  kimi: {
    label: "Kimi / Moonshot",
    baseUrl: "https://api.moonshot.ai/v1",
    catalogUrl: "https://platform.kimi.ai/docs",
    key: ["KIMI_API_KEY", "MOONSHOT_API_KEY"],
    model: ["KIMI_MODEL", "MOONSHOT_MODEL"],
    baseUrlFields: ["KIMI_BASE_URL", "MOONSHOT_BASE_URL"]
  },
  xai: {
    label: "Grok / xAI",
    baseUrl: "https://api.x.ai/v1",
    catalogUrl: "https://docs.x.ai/developers/models",
    key: ["XAI_API_KEY", "GROK_API_KEY"],
    model: ["XAI_MODEL", "GROK_MODEL"],
    baseUrlFields: ["XAI_BASE_URL", "GROK_BASE_URL"]
  },
  mistral: {
    label: "Mistral",
    baseUrl: "https://api.mistral.ai/v1",
    catalogUrl: "https://docs.mistral.ai/models",
    key: ["MISTRAL_API_KEY"],
    model: ["MISTRAL_MODEL"],
    baseUrlFields: ["MISTRAL_BASE_URL"]
  },
  byteplus: {
    label: "BytePlus ModelArk",
    baseUrl: "https://ark.ap-southeast.bytepluses.com/api/v3",
    catalogUrl: "https://docs.byteplus.com/en/docs/modelark/models-api",
    key: ["BYTEPLUS_API_KEY", "MODELARK_API_KEY"],
    model: ["BYTEPLUS_MODEL", "MODELARK_MODEL"],
    baseUrlFields: ["BYTEPLUS_BASE_URL", "MODELARK_BASE_URL"]
  },
  minimax: {
    label: "MiniMax",
    baseUrl: "https://api.minimax.io/v1",
    catalogUrl: "https://www.minimax.io/models/text",
    key: ["MINIMAX_API_KEY"],
    model: ["MINIMAX_MODEL"],
    baseUrlFields: ["MINIMAX_BASE_URL"]
  },
  cohere: {
    label: "Cohere",
    baseUrl: "https://api.cohere.ai/compatibility/v1",
    catalogUrl: "https://docs.cohere.com/docs/models",
    key: ["COHERE_API_KEY"],
    model: ["COHERE_MODEL"],
    baseUrlFields: ["COHERE_BASE_URL"]
  },
  perplexity: {
    label: "Perplexity",
    baseUrl: "https://api.perplexity.ai/orchestrator/v1",
    catalogUrl: "https://docs.perplexity.ai/docs/orchestrator/models",
    key: ["PERPLEXITY_API_KEY"],
    model: ["PERPLEXITY_MODEL"],
    baseUrlFields: ["PERPLEXITY_BASE_URL"]
  },
  meta: {
    label: "Meta Model API",
    baseUrl: "https://api.meta.ai/v1",
    catalogUrl: "https://dev.meta.ai/docs/models",
    key: ["META_API_KEY", "META_MODEL_API_KEY"],
    model: ["META_MODEL", "META_API_MODEL"],
    baseUrlFields: ["META_BASE_URL", "META_API_BASE_URL"]
  },
  hunyuan: {
    label: "騰訊混元",
    baseUrl: "https://api.hunyuan.cloud.tencent.com/v1",
    catalogUrl: "https://cloud.tencent.com/document/product/1729/111007",
    key: ["HUNYUAN_API_KEY", "TENCENT_HUNYUAN_API_KEY"],
    model: ["HUNYUAN_MODEL", "TENCENT_HUNYUAN_MODEL"],
    baseUrlFields: ["HUNYUAN_BASE_URL", "TENCENT_HUNYUAN_BASE_URL"]
  },
  tokenhub: {
    label: "騰訊 TokenHub",
    baseUrl: "https://tokenhub.tencentmaas.com/v1",
    catalogUrl: "https://cloud.tencent.com/document/product/1823/130078",
    key: ["TOKENHUB_API_KEY", "TENCENT_TOKENHUB_API_KEY"],
    model: ["TOKENHUB_MODEL", "TENCENT_TOKENHUB_MODEL"],
    baseUrlFields: ["TOKENHUB_BASE_URL", "TENCENT_TOKENHUB_BASE_URL"]
  },
  custom: {
    label: "自訂 OpenAI-compatible",
    baseUrl: "",
    catalogUrl: "",
    key: ["CUSTOM_API_KEY"],
    model: ["CUSTOM_MODEL"],
    baseUrlFields: ["CUSTOM_API_BASE_URL"]
  }
};

const PROVIDER_FIELDS = Object.fromEntries(Object.entries(PROVIDER_DEFINITIONS).map(([provider, definition]) => [provider, {
  key: definition.key,
  model: definition.model,
  baseUrl: definition.baseUrlFields
}]));

const API_PROVIDER_DRAFT_FIELDS = Object.freeze({
  key: "KEY",
  model: "MODEL",
  baseUrl: "BASE_URL",
  openrouterProvider: "OPENROUTER_PROVIDER",
  reasoningEffort: "REASONING_EFFORT",
  requestTimeoutMs: "REQUEST_TIMEOUT_MS",
  retryCount: "RETRY_COUNT",
  maxTokens: "MAX_TOKENS",
  maxTokensParam: "MAX_TOKENS_PARAM",
  temperature: "TEMPERATURE"
});

const API_PROVIDER_SCOPES = Object.freeze(["CHAT_API", "CHAT_MODEL_API"]);

export const KNOWN_CHAT_API_PROVIDER_OPTIONS = Object.freeze(
  Object.entries(PROVIDER_DEFINITIONS).map(([provider, definition]) => Object.freeze([provider, definition.label]))
);
export const CHAT_API_PROVIDER_OPTIONS = Object.freeze(
  KNOWN_CHAT_API_PROVIDER_OPTIONS.filter(([provider]) =>
    ["deepseek", "openai", "gemini", "zhipu", "openrouter", "custom"].includes(provider)
  )
);

export function getChatApiProviderManagedEnvKeys() {
  const legacyKeys = Object.values(PROVIDER_FIELDS).flatMap((fields) => [...fields.key, ...fields.model, ...fields.baseUrl]);
  const scopedKeys = API_PROVIDER_SCOPES.flatMap((scope) => Object.keys(PROVIDER_FIELDS).flatMap((provider) =>
    Object.values(API_PROVIDER_DRAFT_FIELDS).map((suffix) => `${scope}_${provider.toUpperCase()}_${suffix}`)
  ));
  return [...new Set([...legacyKeys, ...scopedKeys])];
}

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

export function getOfficialChatApiBaseUrl(provider = "deepseek") {
  return PROVIDER_DEFINITIONS[normalizeChatApiProviderSetting(provider)]?.baseUrl || "";
}

export function getOfficialChatApiCatalogUrl(provider = "deepseek") {
  return PROVIDER_DEFINITIONS[normalizeChatApiProviderSetting(provider)]?.catalogUrl || "";
}

function firstValue(source, keys) {
  for (const key of keys) {
    const value = text(source?.[key]);
    if (value) {
      return value;
    }
  }
  return "";
}

export function normalizeChatApiProviderSetting(value = "") {
  const normalized = text(value).toLowerCase().replace(/[-\s]+/gu, "_");
  const aliases = {
    glm: "zhipu", bigmodel: "zhipu",
    alibaba: "qwen", dashscope: "qwen", model_studio: "qwen",
    moonshot: "kimi", grok: "xai", modelark: "byteplus", byte_plus: "byteplus",
    meta_ai: "meta", meta_model_api: "meta",
    tencent_hunyuan: "hunyuan", tencent_tokenhub: "tokenhub", token_hub: "tokenhub", tencent_maas: "tokenhub"
  };
  if (aliases[normalized]) return aliases[normalized];
  return Object.hasOwn(PROVIDER_FIELDS, normalized) ? normalized : "deepseek";
}

export function getGeminiReasoningEfforts(model = "") {
  const name = text(model).toLowerCase().replace(/^models\//u, "");
  const gemini25 = name.match(/^gemini-2[.]5-(flash-lite|flash|pro)(?:-(?:preview(?:-[0-9-]+)?|[0-9-]+))?$/u);
  if (gemini25) {
    return [...(gemini25[1] === "pro" ? [] : ["none"]), "low", "medium", "high"];
  }
  if (/^gemini-3[.]1-flash-lite-image(?:-preview)?(?:-[0-9-]+)?$/u.test(name)) {
    return ["minimal", "high"];
  }
  if (/^gemini-3-pro(?:-preview)?(?:-[0-9-]+)?$/u.test(name)) {
    return ["low", "high"];
  }
  if (/^gemini-4-(?:hydrogen|neon)(?:-preview)?(?:-[0-9-]+)?$/u.test(name)) {
    return ["low", "medium", "high", "xhigh"];
  }
  if (/^gemini-(?:4-argon|4-carbon|3[.]8-flash|3[.]1-pro)(?:-preview)?(?:-[0-9-]+)?$/u.test(name)) {
    return ["low", "medium", "high"];
  }
  if (/^gemini-(?:3[.]6-flash|3[.]5-flash-lite|3[.]1-flash-lite|3-flash|robotics-er-2)(?:-preview)?(?:-[0-9-]+)?$/u.test(name)) {
    return ["minimal", "low", "medium", "high"];
  }
  return [];
}

export function getChatApiReasoningEfforts(provider = "", model = "") {
  const name = text(model).toLowerCase();
  if (provider === "deepseek") return ["none", "low", "high", "max"];
  if (provider === "cohere" && /^command-a-(?:reasoning|plus)(?:-|$)/u.test(name)) return ["none", "high"];
  if (provider === "qwen") {
    if (/^qwen4-max(?:-|$)/u.test(name)) return ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
    if (/^qwen3[.]8-2[.]4t-a95b(?:-|$)/u.test(name)) return ["low", "medium", "xhigh"];
    if (/^qwen3[.]8-(?:max|flash|omni-flash|27b)(?:-|$)/u.test(name)) return ["none", "low", "medium", "xhigh"];
    if (/^qwen3[.]7-max-(?:preview|2026-05-17)$/u.test(name)) return [];
    if (/^qwen3[.][567]-(?:plus|flash)(?:-|$)/u.test(name) ||
        /^qwen3[.]7-max(?:-|$)/u.test(name) ||
        /^qwen3-vl-(?:plus|flash)(?:-|$)/u.test(name) ||
        /^(?:qwen-plus(?:-latest)?|qwen-flash)$/u.test(name)) return ["none", "enabled"];
  }
  if (provider === "xai") {
    if (/^grok-4[.][67](?:-|$)/u.test(name)) return ["low", "medium", "high", "xhigh"];
    if (/^grok-4[.]5(?:-|$)/u.test(name)) return ["low", "medium", "high"];
    if (/^grok-4[.]3(?:-|$)/u.test(name)) return ["none", "low", "medium"];
  }
  if (provider === "kimi") {
    if (/^kimi-k(?:3|3[.]1-pro(?:-highspeed)?)$/u.test(name)) return ["low", "high", "max"];
    if (/^kimi-k2[.][56]$/u.test(name)) return ["none", "enabled"];
  }
  if (provider === "mistral") {
    if (/^mistral-(?:small-2603|small-4|medium-3-5(?:-26-04)?)$/u.test(name)) return ["none", "high"];
    if (/^mistral-large-4(?:-0)?$/u.test(name)) return ["low", "medium", "high"];
    if (/^zai-glm-5-3(?:-flash)?$/u.test(name)) return ["low", "high", "max"];
  }
  if (provider === "byteplus") {
    if (/^(?:dola-)?seed-(?:2-0-(?:pro-260328|lite-260(?:228|428)|mini-260(?:215|428)|code-preview-260328)|2-1-turbo-260628|1-8-251228|1-6-250915)$/u.test(name)) {
      return ["none", "low", "medium", "high"];
    }
    if (/^glm-5-(?:3-flash-260828|2-260617)$/u.test(name)) return ["low", "high", "max"];
    if (/^deepseek-v4-1-flash-(?:261017|260910|economy-261017)$/u.test(name)) return ["none", "low", "high", "max"];
  }
  if (provider === "minimax") {
    if (name === "minimax-m3") return ["none"];
    if (name === "minimax-m3.1-flash") return ["low", "medium", "high", "xhigh", "max"];
  }
  if (provider === "meta") {
    if (/^muse-(?:wonder-1[.]0|spark-1[.]3|ember-1[.]0)$/u.test(name)) return ["minimal", "low", "medium", "high", "xhigh", "max"];
    if (name === "muse-spark-1.3-contributor") return ["minimal", "low", "medium", "high", "xhigh"];
  }
  if (provider === "tokenhub") {
    if (/^hy4(?:-flash|-preview)?$/u.test(name)) return ["none", "high"];
    if (name === "hy3") return ["none", "low", "high"];
    if (/^deepseek-v4-(?:pro(?:-202606)?|flash-202605)$/u.test(name)) return ["none", "low", "high", "max"];
    if (/^glm-5[.]3(?:-flash|-flashx)?$/u.test(name)) return ["low", "high", "max"];
    if (name === "glm-5.2") return ["none", "high", "max"];
    if (["glm-5v-turbo", "kimi-k2.6", "qwen3.5-plus"].includes(name)) return ["none", "enabled"];
    if (name === "kimi-k3") return ["low", "high", "max"];
    if (name === "minimax-m3") return ["none"];
  }
  if (provider === "openrouter" || provider === "perplexity") {
    const [publisher, upstreamModel] = name.replace(/:(?:free|nitro)$/u, "").split("/");
    if (publisher === "openai") return getChatApiReasoningEfforts("openai", upstreamModel);
    if (publisher === "google") return getGeminiReasoningEfforts(upstreamModel);
    if (provider === "openrouter" && publisher === "x-ai") return getChatApiReasoningEfforts("xai", upstreamModel);
    if (provider === "openrouter" && publisher === "deepseek" && /^deepseek-v4-(?:pro|flash)$/u.test(upstreamModel)) {
      return getChatApiReasoningEfforts("deepseek", upstreamModel);
    }
  }
  if (provider === "gemini") return getGeminiReasoningEfforts(name);
  if (provider === "zhipu") {
    if (/^glm-5[.]3(?:-flash|-flashx|-flashx-legal)?$/u.test(name)) return ["low", "high", "max"];
    if (name === "glm-5.2") return ["none", "high", "max"];
    if (/^glm-(?:5(?:[.]1|-turbo)?|5v-turbo|4[.][567](?:v)?)(?:-|$)/u.test(name)) return ["none"];
  }
  if (provider === "openai") {
    const id = name.replace(/-\d{4}-\d{2}-\d{2}$/u, "");
    if (/^gpt-5(?:-mini|-nano)?$/u.test(id)) return ["minimal", "low", "medium", "high"];
    if (id === "gpt-5.1") return ["none", "low", "medium", "high"];
    if (/^gpt-5[.](?:2|4(?:-mini|-nano)?|5)$/u.test(id)) return ["none", "low", "medium", "high", "xhigh"];
    if (/^gpt-(?:5[.]6(?:-sol|-terra|-luna)?|6-(?:sol|luna)|6[.]1-terra)$/u.test(id)) return ["none", "low", "medium", "high", "xhigh", "max"];
    if (/^gpt-(?:6-astra|6[.]1-sol|6[.]2-(?:astra|sol))$/u.test(id)) return ["low", "medium", "high", "xhigh", "max"];
    if (/^(?:o1|o3(?:-mini)?|o4-mini)$/u.test(id)) return ["low", "medium", "high"];
  }
  return [];
}

export function getChatApiTemperatureRange(provider, model, effort) {
  const name = text(model).toLowerCase();
  if (provider === "deepseek" && effort !== "none") return null;
  const openAiModel = provider === "openai" ? name
    : ["openrouter", "perplexity"].includes(provider) && name.startsWith("openai/") ? name.slice(7) : "";
  if (openAiModel && effort !== "none" &&
      (getChatApiReasoningEfforts("openai", openAiModel).length > 0 || /^(?:gpt-[56](?:[.-]|$)|o[134](?:-|$))/u.test(openAiModel))) return null;
  if (provider === "kimi" && /^kimi-k(?:2[.](?:5|6|7-code(?:-highspeed)?)|3(?:[.]1-pro(?:-highspeed)?)?)$/u.test(name)) return null;
  if (provider === "minimax" && /^minimax-m3(?:[.]1-flash)?$/u.test(name)) return null;
  if (provider === "byteplus" && /^(?:dola-)?seed-2-0-(?:pro-260328|lite-260228)$/u.test(name)) return null;
  if (provider === "qwen") {
    if (/^(?:minimax\/minimax-m3(?:[.]1-flash)?|xiaomi\/mimo-v2[.]6-pro-ultraspeed)$/u.test(name)) return null;
    const min = effort !== "none" && /^qwen3[.]8-(?:max|flash)(?:-|$)/u.test(name) ? 0.6 : 0;
    const max = /^(?:xiaomi\/)?mimo-v2[.]5-pro$/u.test(name) ? 1.5 : 2 - Number.EPSILON;
    return [min, max];
  }
  if (provider === "zhipu" || provider === "xai" || (provider === "tokenhub" && name.startsWith("glm-"))) return [0, 1];
  return [0, 2];
}

export function canDisableChatApiReasoning(provider = "", model = "") {
  return getChatApiReasoningEfforts(normalizeChatApiProviderSetting(provider), model).includes("none");
}

export function normalizeGlmModelEffort(model, effort) {
  const name = text(model).toLowerCase();
  const value = text(effort).toLowerCase();
  const strengths = getChatApiReasoningEfforts("zhipu", name);
  if (name === "glm-5.2") return ({ low: "high", medium: "high", minimal: "none", xhigh: "max" })[value] || value;
  if (strengths.includes("low") && ["none", "minimal"].includes(value)) return "low";
  return value;
}

function getProviderDraftStoredKeys(scope, provider, property) {
  if (scope === "CHAT_API" && ["key", "model", "baseUrl"].includes(property)) {
    return PROVIDER_FIELDS[provider]?.[property] || [];
  }
  const suffix = API_PROVIDER_DRAFT_FIELDS[property];
  if (!suffix) return [];
  const keys = [`${scope}_${provider.toUpperCase()}_${suffix}`];
  if (scope === "CHAT_API" && property === "reasoningEffort") {
    if (provider === "deepseek") keys.push("DEEPSEEK_REASONING_EFFORT");
    if (provider === "zhipu") keys.push("GLM_REASONING_EFFORT", "ZHIPU_REASONING_EFFORT");
  }
  return keys;
}

function createProviderDrafts(parsedEnv = {}, scope = "CHAT_API") {
  const source = parsedEnv && typeof parsedEnv === "object" ? parsedEnv : {};
  const activeProvider = normalizeChatApiProviderSetting(
    source[`${scope}_PROVIDER`] || (scope === "CHAT_API" ? source.CONVERSATION_API_PROVIDER : "")
  );
  const drafts = Object.fromEntries(
    Object.keys(PROVIDER_FIELDS).map((provider) => [provider, Object.fromEntries(
      Object.keys(API_PROVIDER_DRAFT_FIELDS)
        .map((property) => [property, firstValue(source, getProviderDraftStoredKeys(scope, provider, property))])
        .filter(([property, value]) => ["key", "model", "baseUrl"].includes(property) || value)
    )])
  );
  const activeDraft = drafts[activeProvider];
  for (const [property, suffix] of Object.entries(API_PROVIDER_DRAFT_FIELDS)) {
    const genericKeys = [`${scope}_${suffix}`];
    if (scope === "CHAT_API") {
      if (property === "key") genericKeys.push("CONVERSATION_API_KEY");
      if (property === "model") genericKeys.push("CONVERSATION_API_MODEL");
      if (property === "baseUrl") genericKeys.push("CONVERSATION_API_BASE_URL");
      if (property === "maxTokens") genericKeys.push("CONVERSATION_API_MAX_TOKENS", "DEEPSEEK_MAX_TOKENS");
      if (property === "maxTokensParam") genericKeys.push("CONVERSATION_API_MAX_TOKENS_PARAM");
      if (property === "temperature") genericKeys.push("CONVERSATION_API_TEMPERATURE");
    }
    const genericValue = firstValue(source, genericKeys);
    if (["temperature", "reasoningEffort"].includes(property) && Object.hasOwn(source, genericKeys[0])) {
      activeDraft[property] = genericValue;
      continue;
    }
    if (!activeDraft[property] && genericValue) activeDraft[property] = genericValue;
  }
  return { activeProvider, drafts };
}

function getProviderDraftEnvEntries(scope, drafts = {}) {
  return Object.keys(PROVIDER_FIELDS).flatMap((provider) => {
    const draft = drafts?.[provider] || {};
    return Object.keys(API_PROVIDER_DRAFT_FIELDS).map((property) => [
      getProviderDraftStoredKeys(scope, provider, property)[0],
      text(draft[property])
    ]);
  });
}

export function createChatApiProviderDrafts(parsedEnv = {}) {
  return createProviderDrafts(parsedEnv, "CHAT_API");
}

export function getChatApiProviderEnvEntries(drafts = {}) {
  return getProviderDraftEnvEntries("CHAT_API", drafts);
}

export function createSpecialistApiProviderDrafts(parsedEnv = {}, scope = "CHAT_MODEL_API") {
  const normalizedScope = API_PROVIDER_SCOPES.includes(scope) && scope !== "CHAT_API" ? scope : "CHAT_MODEL_API";
  return createProviderDrafts(parsedEnv, normalizedScope);
}

export function getSpecialistApiProviderEnvEntries(scope = "CHAT_MODEL_API", drafts = {}) {
  const normalizedScope = API_PROVIDER_SCOPES.includes(scope) && scope !== "CHAT_API" ? scope : "CHAT_MODEL_API";
  return getProviderDraftEnvEntries(normalizedScope, drafts);
}

export function resolveChatApiReasoningEffort(parsedEnv = {}, provider = "deepseek") {
  const source = parsedEnv && typeof parsedEnv === "object" ? parsedEnv : {};
  const unified = text(source.CHAT_API_REASONING_EFFORT);
  if (unified) {
    return unified;
  }
  const normalizedProvider = normalizeChatApiProviderSetting(provider);
  return normalizedProvider === "zhipu"
    ? firstValue(source, ["GLM_REASONING_EFFORT", "ZHIPU_REASONING_EFFORT"])
    : normalizedProvider === "deepseek" ? firstValue(source, ["DEEPSEEK_REASONING_EFFORT"]) : "";
}
