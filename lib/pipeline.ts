import {
  ANGLE_MAP,
  allAngles,
  angleSnapshot,
  ensureTensionPair,
  retrieveAngles,
  ROLE_LABELS,
  type RetrievedAngle,
} from "./angles";
import { ensureCoreBlocks, sanitizeBlocks } from "./blocks";
import {
  detectDomain,
  domainTendencyLines,
  findDomainProfile,
} from "./domains";
import { deriveFacts, mergeFacts } from "./facts";
import { callStage } from "@/lib/llm";
import type { ComposeResult } from "./parse";
import { situationLines } from "./profile";
import { resolveTier, stagesFor, type StageDef } from "./stages";
import type {
  Angle,
  ApiProfile,
  Argument,
  BiasDiagnosis,
  Block,
  DomainProfile,
  Fact,
  FactsRecap,
  Profile,
  Scene,
  Selection,
  StageStep,
  Version,
} from "./types";
import {
  clampText,
  hostOf,
  nowIso,
  uid,
} from "./utils";

export interface PipelineHooks {
  signal: AbortSignal;
  onStageStart?: (stage: StageDef, index: number, total: number) => void;
  onStageDone?: (stage: StageDef, index: number, durationMs: number) => void;
}

export interface PipelineInput {
  question: string;
  facts: Fact[];
  sessionId: string;
  domain?: string;
  context?: string;
  parentVersionId: string | null;
  versionIndex: number;
  trigger: Version["trigger"];
  api: ApiProfile;
  profile: Profile;
  customAngles: Angle[];
  scene: Scene;
}

function isAbort(error: unknown, signal: AbortSignal): boolean {
  return (
    signal.aborted ||
    (error as Error)?.name === "AbortError" ||
    (error as Error)?.message === "请求已取消"
  );
}

function candidatePayload(candidates: RetrievedAngle[]) {
  return candidates.map(({ angle }) => ({
    id: angle.id,
    name: angle.name,
    role: angle.role,
    roleLabel: ROLE_LABELS[angle.role],
    plain: angle.plain || angle.definition,
    appliesWhen: angle.appliesWhen,
    failsWhen: angle.failsWhen,
    tensionWith: (angle.tensionWith || [])
      .map((id) => ANGLE_MAP[id]?.name)
      .filter((name): name is string => Boolean(name)),
  }));
}

function fallbackSelections(candidates: RetrievedAngle[]): Selection[] {
  return candidates.slice(0, 3).map(({ angle }) => ({
    modelId: angle.id,
    reason: "关键词匹配到的角度",
    source: "library",
    modelSnapshot: angleSnapshot(angle),
  }));
}

function enrichFacts(
  facts: FactsRecap,
  derived: ReturnType<typeof deriveFacts>,
): FactsRecap {
  if (!derived.derivation) return facts;
  return {
    ...facts,
    derived: derived.recap.slice(0, 8),
  };
}

function fallbackCompose(
  question: string,
  facts: FactsRecap,
  selections: Selection[],
  map: Record<string, Angle>,
): ComposeResult {
  const judgment =
    facts.coreJudgment || clampText(question, 50) || "这次判断还没有得出结论";
  const blocks: Block[] = [
    { type: "lead" },
    { type: "facts" },
    {
      type: "callout",
      tone: "risk",
      title: "这一版只能当草稿",
      body: "模型没有给出可验证的反证。先补一条最关键的信息，再点「更新判断」，不要拿这一版直接做决定。",
    },
    { type: "action" },
  ];

  const biasDiagnoses: BiasDiagnosis[] = [];
  for (const selection of selections) {
    const angle = map[selection.modelId];
    if (!angle || angle.role !== "check_bias") continue;
    biasDiagnoses.push({
      angleId: angle.id,
      name: angle.name,
      plain: angle.plain || angle.definition,
      evidence: clampText(question, 80),
      manifestation: angle.appliesWhen,
      question: "如果反过来也成立，你会先改哪一步？",
      confidence: 0.35,
    });
    if (biasDiagnoses.length >= 2) break;
  }

  return {
    structure: "open",
    spine: {
      judgment,
      assumptions: [],
      checkpoints: [],
      action: {
        do: "补一条最能改变结论的信息，再更新判断。",
        stop: "",
        watch: "",
      },
    },
    branches: { open: false, leaning: "", why: "", options: [] },
    blocks: ensureCoreBlocks(blocks),
    biasDiagnoses,
  };
}

export async function runPipeline(
  input: PipelineInput,
  hooks: PipelineHooks,
): Promise<Version> {
  const { api, question, profile, customAngles, scene, context } = input;
  const { signal } = hooks;
  const tier = resolveTier(api);
  const defs = stagesFor(tier);
  const steps: StageStep[] = defs.map((stage, index) => ({
    key: stage.key,
    title: stage.title,
    state: "pending",
    durationMs: 0,
    index: index + 1,
  }));
  let degraded = false;

  const runStage = async <T>(
    index: number,
    task: () => Promise<T>,
  ): Promise<T> => {
    const stage = defs[index];
    steps[index] = { ...steps[index], state: "running" };
    hooks.onStageStart?.(stage, index + 1, defs.length);
    const started = performance.now();
    try {
      const result = await task();
      steps[index] = {
        ...steps[index],
        state: "done",
        durationMs: Math.round(performance.now() - started),
      };
      hooks.onStageDone?.(stage, index + 1, steps[index].durationMs);
      return result;
    } catch (error) {
      steps[index] = {
        ...steps[index],
        state: "error",
        durationMs: Math.round(performance.now() - started),
      };
      hooks.onStageDone?.(stage, index + 1, steps[index].durationMs);
      throw error;
    }
  };

  const derived = deriveFacts(question, input.facts);
  const domainKey = input.domain || detectDomain(question);
  const domainProfile = findDomainProfile(profile, domainKey);
  const domainPayload = domainToPayload(domainProfile);
  const factTexts = input.facts
    .filter((fact) => !fact.computed)
    .map((fact) => fact.text);
  const situation = situationLines(profile, 6);
  const thinking = domainTendencyLines(domainProfile, 4);
  const candidateQuery = [
    question,
    ...factTexts,
    thinking.join(" "),
    profile.summary,
  ]
    .filter(Boolean)
    .join("\n");
  const candidates = retrieveAngles(
    candidateQuery,
    allAngles(customAngles),
    { limit: 8, min: 5 },
  );
  const candidatesForPrompt = candidatePayload(candidates);

  let factsRecap: FactsRecap | null = null;
  let selections: Selection[] = [];
  let invented: Angle[] = [];
  const map: Record<string, Angle> = { ...ANGLE_MAP };
  for (const angle of customAngles) map[angle.id] = angle;

  if (tier === "lite") {
    const plan = await runStage(0, async () => {
      const result = await callStage<{
        facts: FactsRecap;
        selections: Selection[];
        invented: Angle[];
      }>(api, "plan", {
        question,
        context,
        facts: factTexts,
        derived: derived.promptBlock,
        candidates: candidatesForPrompt,
        situation,
        thinking,
        scene,
      }, { signal });
      return result.data;
    });
    factsRecap = enrichFacts(plan.facts, derived);
    selections = plan.selections;
    invented = plan.invented || [];
  } else {
    factsRecap = await runStage(0, async () => {
      const result = await callStage<FactsRecap>(api, "facts", {
        question,
        context,
        facts: factTexts,
        derived: derived.promptBlock,
        situation,
        thinking,
        scene,
      }, { signal });
      return result.data;
    });
    factsRecap = enrichFacts(factsRecap, derived);

    const picked = await runStage(1, async () => {
      const result = await callStage<{
        selections: Selection[];
        invented: Angle[];
      }>(api, "select", {
        question,
        context,
        facts: factTexts,
        derived: derived.promptBlock,
        factsRecap,
        candidates: candidatesForPrompt,
        situation,
        thinking,
        scene,
      }, { signal });
      return result.data;
    });
    selections = picked.selections;
    invented = picked.invented || [];
  }

  for (const angle of invented) map[angle.id] = angle;
  if (selections.length < 2) {
    selections = fallbackSelections(candidates);
    degraded = true;
  }
  selections = cleanSelections(selections);
  selections = ensureTensionPair(selections, map, candidates);
  selections = selections.map((selection) => ({
    ...selection,
    modelSnapshot:
      selection.modelSnapshot ||
      (map[selection.modelId]
        ? angleSnapshot(map[selection.modelId])
        : { name: selection.modelId, plain: "" }),
  }));

  const selectedAngles = selections
    .map((selection) => map[selection.modelId])
    .filter((angle): angle is Angle => Boolean(angle));
  if (!selectedAngles.length) {
    selections = fallbackSelections(candidates);
    degraded = true;
  }

  const argsPayloadAngles = selections.map((selection) => {
    const angle = map[selection.modelId];
    return {
      id: selection.modelId,
      name: angle?.name || selection.modelId,
      role: angle?.role || "find_problem",
      reason: selection.reason,
      plain: angle?.plain || "",
      appliesWhen: angle?.appliesWhen || "",
      failsWhen: angle?.failsWhen || "",
    };
  });

  let args: Argument[] = [];
  const argsStageIndex = tier === "lite" ? 1 : 2;
  try {
    const result = await runStage(argsStageIndex, async () => {
      const response = await callStage<{ arguments: Argument[] }>(
        api,
        "args",
        {
          question,
          context,
          facts: factTexts,
          derived: derived.promptBlock,
          factsRecap,
          angles: argsPayloadAngles,
          situation,
          thinking,
          scene,
        },
        { signal },
      );
      return response.data;
    });
    args = result.arguments || [];
  } catch (error) {
    if (isAbort(error, signal)) throw error;
    degraded = true;
    args = [];
  }

  const composeStageIndex = tier === "lite" ? 2 : 3;
  let composed: ComposeResult;
  try {
    composed = await runStage(composeStageIndex, async () => {
      const response = await callStage<ComposeResult>(api, "compose", {
        question,
        context,
        facts: factTexts,
        derived: derived.promptBlock,
        factsRecap,
        arguments: args.map((argument) => ({
          id: argument.modelId,
          name: map[argument.modelId]?.name || argument.modelId,
          conclusion: argument.conclusion,
          appliesWhen: argument.appliesWhen,
          failsWhen: argument.failsWhen,
        })),
        angles: argsPayloadAngles,
        selections: selections.map((selection) => ({
          modelId: selection.modelId,
          reason: selection.reason,
          source: selection.source,
        })),
        situation,
        thinking,
        scene,
        mode: tier === "lite" ? "lite" : "full",
        domain: domainPayload,
      }, { signal });
      return response.data;
    });
  } catch (error) {
    if (isAbort(error, signal)) throw error;
    degraded = true;
    composed = fallbackCompose(question, factsRecap, selections, map);
  }

  const finalFacts = mergeFacts(input.facts, derived.facts);
  let finalBlocks = ensureCoreBlocks(sanitizeBlocks(composed.blocks)).filter(
    (block) => block.type !== "angles",
  );
  if (
    composed.biasDiagnoses.length > 0 &&
    !finalBlocks.some((block) => block.type === "bias")
  ) {
    const at = finalBlocks.findIndex((block) => block.type === "facts");
    finalBlocks.splice(at >= 0 ? at + 1 : 1, 0, { type: "bias" });
  }
  const today = new Date().toISOString().slice(0, 10);
  const usedMemories = [
    ...profile.situation
      .filter((item) => !item.validUntil || item.validUntil >= today)
      .slice(0, 6)
      .map((item) => ({
        id: item.id,
        kind: item.kind,
        text: item.text,
        source: "manual",
      })),
    ...profile.thinking.slice(0, 6).map((item) => ({
      id: item.id,
      kind: item.category,
      text: item.text,
      source: "auto",
    })),
  ];

  return {
    id: uid("v"),
    index: input.versionIndex,
    parentVersionId: input.parentVersionId,
    createdAt: nowIso(),
    trigger: input.trigger,
    factsSnapshot: {
      entries: finalFacts,
      text: finalFacts.map((fact) => `- ${fact.text}`).join("\n"),
    },
    factsRecap,
    selections,
    arguments: args,
    structure: composed.structure,
    spine: composed.spine,
    blocks: finalBlocks,
    branches: composed.branches,
    biasDiagnoses: composed.biasDiagnoses,
    memoriesUsed: usedMemories,
    steps,
    modelMeta: {
      model: api.model,
      host: hostOf(api.baseUrl),
      tier,
    },
    mode: tier === "lite" ? "lite" : "full",
    degraded,
    domainRef:
      domainProfile.sampleCount > 0 || domainProfile.tendencies.length > 0
        ? {
            key: domainProfile.key,
            label: domainProfile.label,
            summary: domainProfile.summary,
            sampleCount: domainProfile.sampleCount,
          }
        : undefined,
  };
}

function domainToPayload(domain: DomainProfile) {
  return {
    key: domain.key,
    label: domain.label,
    summary: domain.summary,
    sampleCount: domain.sampleCount,
    tendencies: domain.tendencies
      .filter((tendency) => tendency.status !== "retired")
      .slice(0, 4)
      .map((tendency) => ({
        text: tendency.text,
        confidence: tendency.confidence,
        status: tendency.status,
        trend: tendency.trend,
      })),
  };
}

function cleanSelections(value: Selection[]): Selection[] {  const seen = new Set<string>();
  return value.slice(0, 4).flatMap((selection) => {
    const modelId = clampText(selection.modelId, 80);
    if (!modelId || seen.has(modelId)) return [];
    seen.add(modelId);
    return [
      {
        ...selection,
        modelId,
        reason: clampText(selection.reason, 120),
      },
    ];
  });
}
