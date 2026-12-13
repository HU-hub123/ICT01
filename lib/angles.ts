import rawAngles from "./angles.json";
import type { Angle, AngleRole, Selection } from "./types";

const ROLES: AngleRole[] = [
  "find_problem",
  "generate_explanation",
  "compare_options",
  "judge_probability",
  "check_bias",
  "verify_hypothesis",
  "analyze_dynamics",
];

export const ROLE_ORDER = ROLES;

export const ROLE_LABELS: Record<AngleRole, string> = {
  find_problem: "问题拆解",
  generate_explanation: "解释生成",
  compare_options: "选项比较",
  judge_probability: "概率判断",
  check_bias: "偏差检查",
  verify_hypothesis: "假设验证",
  analyze_dynamics: "动态分析",
};

export const ROLE_DESCRIPTIONS: Record<AngleRole, string> = {
  find_problem: "先把问题本身拆开：到底在决定什么、边界在哪。",
  generate_explanation: "为已经发生的结果找一个能站得住的解释。",
  compare_options: "把几个选项放在同一张桌子上比，而不是凭感觉。",
  judge_probability: "处理不确定性：基准率、期望值、尾部风险。",
  check_bias: "检查你的判断是不是被某种心理机制带偏了。",
  verify_hypothesis: "把判断写成可以被证伪的假设，再找证据。",
  analyze_dynamics: "看长期反馈、临界点和二阶影响。",
};

export const ANGLE_LIBRARY: Angle[] = (rawAngles as unknown as Angle[]).map(
  (angle) => ({
    ...angle,
    role: ROLES.includes(angle.role) ? angle.role : "find_problem",
    tags: Array.isArray(angle.tags) ? angle.tags : [],
    tensionWith: Array.isArray(angle.tensionWith) ? angle.tensionWith : [],
  }),
);

export const ANGLE_MAP: Record<string, Angle> = Object.fromEntries(
  ANGLE_LIBRARY.map((angle) => [angle.id, angle]),
);

export function getAngle(id: string, custom: Angle[] = []): Angle | undefined {
  return ANGLE_MAP[id] || custom.find((angle) => angle.id === id);
}

export function allAngles(custom: Angle[] = []): Angle[] {
  return [...ANGLE_LIBRARY, ...custom];
}

export interface RetrievedAngle {
  angle: Angle;
  score: number;
  hits: string[];
}

const CLAUSE_SPLIT = /[，。；、！？\s,.;!?]/;

export function retrieveAngles(
  query: string,
  pool: Angle[] = ANGLE_LIBRARY,
  { limit = 8, min = 4 }: { limit?: number; min?: number } = {},
): RetrievedAngle[] {
  const q = String(query || "").toLowerCase();
  const scored = pool.map((angle) => {
    let score = 0;
    const hits: string[] = [];
    for (const tag of angle.tags || []) {
      const t = String(tag || "").toLowerCase();
      if (t && q.includes(t)) {
        score += 3;
        hits.push(tag);
      }
    }
    if (angle.name && q.includes(angle.name.toLowerCase())) {
      score += 4;
      hits.push(angle.name);
    }
    if (angle.nameEn && q.includes(angle.nameEn.toLowerCase())) {
      score += 2;
      hits.push(angle.nameEn);
    }
    for (const clause of String(angle.definition || "").split(CLAUSE_SPLIT)) {
      if (clause.length >= 2 && q.includes(clause.toLowerCase())) score += 0.4;
    }
    return { angle, score, hits };
  });

  scored.sort(
    (a, b) => b.score - a.score || a.angle.id.localeCompare(b.angle.id),
  );
  const top = scored.slice(0, limit);

  // 保证候选里至少各有一个“查偏差”和“可证伪”的角度，避免小模型只挑同质角度。
  for (const role of ["check_bias", "verify_hypothesis"] as AngleRole[]) {
    if (top.length >= limit) break;
    if (top.some((item) => item.angle.role === role)) continue;
    const extra = scored.find(
      (item) =>
        item.angle.role === role &&
        !top.some((t) => t.angle.id === item.angle.id),
    );
    if (extra) top.push(extra);
  }

  if (top.length < min) {
    for (const item of scored) {
      if (top.length >= min) break;
      if (!top.some((t) => t.angle.id === item.angle.id)) top.push(item);
    }
  }
  return top;
}

export function ensureTensionPair(
  selections: Selection[],
  map: Record<string, Angle>,
  candidates: RetrievedAngle[],
  max = 4,
): Selection[] {
  const list = selections.slice(0, max);
  const hasTension = list.some((selection) =>
    (map[selection.modelId]?.tensionWith || []).some((id) =>
      list.some((other) => other.modelId === id),
    ),
  );
  if (hasTension || list.length === 0) return list;

  for (const selection of list) {
    const partner = (map[selection.modelId]?.tensionWith || []).find(
      (id) => map[id] && !list.some((other) => other.modelId === id),
    );
    if (partner) {
      if (list.length >= max) list.pop();
      list.push({
        modelId: partner,
        reason: "和已选的角度正好相反，补进来看两边各自何时成立",
        source: "library",
      });
      return list;
    }
  }

  const extra = candidates.find(
    (item) => !list.some((selection) => selection.modelId === item.angle.id),
  );
  if (extra && list.length < max) {
    list.push({
      modelId: extra.angle.id,
      reason: "检索到的另一个角度，用来交叉检查",
      source: "library",
    });
  }
  return list;
}

export function tensionNames(
  angle: Angle | undefined,
  custom: Angle[] = [],
): string[] {
  if (!angle) return [];
  return (angle.tensionWith || [])
    .map((id) => getAngle(id, custom)?.name)
    .filter((name): name is string => Boolean(name));
}

export function angleSnapshot(angle: Angle) {
  return {
    name: angle.name,
    plain: angle.plain || angle.definition,
    role: angle.role,
  };
}

export function makeInventedAngle(
  name: string,
  invented: {
    plain?: string;
    appliesWhen?: string;
    failsWhen?: string;
  },
): Angle {
  const clean = String(name || "").trim().slice(0, 40);
  return {
    id: `new:${clean}`,
    name: clean,
    nameEn: clean,
    role: "find_problem",
    definition: String(invented.plain || "").slice(0, 300),
    plain: String(invented.plain || "").slice(0, 240),
    appliesWhen: String(invented.appliesWhen || "").slice(0, 200) || "（未说明）",
    failsWhen: String(invented.failsWhen || "").slice(0, 200) || "（未说明）",
    tags: [],
    tensionWith: [],
    custom: true,
    invented: true,
  };
}
