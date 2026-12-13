import { deriveFacts } from "./facts";
import type {
  Fact,
  Profile,
  SituationItem,
  ThinkingCategory,
  ThinkingPattern,
} from "./types";
import {
  bigramSimilarity,
  clampNumber,
  clampText,
  normalizeKey,
  nowIso,
  uid,
} from "./utils";

export const THINKING_CATEGORY_LABELS: Record<ThinkingCategory, string> = {
  tendency: "决策倾向",
  value: "价值排序",
  bias: "常见偏差",
  avoidance: "回避方式",
  style: "决策风格",
};

export function emptyProfile(): Profile {
  return {
    situation: [],
    thinking: [],
    summary: "",
    updatedAt: null,
  };
}

export function todayIso(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function sanitizeSituation(value: unknown): SituationItem | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const text = clampText(row.text, 120);
  if (!text) return null;
  const kind = ["event", "constraint", "context"].includes(String(row.kind))
    ? (row.kind as SituationItem["kind"])
    : "context";
  const validUntil =
    typeof row.validUntil === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(row.validUntil)
      ? row.validUntil
      : null;
  return {
    id: clampText(row.id, 80) || uid("sit"),
    text,
    kind,
    validUntil,
    sourceSessionId:
      typeof row.sourceSessionId === "string" ? row.sourceSessionId : null,
    createdAt: clampText(row.createdAt, 40) || nowIso(),
    updatedAt: clampText(row.updatedAt, 40) || nowIso(),
  };
}

export function sanitizeThinking(value: unknown): ThinkingPattern | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const text = clampText(row.text, 120);
  if (!text) return null;
  const category = (
    ["tendency", "value", "bias", "avoidance", "style"] as const
  ).includes(row.category as ThinkingCategory)
    ? (row.category as ThinkingCategory)
    : "tendency";
  const evidence = Array.isArray(row.evidence)
    ? row.evidence.slice(0, 5).flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const ref = item as Record<string, unknown>;
        const quote = clampText(ref.quote, 120);
        if (!quote) return [];
        return [
          {
            quote,
            sessionId:
              typeof ref.sessionId === "string" ? ref.sessionId : null,
            at: clampText(ref.at, 40) || nowIso(),
          },
        ];
      })
    : [];
  return {
    id: clampText(row.id, 80) || uid("think"),
    text,
    category,
    confidence: clampNumber(row.confidence ?? 0.4, 0, 0.95),
    evidence,
    status:
      row.status === "confirmed" || row.status === "retired"
        ? row.status
        : "candidate",
    createdAt: clampText(row.createdAt, 40) || nowIso(),
    updatedAt: clampText(row.updatedAt, 40) || nowIso(),
    userEdited: row.userEdited === true,
  };
}

export function sanitizeProfile(value: unknown): Profile {
  if (!value || typeof value !== "object") return emptyProfile();
  const row = value as Record<string, unknown>;
  return {
    situation: Array.isArray(row.situation)
      ? row.situation
          .map(sanitizeSituation)
          .filter((item): item is SituationItem => Boolean(item))
          .slice(0, 20)
      : [],
    thinking: Array.isArray(row.thinking)
      ? row.thinking
          .map(sanitizeThinking)
          .filter((item): item is ThinkingPattern => Boolean(item))
          .slice(0, 30)
      : [],
    summary: clampText(row.summary, 400),
    updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : null,
  };
}

export function expireSituation(
  profile: Profile,
  today = todayIso(),
): Profile {
  const situation = profile.situation.filter(
    (item) => !item.validUntil || item.validUntil >= today,
  );
  if (situation.length === profile.situation.length) return profile;
  return { ...profile, situation };
}

export function situationLines(profile: Profile, max = 8): string[] {
  const today = todayIso();
  return profile.situation
    .filter((item) => !item.validUntil || item.validUntil >= today)
    .slice(0, max)
    .map((item) => item.text);
}

export function thinkingLines(profile: Profile, max = 8): string[] {
  return [...profile.thinking]
    .filter((item) => item.status !== "retired")
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, max)
    .map(
      (item) =>
        `${item.text}（${THINKING_CATEGORY_LABELS[item.category]}，置信度 ${Math.round(
          item.confidence * 100,
        )}%）`,
    );
}

function containsQuote(source: string, quote: string): boolean {
  const q = normalizeKey(quote);
  if (q.length < 4) return false;
  const s = normalizeKey(source);
  if (!s) return false;
  if (s.includes(q)) return true;
  if (q.length < 6) return false;
  // 允许模型截断/改写标点：任意 6 字片段命中即可。
  for (let i = 0; i + 6 <= q.length; i += 2) {
    if (s.includes(q.slice(i, i + 6))) return true;
  }
  return false;
}

function mergeSituation(
  profile: Profile,
  items: Array<{
    text: string;
    kind: SituationItem["kind"];
    validUntil: string | null;
  }>,
  sessionId: string | null,
  at: string,
): { profile: Profile; added: number } {
  const today = todayIso();
  const situation = profile.situation.map((item) => ({ ...item }));
  let added = 0;
  for (const item of items) {
    if (item.validUntil && item.validUntil < today) continue;
    const existing = situation.find(
      (row) => bigramSimilarity(row.text, item.text) >= 0.62,
    );
    if (existing) {
      existing.text = item.text.length > existing.text.length ? item.text : existing.text;
      existing.validUntil = item.validUntil || existing.validUntil;
      existing.updatedAt = at;
      continue;
    }
    situation.push({
      id: uid("sit"),
      text: item.text,
      kind: item.kind,
      validUntil: item.validUntil,
      sourceSessionId: sessionId,
      createdAt: at,
      updatedAt: at,
    });
    added++;
  }
  return {
    profile: {
      ...profile,
      situation: situation
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
        .slice(0, 20),
    },
    added,
  };
}

function mergeThinking(
  profile: Profile,
  items: Array<{
    text: string;
    category: ThinkingCategory;
    evidenceQuote: string;
    confidence: number;
  }>,
  context: { sessionId: string | null; sourceText: string; at: string },
): { profile: Profile; added: number; rejected: number } {
  const thinking = profile.thinking.map((item) => ({
    ...item,
    evidence: [...item.evidence],
  }));
  let added = 0;
  let rejected = 0;

  for (const item of items) {
    const quote = clampText(item.evidenceQuote, 100);
    if (!quote || !containsQuote(context.sourceText, quote)) {
      rejected++;
      continue;
    }

    const existing = thinking.find(
      (row) => bigramSimilarity(row.text, item.text) >= 0.62,
    );
    if (existing) {
      const duplicate = existing.evidence.some(
        (ref) =>
          ref.sessionId === context.sessionId &&
          normalizeKey(ref.quote) === normalizeKey(quote),
      );
      if (!duplicate) {
        existing.evidence = [
          ...existing.evidence,
          { quote, sessionId: context.sessionId, at: context.at },
        ].slice(-5);
        existing.confidence = Math.min(
          0.95,
          Math.max(existing.confidence, item.confidence) + 0.05,
        );
      }
      if (
        !existing.userEdited &&
        item.text.length > existing.text.length * 1.2 &&
        bigramSimilarity(existing.text, item.text) < 0.85
      ) {
        existing.text = item.text;
      }
      existing.status =
        existing.evidence.length >= 2 || existing.confidence >= 0.65
          ? "confirmed"
          : "candidate";
      existing.updatedAt = context.at;
      continue;
    }

    thinking.push({
      id: uid("think"),
      text: item.text,
      category: item.category,
      confidence: Math.min(0.5, Math.max(0.2, item.confidence)),
      evidence: [{ quote, sessionId: context.sessionId, at: context.at }],
      status: "candidate",
      createdAt: context.at,
      updatedAt: context.at,
    });
    added++;
  }

  const kept = thinking
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 30);

  return {
    profile: { ...profile, thinking: kept },
    added,
    rejected,
  };
}

const FACTUAL_SENTENCE =
  /(\d|考试|课程|课|大学|学校|公司|单位|地点|城市|月份|号|岁|元|万|公里|专业|年级|宿舍|老家|回家)/;

export function sanitizeSummary(summary: string): string {
  const sentences = String(summary || "")
    .split(/[。！？\n]/)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
    .filter((sentence) => !FACTUAL_SENTENCE.test(sentence));
  return sentences.join("。").slice(0, 300);
}

export function fallbackSummary(profile: Profile): string {
  const top = [...profile.thinking]
    .filter((item) => item.status !== "retired")
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 3);
  if (!top.length) return "";
  return top
    .map((item) => item.text.replace(/^在/, "在"))
    .join("；")
    .slice(0, 300);
}

export interface ApplyMemoryInput {
  profile: Profile;
  question: string;
  userText: string;
  sessionId: string | null;
  situation: Array<{
    text: string;
    kind: SituationItem["kind"];
    validUntil: string | null;
  }>;
  thinking: Array<{
    text: string;
    category: ThinkingCategory;
    evidenceQuote: string;
    confidence: number;
  }>;
  summary: string;
}

export function applyMemory(input: ApplyMemoryInput): {
  profile: Profile;
  addedSituation: number;
  addedThinking: number;
  rejected: number;
} {
  const at = nowIso();
  const withSituation = mergeSituation(
    input.profile,
    input.situation,
    input.sessionId,
    at,
  );
  const merged = mergeThinking(
    withSituation.profile,
    input.thinking,
    {
      sessionId: input.sessionId,
      sourceText: `${input.question}\n${input.userText}`,
      at,
    },
  );
  const cleanSummary = sanitizeSummary(input.summary);
  const summary =
    cleanSummary || fallbackSummary(merged.profile) || merged.profile.summary;
  return {
    profile: {
      ...merged.profile,
      summary,
      updatedAt: at,
    },
    addedSituation: withSituation.added,
    addedThinking: merged.added,
    rejected: merged.rejected,
  };
}

export function profileSummaryBlock(profile: Profile): string {
  const situation = situationLines(profile, 6);
  const thinking = thinkingLines(profile, 6);
  if (!situation.length && !thinking.length) return "（还没有记录）";
  return [
    situation.length ? `当前处境：${situation.join("；")}` : "",
    thinking.length ? `思维画像：${thinking.join("；")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function factsForProfile(facts: Fact[]): string[] {
  return facts.filter((fact) => !fact.computed).map((fact) => fact.text);
}

export { deriveFacts };
