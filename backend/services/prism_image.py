"""
Resize screenshots before PRISM multimodal calls — smaller payloads, lower latency,
while keeping enough resolution for UI context (text, layout).
"""

import base64
import io
import logging
import re

from PIL import Image

logger = logging.getLogger(__name__)

# Long edge cap; vision APIs stay accurate for on-screen text at ~1280px.
PRISM_SCREENSHOT_MAX_SIDE = 1280
PRISM_JPEG_QUALITY = 85

_DATA_URL_RE = re.compile(r"^data:image/[\w+.-]+;base64,(.+)$", re.IGNORECASE)


def downscale_screenshot_for_prism(b64: str, max_side: int = PRISM_SCREENSHOT_MAX_SIDE) -> str | None:
    """
    Decode base64 image (optional data-URL prefix), downscale if needed, return raw JPEG base64.
    Returns None on failure (caller should skip vision or use original).
    """
    if not b64 or not isinstance(b64, str) or len(b64) < 200:
        return None
    raw = b64.strip()
    m = _DATA_URL_RE.match(raw)
    if m:
        raw = m.group(1)
    try:
        data = base64.b64decode(raw, validate=False)
    except Exception as e:
        logger.warning("[PRISM image] base64 decode failed: %s", e)
        return None
    try:
        im = Image.open(io.BytesIO(data))
        im = im.convert("RGB")
        w, h = im.size
        if w <= 0 or h <= 0:
            return None
        longest = max(w, h)
        if longest > max_side:
            scale = max_side / float(longest)
            nw = max(1, int(w * scale))
            nh = max(1, int(h * scale))
            im = im.resize((nw, nh), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, format="JPEG", quality=PRISM_JPEG_QUALITY, optimize=True)
        return base64.b64encode(buf.getvalue()).decode("ascii")
    except Exception as e:
        logger.warning("[PRISM image] resize failed: %s", e)
        return None
