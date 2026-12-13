import { describe, expect, it } from "vitest";
import {
  detectProvider,
  modelOptions,
  providerById,
  providerForBaseUrl,
} from "@/lib/providers";
import { modelsUrlFromChat } from "@/lib/server/llm";

describe("根据 Key 识别接口", () => {
  it("识别常见前缀", () => {
    expect(detectProvider("sk-or-v1-abcdefghijklmnop").id).toBe("openrouter");
    expect(detectProvider("gsk_abcdefghijklmnop").id).toBe("groq");
    expect(detectProvider("AIzaSyA1234567890abcdefghijklmnop").id).toBe(
      "gemini",
    );
    expect(
      detectProvider("0123456789abcdef0123456789abcdef.abcdefghijklmnop").id,
    ).toBe("zhipu");
    expect(detectProvider("sk-proj-abcdefghijklmnop").id).toBe("openai");
    expect(detectProvider("sk-svcacct-abcdefghijklmnop").id).toBe("openai");
  });

  it("sk- 通用 Key 默认按 DeepSeek 识别", () => {
    expect(detectProvider("sk-abcdefghijklmnopqrstuvwx").id).toBe("deepseek");
  });

  it("识别不出就落到自定义接口", () => {
    expect(detectProvider("").id).toBe("custom");
    expect(detectProvider("sk-ant-abcdefghijklmnop").id).toBe("custom");
    expect(detectProvider("some-unknown-key-123456").id).toBe("custom");
  });

  it("已有配置能按 Base URL 反查接口", () => {
    expect(providerForBaseUrl("https://api.deepseek.com").id).toBe("deepseek");
    expect(providerForBaseUrl("https://api.openai.com/v1").id).toBe("openai");
    expect(providerForBaseUrl("https://my-own-llm.example.com/v1").id).toBe(
      "custom",
    );
  });

  it("模型候选会合并默认清单和接口返回的清单", () => {
    const deepseek = providerById("deepseek");
    const options = modelOptions(deepseek, ["deepseek-chat", "deepseek-v4"]);
    expect(options).toContain("deepseek-reasoner");
    expect(options).toContain("deepseek-v4");
    expect(options.filter((item) => item === "deepseek-chat")).toHaveLength(1);
  });

  it("从 chat 地址推出 models 地址", () => {
    expect(
      modelsUrlFromChat("https://api.deepseek.com/chat/completions"),
    ).toBe("https://api.deepseek.com/models");
    expect(
      modelsUrlFromChat("https://api.openai.com/v1/chat/completions"),
    ).toBe("https://api.openai.com/v1/models");
  });
});
