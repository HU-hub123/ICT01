import { NextResponse } from "next/server";
import { z } from "zod";
import {
  CLOUD_NOT_CONFIGURED_MESSAGE,
  CloudError,
  SYNC_CODE_PATTERN,
  getSnapshot,
  isCloudConfigured,
  putSnapshot,
  redisRateLimit,
} from "@/lib/server/cloud-store";
import { clientIp } from "@/lib/server/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RATE_LIMIT_WINDOW_SEC = 300;
const RATE_LIMIT_DEFAULT = 120;
// JSON 里的 payload 会被转义，这里给请求体留出余量；真正的 2 MiB 限制在 cloud-store 按字节校验。
const MAX_REQUEST_BYTES = 16 * 1024 * 1024;

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

const codeSchema = z
  .string({
    required_error: "缺少同步口令",
    invalid_type_error: "同步口令格式不对",
  })
  .regex(
    SYNC_CODE_PATTERN,
    "同步口令需为 6–32 位字母、数字、下划线或短横线",
  );

const postSchema = z.object({
  code: codeSchema,
  payload: z
    .string({
      required_error: "缺少备份内容",
      invalid_type_error: "备份内容格式不对",
    })
    .min(1, "备份内容不能为空"),
});

function json(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, { status, headers: NO_STORE_HEADERS });
}

function fail(status: number, error: string, code: string): NextResponse {
  return json({ ok: false, error, code }, status);
}

function cloudErrorResponse(error: unknown): NextResponse {
  if (error instanceof CloudError) {
    return fail(error.status, error.message, error.code);
  }
  // 不把数据库/网络细节返回给客户端，也不在日志里打印 payload。
  return fail(500, "服务端处理失败", "UNKNOWN");
}

function rateLimitPerWindow(): number {
  const value = Number(process.env.RATE_LIMIT_PER_5MIN || RATE_LIMIT_DEFAULT);
  return Number.isFinite(value) && value > 0 ? value : RATE_LIMIT_DEFAULT;
}

export async function POST(request: Request): Promise<Response> {
  const length = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(length) && length > MAX_REQUEST_BYTES) {
    return fail(413, "备份内容太大（上限 2 MiB）", "TOO_LARGE");
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return fail(400, "请求格式不对", "BAD_REQUEST");
  }

  const parsed = postSchema.safeParse(raw);
  if (!parsed.success) {
    return fail(
      400,
      parsed.error.issues[0]?.message || "请求格式不对",
      "BAD_REQUEST",
    );
  }

  const ip = clientIp(request);
  if (
    await redisRateLimit(ip, rateLimitPerWindow(), RATE_LIMIT_WINDOW_SEC)
  ) {
    return fail(429, "请求太频繁了，等几分钟再试", "RATE_LIMIT");
  }

  if (!isCloudConfigured()) {
    return fail(503, CLOUD_NOT_CONFIGURED_MESSAGE, "CLOUD_NOT_CONFIGURED");
  }

  try {
    const updatedAt = await putSnapshot(parsed.data.code, parsed.data.payload);
    return json({ ok: true, updatedAt });
  } catch (error) {
    return cloudErrorResponse(error);
  }
}

export async function GET(request: Request): Promise<Response> {
  const code = new URL(request.url).searchParams.get("code") ?? "";
  const parsed = codeSchema.safeParse(code);
  if (!parsed.success) {
    return fail(
      400,
      parsed.error.issues[0]?.message || "同步口令格式不对",
      "BAD_REQUEST",
    );
  }

  if (!isCloudConfigured()) {
    return fail(503, CLOUD_NOT_CONFIGURED_MESSAGE, "CLOUD_NOT_CONFIGURED");
  }

  try {
    const snapshot = await getSnapshot(parsed.data);
    if (!snapshot) {
      return fail(404, "没有找到这个同步口令对应的备份", "NOT_FOUND");
    }
    return json({
      ok: true,
      code: parsed.data,
      payload: snapshot.payload,
      updatedAt: snapshot.updatedAt,
    });
  } catch (error) {
    return cloudErrorResponse(error);
  }
}
