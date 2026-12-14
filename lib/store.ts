import { ANGLE_MAP, allAngles, ROLE_LABELS } from "./angles";
import {
  applyDomainMerge,
  detectDomain,
  domainTendencyLines,
  findDomainProfile,
  getAxis,
  getDomainDef,
  lockSessionDomain,
  mergeTendencies,
  resolveDomainKey,
} from "./domains";
import { makeFact, mergeFacts, sanitizeFacts, sanitizeKind } from "./facts";
import { callStage, streamChat, testConnection, ClientLLMError } from "@/lib/llm";
import { migrateLegacy } from "./migration";
import type { JudgeResult, MemoryResult } from "./parse";
import { runPipeline } from "./pipeline";
import {
  applyBackgroundMemory,
  applyMemory,
  backgroundFromText,
  backgroundLines,
  emptyProfile,
  expireSituation,
  isConfirmedPattern,
  isDurableSituation,
  looksLikePatternEvidence,
  mergeBackgroundSlots,
  migrateBackground,
  sanitizeProfile,
  sanitizeSummary,
} from "./profile";
import { sanitizeSession } from "./session";
import { resolveTier, stagesFor } from "./stages";
import { detectDecisionMade, detectScene } from "./tone";
import type {
  Angle,
  ApiProfile,
  AppState,
  AssumptionVerdict,
  ChatMessage,
  Fact,
  LedgerStats,
  Profile,
  ResearchResult,
  Review,
  Scene,
  Session,
  SituationItem,
  ThinkingCategory,
  ThinkingPattern,
  Version,
  View,
} from "./types";
import {
  clampText,
  formatDate,
  normalizeKey,
  nowIso,
  uid,
} from "./utils";

const KEY = {
  profiles: "cs.v4.profiles",
  sessions: "cs.v4.sessions",
  profile: "cs.v4.profile",
  angles: "cs.v4.angles",
  meta: "cs.v4.meta",
} as const;

const MAX_VERSIONS = 50;

function initialState(): AppState {
  return {
    ready: false,
    view: "judge",
    apiProfiles: [],
    activeProfileId: null,
    sessions: [],
    activeSessionId: null,
    profile: emptyProfile(),
    customAngles: [],
    ui: {
      viewVersionId: null,
      followLatest: true,
      ledgerTab: "list",
      showTrash: false,
      mobilePane: "chat",
      progressOpen: [],
      showMemoryDetail: false,
      settingsOpen: false,
      apiEditorId: null,
      reviewSessionId: null,
      angleQuery: "",
      angleRole: "all",
      includeKeysInExport: false,
    },
    runtime: {
      run: null,
      turn: null,
      research: null,
      notice: null,
    },
  };
}

function readJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function sanitizeApiProfile(value: unknown): ApiProfile | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const baseUrl = clampText(row.baseUrl, 500);
  const model = clampText(row.model, 160);
  if (!baseUrl || !model) return null;
  const tier = ["auto", "strong", "standard", "lite"].includes(
    String(row.tier),
  )
    ? (row.tier as ApiProfile["tier"])
    : "auto";
  const lastTest = row.lastTest as Record<string, unknown> | undefined;
  return {
    id: clampText(row.id, 80) || uid("api"),
    name: clampText(row.name, 40) || model,
    baseUrl,
    apiKey: clampText(row.apiKey, 600),
    model,
    tier,
    createdAt: clampText(row.createdAt, 40) || nowIso(),
    updatedAt: clampText(row.updatedAt, 40) || nowIso(),
    lastTest: lastTest
      ? {
          ok: lastTest.ok === true,
          message: clampText(lastTest.message, 120),
          at: clampText(lastTest.at, 40) || nowIso(),
        }
      : undefined,
  };
}

export function activeProfile(state: AppState): ApiProfile | null {
  return (
    state.apiProfiles.find((profile) => profile.id === state.activeProfileId) ||
    state.apiProfiles[0] ||
    null
  );
}

export function activeSession(state: AppState): Session | null {
  return (
    state.sessions.find((session) => session.id === state.activeSessionId) ||
    null
  );
}

export function latestVersion(session: Session | null): Version | null {
  if (!session || !session.versions.length) return null;
  return (
    session.versions.find(
      (version) => version.id === session.currentVersionId,
    ) || session.versions[session.versions.length - 1]
  );
}

export function viewedVersion(
  state: AppState,
  session: Session | null,
): Version | null {
  if (!session) return null;
  const id = state.ui.viewVersionId;
  if (id) {
    const found = session.versions.find((version) => version.id === id);
    if (found) return found;
  }
  return latestVersion(session);
}

export function sessionList(state: AppState): Session[] {
  return state.sessions.filter((session) => !session.deletedAt);
}

export function trashList(state: AppState): Session[] {
  return state.sessions.filter((session) => session.deletedAt);
}

export function computeLedgerStats(sessions: Session[]): LedgerStats {
  const list = sessions.filter((session) => !session.deletedAt);
  const reviewed = list.filter((session) => session.review);
  const pendingAssumptions: LedgerStats["pendingAssumptions"] = [];
  const angleCount = new Map<string, number>();
  const angleName = new Map<string, string>();
  const biasCount = new Map<string, number>();
  const biasName = new Map<string, string>();

  for (const session of list) {
    const version = latestVersion(session);
    for (const assumption of version?.spine.assumptions || []) {
      const verdict = session.review?.assumptions.find(
        (item) => item.text === assumption.text,
      )?.verdict;
      if (!verdict || verdict === "unverified") {
        pendingAssumptions.push({
          sessionId: session.id,
          question:
            version?.factsRecap.coreJudgment || session.title || "这次判断",
          text: assumption.text,
        });
      }
    }
    for (const selection of version?.selections || []) {
      angleCount.set(
        selection.modelId,
        (angleCount.get(selection.modelId) || 0) + 1,
      );
      if (selection.modelSnapshot?.name) {
        angleName.set(selection.modelId, selection.modelSnapshot.name);
      }
    }
    for (const bias of version?.biasDiagnoses || []) {
      biasCount.set(bias.angleId, (biasCount.get(bias.angleId) || 0) + 1);
      biasName.set(bias.angleId, bias.name);
    }
  }

  return {
    total: list.length,
    reviewed: reviewed.length,
    openAssumptions: pendingAssumptions.length,
    pendingAssumptions: pendingAssumptions.slice(0, 5),
    topAngles: [...angleCount.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([id, count]) => ({
        id,
        name: angleName.get(id) || ANGLE_MAP[id]?.name || id,
        count,
      })),
    lessons: reviewed
      .filter((session) => session.review?.lesson)
      .sort((a, b) =>
        String(b.review?.reviewedAt).localeCompare(
          String(a.review?.reviewedAt),
        ),
      )
      .slice(0, 5)
      .map((session) => ({
        at: session.review?.reviewedAt || session.updatedAt,
        lesson: session.review?.lesson || "",
      })),
    topBiases: [...biasCount.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([id, count]) => ({
        id,
        name: biasName.get(id) || ANGLE_MAP[id]?.name || id,
        count,
      })),
  };
}

function friendlyError(error: unknown): {
  text: string;
  action: "settings" | "retry";
} {
  const message =
    error instanceof ClientLLMError
      ? error.message
      : (error as Error)?.message || "这一步没跑通";
  if (/401|403|unauthorized|api key|密钥|令牌/i.test(message)) {
    return {
      text: `接口没认这个 Key。看看 Key 和模型名。`,
      action: "settings",
    };
  }
  if (/429|rate|频繁/i.test(message)) {
    return { text: `接口限流。等一会儿。`, action: "retry" };
  }
  return { text: message, action: "retry" };
}

export class Store {
  private state: AppState;
  private listeners = new Set<() => void>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private aborters = new Map<string, AbortController>();
  private booted = false;

  constructor() {
    this.state = initialState();
  }

  getState = (): AppState => this.state;

  getServerState = (): AppState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  private set(
    updater: (state: AppState) => AppState,
    options: { save?: boolean } = {},
  ): void {
    const previous = this.state;
    const next = updater(previous);
    if (next === previous) return;
    this.state = next;
    this.emit();
    const shouldSave =
      options.save ??
      (next.sessions !== previous.sessions ||
        next.profile !== previous.profile ||
        next.apiProfiles !== previous.apiProfiles ||
        next.customAngles !== previous.customAngles);
    if (shouldSave) this.scheduleSave();
  }

  private patch(partial: Partial<AppState>): void {
    this.set((state) => ({ ...state, ...partial }));
  }

  private scheduleSave(): void {
    if (typeof window === "undefined") return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.persistNow();
    }, 400);
  }

  private persistNow(): void {
    if (typeof window === "undefined") return;
    try {
      localStorage.setItem(KEY.profiles, JSON.stringify(this.state.apiProfiles));
      localStorage.setItem(KEY.sessions, JSON.stringify(this.state.sessions));
      localStorage.setItem(KEY.profile, JSON.stringify(this.state.profile));
      localStorage.setItem(KEY.angles, JSON.stringify(this.state.customAngles));
      localStorage.setItem(
        KEY.meta,
        JSON.stringify({
          activeSessionId: this.state.activeSessionId,
          activeProfileId: this.state.activeProfileId,
          view: this.state.view,
        }),
      );
    } catch {
      this.warn("本地空间满了。先导出备份，再删一些旧判断。");
    }
  }

  boot(): void {
    if (this.booted || typeof window === "undefined") return;
    this.booted = true;

    const meta = (readJson(KEY.meta) || {}) as Record<string, unknown>;
    const storedProfiles = readJson(KEY.profiles);
    const storedSessions = readJson(KEY.sessions);
    const storedProfile = readJson(KEY.profile);
    const storedAngles = readJson(KEY.angles);

    let profiles: ApiProfile[] = Array.isArray(storedProfiles)
      ? storedProfiles
          .map(sanitizeApiProfile)
          .filter((profile): profile is ApiProfile => Boolean(profile))
      : [];
    let sessions: Session[] = Array.isArray(storedSessions)
      ? storedSessions
          .map(sanitizeSession)
          .filter((session): session is Session => Boolean(session))
      : [];
    let profile = storedProfile ? sanitizeProfile(storedProfile) : emptyProfile();
    let customAngles: Angle[] = Array.isArray(storedAngles)
      ? (storedAngles as Angle[]).filter(
          (angle) => angle && typeof angle.id === "string" && angle.name,
        )
      : [];
    let migrationNotice = "";

    const needsMigration =
      !Array.isArray(storedSessions) &&
      !Array.isArray(storedProfiles) &&
      !storedProfile;

    if (needsMigration) {
      const migration = migrateLegacy();
      if (migration.migrated) {
        profiles = migration.apiProfiles;
        sessions = migration.sessions;
        profile = migration.profile;
        customAngles = migration.customAngles;
        migrationNotice = `旧数据已迁移：${migration.stats.sessions} 次判断 / ${migration.stats.versions} 个版本 / ${migration.stats.memories} 条记忆`;
        if (migration.warnings.length) {
          migrationNotice += `；${migration.warnings[0]}`;
        }
      }
    }

    const activeProfileId =
      profiles.find((item) => item.id === meta.activeProfileId)?.id ||
      profiles[0]?.id ||
      null;
    const activeSessionId =
      sessions.find((item) => item.id === meta.activeSessionId)?.id ||
      sessions.find((item) => !item.deletedAt)?.id ||
      null;

    profile = migrateBackground(expireSituation(profile));

    this.set(
      (state) => ({
        ...state,
        ready: true,
        apiProfiles: profiles,
        activeProfileId,
        sessions,
        activeSessionId,
        profile,
        customAngles,
        view: "judge",
        runtime: migrationNotice
          ? { ...state.runtime, notice: { id: uid("n"), text: migrationNotice } }
          : state.runtime,
      }),
      { save: false },
    );
  }

  // ---------------------------------------------------------------- UI
  setView(view: View): void {
    this.set((state) => ({ ...state, view }));
  }

  setMobilePane(mobilePane: "chat" | "canvas"): void {
    this.set((state) => ({
      ...state,
      ui: { ...state.ui, mobilePane },
    }));
  }

  setLedgerTab(ledgerTab: "list" | "summary"): void {
    this.set((state) => ({ ...state, ui: { ...state.ui, ledgerTab } }));
  }

  toggleTrash(): void {
    this.set((state) => ({
      ...state,
      ui: { ...state.ui, showTrash: !state.ui.showTrash },
    }));
  }

  toggleProgress(id: string): void {
    this.set((state) => {
      const open = state.ui.progressOpen.includes(id)
        ? state.ui.progressOpen.filter((item) => item !== id)
        : [...state.ui.progressOpen, id];
      return { ...state, ui: { ...state.ui, progressOpen: open } };
    });
  }

  toggleMemoryDetail(): void {
    this.set((state) => ({
      ...state,
      ui: { ...state.ui, showMemoryDetail: !state.ui.showMemoryDetail },
    }));
  }

  showVersion(id: string | null): void {
    this.set((state) => ({
      ...state,
      ui: {
        ...state.ui,
        viewVersionId: id,
        followLatest: !id,
        mobilePane: "canvas",
      },
    }));
  }

  openSettings(): void {
    this.set((state) => ({
      ...state,
      ui: { ...state.ui, settingsOpen: true, apiEditorId: null },
    }));
  }

  closeSettings(): void {
    this.set((state) => ({
      ...state,
      ui: { ...state.ui, settingsOpen: false, apiEditorId: null },
    }));
  }

  openReview(sessionId: string): void {
    this.set((state) => ({
      ...state,
      ui: { ...state.ui, reviewSessionId: sessionId },
    }));
  }

  closeReview(): void {
    this.set((state) => ({
      ...state,
      ui: { ...state.ui, reviewSessionId: null },
    }));
  }

  setAngleQuery(query: string): void {
    this.set((state) => ({
      ...state,
      ui: { ...state.ui, angleQuery: query },
    }));
  }

  setAngleRole(role: AppState["ui"]["angleRole"]): void {
    this.set((state) => ({
      ...state,
      ui: { ...state.ui, angleRole: role },
    }));
  }

  setIncludeKeys(include: boolean): void {
    this.set((state) => ({
      ...state,
      ui: { ...state.ui, includeKeysInExport: include },
    }));
  }

  warn(text: string): void {
    this.set((state) => ({
      ...state,
      runtime: { ...state.runtime, notice: { id: uid("n"), text } },
    }));
  }

  clearNotice(id: string): void {
    this.set((state) => {
      if (state.runtime.notice?.id !== id) return state;
      return {
        ...state,
        runtime: { ...state.runtime, notice: null },
      };
    });
  }

  // ---------------------------------------------------------------- sessions
  newSession(): void {
    this.stop();
    this.set((prev) => {
      const current = prev.sessions.find(
        (session) => session.id === prev.activeSessionId,
      );
      const dropDraft =
        current && !current.versions.length && !current.chat.length;
      return {
        ...prev,
        sessions: dropDraft
          ? prev.sessions.filter((session) => session.id !== current.id)
          : prev.sessions,
        activeSessionId: null,
        view: "judge",
        ui: {
          ...prev.ui,
          viewVersionId: null,
          followLatest: true,
          mobilePane: "chat",
        },
        runtime: { ...prev.runtime, notice: null },
      };
    });
  }

  openSession(id: string): void {
    this.set((state) => ({
      ...state,
      activeSessionId: id,
      view: "judge",
      ui: {
        ...state.ui,
        viewVersionId: null,
        followLatest: true,
        mobilePane: "canvas",
      },
    }));
  }

  removeSession(id: string): void {
    this.set((state) => ({
      ...state,
      sessions: state.sessions.map((session) =>
        session.id === id ? { ...session, deletedAt: nowIso() } : session,
      ),
      activeSessionId:
        state.activeSessionId === id
          ? state.sessions.find(
              (session) => session.id !== id && !session.deletedAt,
            )?.id || null
          : state.activeSessionId,
    }));
  }

  restoreSession(id: string): void {
    this.set((state) => ({
      ...state,
      sessions: state.sessions.map((session) =>
        session.id === id ? { ...session, deletedAt: null } : session,
      ),
    }));
  }

  purgeSession(id: string): void {
    this.set((state) => ({
      ...state,
      sessions: state.sessions.filter((session) => session.id !== id),
      activeSessionId:
        state.activeSessionId === id ? null : state.activeSessionId,
    }));
  }

  private updateSession(
    id: string,
    updater: (session: Session) => Session,
  ): void {
    this.set((state) => ({
      ...state,
      sessions: state.sessions.map((session) =>
        session.id === id ? updater(session) : session,
      ),
    }));
  }

  private appendChat(sessionId: string, message: ChatMessage): void {
    this.updateSession(sessionId, (session) => ({
      ...session,
      chat: [...session.chat, message],
      updatedAt: nowIso(),
    }));
  }

  // ---------------------------------------------------------------- api profiles
  saveApiProfile(input: {
    id?: string | null;
    name: string;
    baseUrl: string;
    apiKey: string;
    model: string;
    tier: ApiProfile["tier"];
  }): void {
    const now = nowIso();
    this.set((state) => {
      const existing = input.id
        ? state.apiProfiles.find((profile) => profile.id === input.id)
        : null;
      if (existing) {
        const updated: ApiProfile = {
          ...existing,
          name: clampText(input.name, 40) || existing.name,
          baseUrl: clampText(input.baseUrl, 500),
          apiKey: clampText(input.apiKey, 600),
          model: clampText(input.model, 160),
          tier: input.tier,
          updatedAt: now,
          lastTest: undefined,
        };
        return {
          ...state,
          apiProfiles: state.apiProfiles.map((profile) =>
            profile.id === existing.id ? updated : profile,
          ),
          activeProfileId: state.activeProfileId || updated.id,
          ui: { ...state.ui, apiEditorId: null },
        };
      }
      const created: ApiProfile = {
        id: uid("api"),
        name: clampText(input.name, 40) || input.model || "新接口",
        baseUrl: clampText(input.baseUrl, 500),
        apiKey: clampText(input.apiKey, 600),
        model: clampText(input.model, 160),
        tier: input.tier,
        createdAt: now,
        updatedAt: now,
      };
      return {
        ...state,
        apiProfiles: [...state.apiProfiles, created],
        activeProfileId: state.activeProfileId || created.id,
        ui: { ...state.ui, apiEditorId: null },
      };
    });
  }

  setActiveProfile(id: string): void {
    this.set((state) => ({ ...state, activeProfileId: id }));
  }

  deleteApiProfile(id: string): void {
    this.set((state) => {
      const profiles = state.apiProfiles.filter((profile) => profile.id !== id);
      return {
        ...state,
        apiProfiles: profiles,
        activeProfileId:
          state.activeProfileId === id
            ? profiles[0]?.id || null
            : state.activeProfileId,
      };
    });
  }

  async testApiProfile(id: string): Promise<void> {
    const profile = this.state.apiProfiles.find((item) => item.id === id);
    if (!profile) return;
    const result = await testConnection(profile);
    this.set((state) => ({
      ...state,
      apiProfiles: state.apiProfiles.map((item) =>
        item.id === id
          ? {
              ...item,
              lastTest: { ...result, at: nowIso() },
              updatedAt: nowIso(),
            }
          : item,
      ),
    }));
  }

  // ---------------------------------------------------------------- angles
  addAngle(input: {
    name: string;
    role: Angle["role"];
    plain: string;
    tags: string[];
  }): void {
    const angle: Angle = {
      id: uid("a"),
      name: clampText(input.name, 40),
      role: input.role,
      plain: clampText(input.plain, 240),
      definition: clampText(input.plain, 300),
      appliesWhen: "",
      failsWhen: "",
      tags: input.tags.slice(0, 8),
      tensionWith: [],
      custom: true,
    };
    if (!angle.name || !angle.plain) return;
    this.set((state) => ({
      ...state,
      customAngles: [...state.customAngles, angle],
    }));
    this.warn(`已加进模型库：${ROLE_LABELS[angle.role]}`);
  }

  removeAngle(id: string): void {
    this.set((state) => ({
      ...state,
      customAngles: state.customAngles.filter((angle) => angle.id !== id),
    }));
  }

  // ---------------------------------------------------------------- profile
  private setProfile(profile: Profile): void {
    this.set((state) => ({
      ...state,
      profile: { ...profile, updatedAt: nowIso() },
    }));
  }

  addSituation(text: string, validUntil: string | null): void {
    const clean = clampText(text, 120);
    if (!clean) return;
    if (!isDurableSituation(clean)) {
      this.warn("具体日期、考试安排或已经做完的事，写在这次判断里就好，不用放进长期处境。");
      return;
    }
    const result = applyMemory({
      profile: this.state.profile,
      question: "",
      userText: clean,
      sessionId: null,
      situation: [
        {
          text: clean,
          kind: "context",
          validUntil: validUntil || null,
        },
      ],
      thinking: [],
      summary: "",
    });
    if (!result.addedSituation) {
      this.warn("这条已经记过了，或者更像一次性的安排。");
      return;
    }
    this.setProfile(result.profile);
    this.warn("已加进当前处境");
  }

  updateSituation(id: string, patch: Partial<SituationItem>): void {
    this.set((state) => ({
      ...state,
      profile: {
        ...state.profile,
        situation: state.profile.situation.map((item) =>
          item.id === id
            ? { ...item, ...patch, updatedAt: nowIso() }
            : item,
        ),
      },
    }));
  }

  dropSituation(id: string): void {
    this.set((state) => ({
      ...state,
      profile: {
        ...state.profile,
        situation: state.profile.situation.filter((item) => item.id !== id),
      },
    }));
  }

  dropBackgroundSlot(key: string): void {
    this.set((state) => ({
      ...state,
      profile: {
        ...state.profile,
        background: state.profile.background.filter((slot) => slot.key !== key),
      },
    }));
  }

  addThinking(text: string, category: ThinkingCategory): void {
    const clean = clampText(text, 120);
    if (!clean) return;
    const now = nowIso();
    const pattern: ThinkingPattern = {
      id: uid("think"),
      text: clean,
      category,
      confidence: 0.6,
      evidence: [],
      status: "confirmed",
      createdAt: now,
      updatedAt: now,
      userEdited: true,
    };
    this.set((state) => ({
      ...state,
      profile: {
        ...state.profile,
        thinking: [pattern, ...state.profile.thinking].slice(0, 30),
      },
    }));
    this.warn("已加进思维画像");
  }

  updateThinking(id: string, patch: Partial<ThinkingPattern>): void {
    this.set((state) => ({
      ...state,
      profile: {
        ...state.profile,
        thinking: state.profile.thinking.map((item) =>
          item.id === id
            ? {
                ...item,
                ...patch,
                userEdited: true,
                status: "confirmed",
                updatedAt: nowIso(),
              }
            : item,
        ),
      },
    }));
  }

  dropThinking(id: string): void {
    this.set((state) => ({
      ...state,
      profile: {
        ...state.profile,
        thinking: state.profile.thinking.filter((item) => item.id !== id),
      },
    }));
  }

  dropDomain(key: string): void {
    this.set((state) => ({
      ...state,
      profile: {
        ...state.profile,
        domains: state.profile.domains.filter((domain) => domain.key !== key),
      },
    }));
  }

  setSummary(text: string): void {
    this.set((state) => ({
      ...state,
      profile: {
        ...state.profile,
        summary: clampText(text, 400),
        updatedAt: nowIso(),
      },
    }));
  }

  async refreshPersonaNow(): Promise<void> {
    const profile = activeProfile(this.state);
    if (!profile) {
      this.openSettings();
      this.warn("还差一个 Key");
      return;
    }
    const current = this.state.profile;
    const thinking = current.thinking
      .filter((item) => item.status !== "retired" && isConfirmedPattern(item))
      .map((item) => item.text);
    if (!thinking.length) {
      this.warn("还没有足够证据形成画像；多聊几次，或手动加一条。");
      return;
    }
    try {
      const { data } = await callStage<{ persona: string }>(profile, "persona", {
        thinking,
        previous: current.summary,
      });
      const summary = sanitizeSummary(data.persona) || current.summary;
      this.set((state) => ({
        ...state,
        profile: { ...state.profile, summary, updatedAt: nowIso() },
      }));
      this.warn("画像已重新总结");
    } catch (error) {
      this.warn(`总结失败：${(error as Error).message}`);
    }
  }

  // ---------------------------------------------------------------- run
  async submit(text: string): Promise<void> {
    const clean = clampText(text, 8000);
    if (!clean) return;
    const state = this.state;
    if (state.runtime.run) {
      this.warn("在跑。等这一版。");
      return;
    }
    const session = activeSession(state);
    if (!session || (!session.versions.length && !session.chat.length)) {
      await this.startSession(clean);
      return;
    }
    if (!session.versions.length) {
      await this.resumePending(session, clean);
      return;
    }
    await this.chat(session, clean);
  }

  private isRetryText(text: string): boolean {
    return /^(继续|重试|再试一次|再试试|接着|继续判断|重新生成|重新判断|再来一次)[。！!？?\s]*$/.test(
      text.trim(),
    );
  }

  private pendingContext(session: Session): string {
    const users = session.chat.filter((message) => message.type === "user");
    return users
      .slice(1)
      .map((message) => message.text)
      .filter((text) => !this.isRetryText(text))
      .join("\n")
      .slice(-4000);
  }

  private async resumePending(
    session: Session,
    text: string,
    options: { append?: boolean } = {},
  ): Promise<void> {
    const value = clampText(text, 8000);
    if (value && options.append !== false) {
      this.appendChat(session.id, {
        id: uid("m"),
        type: "user",
        at: nowIso(),
        text: value,
      });
    }
    const fresh =
      this.state.sessions.find((item) => item.id === session.id) || session;
    const context = this.pendingContext(fresh);
    await this.runForSession(
      fresh,
      {
        type: "user_message",
        messageId: fresh.chat[fresh.chat.length - 1]?.id || null,
        reason: context ? "带着后续补充，重新生成判断" : "继续上一次判断",
      },
      null,
      fresh.facts,
      context,
    );
  }

  private async startSession(question: string): Promise<void> {
    const state = this.state;
    const userMessage: ChatMessage = {
      id: uid("m"),
      type: "user",
      at: nowIso(),
      text: question,
    };
    const scene = detectScene(question);
    const domain = detectDomain(question);
    const session: Session = {
      id: uid("s"),
      question,
      title: question.slice(0, 40),
      createdAt: nowIso(),
      updatedAt: nowIso(),
      scene,
      domain,
      facts: [],
      chat: [userMessage],
      versions: [],
      currentVersionId: null,
      baseVersionId: null,
      pendingUpdate: null,
      deletedAt: null,
    };

    this.set((prev) => ({
      ...prev,
      sessions: [session, ...prev.sessions],
      activeSessionId: session.id,
      view: "judge",
      ui: {
        ...prev.ui,
        viewVersionId: null,
        followLatest: true,
        mobilePane: "chat",
      },
    }));

    await this.runForSession(session, {
      type: "initial",
      messageId: userMessage.id,
      reason: "",
    });
  }

  private async chat(session: Session, text: string): Promise<void> {
    const userMessage: ChatMessage = {
      id: uid("m"),
      type: "user",
      at: nowIso(),
      text,
    };
    const version = latestVersion(session);
    if (!version) {
      await this.resumePending(session, text);
      return;
    }
    const scene = detectScene(session.question, text);
    this.updateSession(session.id, (item) => ({
      ...item,
      chat: [...item.chat, userMessage],
      scene,
      updatedAt: nowIso(),
    }));

    const decision = detectDecisionMade(text);
    if (decision.made) {
      try {
        await this.replyStream(session.id, text, version, true);
      } catch (error) {
        const friendly = friendlyError(error);
        this.appendChat(session.id, {
          id: uid("m"),
          type: "error",
          at: nowIso(),
          text: friendly.text,
          action: friendly.action,
        });
        return;
      }
      const choice = decision.choice || text.slice(0, 30);
      // 决定属于这次判断的事实，不是长期背景，不写进画像。
      const decisionFact = makeFact({
        text: `已决定：${choice}`,
        kind: "fact",
        source: "chat",
        messageId: userMessage.id,
      });
      if (decisionFact) {
        this.updateSession(session.id, (item) => ({
          ...item,
          facts: mergeFacts(item.facts, [decisionFact]),
        }));
      }
      this.appendChat(session.id, {
        id: uid("m"),
        type: "sys",
        at: nowIso(),
        text: `记下你的决定${decision.choice ? `：${decision.choice}` : ""}。之后可以在账本里回填结果。`,
      });
      const fresh =
        this.state.sessions.find((item) => item.id === session.id) || session;
      await this.updateDomainMemory(
        fresh,
        version,
        this.chatTailOf(fresh),
        true,
      );
      return;
    }

    const research = await this.runChatResearch(session, text);
    const [chatResult, judgeResult] = await Promise.allSettled([
      this.replyStream(session.id, text, version, false, research),
      this.judgeMessage(session, text, version),
    ]);

    if (chatResult.status === "rejected") {
      const friendly = friendlyError(chatResult.reason);
      this.appendChat(session.id, {
        id: uid("m"),
        type: "error",
        at: nowIso(),
        text: friendly.text,
        action: friendly.action,
      });
    }

    if (research) {
      this.appendChat(session.id, {
        id: uid("m"),
        type: "bot",
        at: nowIso(),
        text: research.summary || "查到几条来源。",
        research,
      });
    }

    if (judgeResult.status === "fulfilled" && judgeResult.value) {
      const judge = judgeResult.value;
      const update = this.shouldUpdate(judge);
      if (update) {
        const facts = judge.factDelta
          .filter((delta) => delta.material)
          .map((delta) =>
            makeFact({
              text: delta.text,
              kind: sanitizeKind(delta.kind),
              source: "chat",
              messageId: userMessage.id,
            }),
          )
          .filter((fact): fact is Fact => Boolean(fact));
        const reason =
          judge.reason || facts[0]?.text || "你补充了会影响判断的信息";
        this.updateSession(session.id, (item) => ({
          ...item,
          facts: mergeFacts(item.facts, facts),
          pendingUpdate: null,
          updatedAt: nowIso(),
        }));
        this.appendChat(session.id, {
          id: uid("m"),
          type: "sys",
          at: nowIso(),
          text: `收到新信息：${reason}。自动更新判断。`,
        });
        const fresh =
          this.state.sessions.find((item) => item.id === session.id) ||
          session;
        const latest = latestVersion(fresh);
        if (latest) {
          await this.runForSession(
            fresh,
            {
              type: "user_message",
              messageId: userMessage.id,
              reason,
            },
            latest,
            fresh.facts,
          );
        }
      } else if (judge.verdict === "clarify" && judge.clarifyingQuestion) {
        this.appendChat(session.id, {
          id: uid("m"),
          type: "bot",
          at: nowIso(),
          text: judge.clarifyingQuestion,
        });
      }
    }
  }

  private async replyStream(
    sessionId: string,
    message: string,
    version: Version,
    decisionMade: boolean,
    research?: ResearchResult | null,
  ): Promise<void> {
    const state = this.state;
    const session = state.sessions.find((item) => item.id === sessionId);
    const profile = activeProfile(state);
    if (!session || !profile) throw new Error("先填一个 API Key");
    const messageId = uid("turn");
    const abort = new AbortController();
    this.aborters.set(messageId, abort);
    this.set((prev) => ({
      ...prev,
      runtime: {
        ...prev.runtime,
        turn: { messageId, text: "" },
      },
    }));

    try {
      const history = session.chat.filter(
        (item) => item.type === "user" || item.type === "bot",
      );
      const last = history.at(-1);
      if (last && last.type === "user" && last.text === message) {
        history.pop();
      }
      const recentChat = history.slice(-8).map((item) => ({
        role: item.type === "user" ? "user" : "bot",
        text: item.text.slice(0, 300),
      }));
      const text = await streamChat(
        profile,
        {
          question: session.question,
          judgment: version.spine.judgment,
          confirmedFacts: version.factsRecap.confirmedFacts,
          missingInfo: version.factsRecap.missingInfo,
          assumptions: version.spine.assumptions.map((item) => item.text),
          recentChat,
          message,
          scene: session.scene,
          decisionMade,
          domain: this.domainPayload(session),
          research: research || null,
        },
        {
          signal: abort.signal,
          onDelta: (_delta, full) => {
            this.set((prev) => {
              if (prev.runtime.turn?.messageId !== messageId) return prev;
              return {
                ...prev,
                runtime: {
                  ...prev.runtime,
                  turn: { messageId, text: full },
                },
              };
            });
          },
        },
      );

      this.set((prev) => ({
        ...prev,
        runtime: {
          ...prev.runtime,
          turn:
            prev.runtime.turn?.messageId === messageId
              ? null
              : prev.runtime.turn,
        },
      }));
      if (text) {
        this.appendChat(sessionId, {
          id: uid("m"),
          type: "bot",
          at: nowIso(),
          text,
        });
      } else {
        this.appendChat(sessionId, {
          id: uid("m"),
          type: "bot",
          at: nowIso(),
          text: "（这次没有拿到回复，可以再问一次。）",
        });
      }
    } finally {
      this.aborters.delete(messageId);
      this.set((prev) => ({
        ...prev,
        runtime: {
          ...prev.runtime,
          turn:
            prev.runtime.turn?.messageId === messageId
              ? null
              : prev.runtime.turn,
        },
      }));
    }
  }

  private async judgeMessage(
    session: Session,
    message: string,
    version: Version,
  ): Promise<JudgeResult | null> {
    const profile = activeProfile(this.state);
    if (!profile) return null;
    const abort = new AbortController();
    const id = uid("judge");
    this.aborters.set(id, abort);
    try {
      const recentChat = session.chat
        .slice(-8)
        .filter((item) => item.type === "user" || item.type === "bot")
        .map((item) => ({
          role: item.type === "user" ? "user" : "bot",
          text: item.text.slice(0, 300),
        }));
      const { data } = await callStage<JudgeResult>(
        profile,
        "judge",
        {
          question: session.question,
          judgment: version.spine.judgment,
          confirmedFacts: version.factsRecap.confirmedFacts,
          recentChat,
          message,
        },
        { signal: abort.signal },
      );
      return data;
    } catch {
      return null;
    } finally {
      this.aborters.delete(id);
    }
  }

  private shouldUpdate(judge: JudgeResult): boolean {
    if (judge.verdict === "manual") return true;
    if (judge.verdict === "update_facts") {
      return judge.factDelta.some((delta) => delta.material);
    }
    if (
      judge.verdict === "challenge" &&
      judge.challenge &&
      judge.challenge.wouldChange !== "none" &&
      judge.confidence >= 0.6
    ) {
      return true;
    }
    return false;
  }

  async updateJudgment(
    sessionId?: string,
    baseVersionId?: string | null,
  ): Promise<void> {
    const state = this.state;
    const profile = activeProfile(state);
    if (!profile) {
      this.openSettings();
      this.warn("还差一个 Key");
      return;
    }
    if (state.runtime.run) {
      this.warn("在跑。等这一版完成。");
      return;
    }
    const session =
      state.sessions.find((item) => item.id === (sessionId || state.activeSessionId)) ||
      activeSession(state);
    if (!session) return;
    const baseVersion = baseVersionId
      ? session.versions.find((version) => version.id === baseVersionId) || null
      : latestVersion(session);
    const pending = session.pendingUpdate;
    const facts =
      baseVersionId && baseVersion
        ? baseVersion.factsSnapshot.entries
        : session.facts;

    this.updateSession(session.id, (item) => ({
      ...item,
      pendingUpdate: null,
      baseVersionId: baseVersionId || null,
    }));

    await this.runForSession(
      session,
      {
        type: baseVersionId ? "manual" : "user_message",
        messageId: null,
        reason: pending?.reason || "",
      },
      baseVersion,
      facts,
    );
  }

  async rerun(): Promise<void> {
    await this.updateJudgment();
  }

  async rerunFrom(versionId: string): Promise<void> {
    await this.updateJudgment(undefined, versionId);
  }

  dismissPendingUpdate(sessionId: string): void {
    this.updateSession(sessionId, (session) => ({
      ...session,
      pendingUpdate: null,
      chat: session.chat.map((message) =>
        message.action === "update"
          ? { ...message, action: null, text: "这条先不更新，继续聊。" }
          : message,
      ),
    }));
    this.appendChat(sessionId, {
      id: uid("m"),
      type: "sys",
      at: nowIso(),
      text: "先不更新，继续聊。有新情况随时可以点「更新判断」。",
    });
  }

  private resolvePendingMessages(sessionId: string, text: string): void {
    this.updateSession(sessionId, (session) => ({
      ...session,
      chat: session.chat.map((message) =>
        message.action === "update"
          ? { ...message, action: null, text }
          : message,
      ),
    }));
  }

  async retryLast(): Promise<void> {
    const session = activeSession(this.state);
    if (!session) return;
    const lastUser = [...session.chat]
      .reverse()
      .find((message) => message.type === "user");
    if (!lastUser) return;
    if (!session.versions.length) {
      await this.resumePending(session, "", { append: false });
      return;
    }
    await this.updateJudgment(session.id);
  }

  stop(): void {
    let any = false;
    for (const aborter of this.aborters.values()) {
      aborter.abort("user");
      any = true;
    }
    if (any) this.warn("停了");
  }

  private beginResearch(sessionId: string, query: string): void {
    this.set((state) => ({
      ...state,
      runtime: {
        ...state.runtime,
        research: {
          sessionId,
          startedAt: nowIso(),
          query: query.slice(0, 120),
        },
      },
    }));
  }

  private endResearch(): void {
    if (!this.state.runtime.research) return;
    this.set((state) => ({
      ...state,
      runtime: { ...state.runtime, research: null },
    }));
  }

  private async researchForSession(
    session: Session,
    query: string,
    signal?: AbortSignal,
  ): Promise<ResearchResult | null> {
    const profile = activeProfile(this.state);
    if (!profile) return null;
    this.beginResearch(session.id, query);
    const request = callStage<ResearchResult | null>(
      profile,
      "research",
      { question: query },
      { signal },
    )
      .then((result) => result.data)
      .catch(() => null);
    const first = await Promise.race([
      request,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 25_000)),
    ]);
    this.endResearch();
    if (!first) {
      void request.then(async (late) => {
        if (!late) return;
        const current = this.state.sessions.find(
          (item) => item.id === session.id,
        );
        if (!current || current.deletedAt) return;
        this.appendChat(session.id, {
          id: uid("m"),
          type: "bot",
          at: nowIso(),
          text: late.summary || "查到几条来源。",
          research: late,
        });
        const latest = latestVersion(current);
        if (!latest) return;
        const note = [
          late.summary,
          ...late.sources.map(
            (source) =>
              `- ${source.title} ${source.url}${source.snippet ? `：${source.snippet}` : ""}`,
          ),
        ]
          .filter(Boolean)
          .join("\n")
          .slice(0, 2000);
        const judge = await this.judgeMessage(
          current,
          `补充资料：\n${note}`,
          latest,
        );
        if (judge && this.shouldUpdate(judge)) {
          await this.runForSession(
            current,
            {
              type: "user_message",
              messageId: null,
              reason: "联网资料补充",
            },
            latest,
            current.facts,
            `联网资料：\n${note}`,
          );
        }
      });
    }
    return first;
  }

  private async runChatResearch(
    session: Session,
    text: string,
  ): Promise<ResearchResult | null> {
    return this.researchForSession(
      session,
      `${session.question}\n${text}`.slice(0, 4000),
    );
  }

  private async runForSession(
    session: Session,
    trigger: Version["trigger"],
    baseVersion: Version | null = null,
    factsOverride?: Fact[],
    context?: string,
  ): Promise<void> {
    if (this.state.runtime.run) return;
    const state = this.state;
    const api = activeProfile(state);
    if (!api) {
      this.openSettings();
      this.warn("还差一个 Key");
      return;
    }

    const defs = stagesFor(resolveTier(api));
    const progressId = uid("p");
    const progress: ChatMessage = {
      id: progressId,
      type: "progress",
      at: nowIso(),
      text: "正在理清",
      status: "running",
      stages: defs.map((stage, index) => ({
        key: stage.key,
        title: stage.title,
        state: "pending",
        index: index + 1,
        durationMs: 0,
      })),
    };
    this.updateSession(session.id, (item) => ({
      ...item,
      chat: [...item.chat, progress],
      updatedAt: nowIso(),
    }));

    const runId = uid("run");
    const abort = new AbortController();
    this.aborters.set(runId, abort);
    const baseVersionId = baseVersion?.id || null;
    this.set((prev) => ({
      ...prev,
      runtime: {
        ...prev.runtime,
        run: {
          runId,
          sessionId: session.id,
          baseVersionId,
          stageIndex: 1,
          stageKey: defs[0].key,
          stageTitle: defs[0].title,
          stageTotal: defs.length,
          progressId,
          phase: "running",
        },
      },
    }));

    const patchProgress = (patch: Partial<ChatMessage>) => {
      this.updateSession(session.id, (item) => ({
        ...item,
        chat: item.chat.map((message) =>
          message.id === progressId ? { ...message, ...patch } : message,
        ),
      }));
    };

    try {
      const latestUser = [...session.chat]
        .reverse()
        .find((message) => message.type === "user")?.text;
      const researchQuery = [session.question, latestUser, context]
        .filter(Boolean)
        .join("\n")
        .slice(0, 4000);
      const research = await this.researchForSession(
        session,
        researchQuery,
        abort.signal,
      );
      const version = await runPipeline(
        {
          question: session.question,
          facts: factsOverride || session.facts,
          sessionId: session.id,
          domain: session.domain,
          context,
          research,
          parentVersionId: baseVersion?.id || null,
          versionIndex: (session.versions.at(-1)?.index || 0) + 1,
          trigger,
          api,
          profile: this.state.profile,
          customAngles: this.state.customAngles,
          scene: session.scene,
        },
        {
          signal: abort.signal,
          onStageStart: (stage, index, total) => {
            patchProgress({
              stages: defs.map((item, i) => ({
                key: item.key,
                title: item.title,
                state:
                  i + 1 < index
                    ? "done"
                    : i + 1 === index
                      ? "running"
                      : "pending",
                index: i + 1,
                durationMs: 0,
              })),
            });
            this.set((prev) => ({
              ...prev,
              runtime: {
                ...prev.runtime,
                run: prev.runtime.run
                  ? {
                      ...prev.runtime.run,
                      stageIndex: index,
                      stageKey: stage.key,
                      stageTitle: stage.title,
                      stageTotal: total,
                    }
                  : prev.runtime.run,
              },
            }));
          },
          onStageDone: (stage, index, durationMs) => {
            patchProgress({
              stages: defs.map((item, i) => ({
                key: item.key,
                title: item.title,
                state:
                  i + 1 < index
                    ? "done"
                    : i + 1 === index
                      ? "done"
                      : "pending",
                index: i + 1,
                durationMs: i + 1 === index ? durationMs : 0,
              })),
            });
          },
        },
      );

      const stepsDone = version.steps.filter(
        (step) => step.state === "done",
      ).length;
      patchProgress({
        status: "done",
        text: `理清了 · ${stepsDone} 步`,
        stages: version.steps.map((step, index) => ({
          key: step.key,
          title: step.title,
          state: step.state,
          index: index + 1,
          durationMs: step.durationMs,
        })),
      });

      this.updateSession(session.id, (item) => {
        const versions = [...item.versions, version].slice(-MAX_VERSIONS);
        return {
          ...item,
          versions,
          currentVersionId: version.id,
          baseVersionId: null,
          pendingUpdate: null,
          facts: mergeFacts(item.facts, version.factsSnapshot.entries),
          updatedAt: nowIso(),
        };
      });

      if (trigger.type !== "initial") {
        this.resolvePendingMessages(
          session.id,
          `已更新判断${trigger.reason ? ` · ${trigger.reason}` : ""}。`,
        );
        this.appendChat(session.id, {
          id: uid("m"),
          type: "sys",
          at: nowIso(),
          text: `更新完成 · 第 ${version.index} 版${trigger.reason ? ` — ${trigger.reason}` : ""}`,
          versionId: version.id,
        });
      }
      if (version.degraded) {
        this.appendChat(session.id, {
          id: uid("m"),
          type: "sys",
          at: nowIso(),
          text: "这版缺一步。先看，再推一次。",
          action: "rerun",
        });
      }

      this.set((prev) => ({
        ...prev,
        ui: { ...prev.ui, viewVersionId: null, followLatest: true },
        runtime: { ...prev.runtime, run: null },
      }));

      void this.extractMemory(session.id, version);
    } catch (error) {
      const aborted =
        abort.signal.aborted ||
        (error as Error)?.name === "AbortError" ||
        (error as Error)?.message === "请求已取消";
      if (aborted) {
        patchProgress({ status: "aborted", text: "停了" });
        const count = this.state.sessions.find((item) => item.id === session.id)
          ?.versions.length || 0;
        this.appendChat(session.id, {
          id: uid("m"),
          type: "sys",
          at: nowIso(),
          text: count
            ? `停了。右边还是第 ${count} 版`
            : "停了。判断还没出来",
          action: "rerun",
        });
      } else {
        patchProgress({ status: "error", text: "这一步没跑通" });
        const friendly = friendlyError(error);
        this.appendChat(session.id, {
          id: uid("m"),
          type: "error",
          at: nowIso(),
          text: friendly.text,
          action: friendly.action,
        });
      }
      this.set((prev) => ({
        ...prev,
        runtime: { ...prev.runtime, run: null },
      }));
    } finally {
      this.aborters.delete(runId);
    }
  }

  private async extractMemory(
    sessionId: string,
    version: Version,
  ): Promise<void> {
    const session = this.state.sessions.find((item) => item.id === sessionId);
    if (!session) return;
    const chatTail = this.chatTailOf(session);
    await this.updateDomainMemory(session, version, chatTail, false);
  }

  private chatTailOf(session: Session, limit = 1500): string {
    return session.chat
      .filter((message) => message.type === "user" || message.type === "bot")
      .slice(-6)
      .map(
        (message) =>
          `${message.type === "user" ? "用户" : "我"}：${message.text}`,
      )
      .join("\n")
      .slice(-limit);
  }

  private domainPayload(session: Session) {
    const key = session.domain || detectDomain(session.question);
    const domain = findDomainProfile(this.state.profile, key);
    return {
      key: domain.key,
      label: domain.label,
      summary: domain.summary,
      sampleCount: domain.sampleCount,
      tendencies: domain.tendencies
        .filter((tendency) => tendency.status !== "retired")
        .slice(0, 4)
        .map((tendency) => ({ text: tendency.text })),
    };
  }

  private async updateDomainMemory(
    session: Session,
    version: Version,
    chatTail: string,
    decision: boolean,
  ): Promise<void> {
    const profile = activeProfile(this.state);
    if (!profile) return;
    const domainKey = session.domain || detectDomain(session.question);
    const domain = findDomainProfile(this.state.profile, domainKey);
    const axes = getDomainDef(domainKey).axes.map((axis) => ({
      key: axis.key,
      left: axis.left,
      right: axis.right,
    }));
    try {
      const { data } = await callStage<MemoryResult>(profile, "memory", {
        question: session.question,
        judgment: version.spine.judgment,
        confirmedFacts: version.factsRecap.confirmedFacts,
        chatTail,
        existingSituation: this.state.profile.situation.map((item) => item.text),
        existingBackground: backgroundLines(this.state.profile),
        domain: {
          key: domain.key,
          label: domain.label,
          summary: domain.summary,
          sampleCount: domain.sampleCount,
        },
        existingDomain: {
          summary: domain.summary,
          tendencyTexts: domainTendencyLines(domain),
        },
        axes,
        decision,
      });

      const resolvedKey = lockSessionDomain(
        session.domain,
        data.domain || domainKey,
        data.parentDomain,
      );
      const target = findDomainProfile(this.state.profile, resolvedKey);
      const sourceText = `${session.question}\n${chatTail}`;
      const incoming = (data.tendencies || [])
        .filter(
          (item) =>
            Boolean(getAxis(resolvedKey, item.axis)) &&
            looksLikePatternEvidence(sourceText, item.evidenceQuote),
        )
        .map((item) => ({
          axis: item.axis,
          pole: item.pole,
          evidenceQuote: item.evidenceQuote,
          confidence: item.confidence,
          text: item.text,
        }));

      const merged = mergeTendencies(
        {
          ...target,
          key: resolvedKey,
          label:
            data.domainLabel &&
            resolvedKey.startsWith("custom:")
              ? data.domainLabel
              : getDomainDef(resolvedKey).label,
          parentKey: data.parentDomain || target.parentKey,
        },
        incoming,
        {
          sessionId: session.id,
          question: session.question,
          at: nowIso(),
        },
      );
      const summary = sanitizeSummary(data.summary);
      merged.summary = summary || merged.summary;

      const backgroundResult = data.background?.length
        ? applyBackgroundMemory(this.state.profile, data.background, {
            sessionId: session.id,
            quote: chatTail.slice(-120),
          })
        : data.situation?.length
          ? (() => {
              const slots = data.situation.flatMap((item) =>
                backgroundFromText(item.text),
              );
              return {
                profile: mergeBackgroundSlots(this.state.profile, slots, {
                  sessionId: session.id,
                  quote: chatTail.slice(-120),
                }),
                added: slots.length,
              };
            })()
          : { profile: this.state.profile, added: 0 };
      const nextProfile = applyDomainMerge(
        backgroundResult.profile,
        merged,
        session.id,
      );

      const oldDomain = session.domain;
      this.updateSession(session.id, (item) => ({
        ...item,
        domain: resolvedKey,
      }));
      this.set((prev) => ({
        ...prev,
        profile: { ...nextProfile, updatedAt: nowIso() },
      }));

      if (resolvedKey !== oldDomain) {
        const note =
          data.domainNote ||
          (data.parentDomain
            ? `「${data.domainLabel || "这类问题"}」更像「${getDomainDef(resolvedKey).label}」，我归到「${getDomainDef(resolvedKey).label}」里一起累计。`
            : `新开一个领域：「${merged.label}」。`);
        const alreadySaid = session.chat.some(
          (message) => message.type === "sys" && message.text === note,
        );
        if (!alreadySaid) {
          this.appendChat(session.id, {
            id: uid("m"),
            type: "sys",
            at: nowIso(),
            text: note,
          });
        }
      }

      const added = backgroundResult.added + incoming.length;
      if (added > 0) {
        this.warn(
          `记下 ${backgroundResult.added} 条长期背景、${incoming.length} 条领域倾向`,
        );
      }
    } catch {
      // 记忆提取失败不影响判断本身
    }
  }

  // ---------------------------------------------------------------- review
  saveReview(sessionId: string, review: Review): void {
    this.updateSession(sessionId, (session) => ({
      ...session,
      review,
      updatedAt: nowIso(),
    }));
    this.warn("复盘已保存");
  }

  // ---------------------------------------------------------------- backup
  exportBackup(includeKeysOverride?: boolean): {
    filename: string;
    content: string;
  } {
    const state = this.state;
    const includeKeys =
      typeof includeKeysOverride === "boolean"
        ? includeKeysOverride
        : state.ui.includeKeysInExport;
    const payload = {
      app: "cognitive-scaffold",
      version: 4,
      exportedAt: nowIso(),
      sessions: state.sessions,
      profile: state.profile,
      customAngles: state.customAngles,
      apiProfiles: state.apiProfiles.map((profile) => ({
        ...profile,
        apiKey: includeKeys ? profile.apiKey : "",
      })),
      meta: {
        activeSessionId: state.activeSessionId,
        activeProfileId: state.activeProfileId,
      },
    };
    return {
      filename: `认知脚手架-备份-${nowIso().slice(0, 10)}.json`,
      content: JSON.stringify(payload, null, 2),
    };
  }

  importBackup(text: string): { ok: boolean; message: string } {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, message: "不是合法的 JSON 文件" };
    }
    if (!parsed || typeof parsed !== "object") {
      return { ok: false, message: "备份格式不对" };
    }
    const row = parsed as Record<string, unknown>;
    const sessions = Array.isArray(row.sessions)
      ? row.sessions
          .map(sanitizeSession)
          .filter((session): session is Session => Boolean(session))
      : [];
    const profile = row.profile ? sanitizeProfile(row.profile) : this.state.profile;
    const customAngles = Array.isArray(row.customAngles)
      ? (row.customAngles as Angle[]).filter(
          (angle) => angle && typeof angle.id === "string" && angle.name,
        )
      : this.state.customAngles;
    const profiles = Array.isArray(row.apiProfiles)
      ? row.apiProfiles
          .map(sanitizeApiProfile)
          .filter((item): item is ApiProfile => Boolean(item))
      : this.state.apiProfiles;

    this.set((state) => ({
      ...state,
      sessions,
      profile,
      customAngles,
      apiProfiles: profiles,
      activeProfileId:
        profiles.find(
          (item) => item.id === (row.meta as Record<string, unknown>)?.activeProfileId,
        )?.id ||
        profiles[0]?.id ||
        null,
      activeSessionId: sessions[0]?.id || null,
      view: "judge",
      ui: {
        ...state.ui,
        viewVersionId: null,
        followLatest: true,
        mobilePane: "chat",
      },
    }));
    return {
      ok: true,
      message: `已导入 ${sessions.length} 次判断${profiles.length ? `、${profiles.length} 套接口` : ""}`,
    };
  }

  clearAll(): void {
    if (typeof window !== "undefined") {
      for (const key of Object.values(KEY)) {
        localStorage.removeItem(key);
      }
    }
    this.set(
      (state) => ({
        ...initialState(),
        ready: true,
        view: "judge",
        runtime: {
          run: null,
          turn: null,
          research: null,
          notice: { id: uid("n"), text: "已清空本地数据" },
        },
      }),
      { save: false },
    );
  }

  storageBytes(): number {
    if (typeof window === "undefined") return 0;
    let total = 0;
    for (const key of Object.values(KEY)) {
      total += (localStorage.getItem(key) || "").length * 2;
    }
    return total;
  }

  // ---------------------------------------------------------------- selectors
  activeProfile(): ApiProfile | null {
    return activeProfile(this.state);
  }

  activeSession(): Session | null {
    return activeSession(this.state);
  }
}

export function assumptionVerdictLabel(verdict: AssumptionVerdict): string {
  if (verdict === "confirmed") return "成立";
  if (verdict === "overturned") return "不成立";
  return "还没验证";
}

export function sceneLabel(scene: Scene): string {
  return {
    life: "生活 / 情感",
    study: "学业 / 升学",
    career: "职业 / 工作",
    finance: "钱 / 数字",
    neutral: "综合",
  }[scene];
}

export function situationDueLabel(validUntil: string | null): string {
  if (!validUntil) return "长期";
  return `${formatDate(validUntil)} 后隐藏`;
}

export function thinkingEvidenceText(pattern: ThinkingPattern): string {
  if (!pattern.evidence.length) return "手动添加";
  return `来自 ${pattern.evidence.length} 次对话`;
}

export function uniqueAngles(custom: Angle[]): Angle[] {
  return allAngles(custom).filter(
    (angle, index, list) =>
      list.findIndex((item) => item.id === angle.id) === index,
  );
}

export function normalizeThinkingText(text: string): string {
  return normalizeKey(text);
}

export function memoryKindLabel(kind: string): string {
  return {
    event: "事件",
    constraint: "约束",
    context: "背景",
    tendency: "倾向",
    value: "价值",
    bias: "偏差",
    avoidance: "回避",
    style: "风格",
  }[kind] || "背景";
}
