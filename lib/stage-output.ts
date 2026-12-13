import { ROLE_LABELS, ROLE_ORDER } from "./angles";
import {
  ContractError,
  parseArguments,
  parseCompose,
  parseFactsRecap,
  parseJudge,
  parseMemory,
  parseSelections,
} from "./parse";
import type { Angle, FactsRecap, Selection } from "./types";
import { clampText } from "./utils";
import type { StageKey } from "./stages";

export function angleMap(
  payload: Record<string, unknown>,
): Record<string, Angle> {
  const map: Record<string, Angle> = {};
  const add = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    const row = value as Record<string, unknown>;
    const id = clampText(row.id, 80);
    if (!id) return;
    const role = ROLE_ORDER.includes(row.role as Angle["role"])
      ? (row.role as Angle["role"])
      : (Object.entries(ROLE_LABELS).find(
          ([, label]) => label === String(row.roleLabel || ""),
        )?.[0] as Angle["role"] | undefined) || "find_problem";
    map[id] = {
      id,
      name: clampText(row.name, 40) || id,
      role,
      definition: clampText(row.definition ?? row.plain, 300),
      plain: clampText(row.plain ?? row.definition, 240),
      appliesWhen: clampText(row.appliesWhen, 200),
      failsWhen: clampText(row.failsWhen, 200),
      tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
      tensionWith: Array.isArray(row.tensionWith)
        ? row.tensionWith.map(String)
        : [],
    };
  };
  if (Array.isArray(payload.angles)) payload.angles.forEach(add);
  if (Array.isArray(payload.candidates)) payload.candidates.forEach(add);
  return map;
}

export function selectionsFromPayload(
  payload: Record<string, unknown>,
): Selection[] {
  if (!Array.isArray(payload.selections)) return [];
  return payload.selections.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const modelId = clampText(row.modelId, 80);
    if (!modelId) return [];
    return [
      {
        modelId,
        reason: clampText(row.reason, 120),
        source:
          row.source === "invented" || row.source === "library"
            ? row.source
            : "llm",
      },
    ];
  });
}

export function parseStageOutput(
  stage: StageKey,
  data: unknown,
  payload: Record<string, unknown>,
): unknown {
  const map = angleMap(payload);
  switch (stage) {
    case "facts":
      return parseFactsRecap(data);
    case "select":
      return parseSelections(data, map);
    case "args":
      return { arguments: parseArguments(data, map) };
    case "plan": {
      const facts = parseFactsRecap(data);
      const selections = parseSelections(data, map);
      return { facts, ...selections };
    }
    case "compose": {
      const factsRecap = (() => {
        try {
          return parseFactsRecap(payload.factsRecap);
        } catch {
          return {
            confirmedFacts: [],
            missingInfo: [],
            coreJudgment: "",
          } satisfies FactsRecap;
        }
      })();
      return parseCompose(data, {
        map,
        factsRecap,
        selections: selectionsFromPayload(payload),
        question: clampText(payload.question, 8000),
      });
    }
    case "memory":
      return parseMemory(data);
    case "judge":
      return parseJudge(data);
    case "persona": {
      const row = data as Record<string, unknown>;
      return { persona: clampText(row.persona, 1200) };
    }
    case "ping":
      return { text: clampText((data as { text?: string })?.text, 40) };
    default:
      return data;
  }
}

export { ContractError };
