import { ensureCoreBlocks, sanitizeBlocks } from "./blocks";
import { detectDomain } from "./domains";
import { sanitizeFacts } from "./facts";
import { detectScene } from "./tone";
import type {
  Argument,
  AssumptionVerdict,
  BiasDiagnosis,
  Branch,
  ChatMessage,
  FactsRecap,
  Review,
  Selection,
  Session,
  StageStep,
  Version,
} from "./types";
import { clampNumber, clampText, nowIso, uid } from "./utils";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function strings(value: unknown, max: number, itemMax: number): string[] {
  return list(value)
    .map((item) =>
      clampText(
        typeof item === "string" ? item : record(item).text,
        itemMax,
      ),
    )
    .filter(Boolean)
    .slice(0, max);
}

function sanitizeFactsRecap(value: unknown): FactsRecap {
  const row = record(value);
  return {
    confirmedFacts: strings(row.confirmedFacts, 6, 120),
    missingInfo: strings(row.missingInfo, 5, 60),
    coreJudgment: clampText(row.coreJudgment, 60),
    derived: strings(row.derived, 10, 120),
  };
}

function sanitizeSelections(value: unknown): Selection[] {
  return list(value)
    .slice(0, 4)
    .flatMap((item) => {
      const row = record(item);
      const modelId = clampText(row.modelId, 80);
      if (!modelId) return [];
      const snapshot = record(row.modelSnapshot);
      return [
        {
          modelId,
          reason: clampText(row.reason, 120),
          source:
            row.source === "library" || row.source === "invented"
              ? row.source
              : "llm",
          modelSnapshot: snapshot.name
            ? {
                name: clampText(snapshot.name, 40),
                plain: clampText(snapshot.plain, 240),
              }
            : undefined,
        },
      ];
    });
}

function sanitizeArguments(value: unknown): Argument[] {
  return list(value)
    .slice(0, 4)
    .flatMap((item) => {
      const row = record(item);
      const modelId = clampText(row.modelId, 80);
      if (!modelId) return [];
      const conclusion = list(row.conclusion)
        .slice(0, 4)
        .flatMap((point) => {
          if (typeof point === "string") {
            const text = clampText(point, 300);
            return text ? [{ layer: "inference" as const, text }] : [];
          }
          const cell = record(point);
          const text = clampText(cell.text, 300);
          const layer = ["fact", "inference", "assumption", "missing", "example_number"].includes(
            String(cell.layer),
          )
            ? (cell.layer as Argument["conclusion"][number]["layer"])
            : "inference";
          return text ? [{ layer, text }] : [];
        });
      return [
        {
          modelId,
          conclusion,
          appliesWhen: clampText(row.appliesWhen, 200),
          failsWhen: clampText(row.failsWhen, 200),
        },
      ];
    });
}

function sanitizeBranch(value: unknown): Branch {
  const row = record(value);
  const options = list(row.options)
    .slice(0, 4)
    .flatMap((item) => {
      const option = record(item);
      const label = clampText(option.label, 20);
      const how = clampText(option.how, 160);
      if (!label && !how) return [];
      return [{ label, how, risk: clampText(option.risk, 120) }];
    });
  const open = row.open === true && options.length > 0;
  return {
    open,
    leaning: open ? clampText(row.leaning, 40) : "",
    why: open ? clampText(row.why, 100) : "",
    options: open ? options : [],
  };
}

function sanitizeBias(value: unknown): BiasDiagnosis[] {
  return list(value)
    .slice(0, 2)
    .flatMap((item) => {
      const row = record(item);
      const angleId = clampText(row.angleId, 80);
      const name = clampText(row.name, 40);
      if (!angleId || !name) return [];
      return [
        {
          angleId,
          name,
          plain: clampText(row.plain, 200),
          evidence: clampText(row.evidence, 120),
          manifestation: clampText(row.manifestation, 160),
          question: clampText(row.question, 80),
          confidence: clampNumber(row.confidence ?? 0.5, 0, 1),
        },
      ];
    });
}

function sanitizeSteps(value: unknown): StageStep[] {
  return list(value)
    .slice(0, 8)
    .flatMap((item, index) => {
      const row = record(item);
      const key = clampText(row.key, 40);
      if (!key) return [];
      return [
        {
          key,
          title: clampText(row.title, 40) || key,
          durationMs: clampNumber(row.durationMs ?? 0, 0, 10 * 60_000),
          state: ["pending", "running", "done", "error"].includes(
            String(row.state),
          )
            ? (row.state as StageStep["state"])
            : "done",
          index: clampNumber(row.index ?? index + 1, 1, 20),
        },
      ];
    });
}

function sanitizeResearch(value: unknown): Version["research"] {
  if (!value || typeof value !== "object") return undefined;
  const row = record(value);
  const summary = clampText(row.summary, 900);
  const sources = list(row.sources)
    .slice(0, 5)
    .flatMap((item) => {
      const ref = record(item);
      const url = clampText(ref.url, 500);
      if (!/^https?:\/\//i.test(url)) return [];
      return [
        {
          title: clampText(ref.title, 120) || "来源",
          url,
          snippet: clampText(ref.snippet, 300),
        },
      ];
    });
  if (!summary && !sources.length) return undefined;
  return {
    summary,
    sources,
    provider: ["deepseek", "anthropic", "openai", "gemini"].includes(
      String(row.provider),
    )
      ? (row.provider as NonNullable<Version["research"]>["provider"])
      : "deepseek",
  };
}

export function sanitizeVersion(value: unknown): Version | null {
  if (!value || typeof value !== "object") return null;
  const row = record(value);
  const id = clampText(row.id, 80) || uid("v");
  const index = clampNumber(row.index ?? 1, 1, 999);
  const factsSnapshot = record(row.factsSnapshot);
  const spine = record(row.spine);
  const action = record(spine.action);
  const structures = [
    "compare",
    "diagnose",
    "tradeoff",
    "forecast",
    "postmortem",
    "open",
  ];
  const trigger = record(row.trigger);
  const modelMeta = record(row.modelMeta);

  return {
    id,
    index,
    parentVersionId:
      typeof row.parentVersionId === "string" ? row.parentVersionId : null,
    createdAt: clampText(row.createdAt, 40) || nowIso(),
    trigger: {
      type: ["initial", "manual", "user_message", "review"].includes(
        String(trigger.type),
      )
        ? (trigger.type as Version["trigger"]["type"])
        : "initial",
      messageId:
        typeof trigger.messageId === "string" ? trigger.messageId : null,
      reason: clampText(trigger.reason, 60),
    },
    factsSnapshot: {
      entries: sanitizeFacts(factsSnapshot.entries),
      text: clampText(factsSnapshot.text, 4000),
    },
    factsRecap: sanitizeFactsRecap(row.factsRecap),
    selections: sanitizeSelections(row.selections),
    arguments: sanitizeArguments(row.arguments),
    structure: structures.includes(String(row.structure))
      ? (row.structure as Version["structure"])
      : "open",
    spine: {
      judgment: clampText(spine.judgment, 80),
      assumptions: list(spine.assumptions)
        .slice(0, 3)
        .flatMap((item) => {
          const assumption = record(item);
          const text = clampText(assumption.text, 100);
          return text
            ? [{ text, test: clampText(assumption.test, 120) }]
            : [];
        }),
      checkpoints: list(spine.checkpoints)
        .slice(0, 3)
        .flatMap((item) => {
          const checkpoint = record(item);
          const hypothesis = clampText(checkpoint.hypothesis, 120);
          return hypothesis
            ? [
                {
                  hypothesis,
                  confirm: clampText(checkpoint.confirm, 120),
                  refute: clampText(checkpoint.refute, 120),
                },
              ]
            : [];
        }),
      action: {
        do: clampText(action.do, 120),
        stop: clampText(action.stop, 120),
        watch: clampText(action.watch, 60),
      },
    },
    blocks: ensureCoreBlocks(sanitizeBlocks(row.blocks)),
    branches: sanitizeBranch(row.branches),
    biasDiagnoses: sanitizeBias(row.biasDiagnoses),
    research: sanitizeResearch(row.research),
    memoriesUsed: list(row.memoriesUsed)
      .slice(0, 10)
      .flatMap((item) => {
        const memory = record(item);
        const text = clampText(memory.text, 200);
        if (!text) return [];
        return [
          {
            id: clampText(memory.id, 80) || uid("mem"),
            kind: clampText(memory.kind, 20) || "background",
            text,
            source: clampText(memory.source, 20) || "auto",
          },
        ];
      }),
    steps: sanitizeSteps(row.steps),
    modelMeta: {
      model: clampText(modelMeta.model, 120),
      host: clampText(modelMeta.host, 200),
      tier: ["auto", "strong", "standard", "lite"].includes(
        String(modelMeta.tier),
      )
        ? (modelMeta.tier as Version["modelMeta"]["tier"])
        : undefined,
    },
    mode: row.mode === "lite" ? "lite" : "full",
    degraded: row.degraded === true,
    domainRef: (() => {
      const ref = record(row.domainRef);
      const key = clampText(ref.key, 80);
      if (!key) return undefined;
      return {
        key,
        label: clampText(ref.label, 40) || key,
        summary: clampText(ref.summary, 500),
        sampleCount: clampNumber(ref.sampleCount ?? 0, 0, 10_000),
      };
    })(),
  };
}

export function sanitizeChatMessage(value: unknown): ChatMessage | null {
  if (!value || typeof value !== "object") return null;
  const row = record(value);
  const type = ["user", "bot", "sys", "progress", "error"].includes(
    String(row.type),
  )
    ? (row.type as ChatMessage["type"])
    : null;
  if (!type) return null;
  const text = clampText(row.text, 8000);
  if (!text && type !== "progress") return null;
  return {
    id: clampText(row.id, 80) || uid("m"),
    type,
    at: clampText(row.at, 40) || nowIso(),
    text,
    status: ["running", "done", "aborted", "error"].includes(
      String(row.status),
    )
      ? (row.status as ChatMessage["status"])
      : undefined,
    action: ["rerun", "settings", "update", "dismiss", "retry"].includes(
      String(row.action),
    )
      ? (row.action as ChatMessage["action"])
      : null,
    versionId:
      typeof row.versionId === "string" ? row.versionId : null,
    interrupted: row.interrupted === true,
    research: sanitizeResearch(row.research),
    stages: list(row.stages)
      .slice(0, 8)
      .flatMap((item) => {
        const stage = record(item);
        const key = clampText(stage.key, 40);
        if (!key) return [];
        return [
          {
            key,
            title: clampText(stage.title, 40),
            state: ["pending", "running", "done", "error"].includes(
              String(stage.state),
            )
              ? (stage.state as "pending" | "running" | "done" | "error")
              : "done",
            index: clampNumber(stage.index ?? 1, 1, 20),
            durationMs: clampNumber(stage.durationMs ?? 0, 0, 10 * 60_000),
          },
        ];
      }),
  };
}

function sanitizeReview(value: unknown): Review | undefined {
  if (!value || typeof value !== "object") return undefined;
  const row = record(value);
  const reviewedAt = clampText(row.reviewedAt, 40) || nowIso();
  const assumptions = list(row.assumptions)
    .slice(0, 3)
    .flatMap((item) => {
      const assumption = record(item);
      const text = clampText(assumption.text, 120);
      if (!text) return [];
      const verdict: AssumptionVerdict = [
        "confirmed",
        "overturned",
        "unverified",
      ].includes(String(assumption.verdict))
        ? (assumption.verdict as AssumptionVerdict)
        : "unverified";
      return [{ text, verdict }];
    });
  // 兼容旧版：overturnedAssumptions / confirmedAssumptions 两个字符串数组
  const legacyOverturned = strings(row.overturnedAssumptions, 5, 120);
  const legacyConfirmed = strings(row.confirmedAssumptions, 5, 120);
  if (!assumptions.length && (legacyOverturned.length || legacyConfirmed.length)) {
    for (const text of legacyOverturned) {
      assumptions.push({ text, verdict: "overturned" });
    }
    for (const text of legacyConfirmed) {
      assumptions.push({ text, verdict: "confirmed" });
    }
  }
  return {
    actualOutcome: clampText(row.actualOutcome, 1000),
    assumptions: assumptions.slice(0, 3),
    lesson: clampText(row.lesson, 300),
    reviewedAt,
    reviewedVersionId: clampText(row.reviewedVersionId, 80),
  };
}

export function sanitizeSession(value: unknown): Session | null {
  if (!value || typeof value !== "object") return null;
  const row = record(value);
  const id = clampText(row.id, 80);
  const question = clampText(row.question, 8000);
  if (!id || !question) return null;
  const versions = list(row.versions)
    .map(sanitizeVersion)
    .filter((version): version is Version => Boolean(version))
    .sort((a, b) => a.index - b.index);
  const currentVersionId =
    versions.find((version) => version.id === row.currentVersionId)?.id ||
    versions.at(-1)?.id ||
    null;
  return {
    id,
    question,
    title: clampText(row.title, 60) || question.slice(0, 40),
    createdAt: clampText(row.createdAt, 40) || nowIso(),
    updatedAt: clampText(row.updatedAt, 40) || nowIso(),
    scene: ["life", "study", "career", "finance", "neutral"].includes(
      String(row.scene),
    )
      ? (row.scene as Session["scene"])
      : detectScene(question),
    domain:
      typeof row.domain === "string" && row.domain
        ? row.domain
        : detectDomain(question),
    facts: sanitizeFacts(row.facts),
    chat: list(row.chat)
      .map(sanitizeChatMessage)
      .filter((message): message is ChatMessage => Boolean(message)),
    versions,
    currentVersionId,
    baseVersionId: null,
    pendingUpdate: null,
    review: sanitizeReview(row.review),
    deletedAt: typeof row.deletedAt === "string" ? row.deletedAt : null,
  };
}
