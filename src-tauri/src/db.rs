use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistoryEntry {
    pub id: Option<i64>,
    pub created_at: i64,
    pub raw_transcript: Option<String>,
    pub processed_text: String,
    pub mode: String,
    pub stt_provider: Option<String>,
    pub stt_provider_b: Option<String>,
    pub llm_provider: Option<String>,
    pub duration_ms: Option<i64>,
    pub audio_file_path: Option<String>,
    pub token_prompt: Option<i64>,
    pub token_completion: Option<i64>,
    pub confidence: Option<f64>,
}

pub struct Database {
    conn: Connection,
}

impl Database {
    pub fn new(path: PathBuf) -> Result<Self, String> {
        let conn = Connection::open(&path).map_err(|e| format!("Failed to open database: {}", e))?;

        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS history (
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
                token_completion INTEGER,
                confidence REAL
            );
            CREATE INDEX IF NOT EXISTS idx_history_created_at ON history(created_at DESC);"
        ).map_err(|e| format!("Failed to create table: {}", e))?;

        // Migration: add confidence column to existing databases (idempotent — error means already exists)
        let _ = conn.execute_batch("ALTER TABLE history ADD COLUMN confidence REAL;");

        Ok(Self { conn })
    }

    pub fn add_entry(&self, entry: &HistoryEntry) -> Result<i64, String> {
        self.conn.execute(
            "INSERT INTO history (created_at, raw_transcript, processed_text, mode, stt_provider, stt_provider_b, llm_provider, duration_ms, audio_file_path, token_prompt, token_completion, confidence) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                entry.created_at,
                entry.raw_transcript,
                entry.processed_text,
                entry.mode,
                entry.stt_provider,
                entry.stt_provider_b,
                entry.llm_provider,
                entry.duration_ms,
                entry.audio_file_path,
                entry.token_prompt,
                entry.token_completion,
                entry.confidence,
            ],
        ).map_err(|e| format!("Failed to insert: {}", e))?;

        Ok(self.conn.last_insert_rowid())
    }

    pub fn get_history(&self, limit: i64) -> Result<Vec<HistoryEntry>, String> {
        let mut stmt = self.conn.prepare(
            "SELECT id, created_at, raw_transcript, processed_text, mode, stt_provider, stt_provider_b, llm_provider, duration_ms, audio_file_path, token_prompt, token_completion, confidence FROM history ORDER BY created_at DESC LIMIT ?1"
        ).map_err(|e| format!("Failed to prepare: {}", e))?;

        let entries = stmt.query_map(params![limit], |row| {
            Ok(HistoryEntry {
                id: row.get(0)?,
                created_at: row.get(1)?,
                raw_transcript: row.get(2)?,
                processed_text: row.get(3)?,
                mode: row.get(4)?,
                stt_provider: row.get(5)?,
                stt_provider_b: row.get(6)?,
                llm_provider: row.get(7)?,
                duration_ms: row.get(8)?,
                audio_file_path: row.get(9)?,
                token_prompt: row.get(10)?,
                token_completion: row.get(11)?,
                confidence: row.get(12)?,
            })
        }).map_err(|e| format!("Failed to query: {}", e))?;

        let mut result = Vec::new();
        for entry in entries {
            result.push(entry.map_err(|e| format!("Row error: {}", e))?);
        }
        Ok(result)
    }

    pub fn delete_entry(&self, id: i64) -> Result<(), String> {
        self.conn.execute("DELETE FROM history WHERE id = ?1", params![id])
            .map_err(|e| format!("Failed to delete: {}", e))?;
        Ok(())
    }

    pub fn clear_all(&self) -> Result<(), String> {
        self.conn.execute("DELETE FROM history", [])
            .map_err(|e| format!("Failed to clear: {}", e))?;
        Ok(())
    }
}

pub fn init_db(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let app_data = app.path().app_data_dir()?;
    std::fs::create_dir_all(&app_data)?;
    let db_path = app_data.join("voiceforge.db");
    let database = Database::new(db_path)?;
    app.manage(Mutex::new(database));
    Ok(())
}
