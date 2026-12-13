import { ROLE_ORDER } from "./angles";
import { sanitizeProfile, sanitizeSummary } from "./profile";
import { sanitizeSession } from "./session";
import type { Angle, ApiProfile, Profile, Session } from "./types";
import { clampText, nowIso, uid } from "./utils";

/**
 * 从 V5 单文件版迁移数据。
 * 旧 key 全部是 cs.*，新 key 用 cs.v4.*，迁移只跑一次。
 */

const LEGACY = {
  settings: "cs.settings.v1",
  custom: "cs.custom.v1",
  sessions: "cs.sessions.v3",
  meta: "cs.meta.v1",
  memories: "cs.memories.v1",
  persona: "cs.persona.v1",
  backup: "cs.backup.v2",
} as const;

function readJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function list(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") {
    const row = value as Record<string, unknown>;
    for (const key of ["sessions", "items", "data", "models"]) {
      if (Array.isArray(row[key])) return row[key] as unknown[];
    }
  }
  return [];
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function legacyApiProfile(): ApiProfile | null {
  const row = record(readJson(LEGACY.settings));
  const baseUrl = clampText(row.baseUrl, 500);
  const apiKey = clampText(row.apiKey, 600);
  const model = clampText(row.model, 120);
  if (!baseUrl || !model) return null;
  let host = "默认接口";
  try {
    host = new URL(baseUrl).hostname.replace(/^api\./, "");
  } catch {
    // ignore
  }
  return {
    id: uid("api"),
    name: `旧版 · ${host}`,
    baseUrl,
    apiKey,
    model,
    tier: "auto",
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
}

function legacyCustomAngles(): Angle[] {
  return list(readJson(LEGACY.custom))
    .slice(0, 100)
    .flatMap((item) => {
      const row = record(item);
      const name = clampText(row.name, 40);
      const plain = clampText(row.plain || row.definition, 240);
      if (!name || !plain) return [];
      return [
        {
          id: clampText(row.id, 80) || uid("a"),
          name,
          nameEn: clampText(row.nameEn, 80),
          role: ROLE_ORDER.includes(row.role as Angle["role"])
            ? (row.role as Angle["role"])
            : "find_problem",
          definition: clampText(row.definition || plain, 300),
          appliesWhen: clampText(row.appliesWhen, 200),
          failsWhen: clampText(row.failsWhen, 200),
          tags: Array.isArray(row.tags)
            ? row.tags.map((tag) => clampText(tag, 20)).filter(Boolean)
            : [],
          tensionWith: Array.isArray(row.tensionWith)
            ? row.tensionWith
                .map((id) => clampText(id, 80))
                .filter(Boolean)
            : [],
          plain,
          custom: true,
        },
      ];
    });
}

function legacyProfile(): Profile {
  const base = sanitizeProfile(null);
  const memories = list(readJson(LEGACY.memories));
  const persona = record(readJson(LEGACY.persona));

  const situation = memories
    .map((item) => record(item))
    .filter((row) => row.kind === "background")
    .map((row) => ({
      id: clampText(row.id, 80) || uid("sit"),
      text: clampText(row.text, 120),
      kind: "context" as const,
      validUntil: null,
      sourceSessionId:
        typeof row.sessionId === "string" ? row.sessionId : null,
      createdAt: clampText(row.createdAt, 40) || nowIso(),
      updatedAt: clampText(row.createdAt, 40) || nowIso(),
    }))
    .filter((item) => item.text)
    .slice(0, 20);

  const thinking = memories
    .map((item) => record(item))
    .filter((row) => row.kind === "preference" || row.kind === "lesson")
    .map((row) => ({
      id: clampText(row.id, 80) || uid("think"),
      text: clampText(row.text, 120),
      category: row.kind === "lesson" ? ("bias" as const) : ("tendency" as const),
      confidence: 0.4,
      evidence: [],
      status: "candidate" as const,
      createdAt: clampText(row.createdAt, 40) || nowIso(),
      updatedAt: clampText(row.createdAt, 40) || nowIso(),
      userEdited: false,
    }))
    .filter((item) => item.text)
    .slice(0, 30);

  return {
    ...base,
    situation,
    thinking,
    summary: sanitizeSummary(clampText(persona.text, 400)),
    updatedAt:
      typeof persona.updatedAt === "string" ? persona.updatedAt : null,
  };
}

export interface MigrationResult {
  migrated: boolean;
  apiProfiles: ApiProfile[];
  sessions: Session[];
  profile: Profile;
  customAngles: Angle[];
  activeSessionId: string | null;
  warnings: string[];
  stats: { sessions: number; versions: number; memories: number };
}

export function migrateLegacy(): MigrationResult {
  const warnings: string[] = [];
  const sessions = list(readJson(LEGACY.sessions))
    .map(sanitizeSession)
    .filter((session): session is Session => Boolean(session))
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  const dropped = list(readJson(LEGACY.sessions)).length - sessions.length;
  if (dropped > 0) {
    warnings.push(`有 ${dropped} 条旧判断没迁移成功，已跳过`);
  }

  const api = legacyApiProfile();
  const meta = record(readJson(LEGACY.meta));
  const activeSessionId =
    typeof meta.activeSessionId === "string" &&
    sessions.some((session) => session.id === meta.activeSessionId)
      ? meta.activeSessionId
      : sessions[0]?.id || null;

  const profile = legacyProfile();
  const customAngles = legacyCustomAngles();
  const versionCount = sessions.reduce(
    (sum, session) => sum + session.versions.length,
    0,
  );

  return {
    migrated:
      sessions.length > 0 ||
      Boolean(api) ||
      profile.situation.length > 0 ||
      profile.thinking.length > 0 ||
      customAngles.length > 0,
    apiProfiles: api ? [api] : [],
    sessions,
    profile,
    customAngles,
    activeSessionId,
    warnings,
    stats: {
      sessions: sessions.length,
      versions: versionCount,
      memories: profile.situation.length + profile.thinking.length,
    },
  };
}

export function hasLegacyData(): boolean {
  try {
    return Object.values(LEGACY).some((key) => localStorage.getItem(key) !== null);
  } catch {
    return false;
  }
}
