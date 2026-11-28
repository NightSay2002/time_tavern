import {
  KNOWN_CHAT_API_PROVIDER_OPTIONS,
  normalizeChatApiProviderSetting
} from "./public/chat-api-provider-settings.js";

export const JAILBREAK_PROVIDER_OPTIONS = KNOWN_CHAT_API_PROVIDER_OPTIONS;

function normalizeProviderContent(value) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return {
    position: source.position === "tail" ? "tail" : "head",
    content: typeof source.content === "string" ? source.content.trim() : ""
  };
}

export function normalizeJailbreakContent(value) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const providerSource = source.providers && typeof source.providers === "object" && !Array.isArray(source.providers)
    ? source.providers
    : null;
  const legacy = normalizeProviderContent(source);
  return {
    providers: Object.fromEntries(JAILBREAK_PROVIDER_OPTIONS.map(([provider]) => [
      provider,
      normalizeProviderContent(providerSource && Object.hasOwn(providerSource, provider)
        ? providerSource[provider]
        : legacy)
    ]))
  };
}

export function resolveJailbreakContent(value, provider = "deepseek") {
  const normalized = normalizeJailbreakContent(value);
  return normalized.providers[normalizeChatApiProviderSetting(provider)] || normalized.providers.deepseek;
}

export function validateJailbreakContent(value) {
  const normalized = normalizeJailbreakContent(value);
  for (const [provider, content] of Object.entries(normalized.providers)) {
    if (content.content.length > 50000) {
      throw new Error(`${provider} 的破甲內容最多 50000 個字元。`);
    }
  }
  return normalized;
}

export function composeReasonerSystemPrompt(parts = [], value = {}, provider = "deepseek") {
  const content = (Array.isArray(parts) ? parts : [])
    .map((part) => typeof part === "string" ? part.trim() : "")
    .filter(Boolean);
  const jailbreak = resolveJailbreakContent(value, provider);
  if (!jailbreak.content) {
    return content.join("\n");
  }
  return jailbreak.position === "tail"
    ? [...content, jailbreak.content].join("\n")
    : [jailbreak.content, ...content].join("\n");
}
