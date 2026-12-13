import { NextResponse } from "next/server";
import { z } from "zod";
import { shapeError } from "@/lib/contracts";
import { extractJson } from "@/lib/json";
import {
  ContractError,
  parseArguments,
  parseCompose,
  parseFactsRecap,
  parseJudge,
  parseMemory,
  parseSelections,
} from "@/lib/parse";
import type { Angle, FactsRecap, Selection } from "@/lib/types";
import { clampText } from "@/lib/utils";
import {
  buildRepairMessages,
  buildStageMessages,
  type StageMessages,
} from "@/lib/server/prompts";
import {
  completeJson,
  LLMError,
  sseStream,
  type ChatMessage,
} from "@/lib/server/llm";
import { ROLE_LABELS, ROLE_ORDER } from "@/lib/angles";
import type { StageKey } from "@/lib/stages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const STAGES = [
  "facts",
  "select",
  "args",
  "compose",
  "plan",
  "chat",
  "judge",
  "memory",
  "persona",
  "ping",
] as const;

const bodySchema = z.object({
  profile: z.object({
    baseUrl: z.string().min(1).max(500),
    apiKey: z.string().min(1).max(600),
    model: z.string().min(1).max(160),
  }),
  stage: z.enum(STAGES),
  payload: z.record(z.string(), z.unknown()).default({}),
  mode: z.enum(["json", "stream"]).optional(),
});

type Body = z.infer<typeof bodySchema>;

const buckets = new Map<string, { count: number; resetAt: number }>();

function rateLimited(ip: string): boolean {
  const limit = Number(process.env.RATE_LIMIT_PER_5MIN || 120);
  if (!Number.isFinite(limit) || limit <= 0) return false;
  const now = Date.now();
  const bucket = buckets.get(ip);
  if (!bucket || bucket.resetAt < now) {
    buckets.set(ip, { count: 1, resetAt: now + 5 * 60_000 });
    if (buckets.size > 5000) {
      for (const [key, value] of buckets) {
        if (value.resetAt < now) buckets.delete(key);
      }
    }
    return false;
  }
  bucket.count++;
  return bucket.count > limit;
}

function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return request.headers.get("x-real-ip") || "local";
}

function angleMap(payload: Record<string, unknown>): Record<string, Angle> {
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

function selectionsFromPayload(payload: Record<string, unknown>): Selection[] {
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

function parseStageOutput(
  stage: StageKey,
  data: unknown,
  payload: Record<string, unknown>,
): unknown {
  const map = angleMap(payload);
  switch (stage) {
    case "facts":
      return parseFactsRecap(data);
    case "select": {
      return parseSelections(data, map);
    }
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

async function runJsonStage(
  body: Body,
  messages: StageMessages,
  signal: AbortSignal,
): Promise<{ data: unknown; repaired: boolean }> {
  const profile = body.profile;
  const first = await completeJson({
    profile,
    messages: [
      { role: "system", content: messages.system },
      { role: "user", content: messages.user },
    ],
    temperature: messages.temperature,
    maxTokens: messages.maxTokens,
    signal,
    timeoutMs: 60_000,
    retries: 1,
  });

  const attempt = (raw: string): { ok: true; data: unknown } | { ok: false; error: string } => {
    let parsed: unknown;
    try {
      parsed = extractJson(raw);
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
    const shape = shapeError(body.stage, parsed);
    if (shape) return { ok: false, error: shape };
    try {
      return { ok: true, data: parseStageOutput(body.stage, parsed, body.payload) };
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof ContractError
            ? error.message
            : (error as Error)?.message || "解析失败",
      };
    }
  };

  const firstTry = attempt(first.text);
  if (firstTry.ok) return { data: firstTry.data, repaired: false };

  const repairMessages = buildRepairMessages(
    body.stage,
    messages,
    first.text,
    firstTry.error,
  );
  const second = await completeJson({
    profile,
    messages: [
      { role: "system", content: repairMessages.system },
      { role: "user", content: repairMessages.user },
    ],
    temperature: 0,
    maxTokens: repairMessages.maxTokens,
    signal,
    timeoutMs: 60_000,
    retries: 0,
  });

  const secondTry = attempt(second.text);
  if (secondTry.ok) return { data: secondTry.data, repaired: true };

  throw new LLMError(
    "PARSE",
    `模型输出不符合契约：${secondTry.error}`,
  );
}

function jsonError(error: unknown): NextResponse {
  if (error instanceof LLMError) {
    return NextResponse.json(
      { ok: false, error: error.message, code: error.code, status: error.status },
      { status: error.status && error.status >= 400 ? 502 : 400 },
    );
  }
  return NextResponse.json(
    {
      ok: false,
      error: (error as Error)?.message || "服务端处理失败",
      code: "UNKNOWN",
    },
    { status: 500 },
  );
}

export async function POST(request: Request): Promise<Response> {
  const ip = clientIp(request);
  if (rateLimited(ip)) {
    return NextResponse.json(
      { ok: false, error: "请求太频繁了，等几分钟再试", code: "RATE_LIMIT" },
      { status: 429 },
    );
  }

  const length = Number(request.headers.get("content-length") || 0);
  if (length > 512 * 1024) {
    return NextResponse.json(
      { ok: false, error: "请求体太大", code: "TOO_LARGE" },
      { status: 413 },
    );
  }

  let body: Body;
  try {
    body = bodySchema.parse(await request.json());
  } catch {
    return NextResponse.json(
      { ok: false, error: "请求格式不对", code: "BAD_REQUEST" },
      { status: 400 },
    );
  }

  const messages = buildStageMessages(body.stage, body.payload);

  if (body.stage === "chat" && body.mode !== "json") {
    const chatMessages: ChatMessage[] = [
      { role: "system", content: messages.system },
      { role: "user", content: messages.user },
    ];
    const stream = sseStream({
      profile: body.profile,
      messages: chatMessages,
      temperature: messages.temperature,
      maxTokens: messages.maxTokens,
      signal: request.signal,
      timeoutMs: 90_000,
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  }

  try {
    const result = await runJsonStage(body, messages, request.signal);
    return NextResponse.json({
      ok: true,
      data: result.data,
      repaired: result.repaired,
    });
  } catch (error) {
    return jsonError(error);
  }
}
