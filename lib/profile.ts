import { deriveFacts } from "./facts";
import { axisText, getAxis } from "./domains";
import type {
  BackgroundField,
  BackgroundSlot,
  BackgroundSlotKey,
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
    background: [],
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

export const BACKGROUND_SLOT_LABELS: Record<BackgroundSlotKey, string> = {
  education: "教育",
  location: "所在地",
  work: "工作",
  family: "家庭",
  constraint: "长期约束",
  other: "其他背景",
};

export const BACKGROUND_FIELD_LABELS: Record<string, string> = {
  school: "学校",
  major: "专业",
  year: "年级",
  degree: "学历",
  home: "家乡",
  current: "常住地",
  schoolLocation: "学校所在地",
  role: "职业",
  company: "单位",
  years: "年限",
  structure: "家庭结构",
  responsibility: "长期责任",
  kind: "约束",
  detail: "说明",
  text: "背景",
};

const BACKGROUND_SLOT_ALIASES: Record<string, BackgroundSlotKey> = {
  education: "education",
  edu: "education",
  教育: "education",
  学校: "education",
  学历: "education",
  location: "location",
  所在地: "location",
  地点: "location",
  城市: "location",
  work: "work",
  工作: "work",
  职业: "work",
  family: "family",
  家庭: "family",
  constraint: "constraint",
  约束: "constraint",
  长期约束: "constraint",
  other: "other",
  其他: "other",
  其他背景: "other",
};

export function backgroundSlotLabel(key: BackgroundSlotKey): string {
  return BACKGROUND_SLOT_LABELS[key] || "其他背景";
}

export function backgroundFieldLabel(key: string): string {
  return BACKGROUND_FIELD_LABELS[key] || key;
}

export function isBackgroundSlotKey(value: unknown): value is BackgroundSlotKey {
  return (
    typeof value === "string" &&
    ["education", "location", "work", "family", "constraint", "other"].includes(
      value,
    )
  );
}

export function inferBackgroundSlot(value: unknown): BackgroundSlotKey {
  const key = String(value || "").trim();
  if (isBackgroundSlotKey(key)) return key;
  return BACKGROUND_SLOT_ALIASES[key] || "other";
}

/**
 * 背景 = 对一个人长期起作用的历史情况/现实环境：
 * 身份、阶段、学校/专业、所在地、工作、家庭结构、长期责任与约束。
 * 这次在纠结什么、一次性的日期/计划/决定，都不算背景。
 */
export function isDurableBackground(text: string): boolean {
  const value = String(text || "").trim();
  if (!value) return false;
  if (!isDurableSituation(value)) return false;
  if (/(考虑|纠结|犹豫|要不要|该不该|打算|计划|准备|想|希望|如果|假如)/.test(value)) {
    return false;
  }
  return true;
}

function cleanFieldValue(value: unknown, max = 60): string {
  return clampText(value, max)
    .replace(/^[，,。.；;：:\s]+/, "")
    .replace(/[，,。.；;：:\s]+$/, "")
    .trim();
}

function field(key: string, value: unknown): BackgroundField | null {
  const clean = cleanFieldValue(value);
  if (!clean) return null;
  return { key, label: backgroundFieldLabel(key), value: clean };
}

function uniqueFields(fields: BackgroundField[]): BackgroundField[] {
  const map = new Map<string, BackgroundField>();
  for (const item of fields) {
    if (!item.value) continue;
    const existing = map.get(item.key);
    if (!existing) {
      map.set(item.key, item);
      continue;
    }
    const a = normalizeKey(existing.value);
    const b = normalizeKey(item.value);
    map.set(
      item.key,
      a.includes(b) ? existing : b.includes(a) ? item : item,
    );
  }
  return [...map.values()];
}

function educationFields(text: string): BackgroundField[] {
  const fields: BackgroundField[] = [];
  const major = text.match(/([\u4e00-\u9fa5A-Za-z]{2,15})专业/);
  if (major?.[1]) {
    const item = field("major", major[1]);
    if (item) fields.push(item);
  }
  for (const match of text.matchAll(
    /([\u4e00-\u9fa5]{2,12}(?:大学|学院|中学|高中))/g,
  )) {
    const name = match[1];
    const prefix = name.slice(0, name.length - 2);
    if (/(上|读|在|进|考)$/.test(prefix)) continue;
    const item = field("school", name);
    if (item) fields.push(item);
    break;
  }
  const year = text.match(/(大一|大二|大三|大四|研一|研二|研三|博一|博二|博三)/);
  if (year?.[1]) {
    const item = field("year", year[1]);
    if (item) fields.push(item);
  }
  const degree = text.match(/(本科|硕士|博士|专科|研究生)/);
  if (degree?.[1]) {
    const item = field("degree", degree[1]);
    if (item) fields.push(item);
  }
  return uniqueFields(fields);
}

function locationFields(text: string): BackgroundField[] {
  const fields: BackgroundField[] = [];
  const home = text.match(/家(?:在|住)\s*([\u4e00-\u9fa5]{2,12})/);
  if (home?.[1]) {
    const item = field("home", home[1]);
    if (item) fields.push(item);
  }
  const current = text.match(/(?:住在|常住|人在|生活在)\s*([\u4e00-\u9fa5]{2,12})/);
  if (current?.[1]) {
    const item = field("current", current[1]);
    if (item) fields.push(item);
  }
  const schoolLocation =
    text.match(/(?:学校|大学|学院)在\s*([\u4e00-\u9fa5]{2,12})/) ||
    text.match(/在\s*([\u4e00-\u9fa5]{2,8})\s*(?:上|读)大学/);
  if (schoolLocation?.[1]) {
    const item = field("schoolLocation", schoolLocation[1]);
    if (item) fields.push(item);
  }
  return uniqueFields(fields);
}

function summaryForFields(
  key: BackgroundSlotKey,
  fields: BackgroundField[],
  fallback: string,
): string {
  if (key === "education") {
    const order = ["school", "major", "year", "degree"];
    const parts = order
      .map((name) => fields.find((item) => item.key === name)?.value)
      .filter(Boolean);
    return parts.length ? parts.join(" · ") : fallback;
  }
  if (key === "location") {
    const parts = [
      fields.find((item) => item.key === "home")
        ? `家在${fields.find((item) => item.key === "home")?.value}`
        : "",
      fields.find((item) => item.key === "schoolLocation")
        ? `学校在${fields.find((item) => item.key === "schoolLocation")?.value}`
        : "",
      fields.find((item) => item.key === "current")
        ? `常住${fields.find((item) => item.key === "current")?.value}`
        : "",
    ].filter(Boolean);
    return parts.length ? parts.join(" · ") : fallback;
  }
  return fallback;
}

function slotFromText(text: string): BackgroundSlot[] {
  const value = cleanFieldValue(text, 160);
  if (!value || !isDurableBackground(value)) return [];
  const slots: BackgroundSlot[] = [];
  const now = nowIso();
  const evidence = { quote: value, sessionId: null, at: now };

  const education = educationFields(value);
  if (education.length) {
    slots.push({
      key: "education",
      label: BACKGROUND_SLOT_LABELS.education,
      fields: education,
      summary: summaryForFields("education", education, value),
      evidence: [evidence],
      updatedAt: now,
    });
  }
  const location = locationFields(value);
  if (location.length) {
    slots.push({
      key: "location",
      label: BACKGROUND_SLOT_LABELS.location,
      fields: location,
      summary: summaryForFields("location", location, value),
      evidence: [evidence],
      updatedAt: now,
    });
  }
  if (
    !education.length &&
    !location.length &&
    /(工作|在职|上班|公司|单位|职业|职位|岗位|实习|创业|自由职业)/.test(
      value,
    )
  ) {
    slots.push({
      key: "work",
      label: BACKGROUND_SLOT_LABELS.work,
      fields: [{ key: "detail", label: "说明", value }],
      summary: value,
      evidence: [evidence],
      updatedAt: now,
    });
  }
  if (/(父母|家人|家庭|已婚|孩子|独生|照顾)/.test(value)) {
    slots.push({
      key: "family",
      label: BACKGROUND_SLOT_LABELS.family,
      fields: [{ key: "detail", label: "说明", value }],
      summary: value,
      evidence: [evidence],
      updatedAt: now,
    });
  }
  if (/(长期|身体|健康|经济|房贷|异地|编制|不能|必须|负担)/.test(value)) {
    slots.push({
      key: "constraint",
      label: BACKGROUND_SLOT_LABELS.constraint,
      fields: [{ key: "detail", label: "说明", value }],
      summary: value,
      evidence: [evidence],
      updatedAt: now,
    });
  }
  if (!slots.length) {
    slots.push({
      key: "other",
      label: BACKGROUND_SLOT_LABELS.other,
      fields: [{ key: "text", label: "背景", value }],
      summary: value,
      evidence: [evidence],
      updatedAt: now,
    });
  }
  return slots;
}

export function backgroundFromText(text: string): BackgroundSlot[] {
  return slotFromText(text);
}

function mergeFields(
  existing: BackgroundField[],
  incoming: BackgroundField[],
): BackgroundField[] {
  const map = new Map(existing.map((item) => [item.key, item]));
  for (const item of incoming) {
    const current = map.get(item.key);
    if (!current) {
      map.set(item.key, item);
      continue;
    }
    const a = normalizeKey(current.value);
    const b = normalizeKey(item.value);
    if (a === b) continue;
    map.set(item.key, a.includes(b) ? current : b.includes(a) ? item : item);
  }
  return [...map.values()];
}

function mergeSlot(
  profile: Profile,
  incoming: BackgroundSlot,
  sessionId: string | null,
  quote: string,
): Profile {
  const now = nowIso();
  const slots = profile.background.map((slot) => ({
    ...slot,
    fields: [...slot.fields],
    evidence: [...slot.evidence],
  }));
  const existing = slots.find((slot) => slot.key === incoming.key);
  if (!existing) {
    slots.push({
      ...incoming,
      evidence: [
        ...incoming.evidence,
        { quote: quote || incoming.summary, sessionId, at: now },
      ].slice(-5),
    });
  } else {
    existing.fields = mergeFields(existing.fields, incoming.fields);
    existing.summary = summaryForFields(
      existing.key,
      existing.fields,
      incoming.summary || existing.summary,
    );
    existing.evidence = [
      ...existing.evidence,
      { quote: quote || incoming.summary, sessionId, at: now },
    ]
      .filter(
        (item, index, list) =>
          list.findIndex(
            (other) =>
              normalizeKey(other.quote) === normalizeKey(item.quote) &&
              other.sessionId === item.sessionId,
          ) === index,
      )
      .slice(-5);
    existing.updatedAt = now;
  }
  const order: BackgroundSlotKey[] = [
    "education",
    "location",
    "work",
    "family",
    "constraint",
    "other",
  ];
  return {
    ...profile,
    background: slots.sort(
      (a, b) => order.indexOf(a.key) - order.indexOf(b.key),
    ),
    situation: [],
    updatedAt: now,
  };
}

export function mergeBackgroundSlots(
  profile: Profile,
  slots: BackgroundSlot[],
  context: { sessionId: string | null; quote?: string } = {
    sessionId: null,
  },
): Profile {
  let next = { ...profile, background: [...profile.background] };
  for (const slot of slots) {
    if (!slot.fields.length) continue;
    next = mergeSlot(
      next,
      slot,
      context.sessionId,
      context.quote || slot.summary,
    );
  }
  return next;
}

export function migrateBackground(profile: Profile): Profile {
  if (profile.background.length) return profile;
  if (!profile.situation.length) return profile;
  let next: Profile = { ...profile, background: [] };
  for (const item of profile.situation) {
    const slots = slotFromText(item.text);
    next = mergeBackgroundSlots(next, slots, {
      sessionId: item.sourceSessionId,
      quote: item.text,
    });
  }
  return next;
}

export function backgroundLines(profile: Profile, max = 10): string[] {
  const source =
    profile.background.length > 0
      ? profile.background
      : migrateBackground(profile).background;
  return source.slice(0, max).map((slot) => {
    const details = slot.fields
      .map((item) => `${item.label}：${item.value}`)
      .join("；");
    return `${slot.label}：${slot.summary || details}`;
  });
}

export function backgroundSummary(profile: Profile): string {
  return backgroundLines(profile).join("；");
}

export function sanitizeBackgroundSlot(value: unknown): BackgroundSlot | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const key = inferBackgroundSlot(row.key);
  const fields = Array.isArray(row.fields)
    ? row.fields.slice(0, 8).flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const ref = item as Record<string, unknown>;
        const fieldKey = clampText(ref.key, 30);
        const fieldValue = clampText(ref.value, 100);
        if (!fieldKey || !fieldValue) return [];
        return [
          {
            key: fieldKey,
            label:
              clampText(ref.label, 20) || backgroundFieldLabel(fieldKey),
            value: fieldValue,
          },
        ];
      })
    : [];
  if (!fields.length) return null;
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
    key,
    label: clampText(row.label, 20) || BACKGROUND_SLOT_LABELS[key],
    fields,
    summary:
      clampText(row.summary, 180) ||
      summaryForFields(key, fields, fields[0].value),
    evidence,
    updatedAt: clampText(row.updatedAt, 40) || nowIso(),
  };
}

export function applyBackgroundMemory(
  profile: Profile,
  incoming: Array<{
    slot?: unknown;
    fields?: unknown;
    summary?: unknown;
    evidenceQuote?: unknown;
  }>,
  context: { sessionId: string | null; quote?: string },
): { profile: Profile; added: number } {
  let next = profile;
  let added = 0;
  for (const item of incoming) {
    const key = inferBackgroundSlot(item.slot);
    const fields = Array.isArray(item.fields)
      ? item.fields.slice(0, 8).flatMap((fieldItem) => {
          if (!fieldItem || typeof fieldItem !== "object") return [];
          const row = fieldItem as Record<string, unknown>;
          const fieldKey = clampText(row.key, 30);
          const value = cleanFieldValue(row.value);
          if (!fieldKey || !value) return [];
          return [
            {
              key: fieldKey,
              label:
                clampText(row.label, 20) || backgroundFieldLabel(fieldKey),
              value,
            },
          ];
        })
      : [];
    const quote = clampText(item.evidenceQuote, 120) || context.quote || "";
    if (!fields.length) continue;
    if (quote && !isDurableBackground(quote)) continue;
    const slot: BackgroundSlot = {
      key,
      label: BACKGROUND_SLOT_LABELS[key],
      fields: uniqueFields(fields),
      summary:
        clampText(item.summary, 180) ||
        summaryForFields(key, fields, fields[0].value),
      evidence: [],
      updatedAt: nowIso(),
    };
    next = mergeSlot(next, slot, context.sessionId, quote);
    added += 1;
  }
  return { profile: next, added };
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
    background: Array.isArray(row.background)
      ? row.background
          .map(sanitizeBackgroundSlot)
          .filter((item): item is BackgroundSlot => Boolean(item))
          .slice(0, 10)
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
  const evidence = Array.isArray(row.evidence)
    ? row.evidence
        .map(sanitizeDomainEvidence)
        .filter(
          (item): item is DomainEvidence =>
            Boolean(item) && !isWeakEvidenceQuote(item!.quote),
        )
        .slice(-8)
    : [];
  if (!evidence.length) return null;
  return {
    axis,
    text,
    score: clampNumber(row.score ?? 0, -1, 1),
    confidence: clampNumber(row.confidence ?? 0, 0, 1),
    mass: clampNumber(row.mass ?? 0, 0, 50),
    evidence,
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
  const tendencies = Array.isArray(row.tendencies)
    ? row.tendencies
        .map(sanitizeDomainTendency)
        .filter((item): item is DomainTendency => Boolean(item))
        .map((item) =>
          getAxis(key, item.axis)
            ? {
                ...item,
                text: axisText(
                  key,
                  item.axis,
                  item.score,
                  item.confidence,
                ),
              }
            : item,
        )
        .slice(0, 8)
    : [];
  return {
    key,
    label,
    parentKey: typeof row.parentKey === "string" ? row.parentKey : null,
    summary: tendencies.length ? clampText(row.summary, 500) : "",
    tendencies,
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
  /(宁愿|宁可|倾向|通常|习惯|总是|每次|更想|想|更在意|更看重|更愿意|更喜欢|更好|更适合|更重要|更值得|看重|在意|担心|害怕|不想|不愿意|选择|决定|选|放弃|拒绝|接受|纠结|取舍|优先)/;

const AFFIRMATION_ONLY =
  /^(我觉得|我感觉|我认为|应该|可能|大概|估计)?\s*(我)?\s*(可以|还行|还好|是的|对的|好的|没问题|应该可以|差不多|能|不能|不行|不知道|看情况)[。！？!?，,\s]*$/;

const CAPABILITY_ANSWER =
  /^(我觉得|我感觉|我认为)?\s*(我)?\s*(可以|能|不能|不行|没问题|差不多|还行)(静心|学习|复习|做到|完成|坚持|控制|安排)?[。！？!?，,\s]*$/;

const QUESTION_MARK =
  /([?？]|[吗呢]$|(我|自己)(要不要|该不该|是不是|好不好|怎么选)|^(要不要|该不该|是不是|怎么选|好不好))/;

const CLEAR_DECISION = /(我(选了|选择了|决定了|决定不|放弃|拒绝|接受)|最后(选|决定))/;

const DATE_FACT =
  /(\d{1,2}\s*[月./]\s*\d{1,2}|\d{4}\s*年|考试|放假|假期|元旦|周[一二三四五六日天]|今天|明天|后天|寒假|暑假)/;

const PREFERENCE_MARK =
  /(更想|想|宁愿|宁可|倾向|通常|习惯|总是|每次|更在意|更看重|更愿意|更喜欢|更好|更适合|更重要|更值得|看重|在意|担心|害怕|不想|不愿意|选择|决定|放弃|拒绝|接受|取舍|纠结|优先)/;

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
  if (AFFIRMATION_ONLY.test(sentence) || CAPABILITY_ANSWER.test(sentence)) {
    return false;
  }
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
  if (AFFIRMATION_ONLY.test(text) || CAPABILITY_ANSWER.test(text)) return true;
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
