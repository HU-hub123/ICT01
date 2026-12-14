import type { ApiProfile, ResearchResult, ResearchSource } from "../types";
import { extractJson } from "../json";
import { normalizeBaseUrl } from "./llm";

const RESEARCH_PROMPT = (question: string) => `你是资料检索员。请联网查下面这个问题需要的现实信息，只输出 JSON：

{"summary":"2-3 句，只写查到的、和问题直接相关的信息；查不到就写没查到","sources":[{"title":"网页标题","url":"https://...","snippet":"和问题直接相关的一两句摘要"}]}

要求：
- 最多 3 条来源；url 必须真实存在，不要编造。
- 不要写建议，不要写判断，只写查到的现实信息。
- 时效性信息（车次、票价、招生、政策）要标明查询时间，提醒以官方为准。
- 如果这次不需要联网，直接返回 {"summary":"","sources":[]}。

问题：
${question}`;

const researchCache = new Map<
  string,
  { at: number; result: ResearchResult | null }
>();
const CACHE_TTL = 5 * 60 * 1000;

function cacheKey(
  profile: Pick<ApiProfile, "baseUrl" | "model">,
  question: string,
): string {
  return `${profile.baseUrl}|${profile.model}|${question}`;
}

export function needsResearch(text: string): boolean {
  const value = String(text || "").trim();
  if (!value) return false;
  return /(查一下|搜一下|联网|网上|官网|学校|中学|大学|学院|医院|公司|地址|在哪|交通|高铁|火车|大巴|客车|飞机|航班|车次|路线|怎么去|票价|价格|多少钱|招生|分数线|排名|政策|规定|天气|营业|电话)/.test(
    value,
  );
}

function cleanSource(value: unknown): ResearchSource | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const url = String(row.url || "").trim();
  if (!/^https?:\/\//i.test(url)) return null;
  const title =
    String(row.title || "").trim() ||
    (() => {
      try {
        return new URL(url).hostname;
      } catch {
        return "来源";
      }
    })();
  return {
    title: title.slice(0, 120),
    url: url.slice(0, 500),
    snippet: String(row.snippet || "").trim().slice(0, 300),
  };
}

function dedupeSources(list: ResearchSource[]): ResearchSource[] {
  const seen = new Set<string>();
  const out: ResearchSource[] = [];
  for (const item of list) {
    const key = item.url.replace(/\/+$/, "");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= 5) break;
  }
  return out;
}

function sourcesFromContent(content: unknown): ResearchSource[] {
  if (!Array.isArray(content)) return [];
  const out: ResearchSource[] = [];
  for (const item of content) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (row.type === "web_search_tool_result" || row.type === "web_fetch_tool_result") {
      const rows = Array.isArray(row.content) ? row.content : [];
      for (const entry of rows) {
        if (!entry || typeof entry !== "object") continue;
        const ref = entry as Record<string, unknown>;
        const source = cleanSource({
          title: ref.title,
          url: ref.url,
          snippet: ref.snippet,
        });
        if (source) out.push(source);
      }
    }
  }
  return out;
}

function sourcesFromOpenAI(output: unknown): ResearchSource[] {
  if (!Array.isArray(output)) return [];
  const out: ResearchSource[] = [];
  for (const item of output) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (row.type === "message" && Array.isArray(row.content)) {
      for (const part of row.content) {
        if (!part || typeof part !== "object") continue;
        const block = part as Record<string, unknown>;
        const annotations = Array.isArray(block.annotations)
          ? block.annotations
          : [];
        for (const annotation of annotations) {
          if (!annotation || typeof annotation !== "object") continue;
          const ref = annotation as Record<string, unknown>;
          const citation = ref.url_citation as
            | Record<string, unknown>
            | undefined;
          if (citation) {
            const source = cleanSource({
              title: citation.title,
              url: citation.url,
              snippet: citation.snippet,
            });
            if (source) out.push(source);
          }
        }
      }
    }
    if (row.type === "web_search_call") {
      const action = row.action as Record<string, unknown> | undefined;
      const sources = Array.isArray(action?.sources) ? action?.sources : [];
      for (const source of sources) {
        const clean = cleanSource(source);
        if (clean) out.push(clean);
      }
    }
  }
  return out;
}

function sourcesFromGemini(data: unknown): ResearchSource[] {
  if (!data || typeof data !== "object") return [];
  const candidates = (data as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates) || !candidates.length) return [];
  const first = candidates[0] as Record<string, unknown>;
  const metadata = first.groundingMetadata as
    | Record<string, unknown>
    | undefined;
  const chunks = Array.isArray(metadata?.groundingChunks)
    ? metadata?.groundingChunks
    : [];
  return chunks.flatMap((chunk) => {
    if (!chunk || typeof chunk !== "object") return [];
    const web = (chunk as Record<string, unknown>).web as
      | Record<string, unknown>
      | undefined;
    if (!web) return [];
    const source = cleanSource({
      title: web.title,
      url: web.uri,
      snippet: "",
    });
    return source ? [source] : [];
  });
}

function textFromAnthropic(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const content = (data as { content?: unknown }).content;
  if (!Array.isArray(content)) return "";
  return content
    .map((item) => {
      if (!item || typeof item !== "object") return "";
      const row = item as Record<string, unknown>;
      return row.type === "text" && typeof row.text === "string" ? row.text : "";
    })
    .join("");
}

function textFromGemini(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const candidates = (data as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates) || !candidates.length) return "";
  const first = candidates[0] as Record<string, unknown>;
  const content = first.content as Record<string, unknown> | undefined;
  const parts = content?.parts;
  if (!Array.isArray(parts)) return "";
  return parts
    .map((part) =>
      typeof (part as { text?: unknown })?.text === "string"
        ? String((part as { text: string }).text)
        : "",
    )
    .join("");
}

function textFromOpenAI(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const output = (data as { output?: unknown }).output;
  if (!Array.isArray(output)) return "";
  return output
    .flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const row = item as Record<string, unknown>;
      if (row.type !== "message" || !Array.isArray(row.content)) return [];
      return row.content.flatMap((part) => {
        if (!part || typeof part !== "object") return [];
        const block = part as Record<string, unknown>;
        return typeof block.text === "string" ? [block.text] : [];
      });
    })
    .join("");
}

function parseResearchText(
  text: string,
  provider: ResearchResult["provider"],
  sources: ResearchSource[],
): ResearchResult | null {
  let summary = "";
  let parsedSources = sources;
  try {
    const json = extractJson(text) as Record<string, unknown>;
    summary = String(json.summary || "").trim();
    parsedSources = [
      ...sources,
      ...(Array.isArray(json.sources)
        ? json.sources.flatMap((item) => {
            const source = cleanSource(item);
            return source ? [source] : [];
          })
        : []),
    ];
  } catch {
    summary = text.trim();
  }
  summary = summary.slice(0, 900);
  parsedSources = dedupeSources(parsedSources);
  if (!summary && !parsedSources.length) return null;
  if (!summary && parsedSources.length) {
    summary = `查到 ${parsedSources.length} 条相关来源，请结合下面的摘要核对。`;
  }
  return { summary, sources: parsedSources, provider };
}

async function postJson(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal?: AbortSignal,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  const onAbort = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
      cache: "no-store",
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return response.json();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

async function researchWebUncached(
  profile: Pick<ApiProfile, "baseUrl" | "apiKey" | "model">,
  question: string,
  signal?: AbortSignal,
): Promise<ResearchResult | null> {
  try {
    // 先做一遍 URL 校验（协议/内网限制）；原生协议不使用它返回的 chat 路径。
    normalizeBaseUrl(profile.baseUrl);
  } catch {
    return null;
  }
  const base = new URL(profile.baseUrl.trim());
  const host = base.hostname.toLowerCase();
  const model = profile.model;
  const prompt = RESEARCH_PROMPT(question);
  try {
    if (host === "api.deepseek.com") {
      const researchModel = /flash/i.test(model) ? model : "deepseek-flash";
      const data = await postJson(
        "https://api.deepseek.com/anthropic/v1/messages",
        {
          "x-api-key": profile.apiKey,
          "anthropic-version": "2023-06-01",
        },
        {
          model: researchModel,
          max_tokens: 700,
          stream: false,
          thinking: { type: "disabled" },
          tools: [{ type: "deepseek_web_search", name: "deepseek_web_search" }],
          messages: [{ role: "user", content: prompt }],
        },
        signal,
      );
      const content = (data as { content?: unknown })?.content;
      return parseResearchText(
        textFromAnthropic(data),
        "deepseek",
        sourcesFromContent(content),
      );
    }
    if (host === "api.anthropic.com") {
      if (!/claude/i.test(model)) return null;
      let path = base.pathname.replace(/\/+$/, "");
      if (!/\/v1$/i.test(path)) path = `${path}/v1`;
      const data = await postJson(
        `${base.origin}${path}/messages`,
        {
          "x-api-key": profile.apiKey,
          "anthropic-version": "2023-06-01",
        },
        {
          model,
          max_tokens: 1200,
          stream: false,
          tools: [{ type: "web_search_20250305", name: "web_search" }],
          messages: [{ role: "user", content: prompt }],
        },
        signal,
      );
      const content = (data as { content?: unknown })?.content;
      return parseResearchText(
        textFromAnthropic(data),
        "anthropic",
        sourcesFromContent(content),
      );
    }
    if (host === "api.openai.com") {
      if (!/(gpt-4\.1|gpt-5|gpt-4o|o[1-9])/i.test(model)) return null;
      let path = base.pathname.replace(/\/+$/, "");
      if (!/\/v1$/i.test(path)) path = `${path}/v1`;
      const data = await postJson(
        `${base.origin}${path}/responses`,
        { Authorization: `Bearer ${profile.apiKey}` },
        {
          model,
          tools: [{ type: "web_search" }],
          input: prompt,
        },
        signal,
      );
      return parseResearchText(
        textFromOpenAI(data),
        "openai",
        sourcesFromOpenAI((data as { output?: unknown })?.output),
      );
    }
    if (host === "generativelanguage.googleapis.com") {
      if (!/gemini/i.test(model)) return null;
      let path = base.pathname.replace(/\/+$/, "");
      if (!/\/v1beta$/i.test(path)) path = `${path}/v1beta`;
      const data = await postJson(
        `${base.origin}${path}/models/${encodeURIComponent(model)}:generateContent`,
        { "x-goog-api-key": profile.apiKey },
        {
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          tools: [{ google_search: {} }],
        },
        signal,
      );
      return parseResearchText(
        textFromGemini(data),
        "gemini",
        sourcesFromGemini(data),
      );
    }
  } catch {
    return null;
  }
  return null;
}

export async function researchWeb(
  profile: Pick<ApiProfile, "baseUrl" | "apiKey" | "model">,
  question: string,
  signal?: AbortSignal,
): Promise<ResearchResult | null> {
  if (!needsResearch(question)) return null;
  const key = cacheKey(profile, question);
  const cached = researchCache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL) {
    return cached.result;
  }
  const result = await researchWebUncached(profile, question, signal);
  researchCache.set(key, { at: Date.now(), result });
  return result;
}
