"""
Context analyzer — extracts visible text from a screenshot (OCR)
and builds an enhanced context summary for LLM prompts.

OCR is optional: if pytesseract (+ Tesseract binary) is not installed,
the endpoint still works — it just returns the app context without screen text.
"""

import base64
import hashlib
import io
import logging
import time

logger = logging.getLogger("voiceforge.context")

# Use list to allow mutable updates without global declaration (avoids SyntaxError in some Python versions).
_ocr_available: list[bool] = [False]
try:
    from PIL import Image, ImageEnhance
    import pytesseract
    _ocr_available[0] = True
except ImportError:
    logger.info("pytesseract/Pillow not installed — OCR features disabled. "
                "Install with: pip install pytesseract Pillow  (and Tesseract binary)")

# MD5 hash-based cache to avoid redundant OCR when screen hasn't changed (5s TTL).
_ocr_cache: dict[str, dict] = {}
_OCR_CACHE_TTL_SEC = 5.0


def is_ocr_available() -> bool:
    return _ocr_available[0]


def extract_text_from_image(image_base64: str) -> str:
    """Run OCR on a base64-encoded image and return the recognised text."""
    if not _ocr_available[0]:
        return ""
    try:
        # Fix base64 header bug: Electron/browser may send data:image/png;base64,... — decode only payload.
        if "," in image_base64:
            image_base64 = image_base64.split(",", 1)[1]
        img_bytes = base64.b64decode(image_base64)
    except Exception as e:
        logger.warning("OCR base64 decode failed: %s", e)
        return ""

    # MD5 hash-based caching: skip OCR if same image was processed within TTL.
    img_hash = hashlib.md5(img_bytes).hexdigest()
    now = time.time()
    if img_hash in _ocr_cache:
        entry = _ocr_cache[img_hash]
        if (now - entry["timestamp"]) < _OCR_CACHE_TTL_SEC:
            return entry["result"]
    try:
        img = Image.open(io.BytesIO(img_bytes))

        # Pre-processing for accuracy: grayscale + contrast boost (~30–40% better for dark mode).
        img = img.convert("L")
        enhancer = ImageEnhance.Contrast(img)
        img = enhancer.enhance(2.0)

        # Language fallback: try English+Hindi first; on missing traineddata fall back to English-only.
        try:
            text = pytesseract.image_to_string(img, lang="eng+hin")
        except pytesseract.TesseractError:
            logger.info("Hindi traineddata not found, falling back to English-only OCR")
            text = pytesseract.image_to_string(img, lang="eng")

        # Smart text cleanup: remove noise lines and truncate before sending to LLM.
        lines = [ln.strip() for ln in text.splitlines() if ln.strip() and len(ln.strip()) >= 3]
        cleaned = "\n".join(lines)
        if len(cleaned) > 2000:
            cleaned = cleaned[:2000] + "…"
        cleaned = cleaned.strip()

        # Update cache for next time.
        _ocr_cache[img_hash] = {"result": cleaned, "timestamp": now}
        return cleaned
    except pytesseract.TesseractNotFoundError:
        logger.warning(
            "Tesseract binary not found in PATH. Please install Tesseract OCR "
            "and ensure it is added to your system PATH."
        )
        _ocr_available[0] = False
        return ""
    except Exception as e:
        logger.warning("OCR extraction failed: %s", e)
        return ""


def build_context_summary(
    app_name: str | None = None,
    window_title: str | None = None,
    is_browser: bool = False,
    screen_text: str | None = None,
) -> str:
    """Build a plain-text context summary for LLM prompt injection."""
    parts: list[str] = []

    if app_name:
        parts.append(f"Active app: {app_name}")
    if window_title:
        parts.append(f"Window: {window_title}")
    if is_browser:
        parts.append("(web browser)")
    if screen_text and screen_text.strip():
        trimmed = screen_text[:2000] + ("…" if len(screen_text) > 2000 else "")
        parts.append(f"Visible text: {trimmed}")

    return " | ".join(parts)
