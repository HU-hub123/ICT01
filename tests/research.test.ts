import { afterEach, describe, expect, it, vi } from "vitest";
import { needsResearch, researchWeb } from "@/lib/server/research";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("原生搜索", () => {
  it("只在需要现实信息时触发", () => {
    expect(needsResearch("简阳中学和阳安中学哪个更适合我")).toBe(true);
    expect(needsResearch("从简阳到绵阳有哪些交通工具")).toBe(true);
    expect(needsResearch("我该不该辞职")).toBe(false);
    expect(needsResearch("我更想先升学")).toBe(false);
  });

  it("DeepSeek 走 Messages + deepseek_web_search，并解析来源", async () => {
    const calls: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        calls.push(JSON.parse(String(init?.body || "{}")));
        return new Response(
          JSON.stringify({
            content: [
              {
                type: "web_search_tool_result",
                content: [
                  {
                    title: "简阳中学官网",
                    url: "https://example.com/jianyang",
                    snippet: "学校简介",
                  },
                ],
              },
              {
                type: "text",
                text: JSON.stringify({
                  summary: "简阳中学是一所公办中学。",
                  sources: [
                    {
                      title: "简阳中学官网",
                      url: "https://example.com/jianyang",
                      snippet: "学校简介",
                    },
                  ],
                }),
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );
    const result = await researchWeb(
      {
        baseUrl: "https://api.deepseek.com",
        apiKey: "sk-test",
        model: "deepseek-flash",
      },
      "简阳中学怎么样",
    );
    expect(calls[0].tools).toEqual([
      { type: "deepseek_web_search", name: "deepseek_web_search" },
    ]);
    expect(result?.provider).toBe("deepseek");
    expect(result?.summary).toContain("简阳中学");
    expect(result?.sources[0].url).toBe("https://example.com/jianyang");
  });
});
