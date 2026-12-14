import { describe, expect, it } from "vitest";
import { ANGLE_MAP } from "@/lib/angles";
import {
  parseBiasDiagnoses,
  parseCompose,
  parseFactsRecap,
  parseJudge,
  parseSelections,
} from "@/lib/parse";
import type { Angle } from "@/lib/types";

const biasAngle = Object.values(ANGLE_MAP).find(
  (angle) => angle.role === "check_bias",
) as Angle;
const otherAngle = Object.values(ANGLE_MAP).find(
  (angle) => angle.role !== "check_bias",
) as Angle;

describe("契约解析与兜底", () => {
  it("接受 facts 别名并清理长度", () => {
    const recap = parseFactsRecap({
      facts: ["事实一", "事实一", "事实二"],
      missingInfo: ["缺一个信息"],
      coreJudgment: "到底要不要回家",
    });
    expect(recap.confirmedFacts).toEqual(["事实一", "事实二"]);
    expect(recap.coreJudgment).toContain("回家");
  });

  it("能解析自造角度", () => {
    const map: Record<string, Angle> = { [biasAngle.id]: biasAngle };
    const result = parseSelections(
      {
        selected: [
          {
            modelId: "new:机会窗口",
            selectionReason: "看时机",
            invented: {
              plain: "窗口关了就不要追",
              appliesWhen: "机会有时限",
              failsWhen: "窗口是自己造的",
            },
          },
        ],
      },
      map,
    );
    expect(result.selections[0].source).toBe("invented");
    expect(result.invented[0].name).toBe("机会窗口");
    expect(map["new:机会窗口"]).toBeTruthy();
  });

  it("compose 缺字段时仍然给出可渲染的兜底块", () => {
    const composed = parseCompose(
      {
        spine: { judgment: "先别回家，把两场考试排进时间线。" },
        blocks: [{ type: "text", body: "一句论述" }],
      },
      {
        map: { [biasAngle.id]: biasAngle, [otherAngle.id]: otherAngle },
        factsRecap: {
          confirmedFacts: [],
          missingInfo: [],
          coreJudgment: "要不要回家",
        },
        selections: [
          {
            modelId: biasAngle.id,
            reason: "查偏差",
            source: "llm",
          },
        ],
        question: "元旦要不要回家？",
      },
    );
    const types = composed.blocks.map((block) => block.type);
    expect(types).toContain("lead");
    expect(types).toContain("facts");
    expect(types).not.toContain("angles");
    expect(types).toContain("callout");
    expect(composed.biasDiagnoses).toHaveLength(0);
  });

  it("bias 不再强制从角度库选，可以用公认效应名", () => {
    const list = parseBiasDiagnoses(
      [
        {
          name: "沉没成本",
          plain: "已经投入的 18 个月，会让你继续投。",
          evidence: "已经投了 18 个月",
          manifestation: "把过去的投入当成继续的理由",
          question: "如果今天是第一次决定，你还会投吗？",
          confidence: 0.6,
        },
      ],
      {
        map: {},
        selections: [],
        question: "已经投了 18 个月，还要不要继续？",
      },
    );
    expect(list).toHaveLength(1);
    expect(list[0].name).toBe("沉没成本");
    expect(list[0].angleId).toContain("free:");
    expect(list[0].evidence).toContain("18 个月");
  });

  it("bias 只接受偏差检查类角度", () => {
    const list = parseBiasDiagnoses(
      [
        { angleId: otherAngle.id, evidence: "原话" },
        { angleId: biasAngle.id, evidence: "原话", manifestation: "表现" },
      ],
      {
        map: { [biasAngle.id]: biasAngle, [otherAngle.id]: otherAngle },
        selections: [],
        question: "原话",
      },
    );
    expect(list).toHaveLength(1);
    expect(list[0].angleId).toBe(biasAngle.id);
  });

  it("bias 带自由名字时不受角度库 role 限制", () => {
    const list = parseBiasDiagnoses(
      [
        {
          angleId: otherAngle.id,
          name: "锚定效应",
          plain: "第一个数字拽走了判断。",
          evidence: "原话",
        },
      ],
      {
        map: { [otherAngle.id]: otherAngle },
        selections: [],
        question: "原话",
      },
    );
    expect(list).toHaveLength(1);
    expect(list[0].name).toBe("锚定效应");
    expect(list[0].angleId).toContain("free:");
  });

  it("judge 结果会把未知 verdict 收成 none", () => {
    const judge = parseJudge({
      verdict: "重算",
      factDelta: [{ text: "客单价改成 5 万", kind: "number", material: true }],
      confidence: 1.7,
    });
    expect(judge.verdict).toBe("none");
    expect(judge.confidence).toBe(1);
    expect(judge.factDelta[0].text).toContain("5 万");
  });
});
