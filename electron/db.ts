import * as path from "path";
import * as fs from "fs";
import { app } from "electron";
import { logger } from "./utils";

// NOTE: sql.js runs synchronously on the main thread.
// Acceptable at current history volumes (~200 entries).
// If history grows large (1000+ entries), migrate to better-sqlite3
// which supports async operations and won't block the main thread.

interface SqlJsDatabase {
  run(sql: string, params?: unknown[]): void;
  exec(sql: string): { columns: string[]; values: unknown[][] }[];
  export(): Uint8Array;
  close(): void;
}

export interface HistoryEntry {
  id?: number;
  created_at: number;
  raw_transcript?: string | null;
  processed_text: string;
  mode: string;
  stt_provider?: string | null;
  stt_provider_b?: string | null;
  llm_provider?: string | null;
  duration_ms?: number | null;
  audio_file_path?: string | null;
  token_prompt?: number | null;
  token_completion?: number | null;
}

let db: SqlJsDatabase | null = null;
let dbPath: string = "";
let initPromise: Promise<void> | null = null;

function getDbPath(): string {
  const userData = app.getPath("userData");
  return path.join(userData, "voiceforge.db");
}

let _flushTimer: ReturnType<typeof setTimeout> | null = null;
const FLUSH_DEBOUNCE_MS = 500;

async function persist(): Promise<void> {
  if (!db || !dbPath) return;
  try {
    const data = db.export();
    const buffer = Buffer.from(data);
    await fs.promises.writeFile(dbPath, buffer);
  } catch (e) {
    logger("error", "SQLite persist failed", e);
  }
}

function scheduleFlush(): void {
  if (_flushTimer) clearTimeout(_flushTimer);
  _flushTimer = setTimeout(() => {
    persist();
    _flushTimer = null;
  }, FLUSH_DEBOUNCE_MS);
}

export function initDb(): Promise<void> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    if (db) return;
    const attempt = async (): Promise<void> => {
      dbPath = getDbPath();
      const initSqlJs = require("sql.js");
      const SQL = await initSqlJs();
      const fileBuffer = fs.existsSync(dbPath) ? fs.readFileSync(dbPath) : undefined;
      const database = new SQL.Database(fileBuffer) as unknown as SqlJsDatabase;
      db = database;

      database.run(`
        CREATE TABLE IF NOT EXISTS history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          created_at INTEGER NOT NULL,
          raw_transcript TEXT,
          processed_text TEXT NOT NULL,
          mode TEXT NOT NULL,
          stt_provider TEXT,
          stt_provider_b TEXT,
          llm_provider TEXT,
          duration_ms INTEGER,
          audio_file_path TEXT,
          token_prompt INTEGER,
          token_completion INTEGER
        )
      `);
      database.run("CREATE INDEX IF NOT EXISTS idx_history_created_at ON history(created_at DESC)");

      // Migrate: add audio_file_path column if upgrading from old schema
      try {
        database.exec("SELECT audio_file_path FROM history LIMIT 0");
      } catch {
        try { database.run("ALTER TABLE history ADD COLUMN audio_file_path TEXT"); } catch { /* already exists */ }
      }

      await persist();
    };
    try {
      await attempt();
    } catch (e) {
      const err = e as { code?: string };
      if (err?.code === "ERR_DLOPEN_FAILED" || /dlopen|load/i.test(String(err))) {
        await new Promise((r) => setTimeout(r, 500));
        try {
          await attempt();
          return;
        } catch (e2) {
          logger("error", "SQLite init failed after retry (history will be disabled)", e2);
          db = null;
        }
      } else {
        logger("error", "SQLite init failed (history will be disabled)", e);
      }
      db = null;
    }
  })();
  return initPromise;
}

function getDb(): SqlJsDatabase {
  if (!db) throw new Error("Database not initialized");
  return db;
}

export async function addHistoryEntry(entry: HistoryEntry): Promise<number> {
  if (!db) return 0;
  try {
    const database = getDb();
    database.run(
      `INSERT INTO history (
        created_at, raw_transcript, processed_text, mode,
        stt_provider, stt_provider_b, llm_provider, duration_ms,
        audio_file_path, token_prompt, token_completion
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entry.created_at,
        entry.raw_transcript ?? null,
        entry.processed_text,
        entry.mode,
        entry.stt_provider ?? null,
        entry.stt_provider_b ?? null,
        entry.llm_provider ?? null,
        entry.duration_ms ?? null,
        entry.audio_file_path ?? null,
        entry.token_prompt ?? null,
        entry.token_completion ?? null,
      ]
    );
    const row = database.exec("SELECT last_insert_rowid() as id");
    const id = row.length > 0 && row[0].values.length > 0 ? (row[0].values[0][0] as number) : 0;
    scheduleFlush();
    return id;
  } catch (e) {
    logger("error", "SQLite addHistoryEntry failed", e);
    return 0;
  }
}

export function getHistory(limit: number): HistoryEntry[] {
  if (!db) return [];
  try {
    const database = getDb();
    const result = database.exec("SELECT * FROM history ORDER BY created_at DESC LIMIT " + Math.max(0, limit));
    if (result.length === 0 || result[0].values.length === 0) return [];
    const { columns } = result[0];
    const col = (name: string) => columns.indexOf(name);
    const idx = {
      id: col("id"),
      created_at: col("created_at"),
      raw_transcript: col("raw_transcript"),
      processed_text: col("processed_text"),
      mode: col("mode"),
      stt_provider: col("stt_provider"),
      stt_provider_b: col("stt_provider_b"),
      llm_provider: col("llm_provider"),
      duration_ms: col("duration_ms"),
      audio_file_path: col("audio_file_path"),
      token_prompt: col("token_prompt"),
      token_completion: col("token_completion"),
    };
    return result[0].values.map((row: unknown[]) => ({
      id: row[idx.id] as number,
      created_at: row[idx.created_at] as number,
      raw_transcript: row[idx.raw_transcript] as string | null,
      processed_text: row[idx.processed_text] as string,
      mode: row[idx.mode] as string,
      stt_provider: row[idx.stt_provider] as string | null,
      stt_provider_b: row[idx.stt_provider_b] as string | null,
      llm_provider: row[idx.llm_provider] as string | null,
      duration_ms: row[idx.duration_ms] as number | null,
      audio_file_path: idx.audio_file_path >= 0 ? (row[idx.audio_file_path] as string | null) : null,
      token_prompt: row[idx.token_prompt] as number | null,
      token_completion: row[idx.token_completion] as number | null,
    }));
  } catch (e) {
    logger("error", "SQLite getHistory failed", e);
    return [];
  }
}

export async function deleteHistoryEntry(id: number): Promise<void> {
  if (!db) return;
  try {
    const database = getDb();
    database.run("DELETE FROM history WHERE id = ?", [id]);
    scheduleFlush();
  } catch (e) {
    logger("error", "SQLite deleteHistoryEntry failed", e);
  }
}

export async function clearHistory(): Promise<void> {
  if (!db) return;
  try {
    const database = getDb();
    database.run("DELETE FROM history");
    scheduleFlush();
  } catch (e) {
    logger("error", "SQLite clearHistory failed", e);
  }
}

export function getHistoryCount(): number {
  if (!db) return 0;
  try {
    const database = getDb();
    const result = database.exec("SELECT COUNT(*) as c FROM history");
    if (result.length === 0 || result[0].values.length === 0) return 0;
    return (result[0].values[0][0] as number) || 0;
  } catch (e) {
    logger("error", "SQLite getHistoryCount failed", e);
    return 0;
  }
}

export async function closeDb(): Promise<void> {
  if (db) {
    await persist();
    db.close();
    db = null;
  }
  initPromise = null;
}
