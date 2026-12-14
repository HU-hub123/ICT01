import type {
  DomainEvidence,
  DomainProfile,
  DomainTendency,
  Profile,
  TendencyStatus,
  TendencyTrend,
} from "./types";
import { bigramSimilarity, clampNumber, clampText, normalizeKey, nowIso, uid } from "./utils";

export interface AxisDef {
  key: string;
  left: string;
  right: string;
  leftKeywords: string[];
  rightKeywords: string[];
}

export interface DomainDef {
  key: string;
  label: string;
  keywords: string[];
  axes: AxisDef[];
}

export const DOMAINS: DomainDef[] = [
  {
    key: "development",
    label: "个人发展",
    keywords: [
      "升学",
      "考研",
      "保研",
      "读研",
      "读博",
      "留学",
      "工作",
      "就业",
      "职业",
      "跳槽",
      "辞职",
      "offer",
      "机会",
      "实习",
      "转行",
      "创业",
      "大厂",
      "编制",
      "城市",
      "专业",
      "学历",
      "校招",
      "社招",
      "升职",
    ],
    axes: [
      {
        key: "growth_stability",
        left: "稳定",
        right: "成长",
        leftKeywords: ["稳定", "安全", "确定", "编制", "铁饭碗", "大厂", "保底"],
        rightKeywords: ["成长", "上限", "学习", "机会", "发展", "空间", "挑战"],
      },
      {
        key: "long_short",
        left: "短期",
        right: "长期",
        leftKeywords: ["短期", "当下", "先赚钱", "马上", "眼前", "先解决"],
        rightKeywords: ["长期", "未来", "五年", "十年", "以后", "复利"],
      },
      {
        key: "autonomy_security",
        left: "安全",
        right: "自主",
        leftKeywords: ["安全", "靠平台", "有人带", "稳定", "编制", "家里安排"],
        rightKeywords: ["自主", "自由", "自己主导", "掌控", "单干", "话语权"],
      },
      {
        key: "local_away",
        left: "家乡",
        right: "外地",
        leftKeywords: ["家乡", "老家", "就近", "留在", "父母身边", "本地"],
        rightKeywords: ["外地", "出去", "大城市", "远方", "换城市", "离开"],
      },
      {
        key: "depth_explore",
        left: "深耕",
        right: "探索",
        leftKeywords: ["深耕", "专注", "一条路", "做深", "积累"],
        rightKeywords: ["探索", "多试", "换方向", "跨界", "可能性"],
      },
    ],
  },
  {
    key: "relationship",
    label: "关系与家庭",
    keywords: [
      "对象",
      "恋爱",
      "分手",
      "结婚",
      "伴侣",
      "父母",
      "爸妈",
      "家人",
      "回家",
      "朋友",
      "室友",
      "亲戚",
      "过年",
      "陪伴",
      "异地",
      "家庭",
    ],
    axes: [
      {
        key: "closeness_boundary",
        left: "保持距离",
        right: "陪伴",
        leftKeywords: ["独立", "边界", "空间", "各过各的", "距离"],
        rightKeywords: ["陪伴", "亲密", "在一起", "靠近", "照顾", "回家"],
      },
      {
        key: "family_self",
        left: "家庭责任",
        right: "个人选择",
        leftKeywords: ["父母", "家里", "责任", "孝顺", "照顾", "他们"],
        rightKeywords: ["自己", "个人", "我想", "我的生活", "为自己"],
      },
      {
        key: "direct_avoid",
        left: "回避",
        right: "直说",
        leftKeywords: ["忍", "不说", "回避", "算了", "冷处理"],
        rightKeywords: ["直说", "沟通", "摊开", "讲清楚", "表达"],
      },
    ],
  },
  {
    key: "money",
    label: "金钱与消费",
    keywords: [
      "买",
      "卖",
      "投资",
      "基金",
      "股票",
      "房",
      "房贷",
      "预算",
      "花钱",
      "存钱",
      "收入",
      "保险",
      "消费",
      "贵",
      "便宜",
      "理财",
      "亏",
      "赚",
    ],
    axes: [
      {
        key: "security_experience",
        left: "储蓄",
        right: "体验",
        leftKeywords: ["存", "储蓄", "省", "安全", "以后", "保底"],
        rightKeywords: ["体验", "当下", "享受", "花", "生活品质", "值得"],
      },
      {
        key: "certainty_risk",
        left: "确定",
        right: "冒险",
        leftKeywords: ["保本", "确定", "稳", "低风险", "不亏"],
        rightKeywords: ["冒险", "高收益", "试一把", "搏", "风险"],
      },
    ],
  },
  {
    key: "lifestyle",
    label: "生活方式",
    keywords: [
      "搬家",
      "作息",
      "熬夜",
      "健康",
      "运动",
      "减肥",
      "旅行",
      "旅游",
      "养猫",
      "养狗",
      "兴趣",
      "时间安排",
      "生活",
      "休息",
      "加班",
    ],
    axes: [
      {
        key: "routine_flexible",
        left: "规律",
        right: "灵活",
        leftKeywords: ["规律", "计划", "自律", "固定", "早睡"],
        rightKeywords: ["灵活", "随性", "自由", "看情况", "不想被安排"],
      },
      {
        key: "health_efficiency",
        left: "效率",
        right: "健康",
        leftKeywords: ["效率", "产出", "拼", "先把事做完", "熬"],
        rightKeywords: ["健康", "身体", "休息", "睡眠", "运动"],
      },
    ],
  },
  {
    key: "other",
    label: "其他",
    keywords: [],
    axes: [
      {
        key: "action_wait",
        left: "再想想",
        right: "先行动",
        leftKeywords: ["再想", "观察", "等等", "不急着", "先看看"],
        rightKeywords: ["先做", "行动", "试", "马上", "先开始"],
      },
      {
        key: "self_others",
        left: "他人",
        right: "自己",
        leftKeywords: ["别人", "他人", "面子", "关系", "他们怎么看"],
        rightKeywords: ["自己", "我", "我的感受", "为自己"],
      },
    ],
  },
];

export const FIXED_DOMAIN_KEYS = DOMAINS.map((domain) => domain.key);

export function getDomainDef(key: string): DomainDef {
  const fixed = DOMAINS.find((domain) => domain.key === key);
  if (fixed) return fixed;
  return {
    key,
    label: key.startsWith("custom:") ? key.slice(7) : key || "其他",
    keywords: [],
    axes: DOMAINS.find((domain) => domain.key === "other")?.axes || [],
  };
}

export function domainLabel(key: string): string {
  return getDomainDef(key).label;
}

export function detectDomain(text: string): string {
  const source = String(text || "").toLowerCase();
  if (!source.trim()) return "other";
  let best = { key: "other", score: 0 };
  for (const domain of DOMAINS) {
    if (domain.key === "other") continue;
    let score = 0;
    for (const keyword of domain.keywords) {
      if (source.includes(keyword.toLowerCase())) score += 1;
    }
    if (score > best.score) best = { key: domain.key, score };
  }
  return best.score >= 1 ? best.key : "other";
}

export function getAxis(domainKey: string, axisKey: string): AxisDef | undefined {
  return getDomainDef(domainKey).axes.find((axis) => axis.key === axisKey);
}

export function axisText(
  domainKey: string,
  axisKey: string,
  score: number,
  confidence: number,
): string {
  const axis = getAxis(domainKey, axisKey);
  if (!axis) return "一条还没有归类的倾向";
  if (confidence < 0.28 || Math.abs(score) < 0.18) {
    return `在「${axis.left}」和「${axis.right}」之间还没有明显偏向`;
  }
  return score > 0
    ? `更看重${axis.right}，而不是${axis.left}`
    : `更看重${axis.left}，而不是${axis.right}`;
}

export function inferPole(axis: AxisDef, text: string): "left" | "right" | null {
  const source = String(text || "");
  const left = axis.leftKeywords.some((keyword) => source.includes(keyword));
  const right = axis.rightKeywords.some((keyword) => source.includes(keyword));
  if (left && !right) return "left";
  if (right && !left) return "right";
  return null;
}

export function emptyDomainProfile(
  key: string,
  label = domainLabel(key),
  parentKey: string | null = null,
): DomainProfile {
  return {
    key,
    label,
    parentKey,
    summary: "",
    tendencies: [],
    sessions: [],
    sampleCount: 0,
    updatedAt: null,
  };
}

export function findDomainProfile(
  profile: Profile,
  key: string,
): DomainProfile {
  return (
    profile.domains.find((domain) => domain.key === key) ||
    emptyDomainProfile(key)
  );
}

export function domainTendencyLines(
  domain: DomainProfile,
  max = 4,
): string[] {
  return [...domain.tendencies]
    .filter((tendency) => tendency.status !== "retired")
    .sort(
      (a, b) =>
        b.confidence * Math.abs(b.score) - a.confidence * Math.abs(a.score),
    )
    .slice(0, max)
    .map((tendency) => {
      const trend =
        tendency.trend === "rising"
          ? "最近在变强"
          : tendency.trend === "falling"
            ? "最近在变弱"
            : "最近比较稳定";
      return `- ${tendency.text}（置信度 ${Math.round(
        tendency.confidence * 100,
      )}%，${trend}）`;
    });
}

export function domainPromptBlock(domain: DomainProfile | null): string {
  if (!domain) return "";
  const lines = domainTendencyLines(domain, 4);
  const summary = domain.summary || (lines.length ? "" : "");
  if (!lines.length && !summary) return "";
  return `<user_domain_tendency>
【他在同类问题上的倾向】（这是从过去判断里推测的，不是这次的事实；和这次说法冲突时，以这次为准）
领域：${domain.label}（基于 ${domain.sampleCount} 次判断）
${summary ? `${summary}\n` : ""}${lines.join("\n")}
</user_domain_tendency>`;
}

const TAU_DAYS = 60;

function daysAgo(iso: string, now: string): number {
  const a = new Date(iso).getTime();
  const b = new Date(now).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, (b - a) / 86_400_000);
}

function evidenceWeight(evidence: DomainEvidence, now: string): number {
  return Math.exp(-daysAgo(evidence.at, now) / TAU_DAYS) * evidence.strength;
}

function tendencyStatus(
  score: number,
  previousScore: number,
  mass: number,
  lastDirection: number,
  evidenceCount: number,
): TendencyStatus {
  // 不硬卡“2 次”，但起步至少要有 2 条证据；之后靠质量/时间衰减决定强弱。
  if (mass < 0.9 || evidenceCount < 2) return "observing";
  const flipped =
    (score >= 0 && previousScore < 0) || (score < 0 && previousScore >= 0);
  const oppositeRecent =
    lastDirection !== 0 && Math.sign(lastDirection) !== Math.sign(previousScore);
  if (flipped || (oppositeRecent && Math.abs(score) < 0.5)) return "shifting";
  return "formed";
}

function tendencyTrend(score: number, previousScore: number): TendencyTrend {
  const delta = score - previousScore;
  if (delta > 0.12) return "rising";
  if (delta < -0.12) return "falling";
  return "stable";
}

export interface IncomingTendency {
  axis: string;
  pole: "left" | "right";
  evidenceQuote: string;
  confidence: number;
  text?: string;
}

export function mergeTendencies(
  domain: DomainProfile,
  incoming: IncomingTendency[],
  context: { sessionId: string | null; question: string; at: string },
): DomainProfile {
  const tendencies = domain.tendencies.map((tendency) => ({
    ...tendency,
    evidence: [...tendency.evidence],
  }));

  for (const item of incoming) {
    const axisDef = getAxis(domain.key, item.axis);
    if (!axisDef) continue;
    const quote = clampText(item.evidenceQuote, 120);
    if (!quote) continue;
    const direction = item.pole === "right" ? 1 : -1;
    const strength = clampNumber(item.confidence || 0.45, 0.2, 0.9);
    const existing = tendencies.find(
      (tendency) => tendency.axis === item.axis,
    );
    if (
      existing?.evidence.some(
        (ref) =>
          ref.sessionId === context.sessionId &&
          normalizeKey(ref.quote) === normalizeKey(quote),
      )
    ) {
      continue;
    }
    const previousScore = existing?.score || 0;

    const evidence: DomainEvidence = {
      quote,
      sessionId: context.sessionId,
      question: clampText(context.question, 120),
      at: context.at,
      direction,
      strength,
    };

    if (existing) {
      const decayed = existing.evidence
        .map((ref) => ({ ref, weight: evidenceWeight(ref, context.at) }))
        .filter((item) => item.weight > 0.08)
        .slice(-8);
      const oldMass = decayed.reduce((sum, item) => sum + item.weight, 0);
      const oldScore = oldMass
        ? decayed.reduce(
            (sum, item) => sum + item.weight * item.ref.direction,
            0,
          ) / oldMass
        : 0;
      const surprise =
        oldMass > 0 &&
        Math.sign(direction) !== Math.sign(oldScore) &&
        Math.abs(oldScore) > 0.3
          ? 1.4
          : 1;
      const newWeight = strength * surprise;
      const mass = oldMass + newWeight;
      const score = (oldScore * oldMass + direction * newWeight) / mass;
      existing.evidence = [...decayed.map((item) => item.ref), evidence].slice(-8);
      existing.mass = mass;
      existing.score = score;
      existing.confidence = 1 - Math.exp(-mass / 1.4);
      existing.trend = tendencyTrend(score, previousScore);
      existing.status = tendencyStatus(
        score,
        previousScore,
        mass,
        direction,
        existing.evidence.length,
      );
      existing.text = axisText(
        domain.key,
        item.axis,
        score,
        existing.confidence,
      );
      existing.updatedAt = context.at;
    } else {
      const mass = strength;
      const score = direction;
      tendencies.push({
        axis: item.axis,
        text: axisText(domain.key, item.axis, score, 1 - Math.exp(-mass / 1.4)),
        score,
        confidence: 1 - Math.exp(-mass / 1.4),
        mass,
        evidence: [evidence],
        status: "observing",
        trend: "stable",
        updatedAt: context.at,
      });
    }
  }

  return {
    ...domain,
    tendencies: tendencies
      .sort(
        (a, b) =>
          b.confidence * Math.abs(b.score) - a.confidence * Math.abs(a.score),
      )
      .slice(0, 8),
    updatedAt: context.at,
  };
}

export function applyDomainMerge(
  profile: Profile,
  domain: DomainProfile,
  sessionId: string | null,
): Profile {
  const sessions = sessionId
    ? [...new Set([...domain.sessions, sessionId])]
    : domain.sessions;
  const merged: DomainProfile = {
    ...domain,
    sessions,
    sampleCount: Math.max(domain.sampleCount, sessions.length),
  };
  const others = profile.domains.filter((item) => item.key !== merged.key);
  return {
    ...profile,
    domains: [...others, merged].sort((a, b) =>
      String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")),
    ),
  };
}

export function customDomainKey(label: string): string {
  return `custom:${clampText(label, 30) || "新领域"}`;
}

export function resolveDomainKey(
  domain: string,
  parentDomain: string | null,
): string {
  if (FIXED_DOMAIN_KEYS.includes(domain)) return domain;
  if (parentDomain && FIXED_DOMAIN_KEYS.includes(parentDomain)) {
    return parentDomain;
  }
  if (domain.startsWith("custom:")) return domain;
  return customDomainKey(domain || "其他");
}

/**
 * 领域在会话开场就锁定：
 * 已经判断成固定类的，不再因为模型第二次看走眼而改写；
 * 只有初始是“其他”时，才接受记忆阶段的补分类。
 */
export function lockSessionDomain(
  sessionDomain: string | null | undefined,
  memoryDomain: string | null | undefined,
  parentDomain: string | null,
): string {
  const current = String(sessionDomain || "").trim();
  if (current && current !== "other") return current;
  return resolveDomainKey(String(memoryDomain || "other"), parentDomain);
}

export function domainSimilarity(a: string, b: string): number {
  return bigramSimilarity(a, b);
}

export function tendencyEvidenceLine(
  evidence: DomainEvidence,
): string {
  return evidence.question
    ? `「${evidence.quote}」· 来自「${evidence.question}」`
    : `「${evidence.quote}」`;
}

export function newDomainEvidence(
  quote: string,
  direction: number,
  strength: number,
  context: { sessionId: string | null; question: string; at?: string },
): DomainEvidence {
  return {
    quote: clampText(quote, 120),
    sessionId: context.sessionId,
    question: clampText(context.question, 120),
    at: context.at || nowIso(),
    direction: clampNumber(direction, -1, 1),
    strength: clampNumber(strength, 0.2, 0.9),
  };
}

export function emptyDomains(): DomainProfile[] {
  return [];
}

export function tendencyId(domainKey: string, axis: string): string {
  return `tend_${domainKey}_${axis}`.replace(/[^\w:-]/g, "_");
}

export function normalizeTendencyText(text: string): string {
  return normalizeKey(text);
}

export { uid };
