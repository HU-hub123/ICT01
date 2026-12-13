import { afterEach, describe, expect, it, vi } from "vitest";
import { migrateLegacy } from "@/lib/migration";
import { sanitizeSession } from "@/lib/session";

function fakeStorage(initial: Record<string, unknown> = {}): Storage {
  const map = new Map<string, string>();
  for (const [key, value] of Object.entries(initial)) {
    map.set(key, JSON.stringify(value));
  }
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => void map.delete(key),
    setItem: (key: string, value: string) => void map.set(key, value),
  } as Storage;
}

const AT = "2026-12-13T00:00:00.000Z";

const legacySession = {
  id: "s_legacy",
  question: "12.31 放四天假，1.11 考 C 语言，元旦要不要回家？",
  title: "元旦要不要回家",
  createdAt: AT,
  updatedAt: AT,
  facts: [
    {
      id: "f1",
      text: "12.31 开始放四天假",
      kind: "fact",
      source: "initial",
      messageId: null,
      at: AT,
    },
  ],
  chat: [{ id: "m1", type: "user", at: AT, text: "元旦要不要回家？" }],
  versions: [
    {
      id: "v1",
      index: 1,
      parentVersionId: null,
      createdAt: AT,
      trigger: { type: "initial", messageId: null, reason: "" },
      factsSnapshot: { entries: [], text: "" },
      factsRecap: {
        confirmedFacts: ["12.31 开始放四天假"],
        missingInfo: ["往返时间"],
        coreJudgment: "元旦要不要回家",
      },
      selections: [],
      arguments: [],
      structure: "open",
      spine: {
        judgment: "先排时间线。",
        assumptions: [{ text: "考试不能缓考", test: "问教务" }],
        checkpoints: [],
        action: { do: "查车次", stop: "", watch: "两天" },
      },
      blocks: [{ type: "lead" }],
      branches: { open: false, options: [] },
      memoriesUsed: [],
      steps: [],
      modelMeta: { model: "deepseek-chat", host: "api.deepseek.com" },
    },
  ],
  currentVersionId: "v1",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("V5 旧数据迁移", () => {
  it("把旧设置、判断、记忆、画像迁移到新结构", () => {
    vi.stubGlobal(
      "localStorage",
      fakeStorage({
        "cs.settings.v1": {
          baseUrl: "https://api.deepseek.com",
          apiKey: "sk-old",
          model: "deepseek-chat",
        },
        "cs.sessions.v3": [legacySession],
        "cs.memories.v1": [
          { id: "m1", kind: "background", text: "在绵阳上大学", createdAt: AT },
          {
            id: "m2",
            kind: "preference",
            text: "做决定前会先想最坏情况",
            createdAt: AT,
          },
        ],
        "cs.persona.v1": {
          text: "他在做决定前会先想最坏情况。1月11日要考C语言。",
          updatedAt: AT,
        },
      }),
    );

    const result = migrateLegacy();
    expect(result.migrated).toBe(true);
    expect(result.stats.sessions).toBe(1);
    expect(result.stats.versions).toBe(1);
    expect(result.apiProfiles[0].apiKey).toBe("sk-old");
    expect(result.sessions[0].versions[0].index).toBe(1);
    expect(result.sessions[0].versions[0].blocks.length).toBeGreaterThan(0);
    expect(result.profile.situation.map((item) => item.text)).toContain(
      "在绵阳上大学",
    );
    expect(result.profile.thinking[0].text).toContain("最坏情况");
    expect(result.profile.summary).toContain("最坏情况");
    expect(result.profile.summary).not.toContain("1月11日");
  });

  it("旧版复盘的两个数组会转成假设点选", () => {
    const session = sanitizeSession({
      ...legacySession,
      review: {
        actualOutcome: "最後沒回家",
        overturnedAssumptions: ["回家不会影响复习"],
        confirmedAssumptions: ["考试不能缓考"],
        lesson: "先把时间线写出来",
        reviewedAt: AT,
        reviewedVersionId: "v1",
      },
    });
    expect(session?.review?.assumptions).toEqual([
      { text: "回家不会影响复习", verdict: "overturned" },
      { text: "考试不能缓考", verdict: "confirmed" },
    ]);
  });
});
