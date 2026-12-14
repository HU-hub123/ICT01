import type { ApiProfile } from "../types";

export class LLMError extends Error {
  code:
    | "BAD_URL"
    | "PRIVATE_URL"
    | "HTTP"
    | "EMPTY"
    | "PARSE"
    | "TIMEOUT"
    | "ABORT"
    | "NETWORK";
  status?: number;
  retryable: boolean;

  constructor(
    code: LLMError["code"],
    message: string,
    options: { status?: number; retryable?: boolean } = {},
  ) {
    super(message);
    this.name = "LLMError";
    this.code = code;
    this.status = options.status;
    this.retryable = options.retryable ?? false;
  }
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface CompletionOptions {
  profile: Pick<ApiProfile, "baseUrl" | "apiKey" | "model">;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
  retries?: number;
}

export interface CompletionResult {
  text: string;
  usage?: unknown;
}

function privateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) {
    return true;
  }
  if (/^169\.254\./.test(host)) return true;
  const match = host.match(/^172\.(\d{1,3})\./);
  if (match) {
    const second = Number(match[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

export function normalizeBaseUrl(raw: string): string {
  const value = String(raw || "").trim();
  if (!value) {
    throw new LLMError("BAD_URL", "接口地址不能为空");
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new LLMError("BAD_URL", "接口地址不是合法 URL");
  }
  if (!/^https?:$/.test(url.protocol)) {
    throw new LLMError("BAD_URL", "接口地址必须以 http:// 或 https:// 开头");
  }
  if (url.username || url.password) {
    throw new LLMError("BAD_URL", "接口地址里不要放账号密码");
  }
  const allowPrivate =
    process.env.ALLOW_PRIVATE_ENDPOINTS === "1" ||
    process.env.NODE_ENV !== "production";
  if (!allowPrivate && privateHost(url.hostname)) {
    throw new LLMError(
      "PRIVATE_URL",
      "生产环境默认不允许访问内网地址；本地模型请设置 ALLOW_PRIVATE_ENDPOINTS=1",
    );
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

export function hostOf(raw: string): string {
  try {
    return new URL(raw).hostname;
  } catch {
    return "";
  }
}

/**
 * 从 /chat/completions 推出同源的 /models 地址，用于“获取可用模型”。
 */
export function modelsUrlFromChat(chatUrl: string): string {
  return chatUrl.replace(/\/chat\/completions$/, "/models");
}

type ApiFormat = "openai" | "anthropic" | "gemini";

function apiFormat(raw: string): ApiFormat {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "openai";
  }
  const host = url.hostname.toLowerCase();
  const path = url.pathname.replace(/\/+$/, "");
  if (
    host === "api.anthropic.com" ||
    /\/anthropic\/v1$/i.test(path) ||
    /\/anthropic$/i.test(path)
  ) {
    return "anthropic";
  }
  if (
    host === "generativelanguage.googleapis.com" &&
    !/\/openai$/i.test(path)
  ) {
    return "gemini";
  }
  return "openai";
}

function resolveTarget(profile: Pick<ApiProfile, "baseUrl" | "model">): {
  format: ApiFormat;
  url: string;
} {
  // 先走一遍校验：协议、内网限制、账号密码。
  normalizeBaseUrl(profile.baseUrl);
  const raw = new URL(profile.baseUrl.trim());
  const format = apiFormat(profile.baseUrl);
  if (format === "openai") {
    return { format, url: normalizeBaseUrl(profile.baseUrl) };
  }
  if (format === "anthropic") {
    let path = raw.pathname.replace(/\/+$/, "");
    if (/\/v1$/i.test(path)) {
      path = `${path}/messages`;
    } else if (!/\/messages$/i.test(path)) {
      path = `${path}/v1/messages`;
    }
    raw.pathname = path;
    raw.search = "";
    raw.hash = "";
    return { format, url: raw.toString() };
  }
  let path = raw.pathname.replace(/\/+$/, "");
  if (!/\/v1beta$/i.test(path)) {
    path = `${path}/v1beta`;
  }
  raw.pathname = `${path}/models/${encodeURIComponent(
    profile.model,
  )}:generateContent`;
  raw.search = "";
  raw.hash = "";
  return { format, url: raw.toString() };
}

function completionHeaders(
  format: ApiFormat,
  apiKey: string,
  stream: boolean,
): Record<string, string> {
  if (format === "anthropic") {
    return {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      Accept: stream ? "text/event-stream" : "application/json",
    };
  }
  if (format === "gemini") {
    return {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
      Accept: stream ? "text/event-stream" : "application/json",
    };
  }
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`,
    ...(stream ? { Accept: "text/event-stream" } : {}),
  };
}

function completionBody(
  format: ApiFormat,
  profile: Pick<ApiProfile, "model">,
  messages: ChatMessage[],
  temperature: number,
  maxTokens: number,
  stream: boolean,
): Record<string, unknown> {
  if (format === "anthropic") {
    const system = messages
      .filter((message) => message.role === "system")
      .map((message) => message.content)
      .join("\n\n");
    return {
      model: profile.model,
      system,
      messages: messages
        .filter((message) => message.role !== "system")
        .map((message) => ({
          role: message.role === "assistant" ? "assistant" : "user",
          content: message.content,
        })),
      max_tokens: maxTokens,
      temperature,
      stream,
    };
  }
  if (format === "gemini") {
    const system = messages
      .filter((message) => message.role === "system")
      .map((message) => message.content)
      .join("\n\n");
    return {
      system_instruction: system ? { parts: [{ text: system }] } : undefined,
      contents: messages
        .filter((message) => message.role !== "system")
        .map((message) => ({
          role: message.role === "assistant" ? "model" : "user",
          parts: [{ text: message.content }],
        })),
      generationConfig: {
        temperature,
        maxOutputTokens: maxTokens,
        responseMimeType: "application/json",
      },
    };
  }
  return {
    model: profile.model,
    messages,
    temperature,
    stream,
    max_tokens: maxTokens,
  };
}

function extractContent(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const row = data as Record<string, unknown>;
  const choices = row.choices;
  if (Array.isArray(choices) && choices.length) {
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
  }
  // Anthropic Messages: content: [{ type: "text", text }]
  if (Array.isArray(row.content)) {
    return row.content
      .map((part) => {
        if (!part || typeof part !== "object") return "";
        const block = part as Record<string, unknown>;
        return block.type === "text" && typeof block.text === "string"
          ? block.text
          : "";
      })
      .join("");
  }
  // Gemini: candidates[0].content.parts[].text
  const candidates = row.candidates;
  if (Array.isArray(candidates) && candidates.length) {
    const first = candidates[0] as Record<string, unknown>;
    const content = first.content as Record<string, unknown> | undefined;
    const parts = content?.parts;
    if (Array.isArray(parts)) {
      return parts
        .map((part) =>
          typeof (part as { text?: unknown })?.text === "string"
            ? String((part as { text: string }).text)
            : "",
        )
        .join("");
    }
  }
  return "";
}

async function requestCompletion(
  options: CompletionOptions,
  extra: Record<string, unknown> = {},
): Promise<CompletionResult> {
  const {
    profile,
    messages,
    temperature = 0.3,
    maxTokens = 2000,
    signal,
    timeoutMs = 60_000,
    retries = 1,
  } = options;

  const target = resolveTarget(profile);
  const endpoint = target.url;
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new LLMError("TIMEOUT", "模型响应超时")),
    timeoutMs,
  );
  const onAbort = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", onAbort, { once: true });

  const body: Record<string, unknown> = {
    ...completionBody(
      target.format,
      profile,
      messages,
      temperature,
      maxTokens,
      false,
    ),
    ...(target.format === "openai" ? extra : {}),
  };
  if (target.format === "openai" && maxTokens <= 0) {
    delete body.max_tokens;
  }

  let lastError: unknown = null;
  const attempts = Math.max(0, retries) + 1;

  try {
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: completionHeaders(
            target.format,
            profile.apiKey,
            false,
          ),
          body: JSON.stringify(body),
          signal: controller.signal,
          cache: "no-store",
        });

        if (!response.ok) {
          const detail = await response.text().catch(() => "");
          const retryable = response.status === 429 || response.status >= 500;
          lastError = new LLMError(
            "HTTP",
            `接口返回 HTTP ${response.status}${detail ? `：${detail.slice(0, 160)}` : ""}`,
            { status: response.status, retryable },
          );
          if (retryable && attempt < attempts - 1) {
            await new Promise((resolve) => setTimeout(resolve, 600));
            continue;
          }
          throw lastError;
        }

        const json = (await response.json()) as unknown;
        const text = extractContent(json).trim();
        if (!text) {
          throw new LLMError("EMPTY", "模型返回了空内容");
        }
        return { text, usage: (json as { usage?: unknown })?.usage };
      } catch (error) {
        if (controller.signal.aborted) {
          const reason = controller.signal.reason;
          if (reason instanceof LLMError) throw reason;
          if (signal?.aborted) {
            throw new LLMError("ABORT", "请求已取消");
          }
          throw new LLMError("TIMEOUT", "模型响应超时");
        }
        if (error instanceof LLMError) {
          if (error.retryable && attempt < attempts - 1) {
            lastError = error;
            await new Promise((resolve) => setTimeout(resolve, 600));
            continue;
          }
          throw error;
        }
        lastError = new LLMError(
          "NETWORK",
          `连不上接口：${(error as Error)?.message || "未知网络错误"}`,
        );
        if (attempt < attempts - 1) {
          await new Promise((resolve) => setTimeout(resolve, 600));
          continue;
        }
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new LLMError("NETWORK", "请求失败");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

export async function completeJson(
  options: CompletionOptions,
): Promise<CompletionResult> {
  try {
    return await requestCompletion(options);
  } catch (error) {
    // 少数新模型只接受 max_completion_tokens，遇到 400 时自动降级重试一次。
    if (
      error instanceof LLMError &&
      error.status === 400 &&
      /max_tokens|max_completion_tokens/i.test(error.message)
    ) {
      return requestCompletion(
        { ...options, maxTokens: 0 },
        { max_completion_tokens: options.maxTokens },
      );
    }
    throw error;
  }
}

export function sseStream(
  options: CompletionOptions & { timeoutMs?: number },
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const { profile, messages, temperature = 0.6, maxTokens = 500 } = options;
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new LLMError("TIMEOUT", "模型响应超时")),
    options.timeoutMs ?? 90_000,
  );
  const onAbort = () => controller.abort(options.signal?.reason);
  options.signal?.addEventListener("abort", onAbort, { once: true });

  const send = (payload: unknown): Uint8Array =>
    encoder.encode(`data: ${JSON.stringify(payload)}\n\n`);

  return new ReadableStream<Uint8Array>({
    async start(streamController) {
      let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
      try {
        const target = resolveTarget(profile);
        if (target.format !== "openai") {
          // Gemini/Anthropic 的原生流格式不同；先降级为一次完整返回，
          // 前端仍然能按同一套 SSE 协议渲染。
          const result = await completeJson({
            ...options,
            signal: controller.signal,
            timeoutMs: options.timeoutMs ?? 90_000,
          });
          if (result.text) streamController.enqueue(send({ delta: result.text }));
          streamController.enqueue(encoder.encode("data: [DONE]\n\n"));
          streamController.close();
          return;
        }
        const endpoint = target.url;
        const response = await fetch(endpoint, {
          method: "POST",
          headers: completionHeaders(target.format, profile.apiKey, true),
          body: JSON.stringify({
            ...completionBody(
              target.format,
              profile,
              messages,
              temperature,
              maxTokens,
              true,
            ),
          }),
          signal: controller.signal,
          cache: "no-store",
        });

        if (!response.ok) {
          const detail = await response.text().catch(() => "");
          throw new LLMError(
            "HTTP",
            `接口返回 HTTP ${response.status}${detail ? `：${detail.slice(0, 160)}` : ""}`,
            { status: response.status },
          );
        }

        const contentType = response.headers.get("content-type") || "";
        if (!/text\/event-stream/i.test(contentType)) {
          // 有些兼容接口忽略 stream=true，直接返回普通 JSON。
          const json = (await response.json()) as unknown;
          const text = extractContent(json);
          if (text) streamController.enqueue(send({ delta: text }));
          streamController.enqueue(encoder.encode("data: [DONE]\n\n"));
          streamController.close();
          return;
        }

        if (!response.body) {
          throw new LLMError("EMPTY", "接口没有返回可读流");
        }

        reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let done = false;

        while (!done) {
          const chunk = await reader.read();
          if (chunk.done) break;
          buffer += decoder.decode(chunk.value, { stream: true });
          const parts = buffer.split("\n");
          buffer = parts.pop() || "";
          for (const line of parts) {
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
                choices?: Array<{
                  delta?: { content?: string };
                  text?: string;
                }>;
              };
              const delta =
                json.choices?.[0]?.delta?.content ??
                json.choices?.[0]?.text ??
                "";
              if (delta) streamController.enqueue(send({ delta }));
            } catch {
              // 忽略 keep-alive 或非 JSON 行
            }
          }
        }

        streamController.enqueue(encoder.encode("data: [DONE]\n\n"));
        streamController.close();
      } catch (error) {
        const message =
          error instanceof LLMError
            ? error.message
            : controller.signal.aborted
              ? "请求已取消"
              : `连不上接口：${(error as Error)?.message || "未知错误"}`;
        try {
          streamController.enqueue(send({ error: message }));
          streamController.enqueue(encoder.encode("data: [DONE]\n\n"));
        } catch {
          // 流已经关闭
        }
        streamController.close();
      } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
        reader?.releaseLock();
      }
    },
    cancel() {
      controller.abort(new LLMError("ABORT", "请求已取消"));
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
    },
  });
}
