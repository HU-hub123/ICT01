import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeBaseUrl } from "@/lib/server/llm";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("接口地址规范化与内网拦截", () => {
  it("自动补 /chat/completions", () => {
    expect(normalizeBaseUrl("https://api.deepseek.com")).toBe(
      "https://api.deepseek.com/chat/completions",
    );
    expect(normalizeBaseUrl("https://api.openai.com/v1")).toBe(
      "https://api.openai.com/v1/chat/completions",
    );
  });

  it("已经写全的地址不重复拼", () => {
    expect(
      normalizeBaseUrl("https://api.deepseek.com/v1/chat/completions"),
    ).toBe("https://api.deepseek.com/v1/chat/completions");
  });

  it("拒绝非 http(s) 地址", () => {
    expect(() => normalizeBaseUrl("file:///etc/passwd")).toThrow();
    expect(() => normalizeBaseUrl("ftp://example.com")).toThrow();
  });

  it("生产环境默认拒绝内网地址，显式打开后放行", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_PRIVATE_ENDPOINTS", "0");
    expect(() => normalizeBaseUrl("http://127.0.0.1:11434/v1")).toThrow(
      /内网/,
    );
    vi.stubEnv("ALLOW_PRIVATE_ENDPOINTS", "1");
    expect(normalizeBaseUrl("http://127.0.0.1:11434/v1")).toBe(
      "http://127.0.0.1:11434/v1/chat/completions",
    );
  });

  it("开发环境允许本地 Ollama", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ALLOW_PRIVATE_ENDPOINTS", "0");
    expect(normalizeBaseUrl("http://localhost:11434/v1")).toBe(
      "http://localhost:11434/v1/chat/completions",
    );
  });
});
