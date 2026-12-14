import { NextResponse } from "next/server";
import { z } from "zod";
import {
  LLMError,
  modelsUrlFromChat,
  normalizeBaseUrl,
} from "@/lib/server/llm";
import { clientIp, rateLimited } from "@/lib/server/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

const bodySchema = z.object({
  profile: z.object({
    baseUrl: z.string().min(1).max(500),
    apiKey: z.string().min(1).max(600),
  }),
});

export async function POST(request: Request): Promise<Response> {
  const ip = clientIp(request);
  if (rateLimited(ip, Number(process.env.RATE_LIMIT_PER_5MIN || 120))) {
    return NextResponse.json(
      { ok: false, error: "请求太频繁了，等几分钟再试", code: "RATE_LIMIT" },
      { status: 429, headers: CORS_HEADERS },
    );
  }

  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await request.json());
  } catch {
    return NextResponse.json(
      { ok: false, error: "请求格式不对", code: "BAD_REQUEST" },
      { status: 400, headers: CORS_HEADERS },
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new LLMError("TIMEOUT", "获取模型列表超时")),
    15_000,
  );
  const onAbort = () => controller.abort(request.signal.reason);
  request.signal.addEventListener("abort", onAbort, { once: true });

  try {
    const chatUrl = normalizeBaseUrl(body.profile.baseUrl);
    const endpoint = modelsUrlFromChat(chatUrl);
    const response = await fetch(endpoint, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${body.profile.apiKey}`,
        Accept: "application/json",
      },
      signal: controller.signal,
      cache: "no-store",
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      return NextResponse.json(
        {
          ok: false,
          error: `这个接口不支持模型列表（HTTP ${response.status}）${
            detail ? `：${detail.slice(0, 120)}` : ""
          }`,
          code: "HTTP",
        },
        { status: 502, headers: CORS_HEADERS },
      );
    }

    const json = (await response.json()) as {
      data?: unknown;
      models?: unknown;
    };
    const rows = Array.isArray(json.data)
      ? json.data
      : Array.isArray(json.models)
        ? json.models
        : [];
    const models = [
      ...new Set(
        rows
          .map((item) => {
            if (typeof item === "string") return item;
            if (item && typeof item === "object") {
              const id = (item as { id?: unknown }).id;
              return typeof id === "string" ? id : "";
            }
            return "";
          })
          .map((id) => id.trim())
          .filter(Boolean),
      ),
    ].slice(0, 200);

    return NextResponse.json({ ok: true, models }, { headers: CORS_HEADERS });
  } catch (error) {
    if (error instanceof LLMError) {
      const status =
        error.code === "BAD_URL" || error.code === "PRIVATE_URL" ? 400 : 502;
      return NextResponse.json(
        { ok: false, error: error.message, code: error.code },
        { status },
      );
    }
    const message =
      controller.signal.aborted
        ? "获取模型列表超时"
        : `连不上接口：${(error as Error)?.message || "未知错误"}`;
    return NextResponse.json(
      { ok: false, error: message, code: "NETWORK" },
      { status: 502, headers: CORS_HEADERS },
    );
  } finally {
    clearTimeout(timer);
    request.signal.removeEventListener("abort", onAbort);
  }
}
