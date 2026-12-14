import { NextResponse } from "next/server";
import { z } from "zod";
import { shapeError } from "@/lib/contracts";
import { extractJson } from "@/lib/json";
import { ContractError } from "@/lib/parse";
import { parseStageOutput } from "@/lib/stage-output";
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
import type { StageKey } from "@/lib/stages";
import { clampText } from "@/lib/utils";
import { researchWeb } from "@/lib/server/research";
import { clientIp, rateLimited } from "@/lib/server/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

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
  "research",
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
      {
        status: error.status && error.status >= 400 ? 502 : 400,
        headers: CORS_HEADERS,
      },
    );
  }
  return NextResponse.json(
    {
      ok: false,
      error: (error as Error)?.message || "服务端处理失败",
      code: "UNKNOWN",
    },
    { status: 500, headers: CORS_HEADERS },
  );
}

export async function POST(request: Request): Promise<Response> {
  const ip = clientIp(request);
  if (rateLimited(ip, Number(process.env.RATE_LIMIT_PER_5MIN || 120))) {
    return NextResponse.json(
      { ok: false, error: "请求太频繁了，等几分钟再试", code: "RATE_LIMIT" },
      { status: 429, headers: CORS_HEADERS },
    );
  }

  const length = Number(request.headers.get("content-length") || 0);
  if (length > 512 * 1024) {
    return NextResponse.json(
      { ok: false, error: "请求体太大", code: "TOO_LARGE" },
      { status: 413, headers: CORS_HEADERS },
    );
  }

  let body: Body;
  try {
    body = bodySchema.parse(await request.json());
  } catch {
    return NextResponse.json(
      { ok: false, error: "请求格式不对", code: "BAD_REQUEST" },
      { status: 400, headers: CORS_HEADERS },
    );
  }

  if (body.stage === "research") {
    const research = await researchWeb(
      body.profile,
      clampText(body.payload.question, 8000),
      request.signal,
    );
    return NextResponse.json(
      { ok: true, data: research },
      { headers: CORS_HEADERS },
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
        ...CORS_HEADERS,
      },
    });
  }

  try {
    const result = await runJsonStage(body, messages, request.signal);
    return NextResponse.json({
      ok: true,
      data: result.data,
      repaired: result.repaired,
    }, { headers: CORS_HEADERS });
  } catch (error) {
    return jsonError(error);
  }
}
