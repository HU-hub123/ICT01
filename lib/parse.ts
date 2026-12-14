import {
  angleSnapshot,
  makeInventedAngle,
} from "./angles";
import { ensureCoreBlocks, normalizeLayer, sanitizeBlocks } from "./blocks";
import type {
  Angle,
  Argument,
  BiasDiagnosis,
  Branch,
  FactsRecap,
  Layer,
  Selection,
} from "./types";
import { clampNumber, clampText, normalizeKey } from "./utils";

export class ContractError extends Error {
  stage: string;
  constructor(stage: string, message: string) {
    super(message);
    this.name = "ContractError";
    this.stage = stage;
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function strings(value: unknown, max: number, itemMax: number): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const text = clampText(
      typeof item === "string" ? item : record(item).text,
      itemMax,
    );
    if (!text) continue;
    const key = normalizeKey(text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= max) break;
  }
  return out;
}

export function parseFactsRecap(data: unknown): FactsRecap {
  const raw = record(data);
  const confirmedFacts = strings(raw.confirmedFacts ?? raw.facts, 6, 120);
  const missingInfo = strings(raw.missingInfo, 5, 60);
  const coreJudgment = clampText(raw.coreJudgment, 60);
  if (!confirmedFacts.length && !missingInfo.length && !coreJudgment) {
    throw new ContractError("facts", "没有拿到 confirmedFacts / missingInfo / coreJudgment");
  }
  return { confirmedFacts, missingInfo, coreJudgment };
}

export interface SelectionResult {
  selections: Selection[];
  invented: Angle[];
}

export function parseSelections(
  data: unknown,
  map: Record<string, Angle>,
): SelectionResult {
  const raw = record(data);
  const list = Array.isArray(raw.selected)
    ? raw.selected
    : Array.isArray(raw.angles)
      ? raw.angles
      : [];
  const selections: Selection[] = [];
  const invented: Angle[] = [];

  for (const item of list) {
    const row = record(item);
    const modelId = clampText(row.modelId, 80);
    if (!modelId) continue;
    if (selections.some((selection) => selection.modelId === modelId)) continue;

    if (modelId.startsWith("new:") && record(row.invented)) {
      const angle = makeInventedAngle(
        modelId.slice(4),
        record(row.invented) as {
          plain?: string;
          appliesWhen?: string;
          failsWhen?: string;
        },
      );
      if (!angle.name) continue;
      map[angle.id] = angle;
      invented.push(angle);
      selections.push({
        modelId: angle.id,
        reason:
          clampText(row.selectionReason, 120) || "模型临时造的角度",
        source: "invented",
        modelSnapshot: angleSnapshot(angle),
      });
    } else {
      const angle = map[modelId];
      if (!angle) continue;
      selections.push({
        modelId,
        reason: clampText(row.selectionReason, 120) || "适合这次的问题",
        source: "llm",
        modelSnapshot: angleSnapshot(angle),
      });
    }
    if (selections.length >= 4) break;
  }

  if (!selections.length) {
    throw new ContractError("select", "没有选出任何可用角度");
  }
  return { selections, invented };
}

export function parseArguments(
  data: unknown,
  map: Record<string, Angle>,
): Argument[] {
  const raw = record(data);
  const list = Array.isArray(raw.arguments)
    ? raw.arguments
    : Array.isArray(raw.results)
      ? raw.results
      : [];
  const out: Argument[] = [];
  for (const item of list) {
    const row = record(item);
    const modelId = clampText(row.modelId, 80);
    const angle = map[modelId];
    if (!angle || out.some((argument) => argument.modelId === modelId)) continue;

    const conclusion = Array.isArray(row.conclusion)
      ? row.conclusion.slice(0, 4).flatMap((point) => {
          if (typeof point === "string") {
            const text = clampText(point, 300);
            return text ? [{ layer: "inference" as Layer, text }] : [];
          }
          const cell = record(point);
          const text = clampText(cell.text, 300);
          return text
            ? [{ layer: normalizeLayer(cell.layer), text }]
            : [];
        })
      : [];

    out.push({
      modelId,
      conclusion:
        conclusion.length > 0
          ? conclusion
          : [{ layer: "missing", text: "这个角度这一轮没有给出可解析的结论。" }],
      appliesWhen:
        clampText(row.appliesWhen, 120) || angle.appliesWhen,
      failsWhen: clampText(row.failsWhen, 120) || angle.failsWhen,
    });
    if (out.length >= 4) break;
  }
  return out;
}

export function parseBiasDiagnoses(
  value: unknown,
  {
    map,
    question,
  }: {
    map: Record<string, Angle>;
    selections?: Selection[];
    question: string;
  },
): BiasDiagnosis[] {
  const list = Array.isArray(value) ? value : [];
  const out: BiasDiagnosis[] = [];
  const seen = new Set<string>();

  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const row = record(item);
    const angleId = clampText(row.angleId, 80);
    const angle = angleId ? map[angleId] : undefined;
    const customName = clampText(row.name, 40);
    // 角度库里的非偏差角度不能冒充偏差；但模型自己给了公认名字时按自由条目处理。
    if (
      angleId &&
      angle &&
      angle.role !== "check_bias" &&
      !customName
    ) {
      continue;
    }
    const name =
      customName ||
      (angle?.role === "check_bias" ? angle.name : "");
    const evidence = clampText(row.evidence, 120);
    if (!name || !evidence) continue;
    const key = normalizeKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const plain =
      clampText(row.plain, 200) ||
      (angle?.role === "check_bias"
        ? angle.plain || angle.definition
        : "一种这次可能正在发生的判断偏差。");
    const manifestation =
      clampText(row.manifestation, 160) ||
      (angle?.role === "check_bias" ? angle.appliesWhen : plain);
    out.push({
      angleId:
        angle?.role === "check_bias"
          ? angle.id
          : `free:${key.slice(0, 60)}`,
      name,
      plain,
      evidence: evidence || clampText(question, 80),
      manifestation,
      question:
        clampText(row.question, 80) ||
        "如果换成相反的情况，你还会这样选吗？",
      confidence: clampNumber(row.confidence ?? 0.55, 0, 1),
    });
    if (out.length >= 2) break;
  }

  return out;
}

export interface ComposeResult {
  structure: "compare" | "diagnose" | "tradeoff" | "forecast" | "postmortem" | "open";
  spine: {
    judgment: string;
    assumptions: Array<{ text: string; test: string }>;
    checkpoints: Array<{ hypothesis: string; confirm: string; refute: string }>;
    action: { do: string; stop: string; watch: string };
  };
  branches: Branch;
  blocks: ReturnType<typeof sanitizeBlocks>;
  biasDiagnoses: BiasDiagnosis[];
}

export function parseCompose(
  data: unknown,
  {
    map,
    factsRecap,
    selections,
    question,
  }: {
    map: Record<string, Angle>;
    factsRecap: FactsRecap;
    selections: Selection[];
    question: string;
  },
): ComposeResult {
  const raw = record(data);
  const spineSource = record(raw.spine);
  const spineRaw = Object.keys(spineSource).length ? spineSource : raw;
  const judgment =
    clampText(spineRaw.judgment, 60) || factsRecap.coreJudgment;
  if (!judgment) {
    throw new ContractError("compose", "spine.judgment 为空");
  }

  const structureRaw = clampText(raw.structure, 20);
  const structures = [
    "compare",
    "diagnose",
    "tradeoff",
    "forecast",
    "postmortem",
    "open",
  ] as const;
  const structure = (structures as readonly string[]).includes(structureRaw)
    ? (structureRaw as ComposeResult["structure"])
    : "open";

  const assumptions = (Array.isArray(spineRaw.assumptions)
    ? spineRaw.assumptions
    : []
  )
    .slice(0, 3)
    .flatMap((item) => {
      const row = record(item);
      const text = clampText(row.text, 100);
      return text
        ? [{ text, test: clampText(row.test, 120) || "还没写验证方式" }]
        : [];
    });

  const checkpoints = (Array.isArray(spineRaw.checkpoints)
    ? spineRaw.checkpoints
    : []
  )
    .slice(0, 3)
    .flatMap((item) => {
      const row = record(item);
      const hypothesis = clampText(row.hypothesis, 120);
      return hypothesis
        ? [
            {
              hypothesis,
              confirm: clampText(row.confirm, 120),
              refute: clampText(row.refute, 120),
            },
          ]
        : [];
    });

  const actionRaw = record(spineRaw.action);
  const action = {
    do: clampText(actionRaw.do, 120),
    stop: clampText(actionRaw.stop, 120),
    watch: clampText(actionRaw.watch, 60),
  };

  const branchesRaw = record(raw.branches);
  const optionsRaw = Array.isArray(branchesRaw.options)
    ? branchesRaw.options
    : [];
  const options = optionsRaw.slice(0, 4).flatMap((item) => {
    const row = record(item);
    const label = clampText(row.label, 20);
    const how = clampText(row.how, 160);
    if (!label && !how) return [];
    return [
      {
        label,
        how,
        risk: clampText(row.risk, 120),
      },
    ];
  });
  const open =
    branchesRaw.open === true && options.length > 0;
  const branches: Branch = {
    open,
    leaning: open ? clampText(branchesRaw.leaning, 40) : "",
    why: open ? clampText(branchesRaw.why, 100) : "",
    options: open ? options : [],
  };

  const blocks = ensureCoreBlocks(
    sanitizeBlocks(Array.isArray(raw.blocks) ? raw.blocks : []),
  );
  const biasDiagnoses = parseBiasDiagnoses(raw.bias, {
    map,
    selections,
    question,
  });

  return {
    structure,
    spine: { judgment, assumptions, checkpoints, action },
    branches,
    blocks,
    biasDiagnoses,
  };
}

export interface MemoryResult {
  domain: string;
  domainLabel: string;
  parentDomain: string | null;
  domainNote: string;
  background: Array<{
    slot: string;
    fields: Array<{ key: string; label: string; value: string }>;
    evidenceQuote: string;
    summary: string;
  }>;
  situation: Array<{
    text: string;
    kind: "event" | "constraint" | "context";
    validUntil: string | null;
  }>;
  tendencies: Array<{
    axis: string;
    pole: "left" | "right";
    evidenceQuote: string;
    confidence: number;
    text: string;
  }>;
  summary: string;
  thinking: Array<{
    text: string;
    category: "tendency" | "value" | "bias" | "avoidance" | "style";
    evidenceQuote: string;
    confidence: number;
  }>;
}

const SITUATION_KINDS = ["event", "constraint", "context"] as const;
const THINKING_CATEGORIES = [
  "tendency",
  "value",
  "bias",
  "avoidance",
  "style",
] as const;

export function parseMemory(data: unknown): MemoryResult {
  const raw = record(data);
  const legacy = Array.isArray(raw.memories) ? raw.memories : [];
  const situationRaw = Array.isArray(raw.situation)
    ? raw.situation
    : legacy
        .filter((item) => record(item).kind === "background")
        .map((item) => ({ ...record(item), kind: "context" }));
  const thinkingRaw = Array.isArray(raw.thinking)
    ? raw.thinking
    : legacy
        .filter((item) => record(item).kind !== "background")
        .map((item) => ({
          ...record(item),
          category: record(item).kind === "lesson" ? "bias" : "tendency",
          evidenceQuote: "",
        }));
  const situation = situationRaw
    .slice(0, 5)
    .flatMap((item) => {
      const row = record(item);
      const text = clampText(row.text, 120);
      if (!text) return [];
      const kind = (SITUATION_KINDS as readonly string[]).includes(
        String(row.kind),
      )
        ? (row.kind as (typeof SITUATION_KINDS)[number])
        : "context";
      const validUntilRaw = clampText(row.validUntil, 20);
      const validUntil = /^\d{4}-\d{2}-\d{2}$/.test(validUntilRaw)
        ? validUntilRaw
        : null;
      return [{ text, kind, validUntil }];
    });

  const thinking = (Array.isArray(raw.thinking) ? raw.thinking : [])
    .slice(0, 4)
    .flatMap((item) => {
      const row = record(item);
      const text = clampText(row.text, 120);
      const evidenceQuote = clampText(row.evidenceQuote, 100);
      if (!text) return [];
      const category = (THINKING_CATEGORIES as readonly string[]).includes(
        String(row.category),
      )
        ? (row.category as (typeof THINKING_CATEGORIES)[number])
        : "tendency";
      return [
        {
          text,
          category,
          evidenceQuote,
          confidence: clampNumber(row.confidence ?? 0.4, 0, 1),
        },
      ];
    });

  const tendencies = (Array.isArray(raw.tendencies) ? raw.tendencies : [])
    .slice(0, 5)
    .flatMap((item) => {
      const row = record(item);
      const axis = clampText(row.axis, 40);
      const evidenceQuote = clampText(row.evidenceQuote, 100);
      const pole =
        row.pole === "left" || row.pole === "right"
          ? (row.pole as "left" | "right")
          : null;
      if (!axis || !pole || !evidenceQuote) return [];
      return [
        {
          axis,
          pole,
          evidenceQuote,
          confidence: clampNumber(row.confidence ?? 0.4, 0.2, 0.9),
          text: clampText(row.text, 120),
        },
      ];
    });

  const parentDomainRaw = clampText(raw.parentDomain, 80);
  const background = (Array.isArray(raw.background) ? raw.background : [])
    .slice(0, 6)
    .flatMap((item) => {
      const row = record(item);
      const slot = clampText(row.slot, 30);
      if (!slot) return [];
      const fields = (Array.isArray(row.fields) ? row.fields : [])
        .slice(0, 8)
        .flatMap((field) => {
          if (!field || typeof field !== "object") return [];
          const ref = field as Record<string, unknown>;
          const key = clampText(ref.key, 30);
          const value = clampText(ref.value, 100);
          if (!key || !value) return [];
          return [
            {
              key,
              label: clampText(ref.label, 20),
              value,
            },
          ];
        });
      if (!fields.length) return [];
      return [
        {
          slot,
          fields,
          evidenceQuote: clampText(row.evidenceQuote, 100),
          summary: clampText(row.summary, 180),
        },
      ];
    });
  return {
    domain: clampText(raw.domain, 80),
    domainLabel: clampText(raw.domainLabel, 40),
    parentDomain: parentDomainRaw || null,
    domainNote: clampText(raw.domainNote, 160),
    background,
    situation,
    tendencies,
    thinking,
    summary: clampText(raw.summary, 500),
  };
}

export interface JudgeResult {
  verdict: "none" | "clarify" | "update_facts" | "challenge" | "manual";
  confidence: number;
  reason: string;
  factDelta: Array<{
    text: string;
    kind: "fact" | "constraint" | "number" | "date" | "correction" | "preference";
    material: boolean;
  }>;
  challenge: {
    target: string;
    claim: string;
    wouldChange: "facts" | "angle" | "conclusion" | "action" | "none";
  } | null;
  clarifyingQuestion: string;
}

const VERDICTS = ["none", "clarify", "update_facts", "challenge", "manual"] as const;
const FACT_KINDS = [
  "fact",
  "constraint",
  "number",
  "date",
  "correction",
  "preference",
] as const;

export function parseJudge(data: unknown): JudgeResult {
  const raw = record(data);
  const verdict = (VERDICTS as readonly string[]).includes(String(raw.verdict))
    ? (raw.verdict as JudgeResult["verdict"])
    : "none";
  const factDelta = (Array.isArray(raw.factDelta) ? raw.factDelta : [])
    .slice(0, 4)
    .flatMap((item) => {
      const row = record(item);
      const text = clampText(row.text, 200);
      if (!text) return [];
      return [
        {
          text,
          kind: (FACT_KINDS as readonly string[]).includes(String(row.kind))
            ? (row.kind as (typeof FACT_KINDS)[number])
            : ("fact" as const),
          material: row.material !== false,
        },
      ];
    });
  const challengeRaw = record(raw.challenge);
  const challengeText = clampText(challengeRaw.claim, 200);
  const wouldChangeRaw = String(challengeRaw.wouldChange || "none");
  const wouldChange = (
    ["facts", "angle", "conclusion", "action", "none"].includes(wouldChangeRaw)
      ? wouldChangeRaw
      : "none"
  ) as "facts" | "angle" | "conclusion" | "action" | "none";

  return {
    verdict,
    confidence: clampNumber(raw.confidence ?? 0.5, 0, 1),
    reason: clampText(raw.reason, 40),
    factDelta,
    challenge: challengeText
      ? {
          target: clampText(challengeRaw.target, 120),
          claim: challengeText,
          wouldChange,
        }
      : null,
    clarifyingQuestion: clampText(raw.clarifyingQuestion, 60),
  };
}
