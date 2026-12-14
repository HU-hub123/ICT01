import { afterEach, describe, expect, it, vi } from "vitest";
import { completeJson } from "@/lib/server/llm";

function mockFetch(data: unknown, calls: Array<{ url: string; body: Record<string, unknown>; headers: Record<string, string> }>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL, init?: RequestInit) => {
      calls.push({
        url: String(url),
        body: JSON.parse(String(init?.body || "{}")) as Record<string, unknown>,
        headers: Object.fromEntries(
          Object.entries((init?.headers || {}) as Record<string, string>),
        ),
      });
      return new Response(JSON.stringify(data), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("原生协议适配", () => {
  it("Anthropic 使用 /v1/messages、x-api-key 和 system 字段", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown>; headers: Record<string, string> }> = [];
    mockFetch({ content: [{ type: "text", text: "anthropic ok" }] }, calls);
    const result = await completeJson({
      profile: {
        baseUrl: "https://api.anthropic.com/v1",
        apiKey: "sk-ant",
        model: "claude-sonnet-4-5",
      },
      messages: [
        { role: "system", content: "系统提示" },
        { role: "user", content: "问题" },
      ],
      maxTokens: 100,
      retries: 0,
    });
    expect(result.text).toBe("anthropic ok");
    expect(calls[0].url).toBe("https://api.anthropic.com/v1/messages");
    expect(calls[0].headers["x-api-key"]).toBe("sk-ant");
    expect(calls[0].body.system).toBe("系统提示");
    expect(calls[0].body.messages).toEqual([{ role: "user", content: "问题" }]);
  });

  it("Gemini 使用 generateContent、x-goog-api-key 和 contents", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown>; headers: Record<string, string> }> = [];
    mockFetch(
      { candidates: [{ content: { parts: [{ text: "gemini ok" }] } }] },
      calls,
    );
    const result = await completeJson({
      profile: {
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        apiKey: "sk-gemini",
        model: "gemini-2.5-pro",
      },
      messages: [
        { role: "system", content: "系统提示" },
        { role: "user", content: "问题" },
      ],
      maxTokens: 100,
      retries: 0,
    });
    expect(result.text).toBe("gemini ok");
    expect(calls[0].url).toContain(
      "/v1beta/models/gemini-2.5-pro:generateContent",
    );
    expect(calls[0].headers["x-goog-api-key"]).toBe("sk-gemini");
    expect(calls[0].body.system_instruction).toBeTruthy();
    expect(calls[0].body.contents).toEqual([
      { role: "user", parts: [{ text: "问题" }] },
    ]);
  });
});
