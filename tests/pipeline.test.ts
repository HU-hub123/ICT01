import { afterEach, describe, expect, it, vi } from "vitest";
import { ANGLE_MAP } from "@/lib/angles";
import { runPipeline } from "@/lib/pipeline";
import { emptyProfile } from "@/lib/profile";
import type { ApiProfile, Angle } from "@/lib/types";

const biasAngle = Object.values(ANGLE_MAP).find(
  (angle) => angle.role === "check_bias",
) as Angle;
const otherAngle = Object.values(ANGLE_MAP).find(
  (angle) => angle.role !== "check_bias",
) as Angle;

function profile(tier: ApiProfile["tier"]): ApiProfile {
  return {
    id: "api_test",
    name: "测试接口",
    baseUrl: "https://example.com/v1",
    apiKey: "sk-test",
    model: tier === "lite" ? "glm-4-flash" : "deepseek-chat",
    tier,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify({ ok: true, data }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function mockFetch(calls: Array<Record<string, unknown>>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || "{}")) as Record<
        string,
        unknown
      >;
      calls.push(body);
      const stage = body.stage;
      const payload = (body.payload || {}) as Record<string, unknown>;
      const candidates = (payload.candidates || []) as Array<{
        id: string;
        roleLabel: string;
        name: string;
        plain: string;
      }>;
      const bias =
        candidates.find((item) => item.roleLabel === "偏差检查") ||
        candidates[0];
      const other =
        candidates.find((item) => item.id !== bias?.id) || candidates[1];
      const selections = [bias, other]
        .filter(Boolean)
        .map((item) => ({
          modelId: item!.id,
          reason: "负责看一段",
          source: "llm",
          modelSnapshot: {
            name: item!.name,
            plain: item!.plain,
          },
        }));

      if (stage === "facts") {
        expect(String(payload.derived || "")).toContain("1月4日");
        return jsonResponse({
          confirmedFacts: ["12.31 开始放四天假", "1.11 考 C 语言"],
          missingInfo: ["简阳到绵阳往返要多久"],
          coreJudgment: "元旦要不要回家",
        });
      }
      if (stage === "plan") {
        return jsonResponse({
          facts: {
            confirmedFacts: ["12.31 开始放四天假"],
            missingInfo: ["往返时间"],
            coreJudgment: "元旦要不要回家",
          },
          selections,
          invented: [],
        });
      }
      if (stage === "select") {
        return jsonResponse({ selections, invented: [] });
      }
      if (stage === "args") {
        const angles = (payload.angles || []) as Array<{
          id: string;
          name: string;
        }>;
        return jsonResponse({
          arguments: angles.map((angle) => ({
            modelId: angle.id,
            conclusion: [
              { layer: "inference", text: `${angle.name}：这次要算清时间线。` },
            ],
            appliesWhen: "时间冲突",
            failsWhen: "考试可以缓考",
          })),
        });
      }
      if (stage === "compose") {
        return jsonResponse({
          structure: "tradeoff",
          spine: {
            judgment: "先别回家，把两场考试排进时间线再决定。",
            assumptions: [
              { text: "考试不能缓考", test: "问教务" },
            ],
            checkpoints: [
              { hypothesis: "往返太赶", confirm: "路上超过一天", refute: "半天能到" },
            ],
            action: { do: "先查往返时间", stop: "", watch: "两天" },
          },
          blocks: [
            { type: "lead" },
            { type: "facts" },
            { type: "angles" },
            {
              type: "bias",
            },
            {
              type: "callout",
              tone: "risk",
              title: "如果判断错了",
              body: "忽略考试之间的复习时间。",
            },
            { type: "action" },
          ],
          branches: { open: false, leaning: "", why: "", options: [] },
          biasDiagnoses: [
            {
              angleId: biasAngle.id,
              name: biasAngle.name,
              plain: biasAngle.plain,
              evidence: "元旦要不要回家",
              manifestation: "把回家当成必须二选一",
              question: "如果只回两天，还会这么难选吗？",
              confidence: 0.6,
            },
          ],
        });
      }
      return jsonResponse({});
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("四阶段流水线", () => {
  it("完整模式：四步、日期注入、偏差诊断、可渲染块", async () => {
    const calls: Array<Record<string, unknown>> = [];
    mockFetch(calls);

    const version = await runPipeline(
      {
        question:
          "我在绵阳上大学，家在简阳，元旦我从12.31放四天假，1.11考c语言，1.15考高数。元旦要不要回家？",
        facts: [],
        sessionId: "s1",
        context: "后续补充：单程大概两个小时，来回四个小时。",
        parentVersionId: null,
        versionIndex: 1,
        trigger: { type: "initial", messageId: null, reason: "" },
        api: profile("standard"),
        profile: emptyProfile(),
        customAngles: [],
        scene: "life",
      },
      { signal: new AbortController().signal },
    );

    expect(calls.map((call) => call.stage)).toEqual([
      "facts",
      "select",
      "args",
      "compose",
    ]);
    expect(version.factsRecap.derived?.join("\n")).toContain("1月4日");
    expect(version.selections.length).toBeGreaterThanOrEqual(2);
    expect(version.biasDiagnoses).toHaveLength(1);
    expect(version.blocks.map((block) => block.type)).toContain("lead");
    expect(version.blocks.map((block) => block.type)).not.toContain("angles");
    expect(version.spine.judgment).toContain("时间线");
    expect(version.mode).toBe("full");
    expect(version.degraded).toBe(false);
    const factsCall = calls.find((call) => call.stage === "facts");
    expect(
      (factsCall?.payload as Record<string, unknown> | undefined)?.context,
    ).toContain("单程大概两个小时");
  });

  it("小模型走三步精简流程", async () => {
    const calls: Array<Record<string, unknown>> = [];
    mockFetch(calls);

    const version = await runPipeline(
      {
        question: "11月12号放4天假，要不要出去玩？",
        facts: [],
        sessionId: "s2",
        parentVersionId: null,
        versionIndex: 1,
        trigger: { type: "initial", messageId: null, reason: "" },
        api: profile("lite"),
        profile: emptyProfile(),
        customAngles: [],
        scene: "neutral",
      },
      { signal: new AbortController().signal },
    );

    expect(calls.map((call) => call.stage)).toEqual([
      "plan",
      "args",
      "compose",
    ]);
    expect(version.mode).toBe("lite");
    expect(version.factsRecap.derived?.join("\n")).toContain("11月16日");
  });
});
