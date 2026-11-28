export const ZHIPU_PRICING_URL = "https://docs.bigmodel.cn/cn/guide/start/pricing.md";
export const DEEPSEEK_PRICING_URL = "https://api-docs.deepseek.com/zh-cn/quick_start/pricing.md";

const fallbackModels = [
  "glm-5.3", "glm-5.3-flashx-legal", "glm-5.2", "glm-5.1", "glm-5-turbo", "glm-5", "glm-4.7",
  "glm-4.7-flash", "glm-4.7-flashx", "glm-4.6", "glm-4.5-air", "glm-4.5-airx",
  "glm-4.5-flash", "glm-4-flash-250414", "glm-4-flashx-250414"
];
const fallbackVision = [
  "glm-5.3-flash", "glm-5.3-flashx", "glm-5v-turbo", "glm-4.6v", "glm-4.6v-flash",
  "glm-4.6v-flashx", "glm-4.5v", "glm-4.1v-thinking-flash", "glm-4.1v-thinking-flashx"
];
const catalogs = new Map([["zhipu", {}], ["deepseek", {}]]);

function parseRate(value) {
  if (value === "免费") return 0;
  const rate = Number(value);
  return /^\d+(?:\.\d+)?$/u.test(value) && Number.isFinite(rate) ? rate : null;
}

const tokenCount = (value) => Math.round(Number(value) * 1000);

export function parseZhipuPricing(markdown) {
  let section = "";
  let readingRates = false;
  const models = new Map();
  for (const line of markdown.split("\n")) {
    const heading = line.match(/^#{2,4}\s+(.+?)\s*$/u);
    if (heading) {
      section = heading[1];
      readingRates = false;
      continue;
    }
    if (!["最新模型", "旗舰模型", "文本模型", "视觉理解"].includes(section)) continue;
    const row = line.replace(/^>\s*/u, "").trim();
    if (!row.startsWith("|") || !row.endsWith("|")) continue;
    const [name, range, input, output, , cached, modalities] = row.slice(1, -1)
      .split("|").map((cell) => cell.trim().replace(/\\([\[\]])/gu, "$1"));
    if (name === "模型名称") {
      readingRates = input === "输入单价（元/百万 Tokens）" && output === "输出单价（元/百万 Tokens）" &&
        cached === "缓存命中（元/百万 Tokens）";
      continue;
    }
    const id = name.toLowerCase();
    if (!readingRates || !/^glm-(?:[45][a-z0-9.-]*|z1-[a-z0-9.-]+)$/u.test(id) ||
        /^(?:glm-4-assistant|glm-4-voice)$/u.test(id)) continue;
    const vision = section === "视觉理解" || Boolean(modalities?.includes("图片"));
    const item = models.get(id) || { id, name, vision, rates: [] };
    models.set(id, item);
    const inputRate = parseRate(input);
    const outputRate = parseRate(output);
    const cacheRate = parseRate(cached);
    if (inputRate === null || outputRate === null || (cacheRate === null && cached !== "不支持")) continue;
    const tier = range.match(/^(?:输入(?:长度)?\s*)?(?:\[([\d.]+)K?,\s*([\d.]+)K\)|≥\s*([\d.]+)K)(?:，输出\s*(?:\[0,\s*([\d.]+)K\)|≥\s*([\d.]+)K))?$/u);
    if (!tier && !/^(?:\d+(?:\.\d+)?[KM]|—)$/u.test(range)) continue;
    item.rates.push({
      ...(tier?.[1] ? { minPromptTokens: tokenCount(tier[1]), maxPromptTokens: tokenCount(tier[2]) - 1 } : {}),
      ...(tier?.[3] ? { minPromptTokens: tokenCount(tier[3]) } : {}),
      ...(tier?.[4] ? { maxCompletionTokens: tokenCount(tier[4]) - 1 } : {}),
      ...(tier?.[5] ? { minCompletionTokens: tokenCount(tier[5]) } : {}),
      inputCacheMissPerMillion: inputRate, inputCacheHitPerMillion: cacheRate, outputPerMillion: outputRate
    });
  }
  return models;
}

export function parseDeepSeekPricing(markdown) {
  const models = new Map();
  const table = markdown.split(/^## 模型细节\s*$/mu)[1]?.split(/^## /mu)[0] || "";
  const rows = table.split("\n").filter((line) => line.startsWith("|") && line.endsWith("|"))
    .map((line) => line.slice(1, -1).split("|").map((cell) => cell.trim()));
  if (!rows[0] || rows[0].slice(0, 3).some((cell) => cell !== "模型")) return models;
  const units = ["百万tokens输入 / （缓存命中）", "百万tokens输入 / （缓存未命中）", "百万tokens输出"];
  const prices = units.map((unit) => rows.find((row) =>
    /^价格(?:\(\d+\))?$/u.test(row[0]) && row[1] === unit && row[2] === "高峰时段"));
  for (let index = 3; index < rows[0].length; index += 1) {
    const id = rows[0][index].replace(/\(\d+\)$/u, "");
    if (!/^deepseek-[a-z0-9.-]+$/u.test(id)) continue;
    const rates = prices.map((row) => row?.[index]?.endsWith("元") ? parseRate(row[index].slice(0, -1)) : null);
    if (rates.some((rate) => rate === null)) continue;
    const [inputCacheHitPerMillion, inputCacheMissPerMillion, outputPerMillion] = rates;
    models.set(id, { name: id, rates: [{ inputCacheHitPerMillion, inputCacheMissPerMillion, outputPerMillion }] });
  }
  if (/旧模型名[^\n]+`deepseek-v4-flash`[^\n]+`deepseek-v4-flash-vision-exp`[^\n]+按 Flash 价格计费/u.test(table) &&
      models.has("deepseek-flash")) {
    for (const alias of ["deepseek-v4-flash", "deepseek-v4-flash-vision-exp"]) models.set(alias, models.get("deepseek-flash"));
  }
  return models;
}

export function refreshOfficialApiPricing(provider, fetchImpl = fetch) {
  const catalog = catalogs.get(provider);
  if (!catalog) return Promise.resolve();
  if (catalog.pending) return catalog.pending;
  if (Date.now() < catalog.refreshAfter) return Promise.resolve();
  const zhipu = provider === "zhipu";
  catalog.pending = Promise.resolve().then(async () => {
    try {
      const response = await fetchImpl(zhipu ? ZHIPU_PRICING_URL : DEEPSEEK_PRICING_URL, {
        headers: { accept: "text/markdown" }, redirect: "error", signal: AbortSignal.timeout(5000)
      });
      if (!response.ok || !/^text\/(?:markdown|plain)\b/iu.test(response.headers.get("content-type") || "")) {
        await response.body?.cancel();
        return;
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let content = "";
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          content += decoder.decode(value, { stream: true });
          if (content.length > 256_000) return;
        }
        content += decoder.decode();
      } finally {
        await reader.cancel().catch(() => {});
      }
      const models = zhipu ? parseZhipuPricing(content) : parseDeepSeekPricing(content);
      if (!models.size || (zhipu && ![...models.values()].some((item) => item.vision && item.rates.length))) return;
      catalog.models = models;
      catalog.updatedAt = new Date().toISOString();
      catalog.refreshAfter = Date.now() + 86_400_000;
    } catch {
      // The bundled catalog or the last successful refresh stays available offline.
    } finally {
      if (!(catalog.refreshAfter > Date.now())) catalog.refreshAfter = Date.now() + 300_000;
      catalog.pending = null;
    }
  });
  return catalog.pending;
}

export async function listZhipuModels(imageOnly, fetchImpl) {
  await refreshOfficialApiPricing("zhipu", fetchImpl);
  const models = new Map([...fallbackModels, ...fallbackVision].map((id) => [
    id, { id, name: id.toUpperCase(), vision: fallbackVision.includes(id) }
  ]));
  for (const [id, item] of catalogs.get("zhipu").models ?? []) models.set(id, item);
  return [...models.values()].filter(({ vision }) => !imageOnly || vision)
    .map(({ id, name }) => ({ id, name })).sort((a, b) => a.id.localeCompare(b.id));
}

// undefined means no live row; null means the published tiers cannot price this usage.
export function getRefreshedApiPricing(provider, model, promptTokens, completionTokens) {
  const catalog = catalogs.get(provider);
  const item = catalog?.models?.get(model);
  if (!item) return undefined;
  const rate = item.rates.find((row) =>
    (row.minPromptTokens === undefined || (Number.isFinite(promptTokens) && promptTokens >= row.minPromptTokens)) &&
    (row.maxPromptTokens === undefined || (Number.isFinite(promptTokens) && promptTokens <= row.maxPromptTokens)) &&
    (row.minCompletionTokens === undefined || (Number.isFinite(completionTokens) && completionTokens >= row.minCompletionTokens)) &&
    (row.maxCompletionTokens === undefined || (Number.isFinite(completionTokens) && completionTokens <= row.maxCompletionTokens))
  );
  return rate ? { ...rate, label: item.name, provider, currency: "CNY", source: "official_pricing",
    sourceUrl: provider === "zhipu" ? ZHIPU_PRICING_URL : DEEPSEEK_PRICING_URL, updatedAt: catalog.updatedAt,
    note: provider === "zhipu" ? "按智譜公開 Token 牌價估算，折扣及快取儲存費以平台帳單為準。"
      : "按 DeepSeek 高峰牌價估算；空閒時段及中國法定假日實扣可能減半。" } : null;
}
