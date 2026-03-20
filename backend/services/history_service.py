"""
History service — SQLite with FTS5 full-text search.

Stores transcription sessions. Call init_db() at FastAPI startup.
"""

import json
import sqlite3
from datetime import datetime, timedelta
from pathlib import Path

DB_PATH = Path.home() / ".voiceforge" / "history.db"


def get_db():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH))
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    with get_db() as conn:
        conn.executescript("""
            CREATE TABLE IF NOT EXISTS sessions (
                id               INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at       TEXT NOT NULL,
                raw_transcript   TEXT,
                processed_text   TEXT NOT NULL,
                mode             TEXT,
                stt_provider     TEXT,
                stt_provider_b   TEXT,
                llm_provider     TEXT,
                llm_model        TEXT,
                duration_ms      INTEGER,
                audio_file_path  TEXT,
                token_prompt     INTEGER,
                token_completion INTEGER,
                app_context      TEXT,
                providers_used   TEXT,
                dual_stt         TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_sessions_created_at ON sessions(created_at DESC);
            CREATE VIRTUAL TABLE IF NOT EXISTS sessions_fts
                USING fts5(raw_transcript, processed_text, content='sessions', content_rowid=id);
            CREATE TRIGGER IF NOT EXISTS sessions_ai AFTER INSERT ON sessions BEGIN
                INSERT INTO sessions_fts(rowid, raw_transcript, processed_text)
                VALUES (new.id, COALESCE(new.raw_transcript,''), new.processed_text);
            END;
            CREATE TRIGGER IF NOT EXISTS sessions_ad AFTER DELETE ON sessions BEGIN
                INSERT INTO sessions_fts(sessions_fts, rowid, raw_transcript, processed_text)
                VALUES ('delete', old.id, COALESCE(old.raw_transcript,''), old.processed_text);
            END;
        """)


def add_session(
    processed_text: str,
    raw_transcript: str | None = None,
    mode: str = "clean",
    stt_provider: str | None = None,
    stt_provider_b: str | None = None,
    llm_provider: str | None = None,
    llm_model: str | None = None,
    duration_ms: int | None = None,
    audio_file_path: str | None = None,
    token_prompt: int | None = None,
    token_completion: int | None = None,
    dual_stt: dict | None = None,
    **kwargs,
) -> int:
    created_at = datetime.utcnow().isoformat()
    dual_stt_json = json.dumps(dual_stt) if dual_stt else None
    providers_used = json.dumps(kwargs.get("providers_used", [])) if kwargs.get("providers_used") else None

    with get_db() as conn:
        cur = conn.execute(
            """INSERT INTO sessions (
                created_at, raw_transcript, processed_text, mode,
                stt_provider, stt_provider_b, llm_provider, llm_model,
                duration_ms, audio_file_path, token_prompt, token_completion,
                app_context, providers_used, dual_stt
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                created_at,
                raw_transcript,
                processed_text,
                mode,
                stt_provider,
                stt_provider_b,
                llm_provider,
                llm_model,
                duration_ms,
                audio_file_path,
                token_prompt,
                token_completion,
                kwargs.get("app_context"),
                providers_used,
                dual_stt_json,
            ),
        )
        conn.commit()
        return cur.lastrowid or 0


def search_sessions(query: str = "", limit: int = 50) -> list[dict]:
    with get_db() as conn:
        if query and query.strip():
            # FTS5 MATCH — wrap in double quotes for phrase search, escape for safety
            safe_q = query.strip().replace('"', '""')
            safe_q = f'"{safe_q}"'
            rows = conn.execute(
                """SELECT s.* FROM sessions s
                   JOIN sessions_fts ON sessions_fts.rowid = s.id
                   WHERE sessions_fts MATCH ?
                   ORDER BY s.created_at DESC LIMIT ?""",
                (safe_q, limit),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM sessions ORDER BY created_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
        return [_row_to_dict(r) for r in rows]


def _row_to_dict(row) -> dict:
    d = dict(row)
    if d.get("dual_stt"):
        try:
            d["dual_stt"] = json.loads(d["dual_stt"])
        except Exception:
            d["dual_stt"] = None
    return d


def delete_session(session_id: int) -> bool:
    with get_db() as conn:
        cur = conn.execute("DELETE FROM sessions WHERE id = ?", (session_id,))
        conn.commit()
        return cur.rowcount > 0


def clear_all_sessions() -> int:
    with get_db() as conn:
        cur = conn.execute("DELETE FROM sessions")
        conn.commit()
        return cur.rowcount


def cleanup_old_sessions(retention_days: int) -> int:
    if retention_days <= 0:
        return 0
    cutoff = (datetime.utcnow() - timedelta(days=retention_days)).isoformat()
    with get_db() as conn:
        cur = conn.execute("DELETE FROM sessions WHERE created_at < ?", (cutoff,))
        conn.commit()
        return cur.rowcount
