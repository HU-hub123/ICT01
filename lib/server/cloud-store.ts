import Redis from "ioredis";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { rateLimited } from "./rate-limit";

/**
 * 华为云 RDS（MySQL）+ DCS（Redis）云同步存储。
 *
 * - 未配置环境变量时功能自动关闭，调用方应先用 isCloudConfigured() 判断并返回 503。
 * - Redis 只做快照缓存（TTL 300s）和按 IP 限流；不可用时降级，不影响 MySQL 读写。
 * - 这里只存备份字符串，不解析、不记录 payload，也不接触任何 API Key。
 */

export const CLOUD_NOT_CONFIGURED_MESSAGE =
  "云同步未配置（需要华为云 RDS + Redis 环境变量）";

/** 同步口令：6–32 位字母、数字、下划线或短横线。 */
export const SYNC_CODE_PATTERN = /^[A-Za-z0-9_-]{6,32}$/;

/** 单份备份上限 2 MiB（按 UTF-8 字节数计算）。 */
export const MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024;

/** Redis 快照缓存时间。 */
export const SNAPSHOT_CACHE_TTL_SEC = 300;

export const RATE_LIMIT_DEFAULT = 120;
export const RATE_LIMIT_WINDOW_SEC = 300;

const SNAPSHOT_TABLE = "cloud_snapshots";
const SNAPSHOT_CACHE_PREFIX = "cs:cloud:snapshot:";
const RATE_LIMIT_KEY_PREFIX = "cs:cloud:rl:";

const CREATE_SNAPSHOT_TABLE_SQL = `CREATE TABLE IF NOT EXISTS ${SNAPSHOT_TABLE} (
  code VARCHAR(64) PRIMARY KEY,
  payload LONGTEXT NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

const CREATE_DENIED_CODES = new Set([
  "ER_TABLEACCESS_DENIED_ERROR",
  "ER_DBACCESS_DENIED_ERROR",
  "ER_SPECIFIC_ACCESS_DENIED_ERROR",
]);

function mysqlErrorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "";
}

export type CloudErrorCode =
  | "CLOUD_NOT_CONFIGURED"
  | "INVALID_CODE"
  | "INVALID_PAYLOAD"
  | "PAYLOAD_TOO_LARGE"
  | "STORE_UNAVAILABLE";

/** 可安全返回给客户端的云同步错误（不携带连接信息或密钥）。 */
export class CloudError extends Error {
  code: CloudErrorCode;
  status: number;

  constructor(code: CloudErrorCode, message: string, status: number) {
    super(message);
    this.name = "CloudError";
    this.code = code;
    this.status = status;
  }
}

type CloudConfig = {
  rds: {
    host: string;
    port: number;
    user: string;
    password: string;
    database: string;
  };
  redis: {
    host: string;
    port: number;
    username?: string;
    password?: string;
  };
};

type CloudGlobals = typeof globalThis & {
  __csCloudPool?: Pool;
  __csCloudRedis?: Redis;
  __csCloudSchemaReady?: Promise<void> | null;
};

// Next.js 开发模式会热更新模块；把连接放在 globalThis 上，避免每次请求都新建。
const cloudGlobals = globalThis as CloudGlobals;

function envValue(name: string): string {
  return (process.env[name] || "").trim();
}

function envPort(name: string, fallback: number): number | null {
  const raw = envValue(name);
  if (!raw) return fallback;
  const port = Number(raw);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
}

/**
 * 必填：RDS_HOST、RDS_USER、RDS_PASSWORD、RDS_DATABASE、REDIS_HOST。
 * 可选：RDS_PORT（3306）、REDIS_PORT（6379）、REDIS_PASSWORD、REDIS_USERNAME。
 * 密码保留原样（不 trim），避免带空格的口令被改坏。
 */
function readConfig(): CloudConfig | null {
  const rdsHost = envValue("RDS_HOST");
  const rdsUser = envValue("RDS_USER");
  const rdsPassword = process.env.RDS_PASSWORD || "";
  const rdsDatabase = envValue("RDS_DATABASE");
  const redisHost = envValue("REDIS_HOST");
  const rdsPort = envPort("RDS_PORT", 3306);
  const redisPort = envPort("REDIS_PORT", 6379);

  if (
    !rdsHost ||
    !rdsUser ||
    !rdsPassword ||
    !rdsDatabase ||
    !redisHost ||
    rdsPort === null ||
    redisPort === null
  ) {
    return null;
  }

  return {
    rds: {
      host: rdsHost,
      port: rdsPort,
      user: rdsUser,
      password: rdsPassword,
      database: rdsDatabase,
    },
    redis: {
      host: redisHost,
      port: redisPort,
      username: envValue("REDIS_USERNAME") || undefined,
      password: process.env.REDIS_PASSWORD || undefined,
    },
  };
}

/** 只有 RDS + Redis 必需环境变量齐全时才返回 true。 */
export function isCloudConfigured(): boolean {
  return readConfig() !== null;
}

function requireConfig(): CloudConfig {
  const config = readConfig();
  if (!config) {
    throw new CloudError("CLOUD_NOT_CONFIGURED", CLOUD_NOT_CONFIGURED_MESSAGE, 503);
  }
  return config;
}

function getPool(): Pool {
  const config = requireConfig();
  if (!cloudGlobals.__csCloudPool) {
    const pool = mysql.createPool({
      host: config.rds.host,
      port: config.rds.port,
      user: config.rds.user,
      password: config.rds.password,
      database: config.rds.database,
      waitForConnections: true,
      connectionLimit: 5,
      queueLimit: 0,
      connectTimeout: 10_000,
      // mysql2 的 charset 取值为 collation 名；UTF8MB4_UNICODE_CI 是默认值，显式写出避免中文/emoji 被截断。
      charset: "UTF8MB4_UNICODE_CI",
      enableKeepAlive: true,
    });
    // 连接池后台错误不能让进程崩溃；具体请求失败由各次查询自行处理。
    pool.pool.on("error", () => {});
    cloudGlobals.__csCloudPool = pool;
  }
  return cloudGlobals.__csCloudPool;
}

function getRedis(): Redis {
  const config = requireConfig();
  if (!cloudGlobals.__csCloudRedis) {
    const client = new Redis({
      host: config.redis.host,
      port: config.redis.port,
      username: config.redis.username,
      password: config.redis.password,
      lazyConnect: true,
      // Redis 只做缓存/限流：不可用时立刻失败并降级，不让请求卡在重试队列里。
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 3_000,
      commandTimeout: 2_000,
      retryStrategy: (times) => Math.min(times * 500, 5_000),
    });
    // 必须监听 error，否则连接失败会变成未捕获异常。
    client.on("error", () => {});
    cloudGlobals.__csCloudRedis = client;
    void client.connect().catch(() => {});
  }
  return cloudGlobals.__csCloudRedis;
}

/**
 * 建表（幂等），每个进程只成功执行一次；失败后下次调用会重试。
 * 若 RDS 账号没有 CREATE 权限但表已由 DBA 预先建好，则退化为检查表是否存在。
 */
export async function ensureSchema(): Promise<void> {
  requireConfig();
  if (!cloudGlobals.__csCloudSchemaReady) {
    const ready = getPool()
      .query(CREATE_SNAPSHOT_TABLE_SQL)
      .then(() => undefined)
      .catch(async (error: unknown) => {
        // 部分 RDS 账号只有表级读写权限：表已存在时允许继续，不因 CREATE 被拒而整体不可用。
        if (CREATE_DENIED_CODES.has(mysqlErrorCode(error))) {
          try {
            const [rows] = await getPool().query<RowDataPacket[]>(
              "SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ? LIMIT 1",
              [SNAPSHOT_TABLE],
            );
            if (rows.length > 0) return;
          } catch {
            // 继续按建表失败处理。
          }
        }
        cloudGlobals.__csCloudSchemaReady = null;
        throw new CloudError(
          "STORE_UNAVAILABLE",
          "云端数据库暂时不可用，稍后再试",
          503,
        );
      });
    cloudGlobals.__csCloudSchemaReady = ready;
  }
  return cloudGlobals.__csCloudSchemaReady;
}

export function assertSyncCode(code: unknown): string {
  if (typeof code !== "string" || !SYNC_CODE_PATTERN.test(code)) {
    throw new CloudError(
      "INVALID_CODE",
      "同步口令需为 6–32 位字母、数字、下划线或短横线",
      400,
    );
  }
  return code;
}

function assertPayload(payload: unknown): string {
  if (typeof payload !== "string" || !payload) {
    throw new CloudError("INVALID_PAYLOAD", "备份内容不能为空", 400);
  }
  if (Buffer.byteLength(payload, "utf8") > MAX_SNAPSHOT_BYTES) {
    throw new CloudError("PAYLOAD_TOO_LARGE", "备份内容太大（上限 2 MiB）", 413);
  }
  return payload;
}

export type CloudSnapshot = {
  payload: string;
  updatedAt: string;
};

type SnapshotRow = RowDataPacket & {
  payload: string;
  ts: number | string | null;
};

function isoFromUnix(ts: unknown): string {
  const value = Number(ts);
  if (Number.isFinite(value) && value > 0) {
    return new Date(value * 1000).toISOString();
  }
  return new Date().toISOString();
}

function snapshotKey(code: string): string {
  return `${SNAPSHOT_CACHE_PREFIX}${code}`;
}

function decodeSnapshot(raw: string | null): CloudSnapshot | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      const row = parsed as Record<string, unknown>;
      if (typeof row.payload === "string" && typeof row.updatedAt === "string") {
        return { payload: row.payload, updatedAt: row.updatedAt };
      }
    }
  } catch {
    // 缓存内容损坏时忽略，回源 MySQL。
  }
  return null;
}

async function cacheGet(code: string): Promise<CloudSnapshot | null> {
  try {
    const raw = await getRedis().get(snapshotKey(code));
    return decodeSnapshot(raw);
  } catch {
    return null;
  }
}

async function cacheSet(code: string, snapshot: CloudSnapshot): Promise<void> {
  try {
    await getRedis().set(
      snapshotKey(code),
      JSON.stringify(snapshot),
      "EX",
      SNAPSHOT_CACHE_TTL_SEC,
    );
  } catch {
    // 缓存是尽力而为，失败不影响 MySQL 结果。
  }
}

function storeUnavailable(): CloudError {
  return new CloudError(
    "STORE_UNAVAILABLE",
    "云端数据库暂时不可用，稍后再试",
    503,
  );
}

/**
 * 上传/覆盖备份。
 * @returns 数据库记录的 updatedAt（ISO 字符串）
 */
export async function putSnapshot(
  code: string,
  payload: string,
): Promise<string> {
  const validCode = assertSyncCode(code);
  const validPayload = assertPayload(payload);
  try {
    await ensureSchema();
    await getPool().query(
      `INSERT INTO ${SNAPSHOT_TABLE} (code, payload) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE payload = ?, updated_at = CURRENT_TIMESTAMP`,
      [validCode, validPayload, validPayload],
    );
    const [rows] = await getPool().query<SnapshotRow[]>(
      `SELECT UNIX_TIMESTAMP(updated_at) AS ts FROM ${SNAPSHOT_TABLE} WHERE code = ? LIMIT 1`,
      [validCode],
    );
    const updatedAt = isoFromUnix(rows[0]?.ts);
    await cacheSet(validCode, { payload: validPayload, updatedAt });
    return updatedAt;
  } catch (error) {
    if (error instanceof CloudError) throw error;
    throw storeUnavailable();
  }
}

/**
 * 读取备份：先查 Redis 缓存，未命中再查 MySQL，命中后回填缓存。
 */
export async function getSnapshot(code: string): Promise<CloudSnapshot | null> {
  const validCode = assertSyncCode(code);
  requireConfig();
  const cached = await cacheGet(validCode);
  if (cached) return cached;

  try {
    await ensureSchema();
    const [rows] = await getPool().query<SnapshotRow[]>(
      `SELECT payload, UNIX_TIMESTAMP(updated_at) AS ts FROM ${SNAPSHOT_TABLE} WHERE code = ? LIMIT 1`,
      [validCode],
    );
    const row = rows[0];
    if (!row) return null;
    const snapshot: CloudSnapshot = {
      payload: String(row.payload),
      updatedAt: isoFromUnix(row.ts),
    };
    await cacheSet(validCode, snapshot);
    return snapshot;
  } catch (error) {
    if (error instanceof CloudError) throw error;
    throw storeUnavailable();
  }
}

/**
 * Redis 固定窗口限流（INCR + EXPIRE）。
 * @returns true 表示本次请求已超出限制（与 rateLimited 语义一致）。
 * Redis 未配置或出错时，退回进程内 rateLimited（同样按 IP 分桶，前缀隔离）。
 */
export async function redisRateLimit(
  ip: string,
  limit = RATE_LIMIT_DEFAULT,
  windowSec = RATE_LIMIT_WINDOW_SEC,
): Promise<boolean> {
  const safeLimit =
    Number.isFinite(limit) && limit > 0
      ? Math.floor(limit)
      : RATE_LIMIT_DEFAULT;
  const safeWindow =
    Number.isFinite(windowSec) && windowSec > 0
      ? Math.floor(windowSec)
      : RATE_LIMIT_WINDOW_SEC;
  const address = (ip || "local").slice(0, 128);

  if (isCloudConfigured()) {
    try {
      const key = `${RATE_LIMIT_KEY_PREFIX}${address}`;
      const redis = getRedis();
      const count = await redis.incr(key);
      if (count === 1) await redis.expire(key, safeWindow);
      return count > safeLimit;
    } catch {
      // Redis 不可用：退回内存限流，避免把请求放行成无限流。
    }
  }

  // rateLimited 的窗口固定为 5 分钟，与默认 windowSec 一致；加前缀避免和 /api/llm 共用桶。
  return rateLimited(`cloud:${address}`, safeLimit);
}
