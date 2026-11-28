const PROVIDER_KEY_ALIASES = {
  deepseek: ["DEEPSEEK_API_KEY"],
  openai: ["OPENAI_API_KEY"],
  gemini: ["GEMINI_API_KEY"],
  zhipu: ["ZHIPU_API_KEY", "BIGMODEL_API_KEY"],
  openrouter: ["OPENROUTER_API_KEY"],
  qwen: ["QWEN_API_KEY", "DASHSCOPE_API_KEY"],
  kimi: ["KIMI_API_KEY", "MOONSHOT_API_KEY"],
  xai: ["XAI_API_KEY", "GROK_API_KEY"],
  mistral: ["MISTRAL_API_KEY"],
  byteplus: ["BYTEPLUS_API_KEY", "MODELARK_API_KEY"],
  minimax: ["MINIMAX_API_KEY"],
  cohere: ["COHERE_API_KEY"],
  perplexity: ["PERPLEXITY_API_KEY"],
  meta: ["META_API_KEY", "META_MODEL_API_KEY"],
  hunyuan: ["HUNYUAN_API_KEY", "TENCENT_HUNYUAN_API_KEY"],
  tokenhub: ["TOKENHUB_API_KEY", "TENCENT_TOKENHUB_API_KEY"],
  custom: ["CUSTOM_API_KEY"]
};

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeProvider(value = "") {
  const provider = text(value).toLowerCase().replace(/[-\s]+/gu, "_");
  const aliases = {
    glm: "zhipu", bigmodel: "zhipu", alibaba: "qwen", dashscope: "qwen", model_studio: "qwen",
    moonshot: "kimi", grok: "xai", modelark: "byteplus", byte_plus: "byteplus",
    meta_ai: "meta", meta_model_api: "meta", tencent_hunyuan: "hunyuan",
    tencent_tokenhub: "tokenhub", token_hub: "tokenhub", tencent_maas: "tokenhub"
  };
  if (aliases[provider]) return aliases[provider];
  return Object.hasOwn(PROVIDER_KEY_ALIASES, provider) ? provider : "deepseek";
}

export function getChatApiProviderKeyAliases(provider = "deepseek") {
  return [...PROVIDER_KEY_ALIASES[normalizeProvider(provider)]];
}

export function resolveChatApiKey(envSource = {}, provider = "deepseek") {
  const source = envSource && typeof envSource === "object" ? envSource : {};
  const aliases = getChatApiProviderKeyAliases(provider);
  const activeProvider = text(source.CHAT_API_PROVIDER || source.CONVERSATION_API_PROVIDER);
  if (!activeProvider || normalizeProvider(activeProvider) === normalizeProvider(provider)) {
    aliases.push("CHAT_API_KEY", "CONVERSATION_API_KEY");
  }
  for (const key of aliases) {
    const value = text(source[key]);
    if (value) {
      return value;
    }
  }
  return "";
}
