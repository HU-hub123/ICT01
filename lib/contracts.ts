import { z } from "zod";
import type { StageKey } from "./stages";

const loose = z.record(z.string(), z.unknown());

function hasAny(value: Record<string, unknown>, keys: string[]): boolean {
  return keys.some((key) => key in value);
}

export const factsSchema = loose.refine(
  (value) =>
    hasAny(value, [
      "confirmedFacts",
      "facts",
      "missingInfo",
      "coreJudgment",
    ]),
  { message: "缺少 confirmedFacts / missingInfo / coreJudgment" },
);

export const selectSchema = loose.refine(
  (value) => Array.isArray(value.selected) || Array.isArray(value.angles),
  { message: "缺少 selected 数组" },
);

export const argsSchema = loose.refine(
  (value) => Array.isArray(value.arguments) || Array.isArray(value.results),
  { message: "缺少 arguments 数组" },
);

export const planSchema = loose.refine(
  (value) =>
    (Array.isArray(value.selected) || Array.isArray(value.angles)) &&
    hasAny(value, ["confirmedFacts", "facts", "coreJudgment"]),
  { message: "plan 需要同时返回事实收口和角度选择" },
);

export const composeSchema = loose.refine(
  (value) =>
    hasAny(value, ["spine", "blocks", "judgment"]) &&
    (Array.isArray(value.blocks) || value.spine || value.judgment),
  { message: "缺少 spine / blocks" },
);

export const memorySchema = loose.refine(
  (value) =>
    hasAny(value, [
      "background",
      "situation",
      "thinking",
      "summary",
      "memories",
    ]),
  { message: "记忆结果里没有 background / summary" },
);

export const judgeSchema = loose.refine((value) => "verdict" in value, {
  message: "缺少 verdict",
});

export const pingSchema = loose;

const SCHEMAS: Partial<Record<StageKey, z.ZodTypeAny>> = {
  facts: factsSchema,
  select: selectSchema,
  args: argsSchema,
  compose: composeSchema,
  plan: planSchema,
  memory: memorySchema,
  judge: judgeSchema,
  ping: pingSchema,
};

export function shapeError(stage: StageKey, data: unknown): string | null {
  const schema = SCHEMAS[stage];
  if (!schema) return null;
  const result = schema.safeParse(data);
  if (result.success) return null;
  return result.error.issues.map((issue) => issue.message).join("；");
}

export function contractSummary(stage: StageKey): string {
  switch (stage) {
    case "facts":
      return '{"confirmedFacts":["…"],"missingInfo":["…"],"coreJudgment":"…"}';
    case "select":
      return '{"selected":[{"modelId":"…","selectionReason":"…"}]}';
    case "args":
      return '{"arguments":[{"modelId":"…","conclusion":[{"layer":"inference","text":"…"}],"appliesWhen":"…","failsWhen":"…"}]}';
    case "plan":
      return '{"confirmedFacts":["…"],"missingInfo":["…"],"coreJudgment":"…","selected":[{"modelId":"…","selectionReason":"…"}]}';
    case "compose":
      return '{"structure":"open","spine":{…},"branches":{…},"blocks":[…],"bias":[…]}';
    case "memory":
      return '{"domain":"…","background":[…],"tendencies":[…],"summary":"…"}';
    case "judge":
      return '{"verdict":"none|clarify|update_facts|challenge|manual","reason":"…","factDelta":[…]}';
    default:
      return "纯文本，不要 JSON";
  }
}
