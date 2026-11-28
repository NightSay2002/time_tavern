import assert from "node:assert/strict";
import test from "node:test";
import { listChatApiModels } from "../src/chat-api-endpoint.js";
import {
  DEEPSEEK_PRICING_URL, ZHIPU_PRICING_URL, getRefreshedApiPricing,
  parseDeepSeekPricing, parseZhipuPricing, refreshOfficialApiPricing
} from "../src/official-api-pricing.js";

const zhipuDoc = `## 最新模型
| 模型名称 | 上下文 | 输入单价（元/百万 Tokens） | 输出单价（元/百万 Tokens） | 缓存存储（元/百万 Tokens/小时） | 缓存命中（元/百万 Tokens） | 输入模态 |
| GLM-5.3 | 1M | 8 | 28 | 限时免费 | 2 | 文本 |
| GLM-5.3-Flash | 1M | 0.8 | 2.8 | 限时免费 | 0.23 | 图片、文本 |
### 文本模型
| 模型名称 | 上下文 | 输入单价（元/百万 Tokens） | 输出单价（元/百万 Tokens） | 缓存存储（元/百万 Tokens/小时） | 缓存命中（元/百万 Tokens） |
> | GLM-4.7 | 输入 \\[0, 32K)，输出 \\[0, 0.2K) | 2 | 8 | 限时免费 | 0.4 |
> | GLM-4.7 | 输入 \\[0, 32K)，输出 ≥0.2K | 3 | 14 | 限时免费 | 0.6 |
> | GLM-4.7 | 输入 \\[32K, 200K) | 4 | 16 | 限时免费 | 0.8 |
> | GLM-4.7-Flash | 200K | 免费 | 免费 | 限时免费 | 免费 |
### 视觉理解
| 模型名称 | 上下文 | 输入单价（元/百万 Tokens） | 输出单价（元/百万 Tokens） | 缓存存储（元/百万 Tokens/小时） | 缓存命中（元/百万 Tokens） |
| GLM-5V-Turbo | 输入长度 ≥32K | 7 | 26 | 限时免费 | 1.8 |
| GLM-OCR | 32K | 0.2 | 0.2 | 限时免费 | 不支持 |
### 多模态生成
| GLM-Image | 图像生成 | 多分辨率 | 0.1 元/次 | 不支持 |
`;

const deepSeekDoc = `## 模型细节
| 模型 | 模型 | 模型 | deepseek-flash(1) | deepseek-v4-pro |
| 价格(2) | 百万tokens输入 / （缓存命中） | 高峰时段 | 0.04元 | 0.30元 |
| 价格(2) | 百万tokens输入 / （缓存未命中） | 空闲时段 | 1元 | 4.5元 |
| 价格(2) | 百万tokens输入 / （缓存未命中） | 高峰时段 | 2元 | 9.0元 |
| 价格(2) | 百万tokens输出 | 高峰时段 | 8元 | 27.0元 |
`;

test("GLM catalog reads only supported pricing tables and distinguishes visual and text models", () => {
  const result = parseZhipuPricing(zhipuDoc);
  assert.equal(result.get("glm-5.3-flash").vision, true);
  assert.equal(result.get("glm-5.3").vision, false);
  assert.equal(result.get("glm-5v-turbo").vision, true);
  assert.equal(result.has("glm-ocr"), false);
  assert.equal(result.has("glm-image"), false);
  assert.equal(result.get("glm-4.7-flash").rates[0].outputPerMillion, 0);
  assert.equal(parseZhipuPricing(zhipuDoc.replaceAll("输出单价（元/百万 Tokens）", "其他单位")).size, 0);
});

test("DeepSeek accepts peak CNY rates only and rejects incomplete model columns", () => {
  const models = parseDeepSeekPricing(deepSeekDoc);
  assert.equal(models.get("deepseek-v4-pro").rates[0].inputCacheMissPerMillion, 9);
  assert.equal(models.get("deepseek-flash").rates[0].inputCacheHitPerMillion, 0.04);
  assert.equal(parseDeepSeekPricing(deepSeekDoc.replace("27.0元", "$3.96")).has("deepseek-v4-pro"), false);
});

test("a failed public refresh falls back, then coalesces and caches official requests without keys", async () => {
  const realNow = Date.now;
  let clock = realNow();
  Date.now = () => clock;
  try {
    const config = { provider: "zhipu", apiKey: "must-not-send" };
    const calls = [];
    const fetchImpl = async (url, options) => {
      calls.push({ url, options });
      if (calls.length === 1) throw new Error("offline");
      return new Response(url === ZHIPU_PRICING_URL ? zhipuDoc : deepSeekDoc, {
        headers: { "content-type": "text/markdown" }
      });
    };
    const offline = await listChatApiModels(config, fetchImpl);
    assert.ok(offline.some(({ id }) => id === "glm-5.3-flash"));
    assert.equal(getRefreshedApiPricing("zhipu", "glm-4.7", 1000, 199), undefined);
    clock += 300_001;
    const [chat, image] = await Promise.all([
      listChatApiModels(config, fetchImpl),
      listChatApiModels({ provider: "zhipu", imageOnly: true }, fetchImpl)
    ]);
    assert.ok(chat.some(({ id }) => id === "glm-5.3"));
    assert.ok(image.some(({ id }) => id === "glm-5v-turbo"));
    assert.ok(!image.some(({ id }) => id === "glm-5.3"));
    const rate = (input, output) => getRefreshedApiPricing("zhipu", "glm-4.7", input, output)?.outputPerMillion;
    assert.deepEqual([rate(31999, 199), rate(31999, 200), rate(32000, 199), rate(200000, 199)], [8, 14, 16, undefined]);
    assert.equal(getRefreshedApiPricing("zhipu", "glm-4.7", 1, null), null);
    await listChatApiModels(config, fetchImpl);
    await refreshOfficialApiPricing("deepseek", fetchImpl);
    assert.equal(getRefreshedApiPricing("deepseek", "deepseek-v4-pro", 50, 100).outputPerMillion, 27);
    assert.deepEqual(calls.map(({ url }) => url), [ZHIPU_PRICING_URL, ZHIPU_PRICING_URL, DEEPSEEK_PRICING_URL]);
    for (const { options } of calls) {
      assert.deepEqual(options.headers, { accept: "text/markdown" });
      assert.equal(options.redirect, "error");
      assert.equal(options.body, undefined);
    }
    clock += 86_400_001;
    await refreshOfficialApiPricing("zhipu", async () => new Response("bad format"));
    assert.equal(rate(31999, 199), 8);
  } finally {
    Date.now = realNow;
  }
});
