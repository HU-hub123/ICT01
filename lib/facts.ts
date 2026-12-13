import {
  conciseDerived,
  deriveDateFacts,
  formatDateDerivation,
  type DateDerivation,
} from "./date";
import type { Fact, FactKind } from "./types";
import { clampText, normalizeKey, nowIso, uid } from "./utils";

export const FACT_KINDS: FactKind[] = [
  "fact",
  "constraint",
  "number",
  "date",
  "correction",
  "preference",
];

export const FACT_KIND_LABELS: Record<FactKind, string> = {
  fact: "事实",
  constraint: "约束",
  number: "数字",
  date: "日期",
  correction: "更正",
  preference: "偏好",
};

export function sanitizeKind(value: unknown): FactKind {
  const text = String(value || "");
  return FACT_KINDS.includes(text as FactKind) ? (text as FactKind) : "fact";
}

export function makeFact(input: {
  text: unknown;
  kind?: unknown;
  source?: Fact["source"];
  messageId?: string | null;
  at?: string;
  computed?: boolean;
  expiresAt?: string | null;
}): Fact | null {
  const text = clampText(input.text, 300);
  if (!text) return null;
  return {
    id: uid("f"),
    text,
    kind: sanitizeKind(input.kind),
    source: input.source || "chat",
    messageId: input.messageId || null,
    at: input.at || nowIso(),
    computed: input.computed || false,
    expiresAt: input.expiresAt || null,
  };
}

export function sanitizeFact(value: unknown): Fact | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  return makeFact({
    text: record.text,
    kind: record.kind,
    source:
      record.source === "initial" ||
      record.source === "derived" ||
      record.source === "legacy"
        ? record.source
        : "chat",
    messageId: typeof record.messageId === "string" ? record.messageId : null,
    at: typeof record.at === "string" ? record.at : nowIso(),
    computed: record.computed === true,
    expiresAt: typeof record.expiresAt === "string" ? record.expiresAt : null,
  });
}

export function sanitizeFacts(value: unknown, limit = 40): Fact[] {
  if (!Array.isArray(value)) return [];
  const out: Fact[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const fact = sanitizeFact(item);
    if (!fact) continue;
    const key = normalizeKey(fact.text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(fact);
    if (out.length >= limit) break;
  }
  return out;
}

export function mergeFacts(
  base: Fact[],
  incoming: Fact[],
  limit = 40,
): Fact[] {
  const seen = new Set(base.map((fact) => normalizeKey(fact.text)));
  const merged = [...base];
  for (const fact of incoming) {
    const key = normalizeKey(fact.text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(fact);
  }
  return merged.slice(-limit);
}

export function factLines(facts: Fact[], limit = 20): string {
  return facts
    .filter((fact) => fact.text)
    .slice(-limit)
    .map((fact) => `- ${fact.computed ? "[系统计算] " : ""}${fact.text}`)
    .join("\n");
}

export interface DerivedFacts {
  derivation: DateDerivation | null;
  promptBlock: string;
  recap: string[];
  facts: Fact[];
}

/**
 * 在调用模型之前，把问题里能确定的日期先算死。
 * 模型拿到的是结论，不是原始数字，避免小模型在跨年/天数上翻车。
 */
export function deriveFacts(question: string, facts: Fact[] = []): DerivedFacts {
  const sourceFacts = facts.filter((fact) => !fact.computed);
  const text = [question, ...sourceFacts.map((fact) => fact.text)].join("\n");
  const derivation = deriveDateFacts(text);
  if (!derivation.entities.length) {
    return { derivation: null, promptBlock: "", recap: [], facts: [] };
  }
  const recap = conciseDerived(derivation);
  const computedFacts = derivation.entities.map((entity) =>
    makeFact({
      text: `${entity.label}（${entity.weekday}）`,
      kind: "date",
      source: "derived",
      computed: true,
    }),
  );
  for (const range of derivation.ranges) {
    computedFacts.push(
      makeFact({
        text: `${range.label}：${range.start} 至 ${range.lastOff}，共 ${range.days} 天；${range.returnDay} 返程/返岗`,
        kind: "date",
        source: "derived",
        computed: true,
      }),
    );
  }
  return {
    derivation,
    promptBlock: formatDateDerivation(derivation),
    recap,
    facts: computedFacts.filter((fact): fact is Fact => Boolean(fact)),
  };
}

export function derivedRecapLines(derivation: DateDerivation | null): string[] {
  if (!derivation) return [];
  return [...derivation.relations, ...derivation.notes].slice(0, 12);
}
