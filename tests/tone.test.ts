import { describe, expect, it } from "vitest";
import { detectDecisionMade, detectScene } from "@/lib/tone";

describe("场景与收尾模式", () => {
  it("能分出生活、学业、职业", () => {
    expect(detectScene("元旦要不要回家")).toBe("life");
    expect(detectScene("1.11 考 C 语言，1.15 考高数")).toBe("study");
    expect(detectScene("要不要辞职去创业")).toBe("career");
  });

  it("识别已经做出的最终决定", () => {
    expect(detectDecisionMade("我想了很久，最后选了工作。").made).toBe(true);
    expect(detectDecisionMade("我决定接这个 offer 了").made).toBe(true);
    expect(detectDecisionMade("我已经辞职了").made).toBe(true);
    expect(detectDecisionMade("我定了，就选 B").made).toBe(true);
    expect(detectDecisionMade("我选了工作").made).toBe(true);
    expect(detectDecisionMade("我想清楚了，选 B").made).toBe(true);
  });

  it("一次倾向/偏向不算最终决定", () => {
    expect(detectDecisionMade("我更想先留在学校复习").made).toBe(false);
    expect(detectDecisionMade("我倾向于先升学").made).toBe(false);
    expect(detectDecisionMade("我可能会选工作").made).toBe(false);
    expect(detectDecisionMade("我还在纠结要不要选工作").made).toBe(false);
    expect(detectDecisionMade("我决定再想想").made).toBe(false);
    expect(detectDecisionMade("我选择困难").made).toBe(false);
  });

  it("问句和假设句不算决定", () => {
    expect(detectDecisionMade("我该不该选工作？").made).toBe(false);
    expect(detectDecisionMade("如果我选了工作，会怎么样").made).toBe(false);
    expect(detectDecisionMade("要不要选工作").made).toBe(false);
  });
});
