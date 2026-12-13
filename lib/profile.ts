import { deriveFacts } from "./facts";
import type {
  DomainEvidence,
  DomainProfile,
  DomainTendency,
  Fact,
  Profile,
  SituationItem,
  ThinkingCategory,
  ThinkingPattern,
  TendencyStatus,
  TendencyTrend,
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
    domains: [],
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
    domains: Array.isArray(row.domains)
      ? row.domains
          .map(sanitizeDomainProfile)
          .filter((item): item is DomainProfile => Boolean(item))
          .slice(0, 12)
      : [],
    updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : null,
  };
}

function sanitizeDomainEvidence(value: unknown): DomainEvidence | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const quote = clampText(row.quote, 120);
  if (!quote) return null;
  return {
    quote,
    sessionId: typeof row.sessionId === "string" ? row.sessionId : null,
    question: clampText(row.question, 120),
    at: clampText(row.at, 40) || nowIso(),
    direction: clampNumber(row.direction ?? 0, -1, 1),
    strength: clampNumber(row.strength ?? 0.45, 0.2, 0.9),
  };
}

function sanitizeDomainTendency(value: unknown): DomainTendency | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const axis = clampText(row.axis, 40);
  const text = clampText(row.text, 160);
  if (!axis || !text) return null;
  const status = ["observing", "formed", "shifting", "retired"].includes(
    String(row.status),
  )
    ? (row.status as TendencyStatus)
    : "observing";
  const trend = ["rising", "falling", "stable"].includes(String(row.trend))
    ? (row.trend as TendencyTrend)
    : "stable";
  return {
    axis,
    text,
    score: clampNumber(row.score ?? 0, -1, 1),
    confidence: clampNumber(row.confidence ?? 0, 0, 1),
    mass: clampNumber(row.mass ?? 0, 0, 50),
    evidence: Array.isArray(row.evidence)
      ? row.evidence
          .map(sanitizeDomainEvidence)
          .filter((item): item is DomainEvidence => Boolean(item))
          .slice(-8)
      : [],
    status,
    trend,
    updatedAt: clampText(row.updatedAt, 40) || nowIso(),
  };
}

function sanitizeDomainProfile(value: unknown): DomainProfile | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const key = clampText(row.key, 80);
  const label = clampText(row.label, 40);
  if (!key || !label) return null;
  return {
    key,
    label,
    parentKey: typeof row.parentKey === "string" ? row.parentKey : null,
    summary: clampText(row.summary, 500),
    tendencies: Array.isArray(row.tendencies)
      ? row.tendencies
          .map(sanitizeDomainTendency)
          .filter((item): item is DomainTendency => Boolean(item))
          .slice(0, 8)
      : [],
    sessions: Array.isArray(row.sessions)
      ? row.sessions
          .map((item) => clampText(item, 80))
          .filter(Boolean)
          .slice(0, 100)
      : [],
    sampleCount: clampNumber(row.sampleCount ?? 0, 0, 10_000),
    updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : null,
  };
}

export function expireSituation(
  profile: Profile,
  today = todayIso(),
): Profile {
  const situation = profile.situation.filter(
    (item) =>
      isDurableSituation(item.text) &&
      (!item.validUntil || item.validUntil >= today),
  );
  // 旧版本可能已经存了“从考试时间反推偏好”的观察；启动时按新门槛清掉。
  const thinking = profile.thinking.filter((item) => {
    if (item.userEdited) return true;
    if (!item.evidence.length) return true;
    return !item.evidence.every((ref) => isWeakEvidenceQuote(ref.quote));
  });
  const hasConfirmed = thinking.some(isConfirmedPattern);
  const summary = hasConfirmed ? profile.summary : "";
  if (
    situation.length === profile.situation.length &&
    thinking.length === profile.thinking.length &&
    summary === profile.summary
  ) {
    return profile;
  }
  return { ...profile, situation, thinking, summary };
}

const SPECIFIC_TIME =
  /(\d{1,2}\s*[月./]\s*\d{1,2}|\d{4}\s*年|周[一二三四五六日天]|今天|明天|后天|下周|元旦|春节|放假|假期|考试|考完|截止|之前|之后|开学|寒假|暑假)/;

const COMPLETED_DECISION =
  /(已经|已)(回|辞职|分手|结婚|搬|考完|结束|决定|选择)|(最终|最后)(决定|选|选择)|我(选了|选择了|决定了)/;

/**
 * 当前处境只放长期稳定的背景。
 * 具体日期、考试安排、一次性的计划、已经完成的事/决定，都属于这次判断的事实，
 * 放会话里，不进入长期画像。
 */
export function isDurableSituation(text: string): boolean {
  const value = String(text || "").trim();
  if (!value) return false;
  if (SPECIFIC_TIME.test(value)) return false;
  if (COMPLETED_DECISION.test(value)) return false;
  return true;
}

export function situationLines(profile: Profile, max = 8): string[] {
  const today = todayIso();
  return profile.situation
    .filter(
      (item) =>
        isDurableSituation(item.text) &&
        (!item.validUntil || item.validUntil >= today),
    )
    .slice(0, max)
    .map((item) => item.text);
}

export function isConfirmedPattern(item: ThinkingPattern): boolean {
  return item.status === "confirmed" || item.userEdited === true;
}

export function thinkingLines(profile: Profile, max = 8): string[] {
  return [...profile.thinking]
    .filter((item) => item.status !== "retired" && isConfirmedPattern(item))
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

const DECISION_MARK =
  /(我|自己|宁愿|宁可|倾向|通常|习惯|总是|每次|更想|更在意|看重|担心|害怕|不想|不愿意|选择|决定|选|放弃|拒绝|接受|纠结|取舍|优先)/;

const QUESTION_MARK =
  /([?？]|[吗呢]$|(我|自己)(要不要|该不该|是不是|好不好|怎么选)|^(要不要|该不该|是不是|怎么选|好不好))/;

const CLEAR_DECISION = /(我(选了|选择了|决定了|决定不|放弃|拒绝|接受)|最后(选|决定))/;

const DATE_FACT =
  /(\d{1,2}\s*[月./]\s*\d{1,2}|\d{4}\s*年|考试|放假|假期|元旦|周[一二三四五六日天]|今天|明天|后天|寒假|暑假)/;

const PREFERENCE_MARK =
  /(更想|宁愿|宁可|倾向|通常|习惯|总是|每次|更在意|看重|担心|害怕|不想|不愿意|选择|决定|放弃|拒绝|接受|取舍|纠结|优先)/;

function evidenceSentence(source: string, quote: string): string {
  const q = normalizeKey(quote);
  const sentences = String(source || "")
    .split(/[。！？!?\n]/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
  const hit = sentences.find((sentence) => {
    const s = normalizeKey(sentence);
    return s.includes(q) || (q.length >= 6 && s.includes(q.slice(0, 6)));
  });
  return hit || quote;
}

/**
 * 只有“选择/偏好/担心/取舍”这类句子，才算思维画像的证据。
 * 单次日程、考试时间、假设句、问句、已完成决定，都不算。
 */
export function looksLikePatternEvidence(
  source: string,
  quote: string,
): boolean {
  const sentence = evidenceSentence(source, quote);
  if (COMPLETED_DECISION.test(sentence)) return false;
  if (!DECISION_MARK.test(sentence)) return false;
  if (QUESTION_MARK.test(sentence) && !CLEAR_DECISION.test(sentence)) {
    return false;
  }
  // 纯日程/考试句，哪怕里面有个“我”，也不能拿来推偏好。
  if (DATE_FACT.test(sentence) && !PREFERENCE_MARK.test(sentence)) {
    return false;
  }
  return true;
}

/**
 * 旧数据里只存了 evidence.quote，没有原始上下文；
 * 只清掉能确定是“纯日期/问句/已完成决定”的证据，
 * 不因为句子里出现“考试”这种词就误删新观察。
 */
function isWeakEvidenceQuote(quote: string): boolean {
  const text = String(quote || "").trim();
  if (!text) return false;
  if (COMPLETED_DECISION.test(text)) return true;
  if (QUESTION_MARK.test(text) && !CLEAR_DECISION.test(text)) return true;
  if (/\d{1,2}\s*[月./]\s*\d{1,2}|\d{4}\s*年/.test(text)) return true;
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
    if (!isDurableSituation(item.text)) continue;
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
    if (
      !quote ||
      !containsQuote(context.sourceText, quote) ||
      !looksLikePatternEvidence(context.sourceText, quote)
    ) {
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
      confidence: Math.min(0.45, Math.max(0.2, item.confidence)),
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
    .filter((item) => item.status !== "retired" && isConfirmedPattern(item))
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 3);
  if (!top.length) return "";
  return top
    .map((item) => item.text)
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
  const confirmed = merged.profile.thinking.filter(isConfirmedPattern);
  // 没有“已确认/手动确认”的模式时，不接受模型写的画像总结：
  // 单个观察不配叫画像，避免从一次日程里推出一个结论。
  const summary = confirmed.length
    ? cleanSummary || fallbackSummary(merged.profile) || merged.profile.summary
    : "";
  return {
    profile: expireSituation({
      ...merged.profile,
      summary,
      updatedAt: at,
    }),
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
