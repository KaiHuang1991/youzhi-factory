import fs from "fs";
import path from "path";
import Database from "better-sqlite3";
import type { DB } from "./types";

const META_SCHEMA = "schema_version";

export function sqlitePath() {
  return process.env.SQLITE_PATH || path.join(process.cwd(), "data", "factory.db");
}

export function jsonFallbackPath() {
  return process.env.DB_PATH || path.join(process.cwd(), "data", "factory.json");
}

/** USE_JSON_DB=1 时强制走 JSON 文件（紧急回滚） */
export function useJsonFallback() {
  const flag = String(process.env.USE_JSON_DB || "").trim().toLowerCase();
  return flag === "1" || flag === "true" || flag === "yes";
}

let cached: Database.Database | null = null;
let cachedPath = "";

export function openSqlite(filePath = sqlitePath()) {
  if (cached && cachedPath === filePath) return cached;
  if (cached) {
    try {
      cached.close();
    } catch {
      /* ignore */
    }
    cached = null;
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const db = new Database(filePath);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS snapshot (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      version INTEGER NOT NULL,
      payload TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  cached = db;
  cachedPath = filePath;
  return db;
}

export function closeSqlite() {
  if (!cached) return;
  try {
    cached.close();
  } catch {
    /* ignore */
  }
  cached = null;
  cachedPath = "";
}

function setMeta(db: Database.Database, key: string, value: string) {
  db.prepare(
    `INSERT INTO app_meta(key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(key, value);
}

export function loadSnapshot(expectedVersion: number): DB | null {
  const db = openSqlite();
  const row = db.prepare(`SELECT version, payload FROM snapshot WHERE id = 1`).get() as
    | { version: number; payload: string }
    | undefined;
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.payload) as DB;
    if (!parsed || parsed.version !== expectedVersion) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveSnapshot(data: DB) {
  const db = openSqlite();
  const payload = JSON.stringify(data);
  const updatedAt = new Date().toISOString();
  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO snapshot(id, version, payload, updated_at) VALUES (1, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         version = excluded.version,
         payload = excluded.payload,
         updated_at = excluded.updated_at`,
    ).run(data.version, payload, updatedAt);
    setMeta(db, META_SCHEMA, String(data.version));
  });
  tx();
}

export function hasSnapshot(): boolean {
  const db = openSqlite();
  const row = db.prepare(`SELECT 1 AS ok FROM snapshot WHERE id = 1`).get() as { ok: number } | undefined;
  return Boolean(row);
}

/**
 * 若 SQLite 尚无快照，且存在合法 factory.json，则迁入并可将 JSON 改名为 .bak
 */
export function migrateFromJsonIfNeeded(expectedVersion: number): DB | null {
  if (hasSnapshot()) return null;
  const jsonPath = jsonFallbackPath();
  if (!fs.existsSync(jsonPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(jsonPath, "utf8")) as DB;
    if (!parsed || parsed.version !== expectedVersion) return null;
    saveSnapshot(parsed);
    const bak = `${jsonPath}.bak`;
    if (!fs.existsSync(bak)) {
      try {
        fs.renameSync(jsonPath, bak);
      } catch {
        /* 改名失败不阻断，库已写入 */
      }
    }
    return parsed;
  } catch {
    return null;
  }
}

/** 用 SQLite backup API 生成安全副本（可在服务运行中调用） */
export async function backupSqliteTo(destPath: string) {
  const db = openSqlite();
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  if (fs.existsSync(destPath)) fs.rmSync(destPath, { force: true });
  await db.backup(destPath);
}
