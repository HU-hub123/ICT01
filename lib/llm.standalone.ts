import { shapeError } from "./contracts";
import { extractJson } from "./json";
import { parseStageOutput } from "./stage-output";
import {
  buildRepairMessages,
  buildStageMessages,
} from "./server/prompts";
import type { ApiProfile } from "./types";
import type { StageKey } from "./stages";

/**
 * 分享版（单文件 HTML）专用的模型调用层。
 *
 * 和 /api/llm 的区别：
 * - 没有服务端，提示词和契约校验、单次修复都在浏览器里做；
 * - 直接请求用户填的 Base URL，所以要求接口允许浏览器跨域（CORS）；
 * - Key 只存在当前浏览器的 localStorage。
 */

export class ClientLLMError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = "ClientLLMError";
    this.code = code;
  }
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

function profileOf(profile: ApiProfile) {
  return {
    baseUrl: profile.baseUrl,
    apiKey: profile.apiKey,
    model: profile.model,
  };
}

function endpointOf(baseUrl: string): string {
  const value = String(baseUrl || "").trim();
  if (!value) throw new ClientLLMError("接口地址不能为空");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ClientLLMError("接口地址不是合法 URL");
  }
  if (!/^https?:$/.test(url.protocol)) {
    throw new ClientLLMError("接口地址必须以 http:// 或 https:// 开头");
  }
  let path = url.pathname.replace(/\/+$/, "");
  if (!/\/chat\/completions$/.test(path)) {
    path = `${path}/chat/completions`;
  }
  url.pathname = path;
  url.search = "";
  url.hash = "";
  return url.toString();
}

function extractContent(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const choices = (data as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || !choices.length) return "";
  const first = choices[0] as Record<string, unknown>;
  const message = first.message as Record<string, unknown> | undefined;
  const content = message?.content ?? first.text ?? first.delta;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) =>
        typeof part === "string"
          ? part
          : typeof (part as { text?: unknown })?.text === "string"
            ? String((part as { text: string }).text)
            : "",
      )
      .join("");
  }
  return "";
}

function friendlyNetworkError(error: unknown): ClientLLMError {
  if (error instanceof ClientLLMError) return error;
  const message = (error as Error)?.message || "未知网络错误";
  if (/failed to fetch|networkerror|load failed/i.test(message)) {
    return new ClientLLMError(
      "浏览器直连失败。可能是这个接口不允许跨域（CORS），或者地址/网络不对；可以换 DeepSeek 这类支持浏览器直连的接口。",
      "CORS",
    );
  }
  return new ClientLLMError(message, "NETWORK");
}

async function requestJson(
  profile: ApiProfile,
  messages: ChatMessage[],
  options: {
    temperature?: number;
    maxTokens?: number;
    signal?: AbortSignal;
    timeoutMs?: number;
  } = {},
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new ClientLLMError("模型响应超时", "TIMEOUT")),
    options.timeoutMs ?? 90_000,
  );
  const onAbort = () => controller.abort(options.signal?.reason);
  options.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const response = await fetch(endpointOf(profile.baseUrl), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${profile.apiKey}`,
      },
      body: JSON.stringify({
        model: profile.model,
        messages,
        temperature: options.temperature ?? 0.3,
        max_tokens: options.maxTokens ?? 2000,
        stream: false,
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new ClientLLMError(
        `接口返回 HTTP ${response.status}${detail ? `：${detail.slice(0, 160)}` : ""}`,
        "HTTP",
      );
    }
    const json = (await response.json()) as unknown;
    const text = extractContent(json).trim();
    if (!text) throw new ClientLLMError("模型返回了空内容", "EMPTY");
    return text;
  } catch (error) {
    if (controller.signal.aborted && options.signal?.aborted) {
      throw new ClientLLMError("请求已取消", "ABORT");
    }
    throw friendlyNetworkError(error);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
  }
}

export async function callStage<T>(
  profile: ApiProfile,
  stage: StageKey,
  payload: Record<string, unknown>,
  options: { signal?: AbortSignal } = {},
): Promise<{ data: T; repaired: boolean }> {
  const messages = buildStageMessages(stage, payload);
  const base: ChatMessage[] = [
    { role: "system", content: messages.system },
    { role: "user", content: messages.user },
  ];
  const first = await requestJson(profile, base, {
    temperature: messages.temperature,
    maxTokens: messages.maxTokens,
    signal: options.signal,
  });

  const attempt = (raw: string): { ok: true; data: unknown } | { ok: false; error: string } => {
    let parsed: unknown;
    try {
      parsed = extractJson(raw);
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
    const shape = shapeError(stage, parsed);
    if (shape) return { ok: false, error: shape };
    try {
      return { ok: true, data: parseStageOutput(stage, parsed, payload) };
    } catch (error) {
      return {
        ok: false,
        error: (error as Error)?.message || "解析失败",
      };
    }
  };

  const firstTry = attempt(first);
  if (firstTry.ok) return { data: firstTry.data as T, repaired: false };

  const repair = buildRepairMessages(stage, messages, first, firstTry.error);
  const second = await requestJson(
    profile,
    [
      { role: "system", content: repair.system },
      { role: "user", content: repair.user },
    ],
    {
      temperature: 0,
      maxTokens: repair.maxTokens,
      signal: options.signal,
    },
  );
  const secondTry = attempt(second);
  if (secondTry.ok) return { data: secondTry.data as T, repaired: true };
  throw new ClientLLMError(`模型输出不符合契约：${secondTry.error}`, "PARSE");
}

export async function streamChat(
  profile: ApiProfile,
  payload: Record<string, unknown>,
  options: {
    signal?: AbortSignal;
    onDelta?: (text: string, full: string) => void;
  } = {},
): Promise<string> {
  const messages = buildStageMessages("chat", payload);
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new ClientLLMError("模型响应超时", "TIMEOUT")),
    90_000,
  );
  const onAbort = () => controller.abort(options.signal?.reason);
  options.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const response = await fetch(endpointOf(profile.baseUrl), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${profile.apiKey}`,
        Accept: "text/event-stream",
      },
      body: JSON.stringify({
        model: profile.model,
        messages: [
          { role: "system", content: messages.system },
          { role: "user", content: messages.user },
        ],
        temperature: messages.temperature,
        max_tokens: messages.maxTokens,
        stream: true,
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new ClientLLMError(
        `接口返回 HTTP ${response.status}${detail ? `：${detail.slice(0, 160)}` : ""}`,
        "HTTP",
      );
    }

    const contentType = response.headers.get("content-type") || "";
    if (!/text\/event-stream/i.test(contentType)) {
      const json = (await response.json()) as unknown;
      const text = extractContent(json).trim();
      if (text) options.onDelta?.(text, text);
      return text;
    }
    if (!response.body) throw new ClientLLMError("没有拿到流式响应", "EMPTY");

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let full = "";
    let done = false;
    while (!done) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const data = trimmed.slice(5).trim();
        if (!data) continue;
        if (data === "[DONE]") {
          done = true;
          break;
        }
        try {
          const json = JSON.parse(data) as {
            choices?: Array<{ delta?: { content?: string }; text?: string }>;
          };
          const delta =
            json.choices?.[0]?.delta?.content ??
            json.choices?.[0]?.text ??
            "";
          if (delta) {
            full += delta;
            options.onDelta?.(delta, full);
          }
        } catch {
          // ignore keep-alive
        }
      }
    }
    return full.trim();
  } catch (error) {
    if (controller.signal.aborted && options.signal?.aborted) {
      throw new ClientLLMError("请求已取消", "ABORT");
    }
    throw friendlyNetworkError(error);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
  }
}

export async function testConnection(profile: ApiProfile): Promise<{
  ok: boolean;
  message: string;
}> {
  try {
    const { data } = await callStage<{ text: string }>(profile, "ping", {});
    return {
      ok: true,
      message: data?.text ? `连接正常（${data.text.slice(0, 20)}）` : "连接正常",
    };
  } catch (error) {
    return {
      ok: false,
      message: (error as Error)?.message || "连接失败",
    };
  }
}

export async function fetchModels(profile: {
  baseUrl: string;
  apiKey: string;
}): Promise<string[]> {
  const chatUrl = endpointOf(profile.baseUrl);
  const modelsUrl = chatUrl.replace(/\/chat\/completions$/, "/models");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(modelsUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${profile.apiKey}`,
        Accept: "application/json",
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new ClientLLMError(
        `这个接口不支持模型列表（HTTP ${response.status}）`,
        "HTTP",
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
    return [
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
  } catch (error) {
    throw friendlyNetworkError(error);
  } finally {
    clearTimeout(timer);
  }
}

export { profileOf };
