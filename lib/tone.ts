import type { Scene } from "./types";

const SCENE_WORDS: Record<Exclude<Scene, "neutral">, string[]> = {
  life: [
    "回家",
    "父母",
    "爸妈",
    "家人",
    "对象",
    "恋爱",
    "分手",
    "结婚",
    "朋友",
    "过年",
    "元旦",
    "假期",
    "放假",
    "搬家",
    "旅行",
    "旅游",
    "情绪",
    "焦虑",
    "难过",
    "开心",
    "孤独",
    "宿舍",
    "室友",
    "喜欢",
  ],
  study: [
    "考研",
    "保研",
    "考试",
    "高数",
    "c语言",
    "C语言",
    "绩点",
    "论文",
    "升学",
    "专业",
    "大学",
    "学校",
    "课程",
    "老师",
    "读研",
    "博士",
    "期末",
    "寒假",
    "暑假",
  ],
  career: [
    "工作",
    "辞职",
    "跳槽",
    "老板",
    "同事",
    "加班",
    "薪资",
    "工资",
    "创业",
    "项目",
    "客户",
    "职业",
    "就业",
    "面试",
    "offer",
    "实习",
    "转正",
    "升职",
  ],
  finance: [
    "投资",
    "基金",
    "股票",
    "买房",
    "房贷",
    "预算",
    "收入",
    "存款",
    "保险",
    "理财",
    "亏",
    "赚",
    "成本",
    "客单价",
    "留存",
  ],
};

export const SCENE_LABELS: Record<Scene, string> = {
  life: "生活 / 情感",
  study: "学业 / 升学",
  career: "职业 / 工作",
  finance: "钱 / 数字",
  neutral: "综合",
};

export function detectScene(...texts: Array<string | null | undefined>): Scene {
  const text = texts.filter(Boolean).join("\n");
  if (!text.trim()) return "neutral";
  const scores: Record<Exclude<Scene, "neutral">, number> = {
    life: 0,
    study: 0,
    career: 0,
    finance: 0,
  };
  for (const [scene, words] of Object.entries(SCENE_WORDS) as Array<
    [Exclude<Scene, "neutral">, string[]]
  >) {
    for (const word of words) {
      if (text.includes(word)) scores[scene] += 1;
    }
  }
  // “回家 / 家人”这类信号权重更高：生活类判断最需要换语气。
  if (/回家|爸妈|父母|家人|对象|分手|结婚/.test(text)) scores.life += 2;

  const ranked = (Object.entries(scores) as Array<
    [Exclude<Scene, "neutral">, number]
  >).sort((a, b) => b[1] - a[1]);
  if (ranked[0][1] === 0) return "neutral";
  if (ranked[0][1] === ranked[1][1]) {
    if (scores.life >= scores.study && scores.life >= scores.career) {
      return "life";
    }
    return ranked[0][0];
  }
  return ranked[0][0];
}

const HYPOTHETICAL = /(如果|假如|要是|万一|假设|倘若|的话)/;

const DECISION_PATTERNS: Array<RegExp> = [
  /(?:我)?(?:最后|还是|已经|决定了|想好了)?\s*(?:决定|选择|选)(?:了|下来|好)?\s*([^，。！？,.!?\n]{1,30})/,
  /(?:我)?(?:已经|最后|还是)?\s*(?:辞职|入职|报名|放弃|分手|结婚|搬家|退学|接了|拒了|去了|留了|定了)/,
  /(?:定下来了|不纠结了|想清楚了|就这么定了)/,
];

export interface DecisionSignal {
  made: boolean;
  choice: string;
}

export function detectDecisionMade(text: string): DecisionSignal {
  const source = String(text || "").trim();
  if (!source) return { made: false, choice: "" };
  // 带问号、或在问“要不要/该不该”的，是在咨询，不是在宣布决定。
  if (/[?？]$/.test(source) || /(要不要|该不该|是不是|好不好|行不行|选哪个|怎么选)/.test(source)) {
    return { made: false, choice: "" };
  }

  for (const pattern of DECISION_PATTERNS) {
    const match = pattern.exec(source);
    if (!match) continue;
    const before = source.slice(Math.max(0, (match.index ?? 0) - 8), match.index ?? 0);
    if (HYPOTHETICAL.test(before)) continue;
    const choice = (match[1] || "").replace(/^[，,。.\s]+/, "").trim();
    return { made: true, choice: choice.slice(0, 30) };
  }
  return { made: false, choice: "" };
}

export function scenePromptHint(scene: Scene): string {
  switch (scene) {
    case "life":
      return "这是生活/情感类判断。先接住处境，语气自然一点；可以认可他做得对的地方，但不要替他把情绪说满。";
    case "study":
      return "这是学业/升学类判断。先把时间线和硬约束说清楚，再谈取舍；语气温和，但不替他做决定。";
    case "career":
      return "这是职业类判断。把选项、代价、可逆性说清楚，语气克制、具体。";
    case "finance":
      return "这是钱和数字类判断。数字必须有来源，语气克制，不煽情，不承诺收益。";
    default:
      return "按问题本身的性质组织语言。";
  }
}
