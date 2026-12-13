import { describe, expect, it } from "vitest";
import {
  addDays,
  daysBetween,
  deriveDateFacts,
  extractDateEntities,
  parseCnNumber,
  weekdayCn,
} from "@/lib/date";

const TODAY = "2026-12-13";

describe("中文日期推导", () => {
  it("把 12.31 放四天假、1.11 考试、1.15 考试排成正确的跨年时间线", () => {
    const d = deriveDateFacts(
      "我在绵阳上大学，家在简阳，元旦我从12.31放四天假，1.11考c语言，1.15考高数。1.15之后就可以放寒假回家了",
      TODAY,
    );
    const isos = d.entities.map((entity) => entity.iso);
    expect(isos).toContain("2026-12-31");
    expect(isos).toContain("2027-01-11");
    expect(isos).toContain("2027-01-15");

    const range = d.ranges[0];
    expect(range.start).toBe("2026-12-31");
    expect(range.lastOff).toBe("2027-01-03");
    expect(range.returnDay).toBe("2027-01-04");
    expect(range.days).toBe(4);

    expect(d.relations.join("\n")).toContain("1月4日");
    expect(d.relations.join("\n")).toContain("返程");
    expect(d.openFrom).toContain("2027-01-15");
  });

  it("11 月 12 号放 4 天假：最后一天 11/15，11/16 返程", () => {
    const d = deriveDateFacts("11月12号放4天假", "2026-10-01");
    const range = d.ranges[0];
    expect(range.start).toBe("2026-11-12");
    expect(range.lastOff).toBe("2026-11-15");
    expect(range.returnDay).toBe("2026-11-16");
    expect(d.relations.join("\n")).toContain("11月16日");
  });

  it("支持中文数字和『放假 N 天』", () => {
    expect(parseCnNumber("四")).toBe(4);
    expect(parseCnNumber("十五")).toBe(15);
    expect(parseCnNumber("二十四")).toBe(24);
    const d = deriveDateFacts("从3.1放假十天", "2026-02-01");
    expect(d.ranges[0].days).toBe(10);
    expect(d.ranges[0].lastOff).toBe("2026-03-10");
  });

  it("把已经过去的日期按最近的未来推算", () => {
    const d = deriveDateFacts("11月12号要交材料", TODAY);
    expect(d.entities[0].iso).toBe("2027-11-12");
  });

  it("显式年份优先", () => {
    const entities = extractDateEntities("2024年5月1日出发", TODAY);
    expect(entities[0].iso).toBe("2024-05-01");
    expect(entities[0].hasYear).toBe(true);
  });

  it("显式区间 12.31-1.3 也算出返程日", () => {
    const d = deriveDateFacts("12.31-1.3 放假", TODAY);
    expect(d.ranges[0].start).toBe("2026-12-31");
    expect(d.ranges[0].lastOff).toBe("2027-01-03");
    expect(d.ranges[0].returnDay).toBe("2027-01-04");
  });

  it("日期工具本身正确", () => {
    expect(addDays("2026-12-31", 4)).toBe("2027-01-04");
    expect(daysBetween("2026-12-31", "2027-01-11")).toBe(11);
    expect(weekdayCn("2026-12-31")).toBe("周四");
    expect(weekdayCn("2027-01-11")).toBe("周一");
  });

  it("不会把金额 3.5 万误认为日期", () => {
    const d = deriveDateFacts("预算 3.5 万，客单价 1.2 万", TODAY);
    expect(d.entities).toHaveLength(0);
  });
});
