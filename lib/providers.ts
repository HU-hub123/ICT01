export type ProviderId =
  | "deepseek"
  | "zhipu"
  | "siliconflow"
  | "dashscope"
  | "openai"
  | "openrouter"
  | "groq"
  | "gemini"
  | "moonshot"
  | "custom";

export interface Provider {
  id: ProviderId;
  label: string;
  baseUrl: string;
  defaultModel: string;
  models: string[];
  pattern?: RegExp;
  note?: string;
}

export const PROVIDERS: Provider[] = [
  {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    defaultModel: "deepseek-chat",
    models: ["deepseek-chat", "deepseek-reasoner"],
    pattern: /^sk-(?!proj-|svcacct-|or-v1-|ant-)[A-Za-z0-9_-]{16,}$/i,
    note: "sk- 开头的 Key 多家通用，默认按 DeepSeek 识别；不对就切换接口。",
  },
  {
    id: "zhipu",
    label: "智谱 GLM",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    defaultModel: "glm-4-flash",
    models: ["glm-4-flash", "glm-4-air", "glm-4-plus", "glm-4.5"],
    pattern: /^[0-9a-f]{16,}\.[A-Za-z0-9_-]{16,}$/i,
  },
  {
    id: "siliconflow",
    label: "硅基流动",
    baseUrl: "https://api.siliconflow.cn/v1",
    defaultModel: "Qwen/Qwen2.5-7B-Instruct",
    models: [
      "Qwen/Qwen2.5-7B-Instruct",
      "Qwen/Qwen2.5-72B-Instruct",
      "deepseek-ai/DeepSeek-V3",
      "THUDM/glm-4-9b-chat",
    ],
  },
  {
    id: "dashscope",
    label: "阿里百炼",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    defaultModel: "qwen-turbo",
    models: ["qwen-turbo", "qwen-plus", "qwen-max", "qwen-long"],
  },
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    models: ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini", "o4-mini"],
    pattern: /^sk-(proj|svcacct)-/i,
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openai/gpt-4o-mini",
    models: [
      "openai/gpt-4o-mini",
      "anthropic/claude-3.5-sonnet",
      "google/gemini-2.0-flash-001",
      "deepseek/deepseek-chat",
    ],
    pattern: /^sk-or-v1-/i,
  },
  {
    id: "groq",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.1-8b-instant",
    models: [
      "llama-3.1-8b-instant",
      "llama-3.3-70b-versatile",
      "mixtral-8x7b-32768",
    ],
    pattern: /^gsk_/i,
  },
  {
    id: "gemini",
    label: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-2.0-flash",
    models: ["gemini-2.0-flash", "gemini-2.5-flash", "gemini-2.5-pro"],
    pattern: /^AIza[0-9A-Za-z_-]{20,}$/,
  },
  {
    id: "moonshot",
    label: "Moonshot",
    baseUrl: "https://api.moonshot.cn/v1",
    defaultModel: "moonshot-v1-8k",
    models: ["moonshot-v1-8k", "moonshot-v1-32k", "moonshot-v1-128k"],
  },
  {
    id: "custom",
    label: "自定义接口",
    baseUrl: "",
    defaultModel: "",
    models: [],
    note: "自定义接口需要自己填 Base URL 和模型名（在高级设置里）。",
  },
];

export const CUSTOM_PROVIDER =
  PROVIDERS.find((provider) => provider.id === "custom") || PROVIDERS[0];

export function providerById(id: string): Provider {
  return (
    PROVIDERS.find((provider) => provider.id === id) || CUSTOM_PROVIDER
  );
}

export function detectProvider(apiKey: string): Provider {
  const key = String(apiKey || "").trim();
  if (!key) return CUSTOM_PROVIDER;
  for (const provider of PROVIDERS) {
    if (provider.pattern && provider.pattern.test(key)) return provider;
  }
  return CUSTOM_PROVIDER;
}

export function providerForBaseUrl(baseUrl: string): Provider {
  const url = String(baseUrl || "").trim();
  if (!url) return CUSTOM_PROVIDER;
  return (
    PROVIDERS.find(
      (provider) =>
        provider.baseUrl &&
        (url === provider.baseUrl || url.startsWith(`${provider.baseUrl}/`)),
    ) || CUSTOM_PROVIDER
  );
}

export function modelOptions(
  provider: Provider,
  remote: string[] = [],
): string[] {
  return [...new Set([...provider.models, ...remote].filter(Boolean))];
}
