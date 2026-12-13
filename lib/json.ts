export function extractJson(text: string): unknown {
  const raw = String(text || "").trim();
  if (!raw) throw new Error("模型返回了空内容");

  const unfenced = raw
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const start = (() => {
    const obj = unfenced.indexOf("{");
    const arr = unfenced.indexOf("[");
    if (obj < 0) return arr;
    if (arr < 0) return obj;
    return Math.min(obj, arr);
  })();

  if (start < 0) throw new Error("模型没有返回 JSON");

  const open = unfenced[start];
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < unfenced.length; i++) {
    const ch = unfenced[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) {
        const slice = unfenced.slice(start, i + 1);
        try {
          return JSON.parse(slice);
        } catch {
          const relaxed = slice
            .replace(/,\s*([}\]])/g, "$1")
            .replace(/[\u201c\u201d]/g, '"');
          return JSON.parse(relaxed);
        }
      }
    }
  }

  throw new Error("模型返回的 JSON 不完整");
}

export function safeExtractJson(text: string): unknown | null {
  try {
    return extractJson(text);
  } catch {
    return null;
  }
}
