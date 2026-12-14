import { describe, expect, it } from "vitest";
import {
  applyDomainMerge,
  axisText,
  detectDomain,
  domainPromptBlock,
  emptyDomainProfile,
  findDomainProfile,
  lockSessionDomain,
  mergeTendencies,
  resolveDomainKey,
} from "@/lib/domains";
import { emptyProfile } from "@/lib/profile";

const T1 = "2026-11-01T00:00:00.000Z";
const T2 = "2026-11-10T00:00:00.000Z";
const T3 = "2026-11-20T00:00:00.000Z";

describe("领域倾向拟合", () => {
  it("识别个人发展和关系家庭", () => {
    expect(detectDomain("继续升学还是先工作？")).toBe("development");
    expect(detectDomain("元旦要不要回家")).toBe("relationship");
    expect(detectDomain("预算 5 万，买不买")).toBe("money");
    expect(detectDomain("完全不知道的问题")).toBe("other");
  });

  it("领域一旦落在固定类，就不会被第二次记忆改写", () => {
    const question =
      "12.31 放四天假，1.11 考 C 语言，1.15 考高数，元旦要不要回家？";
    expect(detectDomain(question)).toBe("relationship");
    expect(lockSessionDomain("relationship", "development", null)).toBe(
      "relationship",
    );
    expect(lockSessionDomain("other", "development", null)).toBe(
      "development",
    );
  });

  it("第一次是观察中，重复一致后形成倾向", () => {
    let domain = emptyDomainProfile("development");
    domain = mergeTendencies(
      domain,
      [
        {
          axis: "growth_stability",
          pole: "right",
          evidenceQuote: "我更想先工作两年再读研",
          confidence: 0.5,
        },
      ],
      { sessionId: "s1", question: "升学还是工作", at: T1 },
    );
    expect(domain.tendencies[0].status).toBe("observing");
    expect(domain.tendencies[0].score).toBeGreaterThan(0.8);

    domain = mergeTendencies(
      domain,
      [
        {
          axis: "growth_stability",
          pole: "right",
          evidenceQuote: "我还是想先去能成长的地方",
          confidence: 0.5,
        },
      ],
      { sessionId: "s2", question: "新机会要不要去", at: T2 },
    );
    expect(domain.tendencies[0].status).toBe("formed");
    expect(domain.tendencies[0].confidence).toBeGreaterThan(0.45);
  });

  it("最近出现反向证据会拉低分数并标记为在变化", () => {
    let domain = emptyDomainProfile("development");
    domain = mergeTendencies(
      domain,
      [
        {
          axis: "growth_stability",
          pole: "right",
          evidenceQuote: "我更想先去能成长的地方",
          confidence: 0.7,
        },
        {
          axis: "growth_stability",
          pole: "right",
          evidenceQuote: "我还是想赌成长",
          confidence: 0.7,
        },
      ],
      { sessionId: "s1", question: "升学还是工作", at: T1 },
    );
    const before = domain.tendencies[0].score;

    domain = mergeTendencies(
      domain,
      [
        {
          axis: "growth_stability",
          pole: "left",
          evidenceQuote: "现在更想要稳定，不想再折腾",
          confidence: 0.7,
        },
      ],
      { sessionId: "s2", question: "新机会要不要去", at: T2 },
    );
    const after = domain.tendencies[0];
    expect(after.score).toBeLessThan(before);
    expect(after.trend).toBe("falling");
    expect(after.status).toBe("shifting");
  });

  it("新增领域相似时折叠回固定五类，不相似才保留自定义", () => {
    expect(resolveDomainKey("custom:健康", "lifestyle")).toBe("lifestyle");
    expect(resolveDomainKey("custom:育儿", null)).toBe("custom:育儿");
    expect(resolveDomainKey("development", null)).toBe("development");
  });

  it("领域总结和提示块只包含已有倾向", () => {
    let profile = emptyProfile();
    let domain = emptyDomainProfile("development");
    domain = mergeTendencies(
      domain,
      [
        {
          axis: "long_short",
          pole: "right",
          evidenceQuote: "我更看重五年后的上限",
          confidence: 0.6,
        },
      ],
      { sessionId: "s1", question: "要不要接这个机会", at: T3 },
    );
    domain = { ...domain, summary: "他更看重长期上限，而不是眼前回报。" };
    profile = applyDomainMerge(profile, domain, "s1");
    expect(findDomainProfile(profile, "development").sampleCount).toBe(1);
    expect(domainPromptBlock(domain)).toContain("个人发展");
    expect(domainPromptBlock(domain)).toContain("长期");
  });

  it("方向文本会随分数变化", () => {
    expect(axisText("development", "growth_stability", 0.7, 0.8)).toContain(
      "成长",
    );
    expect(axisText("development", "growth_stability", -0.7, 0.8)).toContain(
      "稳定",
    );
    expect(axisText("development", "growth_stability", 0.05, 0.8)).toContain(
      "没有明显偏向",
    );
    expect(
      axisText("relationship", "closeness_boundary", 0.7, 0.8),
    ).toContain("陪伴");
    expect(
      axisText("relationship", "closeness_boundary", 0.7, 0.8),
    ).toContain("保持距离");
  });
});
