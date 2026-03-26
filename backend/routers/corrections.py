"""Corrections REST API — learn from user edits."""

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from typing import Optional

from services.correction_service import (
    load_corrections,
    save_correction,
    apply_corrections,
    delete_correction,
    reset_all_corrections,
    AUTO_PROMOTE_THRESHOLD,
)

router = APIRouter()


class SaveCorrectionBody(BaseModel):
    original: str
    corrected: str
    manual: bool = False


class ApplyCorrectionBody(BaseModel):
    text: str


@router.post("")
async def post_correction(body: SaveCorrectionBody):
    """Record a user correction.

    When manual=True the wrong/correct pair is stored directly (for the
    manual 'Add' UI).  Otherwise SequenceMatcher extracts word-level diffs
    from two full texts (auto-learning from transcript edits).
    """
    result = save_correction(body.original, body.corrected, manual=body.manual)
    return result


@router.get("")
async def get_corrections():
    """List all learned corrections."""
    return load_corrections()


@router.delete("/{word}")
async def delete_correction_one(word: str):
    """Remove correction by wrong-word key."""
    if not delete_correction(word):
        raise HTTPException(status_code=404, detail="Correction not found")
    return {"ok": True}


@router.post("/reset")
async def post_corrections_reset():
    """Reset all corrections."""
    n = reset_all_corrections()
    return {"deleted": n}


@router.post("/apply")
async def post_corrections_apply(body: ApplyCorrectionBody):
    """Apply learned corrections to text."""
    return {"text": apply_corrections(body.text)}
