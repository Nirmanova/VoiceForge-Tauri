"""
Context analysis endpoint — accepts app context + optional screenshot,
returns extracted screen text (OCR) for prompt enrichment.

Also provides Windows UI Automation focused element context when available.
"""

import asyncio
import logging

from fastapi import APIRouter
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from services.context_analyzer import extract_text_from_image, is_ocr_available
from services.ui_automation import get_focused_context, clear_cache as clear_ui_cache

logger = logging.getLogger("voiceforge.context")
router = APIRouter()


class ContextRequest(BaseModel):
    app_name: str | None = None
    window_title: str | None = None
    is_browser: bool = False
    image_base64: str | None = None


@router.post("/analyze")
async def analyze_context(req: ContextRequest):
    screen_text = ""

    if req.image_base64:
        if not is_ocr_available():
            return JSONResponse(content={
                "screen_text": "",
                "ocr_available": False,
                "message": "pytesseract not installed — install with: pip install pytesseract Pillow",
            })

        # Run CPU-bound OCR in a thread so the event loop doesn't block (avoids STT timeouts).
        try:
            screen_text = await asyncio.to_thread(extract_text_from_image, req.image_base64)
        except Exception as e:
            logger.warning("Context OCR failed: %s", e)
            screen_text = ""

    return {
        "screen_text": screen_text,
        "ocr_available": is_ocr_available(),
    }


@router.get("/focused")
async def get_focused():
    """
    Windows UI Automation: get the focused element's text (app, field, content).
    Returns null on non-Windows or when unavailable. Used at hotkey press for
    context-specific vocabulary and LLM prompt enrichment.
    """
    try:
        ctx = await asyncio.to_thread(get_focused_context, 2.0)
        return ctx
    except Exception as e:
        logger.debug("Focused context failed: %s", e)
        return None


@router.post("/clear-focused-cache")
async def clear_focused_cache():
    """Clear the per-recording UI Automation cache. Call when recording stops."""
    clear_ui_cache()
    return {"ok": True}
