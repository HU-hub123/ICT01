import { describe, expect, it } from "vitest";
import {
  applyMemory,
  backgroundFromText,
  backgroundLines,
  emptyProfile,
  expireSituation,
  isDurableSituation,
  looksLikePatternEvidence,
  mergeBackgroundSlots,
  migrateBackground,
  sanitizeProfile,
  sanitizeSummary,
  sanitizeThinking,
} from "@/lib/profile";

const NOW = "2026-12-13T00:00:00.000Z";

describe("两层用户画像", () => {
  it("只接受用户明确表达选择/偏好的句子作为画像证据", () => {
    const result = applyMemory({
      profile: emptyProfile(),
      question: "元旦要不要回家？",
      userText:
        "我在绵阳上大学，家在简阳。我更想先保住考试，再考虑回家。",
      sessionId: "s1",
      situation: [
        {
          text: "家在简阳，在绵阳上大学",
          kind: "context",
          validUntil: null,
        },
        {
          text: "1月11日考C语言",
          kind: "event",
          validUntil: "2027-01-11",
        },
      ],
      thinking: [
        {
          text: "在时间冲突时倾向于先保住确定性任务",
          category: "tendency",
          evidenceQuote: "先保住考试",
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
    expect(result.profile.thinking[0].evidence[0].quote).toContain("考试");
    expect(
      result.profile.thinking.some((item) => item.text.includes("焦虑")),
    ).toBe(false);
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
      userText: "我还是先想最坏情况吧，最坏也就是再找一轮。",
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
    expect(second.profile.thinking[0].status).toBe("confirmed");
  });

  it("过期处境会被隐藏，具体日期/已完成决定不会进入处境", () => {
    const profile = {
      ...emptyProfile(),
      situation: [
        {
          id: "sit1",
          text: "在绵阳上大学",
          kind: "context" as const,
          validUntil: "2027-01-11",
          sourceSessionId: null,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
    };
    expect(expireSituation(profile, "2027-01-12").situation).toHaveLength(0);
    expect(expireSituation(profile, "2026-12-13").situation).toHaveLength(1);

    const candidateOnly = {
      ...emptyProfile(),
      summary: "他倾向于把决策焦点放在复习时间上。",
      thinking: [
        {
          id: "t1",
          text: "倾向于把决策焦点放在复习时间上",
          category: "tendency" as const,
          confidence: 0.4,
          evidence: [],
          status: "candidate" as const,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
    };
    expect(expireSituation(candidateOnly, "2026-12-13").summary).toBe("");

    const staleCandidate = {
      ...candidateOnly,
      thinking: [
        {
          ...candidateOnly.thinking[0],
          evidence: [
            { quote: "1.11考c语言", sessionId: "s1", at: NOW },
          ],
        },
      ],
    };
    const cleaned = expireSituation(staleCandidate, "2026-12-13");
    expect(cleaned.thinking).toHaveLength(0);
    expect(cleaned.summary).toBe("");

    expect(isDurableSituation("1月11日考C语言")).toBe(false);
    expect(isDurableSituation("已经回家")).toBe(false);
    expect(isDurableSituation("最后选了工作")).toBe(false);
    expect(isDurableSituation("在绵阳上大学，家在简阳")).toBe(true);
  });

  it("只有日程事实时不生成画像和总结", () => {
    const result = applyMemory({
      profile: emptyProfile(),
      question:
        "12.31 放四天假，1.11 考 C 语言，1.15 考高数，元旦要不要回家？",
      userText: "单程大概两个小时，来回四个小时。",
      sessionId: "s1",
      situation: [
        { text: "1月11日考C语言", kind: "event", validUntil: "2027-01-11" },
      ],
      thinking: [
        {
          text: "倾向于把决策焦点放在假期之后可用于复习的时间上",
          category: "tendency",
          evidenceQuote: "1.11考c语言",
          confidence: 0.8,
        },
      ],
      summary: "他倾向于把决策焦点放在假期之后可用于复习的时间上。",
    });

    expect(result.addedThinking).toBe(0);
    expect(result.profile.thinking).toHaveLength(0);
    expect(result.profile.summary).toBe("");
  });

  it("问句和事实句不算画像证据", () => {
    expect(looksLikePatternEvidence("元旦我是不是要回家？", "要不要回家")).toBe(
      false,
    );
    expect(looksLikePatternEvidence("1.11考c语言", "1.11考c语言")).toBe(false);
    expect(
      looksLikePatternEvidence(
        "助手：白天能不能静心学习？用户：我觉得可以",
        "我觉得可以",
      ),
    ).toBe(false);
    expect(
      looksLikePatternEvidence(
        "助手：白天能不能静心学习？用户：我觉得可以静心学习",
        "我觉得可以静心学习",
      ),
    ).toBe(false);
    expect(
      looksLikePatternEvidence(
        "我在绵阳上大学，元旦我从12.31放四天假，1.11考c语言，1.15考高数。1.15之后就可以回家了，我纠结元旦我是不是要回家",
        "1.11考c语言",
      ),
    ).toBe(false);
    expect(looksLikePatternEvidence("已经回家", "已经回家")).toBe(false);
    expect(
      looksLikePatternEvidence(
        "我每次都是先想最坏情况",
        "先想最坏情况",
      ),
    ).toBe(true);
    expect(
      looksLikePatternEvidence(
        "我更想先保住考试，再考虑回家",
        "先保住考试",
      ),
    ).toBe(true);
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

describe("结构化背景槽位", () => {
  it("专业和年级合并成一个教育槽，不重复", () => {
    let profile = emptyProfile();
    profile = mergeBackgroundSlots(
      profile,
      backgroundFromText("我是计算机科学专业大一学生"),
      { sessionId: "s1" },
    );
    profile = mergeBackgroundSlots(profile, backgroundFromText("目前是大一"), {
      sessionId: "s2",
    });
    const education = profile.background.filter(
      (slot) => slot.key === "education",
    );
    expect(education).toHaveLength(1);
    expect(
      education[0].fields.find((field) => field.key === "major")?.value,
    ).toContain("计算机");
    expect(
      education[0].fields.filter((field) => field.key === "year"),
    ).toHaveLength(1);
  });

  it("当前在考虑/纠结什么不进长期背景", () => {
    expect(backgroundFromText("考虑毕业后升学还是工作")).toHaveLength(0);
    expect(backgroundFromText("纠结要不要回家")).toHaveLength(0);
  });

  it("地点拆成家乡和学校所在地", () => {
    const slots = backgroundFromText("在绵阳上大学，家在简阳");
    const location = slots.find((slot) => slot.key === "location");
    expect(location?.fields.find((field) => field.key === "home")?.value).toContain(
      "简阳",
    );
    expect(
      location?.fields.find((field) => field.key === "schoolLocation")?.value,
    ).toContain("绵阳");
    expect(backgroundLines({ ...emptyProfile(), background: slots }).join("")).toContain(
      "简阳",
    );
  });

  it("旧 situation 会自动迁移并合并", () => {
    const profile = {
      ...emptyProfile(),
      situation: [
        {
          id: "sit1",
          text: "我是计算机科学专业大一学生",
          kind: "context" as const,
          validUntil: null,
          sourceSessionId: "s1",
          createdAt: NOW,
          updatedAt: NOW,
        },
        {
          id: "sit2",
          text: "在绵阳上大学，家在简阳",
          kind: "context" as const,
          validUntil: null,
          sourceSessionId: "s1",
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
    };
    const migrated = migrateBackground(profile);
    expect(migrated.background.length).toBeGreaterThanOrEqual(2);
    expect(migrated.situation).toHaveLength(0);
  });

  it("加载旧数据时会丢掉“我觉得可以”这种无效领域证据", () => {
    const sanitized = sanitizeProfile({
      domains: [
        {
          key: "relationship",
          label: "关系与家庭",
          tendencies: [
            {
              axis: "closeness_boundary",
              text: "更看重陪伴，而不是独立",
              score: 1,
              confidence: 0.3,
              mass: 0.5,
              status: "observing",
              trend: "stable",
              evidence: [
                {
                  quote: "我觉得可以",
                  sessionId: "s1",
                  question: "白天能不能静心学习",
                  at: NOW,
                  direction: 1,
                  strength: 0.5,
                },
              ],
            },
          ],
        },
      ],
    });
    expect(sanitized.domains[0].tendencies).toHaveLength(0);
    expect(sanitized.domains[0].summary).toBe("");
  });
});