"""
Snippets CRUD API — voice snippet / template insertion.
"""

import logging

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from services.snippet_service import (
    load_snippets,
    save_snippets,
    apply_snippets,
    add_snippet,
    update_snippet,
    delete_snippet,
)

logger = logging.getLogger("voiceforge.snippets")
router = APIRouter()


class SnippetCreate(BaseModel):
    trigger: str = Field(..., min_length=1, max_length=100)
    content: str = Field(..., max_length=10000)


class SnippetUpdate(BaseModel):
    trigger: str = Field(..., min_length=1, max_length=100)
    content: str = Field(..., max_length=10000)


class SnippetTest(BaseModel):
    text: str


@router.get("")
def list_snippets():
    """List all snippets."""
    return {"snippets": load_snippets()}


@router.post("")
def create_snippet(body: SnippetCreate):
    """Add a new snippet."""
    try:
        add_snippet(body.trigger, body.content)
        return {"snippets": load_snippets()}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.put("/{index}")
def update_snippet_at_index(index: int, body: SnippetUpdate):
    """Update snippet at index."""
    try:
        update_snippet(index, body.trigger, body.content)
        return {"snippets": load_snippets()}
    except IndexError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.delete("/{index:int}")
def remove_snippet(index: int):
    """Delete snippet at index."""
    try:
        delete_snippet(index)
        return {"snippets": load_snippets()}
    except IndexError as e:
        raise HTTPException(status_code=404, detail=str(e))


@router.post("/test")
def test_snippets(body: SnippetTest):
    """Preview snippet expansion on a sample text."""
    try:
        result = apply_snippets(body.text)
        return {"original": body.text, "expanded": result}
    except Exception as e:
        logger.warning("Snippet test failed: %s", e)
        return {"original": body.text, "expanded": body.text}


@router.post("/import")
def import_snippets_endpoint(data: dict):
    """Import snippets from JSON. Expects { \"snippets\": [...] }."""
    snippets = data.get("snippets", [])
    if not isinstance(snippets, list):
        raise HTTPException(status_code=400, detail="snippets must be an array")
    normalized = []
    for s in snippets:
        if isinstance(s, dict):
            t = str(s.get("trigger", "")).strip()
            c = str(s.get("content", "")).strip()
            if t:
                normalized.append({"trigger": t, "content": c})
    save_snippets(normalized)
    return {"snippets": load_snippets()}


@router.get("/export")
def export_snippets_endpoint():
    """Export snippets as JSON."""
    return {"snippets": load_snippets()}
