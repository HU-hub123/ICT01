import type { Block, BlockType, Layer } from "./types";
import { clampText } from "./utils";

export const BLOCK_TYPES: BlockType[] = [
  "lead",
  "facts",
  "angles",
  "bias",
  "checkpoints",
  "action",
  "branch",
  "text",
  "points",
  "compare",
  "table",
  "chain",
  "quote",
  "callout",
  "list",
];

const ALIASES: Record<string, BlockType> = {
  conclusion: "text",
  summary: "text",
  paragraph: "text",
  bullets: "list",
  checklist: "list",
  warning: "callout",
  risk: "callout",
  insight: "callout",
  comparison: "compare",
  table_view: "table",
  steps: "chain",
};

export const LAYERS: Layer[] = [
  "fact",
  "inference",
  "assumption",
  "missing",
  "example_number",
];

export function normalizeLayer(value: unknown): Layer {
  const text = String(value || "");
  if (LAYERS.includes(text as Layer)) return text as Layer;
  const map: Record<string, Layer> = {
    事实: "fact",
    推断: "inference",
    假设: "assumption",
    缺失: "missing",
    缺失信息: "missing",
    示例数字: "example_number",
    示例: "example_number",
  };
  return map[text] || "inference";
}

function text(value: unknown, max = 600): string {
  return clampText(value, max);
}

function stringList(value: unknown, max = 8, itemMax = 200): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === "string" ? item : (item as { text?: string })?.text))
    .map((item) => text(item, itemMax))
    .filter(Boolean)
    .slice(0, max);
}

export function sanitizeBlock(value: unknown): Block | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const rawType = String(raw.type || "").trim();
  const type = (BLOCK_TYPES.includes(rawType as BlockType)
    ? rawType
    : ALIASES[rawType]) as BlockType | undefined;
  if (!type) return null;

  const block: Block = {
    type,
    title: text(raw.title, 40) || undefined,
    note: text(raw.note, 120) || undefined,
    body: text(raw.body ?? raw.content, 1200) || undefined,
  };

  switch (type) {
    case "points": {
      const items = Array.isArray(raw.items) ? raw.items : [];
      block.items = items
        .slice(0, 6)
        .map((item) => {
          if (typeof item === "string") return { body: text(item, 300) };
          const record = item as Record<string, unknown>;
          return {
            title: text(record.title, 30) || undefined,
            body: text(record.body ?? record.text, 300),
            layer: record.layer ? normalizeLayer(record.layer) : undefined,
          };
        })
        .filter((item) => item.body);
      break;
    }
    case "compare": {
      const columns = stringList(raw.columns, 3, 20);
      block.columns = columns.length ? columns : ["A", "B"];
      const rows = Array.isArray(raw.rows) ? raw.rows : [];
      block.rows = rows
        .slice(0, 8)
        .map((row) => {
          if (Array.isArray(row)) {
            return {
              cells: row.map((cell) => text(cell, 200)).slice(0, 3),
            };
          }
          const record = row as Record<string, unknown>;
          const cells = Array.isArray(record.cells)
            ? record.cells
            : [record.left, record.right];
          return {
            label: text(record.label, 30) || undefined,
            cells: cells.map((cell) => text(cell, 200)).slice(0, 3),
          };
        })
        .filter((row) => row.cells.some(Boolean));
      break;
    }
    case "table": {
      block.head = stringList(raw.head, 5, 30);
      const rows = Array.isArray(raw.rows) ? raw.rows : [];
      block.items = undefined;
      block.rows = rows
        .slice(0, 10)
        .map((row) => ({
          cells: (Array.isArray(row) ? row : [row])
            .map((cell) => text(cell, 200))
            .slice(0, 5),
        }));
      break;
    }
    case "chain": {
      const steps = Array.isArray(raw.steps) ? raw.steps : [];
      block.steps = steps
        .slice(0, 8)
        .map((step) => {
          if (typeof step === "string") return { body: text(step, 200) };
          const record = step as Record<string, unknown>;
          return {
            label: text(record.label, 30) || undefined,
            body: text(record.body ?? record.text, 200),
          };
        })
        .filter((step) => step.body);
      break;
    }
    case "quote": {
      block.text = text(raw.text ?? raw.body, 300) || undefined;
      break;
    }
    case "callout": {
      const tone = String(raw.tone || "info");
      block.tone = (["risk", "warn", "ok", "info"].includes(tone)
        ? tone
        : "info") as Block["tone"];
      block.body = text(raw.body ?? raw.content, 600) || undefined;
      block.title = text(raw.title, 40) || undefined;
      break;
    }
    case "list": {
      block.items = stringList(raw.items, 8, 120);
      break;
    }
    case "text": {
      block.body = text(raw.body ?? raw.text ?? raw.content, 1200) || undefined;
      break;
    }
    default:
      break;
  }

  return block;
}

export function sanitizeBlocks(value: unknown, max = 12): Block[] {
  if (!Array.isArray(value)) return [];
  const out: Block[] = [];
  for (const item of value) {
    const block = sanitizeBlock(item);
    if (!block) continue;
    if (
      ["text", "points", "compare", "table", "chain", "quote", "callout", "list"].includes(
        block.type,
      ) &&
      !block.body &&
      !block.items?.length &&
      !block.rows?.length &&
      !block.steps?.length &&
      !block.text
    ) {
      continue;
    }
    out.push(block);
    if (out.length >= max) break;
  }
  return out;
}

export function ensureCoreBlocks(blocks: Block[]): Block[] {
  const out = [...blocks];
  if (!out.some((block) => block.type === "lead")) out.unshift({ type: "lead" });
  if (!out.some((block) => block.type === "facts")) {
    out.splice(1, 0, { type: "facts" });
  }
  if (!out.some((block) => block.type === "angles")) {
    out.splice(2, 0, { type: "angles" });
  }
  if (!out.some((block) => block.type === "callout" && block.tone === "risk")) {
    const at = out.findIndex((block) => block.type === "action");
    const risk: Block = {
      type: "callout",
      tone: "risk",
      title: "如果判断错了，最可能错在哪",
      body: "目前还没有写出具体的反证。先补一条能被现实推翻的条件，再决定要不要行动。",
    };
    if (at >= 0) out.splice(at, 0, risk);
    else out.push(risk);
  }
  return out;
}
