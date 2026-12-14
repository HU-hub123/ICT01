export type View = "judge" | "ledger" | "memory" | "angles";

export type AngleRole =
  | "find_problem"
  | "generate_explanation"
  | "compare_options"
  | "judge_probability"
  | "check_bias"
  | "verify_hypothesis"
  | "analyze_dynamics";

export interface Angle {
  id: string;
  name: string;
  nameEn?: string;
  role: AngleRole;
  definition: string;
  appliesWhen: string;
  failsWhen: string;
  tags: string[];
  tensionWith: string[];
  plain: string;
  custom?: boolean;
  invented?: boolean;
}

export type FactKind =
  | "fact"
  | "constraint"
  | "number"
  | "date"
  | "correction"
  | "preference";

export type FactSource = "initial" | "chat" | "derived" | "legacy";

export interface Fact {
  id: string;
  text: string;
  kind: FactKind;
  source: FactSource;
  messageId: string | null;
  at: string;
  computed?: boolean;
  expiresAt?: string | null;
}

export type Layer =
  | "fact"
  | "inference"
  | "assumption"
  | "missing"
  | "example_number";

export type BlockType =
  | "lead"
  | "facts"
  | "angles"
  | "bias"
  | "checkpoints"
  | "action"
  | "branch"
  | "text"
  | "points"
  | "compare"
  | "table"
  | "chain"
  | "quote"
  | "callout"
  | "list";

export interface Block {
  type: BlockType;
  title?: string;
  note?: string;
  body?: string;
  items?: Array<string | { title?: string; body?: string; layer?: Layer }>;
  columns?: string[];
  rows?: Array<{ label?: string; cells?: string[] }>;
  head?: string[];
  steps?: Array<{ label?: string; body?: string }>;
  text?: string;
  tone?: "risk" | "warn" | "ok" | "info";
}

export interface FactsRecap {
  confirmedFacts: string[];
  missingInfo: string[];
  coreJudgment: string;
  derived?: string[];
}

export interface Selection {
  modelId: string;
  reason: string;
  source: "llm" | "library" | "invented";
  modelSnapshot?: { name: string; plain: string; role?: AngleRole };
}

export interface Argument {
  modelId: string;
  conclusion: Array<{ layer: Layer; text: string }>;
  appliesWhen: string;
  failsWhen: string;
}

export interface Checkpoint {
  hypothesis: string;
  confirm: string;
  refute: string;
}

export interface Assumption {
  text: string;
  test: string;
}

export interface Action {
  do: string;
  stop: string;
  watch: string;
}

export interface Branch {
  open: boolean;
  leaning: string;
  why: string;
  options: Array<{ label: string; how: string; risk: string }>;
}

export interface BiasDiagnosis {
  angleId: string;
  name: string;
  plain: string;
  evidence: string;
  manifestation: string;
  question: string;
  confidence: number;
}

export interface ResearchSource {
  title: string;
  url: string;
  snippet: string;
}

export interface ResearchResult {
  summary: string;
  sources: ResearchSource[];
  provider: "deepseek" | "anthropic" | "openai" | "gemini";
}

export interface StageStep {
  key: string;
  title: string;
  durationMs: number;
  state: "pending" | "running" | "done" | "error";
  index?: number;
}

export interface Version {
  id: string;
  index: number;
  parentVersionId: string | null;
  createdAt: string;
  trigger: {
    type: "initial" | "manual" | "user_message" | "review";
    messageId?: string | null;
    reason?: string;
  };
  factsSnapshot: { entries: Fact[]; text: string };
  factsRecap: FactsRecap;
  selections: Selection[];
  arguments: Argument[];
  structure: "compare" | "diagnose" | "tradeoff" | "forecast" | "postmortem" | "open";
  spine: {
    judgment: string;
    assumptions: Assumption[];
    checkpoints: Checkpoint[];
    action: Action;
  };
  blocks: Block[];
  branches: Branch;
  biasDiagnoses: BiasDiagnosis[];
  research?: ResearchResult;
  memoriesUsed: Array<{
    id: string;
    kind: string;
    text: string;
    source: string;
  }>;
  steps: StageStep[];
  modelMeta: { model: string; host: string; tier?: CapabilityTier };
  mode: "full" | "lite";
  degraded?: boolean;
  domainRef?: {
    key: string;
    label: string;
    summary: string;
    sampleCount: number;
  };
}

export type ChatType = "user" | "bot" | "sys" | "progress" | "error";

export interface ChatMessage {
  id: string;
  type: ChatType;
  at: string;
  text: string;
  status?: "running" | "done" | "aborted" | "error";
  action?: "rerun" | "settings" | "update" | "dismiss" | "retry" | null;
  versionId?: string | null;
  interrupted?: boolean;
  research?: ResearchResult;
  stages?: Array<{
    key: string;
    title: string;
    state: "pending" | "running" | "done" | "error";
    index: number;
    durationMs: number;
  }>;
}

export type AssumptionVerdict = "confirmed" | "overturned" | "unverified";

export interface Review {
  actualOutcome: string;
  assumptions: Array<{ text: string; verdict: AssumptionVerdict }>;
  lesson: string;
  reviewedAt: string;
  reviewedVersionId: string;
}

export interface PendingUpdate {
  reason: string;
  factIds: string[];
  createdAt: string;
}

export type Scene = "life" | "study" | "career" | "finance" | "neutral";

export interface Session {
  id: string;
  question: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  scene: Scene;
  domain: string;
  facts: Fact[];
  chat: ChatMessage[];
  versions: Version[];
  currentVersionId: string | null;
  baseVersionId: string | null;
  pendingUpdate: PendingUpdate | null;
  review?: Review;
  deletedAt: string | null;
}

export type SituationKind = "event" | "constraint" | "context";

export interface SituationItem {
  id: string;
  text: string;
  kind: SituationKind;
  validUntil: string | null;
  sourceSessionId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type BackgroundSlotKey =
  | "education"
  | "location"
  | "work"
  | "family"
  | "constraint"
  | "other";

export interface BackgroundField {
  key: string;
  label: string;
  value: string;
}

export interface BackgroundEvidence {
  quote: string;
  sessionId: string | null;
  at: string;
}

export interface BackgroundSlot {
  key: BackgroundSlotKey;
  label: string;
  fields: BackgroundField[];
  summary: string;
  evidence: BackgroundEvidence[];
  updatedAt: string;
}

export type ThinkingCategory =
  | "tendency"
  | "value"
  | "bias"
  | "avoidance"
  | "style";

export interface ThinkingPattern {
  id: string;
  text: string;
  category: ThinkingCategory;
  confidence: number;
  evidence: Array<{ quote: string; sessionId: string | null; at: string }>;
  status: "candidate" | "confirmed" | "retired";
  createdAt: string;
  updatedAt: string;
  userEdited?: boolean;
}

export interface Profile {
  situation: SituationItem[];
  background: BackgroundSlot[];
  thinking: ThinkingPattern[];
  summary: string;
  domains: DomainProfile[];
  updatedAt: string | null;
}

export type TendencyStatus = "observing" | "formed" | "shifting" | "retired";
export type TendencyTrend = "rising" | "falling" | "stable";

export interface DomainEvidence {
  quote: string;
  sessionId: string | null;
  question: string;
  at: string;
  direction: number;
  strength: number;
}

export interface DomainTendency {
  axis: string;
  text: string;
  score: number;
  confidence: number;
  mass: number;
  evidence: DomainEvidence[];
  status: TendencyStatus;
  trend: TendencyTrend;
  updatedAt: string;
}

export interface DomainProfile {
  key: string;
  label: string;
  parentKey: string | null;
  summary: string;
  tendencies: DomainTendency[];
  sessions: string[];
  sampleCount: number;
  updatedAt: string | null;
}

export type CapabilityTier = "auto" | "strong" | "standard" | "lite";

export interface ApiProfile {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  tier: CapabilityTier;
  createdAt: string;
  updatedAt: string;
  lastTest?: { ok: boolean; message: string; at: string };
}

export interface LedgerStats {
  total: number;
  reviewed: number;
  openAssumptions: number;
  pendingAssumptions: Array<{
    sessionId: string;
    question: string;
    text: string;
  }>;
  topAngles: Array<{ id: string; name: string; count: number }>;
  lessons: Array<{ at: string; lesson: string }>;
  topBiases: Array<{ id: string; name: string; count: number }>;
}

export interface RunState {
  runId: string;
  sessionId: string;
  baseVersionId: string | null;
  stageIndex: number;
  stageKey: string;
  stageTitle: string;
  stageTotal: number;
  progressId: string;
  phase: "running";
}

export interface TurnState {
  messageId: string;
  text: string;
}

export interface AppState {  ready: boolean;
  view: View;
  apiProfiles: ApiProfile[];
  activeProfileId: string | null;
  sessions: Session[];
  activeSessionId: string | null;
  profile: Profile;
  customAngles: Angle[];
  ui: {
    viewVersionId: string | null;
    followLatest: boolean;
    ledgerTab: "list" | "summary";
    showTrash: boolean;
    mobilePane: "chat" | "canvas";
    progressOpen: string[];
    showMemoryDetail: boolean;
    settingsOpen: boolean;
    apiEditorId: string | null;
    reviewSessionId: string | null;
    angleQuery: string;
    angleRole: AngleRole | "all";
    includeKeysInExport: boolean;
  };
  runtime: {
    run: RunState | null;
    turn: TurnState | null;
    research: {
      sessionId: string;
      startedAt: string;
      query: string;
    } | null;
    notice: { id: string; text: string } | null;
  };
}

declare global {
  interface Window {
    __SCAFFOLD_STANDALONE__?: boolean;
  }
}

