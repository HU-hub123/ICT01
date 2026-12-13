import type { ApiProfile } from "./types";
import type { StageKey } from "./stages";

export class ClientLLMError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = "ClientLLMError";
    this.code = code;
  }
}

function profileOf(profile: ApiProfile) {
  return {
    baseUrl: profile.baseUrl,
    apiKey: profile.apiKey,
    model: profile.model,
  };
}

async function readError(response: Response): Promise<string> {
  try {
    const json = (await response.json()) as { error?: string };
    return json.error || `请求失败（HTTP ${response.status}）`;
  } catch {
    return `请求失败（HTTP ${response.status}）`;
  }
}

export async function callStage<T>(
  profile: ApiProfile,
  stage: StageKey,
  payload: Record<string, unknown>,
  options: { signal?: AbortSignal } = {},
): Promise<{ data: T; repaired: boolean }> {
  const response = await fetch("/api/llm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      profile: profileOf(profile),
      stage,
      payload,
      mode: "json",
    }),
    signal: options.signal,
    cache: "no-store",
  });

  if (!response.ok) {
    throw new ClientLLMError(await readError(response));
  }
  const json = (await response.json()) as {
    ok?: boolean;
    data?: T;
    repaired?: boolean;
    error?: string;
  };
  if (!json.ok || json.data === undefined) {
    throw new ClientLLMError(json.error || "模型没有返回可用结果");
  }
  return { data: json.data, repaired: Boolean(json.repaired) };
}

export async function streamChat(
  profile: ApiProfile,
  payload: Record<string, unknown>,
  options: {
    signal?: AbortSignal;
    onDelta?: (text: string, full: string) => void;
  } = {},
): Promise<string> {
  const response = await fetch("/api/llm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      profile: profileOf(profile),
      stage: "chat",
      payload,
      mode: "stream",
    }),
    signal: options.signal,
    cache: "no-store",
  });

  if (!response.ok) {
    throw new ClientLLMError(await readError(response));
  }
  if (!response.body) {
    throw new ClientLLMError("浏览器没有拿到流式响应");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let full = "";
  let finished = false;

  while (!finished) {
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
        finished = true;
        break;
      }
      try {
        const json = JSON.parse(data) as { delta?: string; error?: string };
        if (json.error) throw new ClientLLMError(json.error);
        if (typeof json.delta === "string" && json.delta) {
          full += json.delta;
          options.onDelta?.(json.delta, full);
        }
      } catch (error) {
        if (error instanceof ClientLLMError) throw error;
      }
    }
  }

  return full.trim();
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
  const response = await fetch("/api/models", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ profile }),
    cache: "no-store",
  });
  const json = (await response.json().catch(() => null)) as {
    ok?: boolean;
    models?: string[];
    error?: string;
  } | null;
  if (!response.ok || !json?.ok) {
    throw new ClientLLMError(json?.error || "获取模型列表失败");
  }
  return Array.isArray(json.models) ? json.models : [];
}
