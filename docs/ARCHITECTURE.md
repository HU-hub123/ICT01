# 架构 · v1.0

## 1. 总览

```text
浏览器（React 19 / Next.js 15 App Router）
  ├─ 页面：判断 / 账本 / 记忆 / 思维模型
  ├─ 状态：lib/store.ts（不可变状态 + localStorage）
  ├─ 领域逻辑：日期、事实、画像、流水线、解析、语气
  ├─ 识别接口：lib/providers.ts（Key 前缀 → Base URL / 默认模型）
  ├─ 调模型：POST /api/llm（只传结构化输入，不传提示词）
  └─ 拉模型列表：POST /api/models（只传 baseUrl + key）
        │
        ▼
Next.js Route Handler（Node.js）
  ├─ 校验请求 / 限流 / SSRF 防护
  ├─ 服务端拼提示词（lib/server/prompts.ts）
  ├─ 调上游 OpenAI 兼容接口（lib/server/llm.ts）
  ├─ JSON 契约校验 + 单次修复（lib/parse.ts, lib/contracts.ts）
  ├─ GET 上游 /models 拉模型列表（app/api/models/route.ts）
  └─ SSE 流式返回聊天
```

设计原则：

1. **能确定的都不交给模型**：日期、天数、张力对、契约校验、限流都用代码。
2. **模型输出必须过契约**：JSON 结构 + 枚举；不合规单步修复一次，再不合规显式失败。
3. **每一步留痕**：阶段、耗时、内部检查视角、事实快照、模型信息都进版本，但内部视角不直接展示给用户。
4. **提示词只在服务端**：前端拿不到完整 system prompt，界面也不展示。

---

## 2. 数据模型

### 2.1 版本（Version）

```ts
type Version = {
  id: string;
  index: number;                       // 第几版，只增不减
  parentVersionId: string | null;      // 从哪一版更新而来
  trigger: { type; messageId; reason };// initial / manual / user_message / review
  factsSnapshot: { entries: Fact[]; text: string };
  factsRecap: {
    confirmedFacts: string[];
    missingInfo: string[];
    coreJudgment: string;
    derived?: string[];                // 系统算好的日期结论
  };
  selections: Selection[];             // 内部检查视角 + 选择理由（不直接展示）
  arguments: Argument[];               // 每个视角的独立推演（内部使用）
  structure: "compare" | "diagnose" | "tradeoff" | "forecast" | "postmortem" | "open";
  spine: {
    judgment: string;
    assumptions: { text; test }[];
    checkpoints: { hypothesis; confirm; refute }[];
    action: { do; stop; watch };
  };
  blocks: Block[];                     // 前端按类型渲染
  branches: Branch;                    // 开放式问题的可能分支
  biasDiagnoses: BiasDiagnosis[];      // “你可能的思维陷阱”
  memoriesUsed: ...;
  steps: StageStep[];                  // 每阶段耗时与状态
  modelMeta: { model; host; tier };
  mode: "full" | "lite";
  degraded?: boolean;                  // 有阶段降级
};
```

### 2.2 会话（Session）

```ts
type Session = {
  id; question; title; scene; createdAt; updatedAt;
  facts: Fact[];                       // 已知事实（含系统计算）
  chat: ChatMessage[];                 // 对话是会话级的，不属于某一版
  versions: Version[];                 // 最多 50 版
  currentVersionId: string | null;
  baseVersionId: string | null;        // “基于这一版更新”时用
  pendingUpdate: { reason; factIds; createdAt } | null;
  review?: Review;
  deletedAt: string | null;
};
```

### 2.3 两层画像（Profile）

```ts
type Profile = {
  situation: SituationItem[];          // 长期背景：在哪、在做什么、长期约束
  thinking: ThinkingPattern[];         // 判断方式：倾向、价值、偏差、回避、风格
  summary: string;                     // 只根据 thinking 生成
  updatedAt: string | null;
};

type ThinkingPattern = {
  text: string;
  category: "tendency" | "value" | "bias" | "avoidance" | "style";
  confidence: number;                  // 0–0.95
  evidence: { quote; sessionId; at }[];
  status: "candidate" | "confirmed" | "retired";
  userEdited?: boolean;
};
```

### 2.4 本地存储

| Key | 内容 |
|---|---|
| `cs.v4.profiles` | 多套 API 配置（含 Key，仅本机） |
| `cs.v4.sessions` | 所有判断、版本、对话、复盘 |
| `cs.v4.profile` | 两层画像 |
| `cs.v4.angles` | 自定义思维模型 |
| `cs.v4.meta` | 当前会话、当前接口、视图 |

旧版 key（`cs.sessions.v3`、`cs.memories.v1`、`cs.persona.v1`、`cs.settings.v1`、`cs.custom.v1`）在首次启动时自动迁移。

---

## 3. 推演流水线

### 3.1 完整模式（strong / standard）

```text
deriveFacts(question, facts)                 // 代码：日期预计算
        │
        ├─ facts    分清已知和待补
        ├─ select   内部挑 2–4 个检查视角（不展示）
        │           └─ 确定性张力兜底：没有张力对就补一个
        ├─ args     每个视角独立推演，不综合、不排名
        └─ compose  下判断：spine + blocks + branches + bias
                    不输出 angles 块，不写“从 X 角度看”
```

### 3.2 小模型模式（lite）

```text
deriveFacts
        ├─ plan     收口 + 内部检查（合并两步）
        ├─ args     独立推演
        └─ compose  综合（块数 3–4，契约更短，不列视角）
```

### 3.3 关键点

- **检索是确定性的**：`lib/angles.ts` 按标签、名称、定义子句打分，保证候选里至少有一个“偏差检查”和一个“假设验证”视角。
- **张力对是确定性的**：选中的视角之间没有 `tensionWith` 关系时，按库内 44 条边补一个“会打架”的伙伴。
- **内部视角不展示**：`compose` 的提示词明确禁止 `angles` 块和“从 X 角度看”；视角只用于防止单一论证。
- **日期不交给模型**：`deriveFacts` 在调用模型前算好，注入 `<user_question>` 后面的【系统日期计算】；compose 仍以系统结论为准。
- **失败降级**：
  - select 失败 → 用检索 Top 3；
  - args 失败 → 保留 selections，compose 仍可跑；
  - compose 失败 → 草稿版（明确标注），不静默失败。
- **进度**：每阶段 `stage.start` / `stage.done` 更新聊天里的进度卡和右侧“正在重算”。

---

## 4. 日期推导（lib/date.ts）

支持的写法：

- `2026年12月31日`、`12月31日`、`12月31号`
- `12.31`、`1.11`、`12/31`
- `元旦`、`圣诞`
- `今天 / 明天 / 后天 / 大后天`
- `放四天假`、`放假 10 天`、`从 3.1 放假十天`
- `12.31-1.3` 显式区间
- `1.15之后` 开放区间

规则：

1. 没写年份 → 按最近的未来日期推算；超过 14 天且无“去年/上个月”等过去标记，就算下一年。
2. 多个日期按出现顺序校正跨年：`12.31 → 1.11` 会落到次年。
3. `放 N 天假` 按含首日计算：
   - 最后一天休假 = 首日 + N − 1；
   - 返程/返岗日 = 首日 + N。
4. 输出同时给“最后一天”和“返程日”，解决“结束日期”歧义。
5. 金额不会被误判成日期：`3.5 万`、`1.2 万` 会被排除。

示例：

```text
今天：2026-12-13（周日）
关键日期：12月31日（周四）、1月11日（周一）、1月15日（周五）
假期：12月31日–1月3日，共 4 天；1月4日 返程/返岗
12月31日 → 1月11日：11 天
1月11日 → 1月15日：4 天
1月15日 之后进入开放区间
```

---

## 5. 契约与修复

### 5.1 请求

`POST /api/llm`

```ts
{
  profile: { baseUrl, apiKey, model },
  stage: "facts" | "select" | "args" | "compose" | "plan" | "chat" | "judge" | "memory" | "persona" | "ping",
  payload: Record<string, unknown>,   // 结构化输入，不是提示词
  mode: "json" | "stream"
}
```

### 5.2 校验顺序

1. `extractJson`：从模型文本里提取第一个完整 JSON（容忍代码块、尾逗号、中文引号）。
2. `shapeError`：Zod 宽松对象校验，只要求关键字段存在。
3. `parseStageOutput`：逐字段清洗、截断、枚举收敛。
4. 失败 → `buildRepairMessages`，把“错误 + 上次输出”发回去，温度 0，修复一次。
5. 仍失败 → 抛 `LLMError("PARSE")`，前端显式显示，不伪造结果。

### 5.3 为什么不在前端校验

- 提示词和契约都在服务端，前端只拿“已清洗的数据”；
- 修复调用不暴露给前端，避免前端重放或篡改；
- 前端 bundle 更小，且不包含 prompt 文本。

---

## 6. 两层画像与证据门槛

### 6.1 提取

每次成功推演后，异步调用 `memory` 阶段，返回：

```json
{
  "situation": [{ "text": "在绵阳上大学，家在简阳", "kind": "context", "validUntil": null }],
  "thinking": [{ "text": "在时间冲突时倾向于先保住确定性任务", "category": "tendency", "evidenceQuote": "我更想先保住考试", "confidence": 0.3 }],
  "summary": "只有 thinking 非空时才写；否则空字符串"
}
```

### 6.2 证据门槛

- `situation` 只收长期背景：
  - 具体日期、考试安排、假期计划、一次性安排 → 拒绝；
  - 已经做完的事、已经做出的决定（“已经回家”“最后选了工作”）→ 拒绝；
  - 这些留在会话事实里，由 `isDurableSituation` 在合并和启动时过滤。
- `thinking[].evidenceQuote` 必须能在 `question + 用户消息` 里找到：
  - 先做归一化（去标点、空格、大小写）；
  - 完整子串命中，或任意 6 字片段命中（容忍模型截断）；
  - 少于 4 字直接丢弃。
- 证据句还必须是“选择 / 偏好 / 担心 / 取舍”的表达：
  - 纯日程/考试句、问句、假设句、已完成决定 → 丢弃；
  - 只有 `我选了/我更想/我通常/我担心/我宁愿/取舍/纠结` 这类句子才会通过。
- 没有证据的自动条目 → `rejected`，不进入观察列表。
- 手动条目可以没有证据，但 UI 会标注“手动添加，还没有原话证据”，并直接视为已确认。

### 6.3 合并

- 文本相似度 ≥ 0.62 视为同一模式；
- 同一会话同一原话不重复计数；不同会话的相同原话会新增证据；
- 置信度 = `min(0.95, max(旧, 新) + 0.05)`；
- 单次证据 → `candidate`，UI 显示为“待验证观察”，不进入画像；
- 证据 ≥ 2 或用户手动确认 → `confirmed`，才进入画像；
- 最多保留 30 条，按置信度排序。

### 6.4 总结

- 只把**已确认/手动确认**的 `thinking` 给总结模型，不把 `situation` 给它；
- 没有已确认条目时，`summary` 强制为空，不接受模型根据单次观察写的画像；
- 生成后再过滤含数字/日期/考试/学校/公司/地点的句子；
- 过滤空了 → 用已确认条目拼接兜底；没有已确认条目就留空。

---

## 7. 对话与版本状态机

```text
用户发消息
  ├─ 已有版本？
  │    ├─ 否 → 新建会话 + 首次推演（initial）
  │    └─ 是 → 追加用户消息
  │           ├─ 识别到“已经做了决定” → 收尾回复 + 记入处境，不重算
  │           └─ 否则 → 并行：聊天回复 + 判断器
  │                    ├─ 追问/情绪/假设 → 只回复
  │                    └─ 新事实/挑战 → 追加事实 + pendingUpdate
  │                             └─ UI 出现“要更新判断吗？”
  │
  └─ 用户点“更新判断”
       └─ runPipeline(parentVersionId = 当前版)
            └─ 成功后：版本 +1、清 pendingUpdate、旧提示改成“已更新判断”
```

- 聊天上下文始终取**最新一版**的 judgment / facts / assumptions，与当前正在看哪一版无关。
- 看旧版时聊天仍可用，但会提示“对话基于最新第 N 版”，避免误解。
- `baseVersionId` 只用于“基于这一版更新”，更新完清空。

---

## 8. API 代理与安全

### 8.1 Key

- 只存在浏览器 `localStorage`；
- 每次请求放在 body 里发给同源 `/api/llm`；
- 服务端只在本次 fetch 的 `Authorization` 头里使用，不写日志、不落盘；
- 导出备份默认剔除 Key。

### 8.2 SSRF

用户可填任意 Base URL，因此：

- 只允许 `http:` / `https:`；
- 拒绝 URL 内嵌账号密码；
- 生产环境默认拒绝 localhost / 127.0.0.0/8 / 10.0.0.0/8 / 172.16.0.0/12 / 192.168.0.0/16 / 169.254.0.0/16 / `.local` / `.internal`；
- 本地 Ollama 等需要显式设置 `ALLOW_PRIVATE_ENDPOINTS=1`。

> 这不是完整的 SSRF 防护（DNS rebinding 等未覆盖），定位是单用户/小团队部署的演示与自用工具。公网多租户部署前应加出口代理与 allowlist。

### 8.3 限流

- 内存桶，按 IP，5 分钟窗口；
- 默认 120 次 / 5 分钟，可用 `RATE_LIMIT_PER_5MIN` 调整；
- 多阶段一次推演 3–5 次请求，正常使用不会触发。

### 8.4 超时与流

- JSON 阶段：60s 超时，429/5xx 重试一次；
- 聊天：90s 超时，SSE 逐块转发；
- 上游忽略 `stream=true` 时，自动降级为普通 JSON 并一次性发出；
- 客户端断开 → `request.signal` 取消上游。

### 8.5 模型列表与接口识别

- `lib/providers.ts` 只根据 Key 的**公开前缀**猜测供应商：`sk-or-v1-` / `gsk_` / `AIza` / `id.secret` / `sk-proj-`；`sk-` 多家通用，默认 DeepSeek，UI 允许一键切换。
- `POST /api/models` 接收 `{baseUrl, apiKey}`，复用 `normalizeBaseUrl` 做 SSRF 校验，把 `/chat/completions` 换成 `/models` 后 GET。
- 上游返回的 `data[].id` 或 `models[]` 会被去重、截断到 200 个；只返回模型 id，不返回 key、不落盘。
- 15s 超时；接口不支持 `/models` 时返回明确错误，UI 保留默认模型，不阻塞保存。
- 该接口只把 Key 发给用户自己填的 Base URL，不向第三方探测。

---

## 9. 前端状态

- `Store` 是单一不可变状态 + 订阅（`useSyncExternalStore`）；
- 只有持久化切片变化才触发写入（避免流式 token 每字写一次 localStorage）；
- 写入 400ms 防抖；配额不足时提示导出/清理；
- 运行时状态（`runtime.run / turn / notice`）不持久化；
- 所有异步动作（推演、聊天、判断器、记忆）都带 `AbortController`，可以随时停。

---

## 10. 已知边界

- 本地优先，不做账号与多端同步；
- 不做图片/PDF 输入；
- 农历节日（春节、中秋）未做精确换算；
- 小模型仍可能在“语义判断”上弱于强模型，本版本只保证日期/结构/契约的稳定性；
- 复盘不会自动追踪现实结果，需要用户回填；
- `ALLOW_PRIVATE_ENDPOINTS` 是显式开关，生产环境应保持关闭。

---

## 11. 目录职责

| 路径 | 职责 |
|---|---|
| `app/api/llm/route.ts` | 唯一模型入口；提示词、契约、修复、SSE |
| `app/api/models/route.ts` | 上游 `/models` 代理；只返回模型 id，不落盘 |
| `lib/server/prompts.ts` | 服务端提示词；**不得被客户端组件 import** |
| `lib/server/llm.ts` | 上游调用、URL 规范化、`/models` 地址推导、SSRF、超时、SSE |
| `lib/server/rate-limit.ts` | 两个代理共用的按 IP 限流 |
| `lib/providers.ts` | Key 前缀识别供应商、默认 Base URL / 模型、模型候选 |
| `lib/pipeline.ts` | 阶段编排、检索、张力兜底、降级 |
| `lib/date.ts` | 确定性日期推导 |
| `lib/profile.ts` | 两层画像、证据门槛、合并、总结清洗 |
| `lib/parse.ts` | 模型输出清洗与兜底 |
| `lib/store.ts` | 状态、持久化、动作编排 |
| `components/` | 纯展示与交互，不拼提示词 |
