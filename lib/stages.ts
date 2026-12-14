import type { ApiProfile, CapabilityTier } from "./types";

export type StageKey =
  | "facts"
  | "select"
  | "args"
  | "compose"
  | "plan"
  | "chat"
  | "judge"
  | "memory"
  | "persona"
  | "research"
  | "ping";

export interface StageDef {
  key: StageKey;
  title: string;
  maxTokens: number;
}

export const FULL_STAGES: StageDef[] = [
  { key: "facts", title: "分清已知和待补", maxTokens: 1200 },
  { key: "select", title: "挑几个角度", maxTokens: 900 },
  { key: "args", title: "逐个角度看一遍", maxTokens: 2400 },
  { key: "compose", title: "给出判断", maxTokens: 3600 },
];

export const LITE_STAGES: StageDef[] = [
  { key: "plan", title: "收口并挑角度", maxTokens: 1600 },
  { key: "args", title: "逐个角度看一遍", maxTokens: 1800 },
  { key: "compose", title: "给出判断", maxTokens: 2800 },
];

export function stagesFor(tier: "strong" | "standard" | "lite"): StageDef[] {
  return tier === "lite" ? LITE_STAGES : FULL_STAGES;
}

const STRONG_MODELS =
  /(gpt-5|gpt-4\.1|gpt-4o(?!-mini)|o3|o4|claude-(3\.7|4|opus|sonnet)|gemini-2\.5-pro|deepseek-reasoner|qwen-max|glm-4-plus|moonshot-v1-128k)/i;

const LITE_MODELS =
  /(flash|mini|lite|small|turbo|free|7b|8b|9b|1\.5b|3b|4b|haiku|air|spark)/i;

export function detectTier(model: string): "strong" | "standard" | "lite" {
  const name = String(model || "");
  if (LITE_MODELS.test(name)) return "lite";
  if (STRONG_MODELS.test(name)) return "strong";
  return "standard";
}

export function resolveTier(profile: ApiProfile): "strong" | "standard" | "lite" {
  if (profile.tier === "auto" || !profile.tier) return detectTier(profile.model);
  return profile.tier;
}

export function tierLabel(tier: CapabilityTier): string {
  const map: Record<CapabilityTier, string> = {
    auto: "自动判断",
    strong: "强模型",
    standard: "标准",
    lite: "小模型（精简流程）",
  };
  return map[tier] || "自动判断";
}
