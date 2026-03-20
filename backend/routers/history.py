"""History REST API — SQLite + FTS5."""

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from typing import Optional

from services.history_service import (
    add_session,
    search_sessions,
    delete_session,
    clear_all_sessions,
    cleanup_old_sessions,
)

router = APIRouter()


class AddSessionBody(BaseModel):
    processed_text: str
    raw_transcript: Optional[str] = None
    mode: str = "clean"
    stt_provider: Optional[str] = None
    stt_provider_b: Optional[str] = None
    llm_provider: Optional[str] = None
    llm_model: Optional[str] = None
    duration_ms: Optional[int] = None
    audio_file_path: Optional[str] = None
    token_prompt: Optional[int] = None
    token_completion: Optional[int] = None
    dual_stt: Optional[dict] = None


@router.post("")
async def post_history(body: AddSessionBody):
    """Add a transcription session. Call after every successful transcription."""
    sid = add_session(
        processed_text=body.processed_text,
        raw_transcript=body.raw_transcript,
        mode=body.mode,
        stt_provider=body.stt_provider,
        stt_provider_b=body.stt_provider_b,
        llm_provider=body.llm_provider,
        llm_model=body.llm_model,
        duration_ms=body.duration_ms,
        audio_file_path=body.audio_file_path,
        token_prompt=body.token_prompt,
        token_completion=body.token_completion,
        dual_stt=body.dual_stt,
    )
    return {"id": sid}


@router.get("")
async def get_history(q: str = "", limit: int = 50):
    """List or search sessions. FTS5 full-text search when q is provided."""
    entries = search_sessions(query=q, limit=min(limit, 200))
    # Normalize to frontend HistoryEntry shape
    out = []
    for e in entries:
        created_at = e.get("created_at", "")
        ts = created_at
        try:
            from datetime import datetime
            dt = datetime.fromisoformat(created_at.replace("Z", "+00:00"))
            ts = dt.isoformat()
        except Exception:
            pass
        out.append({
            "id": str(e.get("id", "")),
            "timestamp": ts,
            "duration": (e.get("duration_ms") or 0) / 1000,
            "sttProvider": e.get("stt_provider") or "",
            "sttModel": "",
            "llmProvider": e.get("llm_provider") or "",
            "llmModel": e.get("llm_model") or "",
            "mode": e.get("mode") or "clean",
            "rawTranscript": e.get("raw_transcript") or "",
            "processedText": e.get("processed_text") or "",
            "audio_file_path": e.get("audio_file_path"),
            "dualSTT": e.get("dual_stt"),
        })
    return out


@router.delete("/{session_id:int}")
async def delete_history_one(session_id: int):
    """Delete one session by id."""
    if not delete_session(session_id):
        raise HTTPException(status_code=404, detail="Session not found")
    return {"ok": True}


@router.delete("")
async def delete_history_all():
    """Clear all history."""
    n = clear_all_sessions()
    return {"deleted": n}


@router.post("/cleanup")
async def post_history_cleanup(retention_days: int = 0):
    """Run retention cleanup. Call at app startup when retention is configured. 0 = skip."""
    if retention_days <= 0:
        return {"deleted": 0}
    n = cleanup_old_sessions(retention_days)
    return {"deleted": n}
