import { describe, expect, it } from "vitest";
import {
  applyMemory,
  emptyProfile,
  expireSituation,
  sanitizeSummary,
  sanitizeThinking,
} from "@/lib/profile";

const NOW = "2026-12-13T00:00:00.000Z";

describe("两层用户画像", () => {
  it("只接受能在原话里找到证据的思维画像", () => {
    const result = applyMemory({
      profile: emptyProfile(),
      question: "元旦要不要回家？",
      userText: "我在绵阳上大学，家在简阳，12.31 放四天假，1.11 考 C 语言。",
      sessionId: "s1",
      situation: [
        { text: "1月11日考C语言", kind: "event", validUntil: "2027-01-11" },
      ],
      thinking: [
        {
          text: "在时间冲突时倾向于先保住确定性任务",
          category: "tendency",
          evidenceQuote: "1.11考c语言",
          confidence: 0.4,
        },
        {
          text: "他可能有点焦虑",
          category: "tendency",
          evidenceQuote: "他可能有点焦虑",
          confidence: 0.4,
        },
      ],
      summary: "他在时间冲突时倾向于先保住确定性任务。",
    });

    expect(result.addedSituation).toBe(1);
    expect(result.addedThinking).toBe(1);
    expect(result.rejected).toBe(1);
    expect(result.profile.thinking[0].evidence[0].quote).toContain("1.11");
    expect(result.profile.thinking.some((item) => item.text.includes("焦虑"))).toBe(
      false,
    );
  });

  it("重复出现的模式会累积证据并提高置信度", () => {
    const first = applyMemory({
      profile: emptyProfile(),
      question: "要不要接这个 offer？",
      userText: "我每次都是先想最坏情况，再决定要不要试。",
      sessionId: "s1",
      situation: [],
      thinking: [
        {
          text: "做决定前倾向于先想最坏情况",
          category: "style",
          evidenceQuote: "先想最坏情况",
          confidence: 0.4,
        },
      ],
      summary: "",
    });

    const second = applyMemory({
      profile: first.profile,
      question: "要不要换工作？",
      userText: "还是先想最坏情况吧，最坏也就是再找一轮。",
      sessionId: "s2",
      situation: [],
      thinking: [
        {
          text: "做决定前倾向于先想最坏情况",
          category: "style",
          evidenceQuote: "先想最坏情况",
          confidence: 0.5,
        },
      ],
      summary: "",
    });

    expect(second.profile.thinking).toHaveLength(1);
    expect(second.profile.thinking[0].evidence.length).toBe(2);
    expect(second.profile.thinking[0].confidence).toBeGreaterThan(
      first.profile.thinking[0].confidence,
    );
  });

  it("过期处境会被隐藏，不进入画像", () => {
    const profile = {
      ...emptyProfile(),
      situation: [
        {
          id: "sit1",
          text: "1月11日考C语言",
          kind: "event" as const,
          validUntil: "2027-01-11",
          sourceSessionId: null,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
    };
    expect(expireSituation(profile, "2027-01-12").situation).toHaveLength(0);
    expect(expireSituation(profile, "2026-12-13").situation).toHaveLength(1);
  });

  it("画像总结会去掉日期、考试、地点这类事实句", () => {
    const summary = sanitizeSummary(
      "他在时间冲突时会先保住确定性任务。1月11日要考C语言。他在绵阳上大学。做选择时习惯先想最坏情况。",
    );
    expect(summary).toContain("时间冲突");
    expect(summary).toContain("最坏情况");
    expect(summary).not.toContain("1月11日");
    expect(summary).not.toContain("绵阳");
  });

  it("旧版没有证据的记忆可以保留，但标记为待验证", () => {
    const pattern = sanitizeThinking({
      text: "做决定前习惯先问最坏情况",
      category: "style",
      confidence: 0.4,
      evidence: [],
      status: "candidate",
    });
    expect(pattern?.text).toContain("最坏情况");
    expect(pattern?.status).toBe("candidate");
  });
});
