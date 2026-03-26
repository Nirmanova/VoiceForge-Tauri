"""
Ollama model management endpoints — status check and model pull/download.
"""

import json
import logging

import httpx
from fastapi import APIRouter
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

logger = logging.getLogger(__name__)

router = APIRouter()

OLLAMA_BASE_URL = "http://localhost:11434"

# Only these models can be pulled via the API (security measure)
ALLOWED_MODELS = frozenset([
    "phi4-mini",
    "qwen3:8b",
    "llama3.1:8b",
    "mistral:7b",
])


# ── Status endpoint ────────────────────────────────────────────────


@router.get("/status")
async def ollama_status():
    """Return Ollama server availability and list of downloaded models."""
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.get(f"{OLLAMA_BASE_URL}/api/tags")
            if resp.status_code == 200:
                raw_models = resp.json().get("models", [])
                # Extract short model names (strip ":latest" suffix for cleaner matching)
                model_names = []
                for m in raw_models:
                    name = m.get("name", "")
                    model_names.append(name)
                    # Also add the short form without tag for easier matching
                    if ":" in name:
                        short = name.split(":")[0]
                        if short not in model_names:
                            model_names.append(short)
                return {"available": True, "models": model_names}
            else:
                return {"available": False, "models": []}
    except Exception:
        return {"available": False, "models": []}


# ── Pull/download endpoint ─────────────────────────────────────────


class PullRequest(BaseModel):
    model: str


@router.post("/pull")
async def ollama_pull(req: PullRequest):
    """Stream the download progress of an Ollama model pull.

    Returns NDJSON lines with progress updates:
        {"status": "downloading ...", "completed": 1234567, "total": 2500000000}
    Final line:
        {"status": "success"}
    """
    model = req.model.strip()

    # Validate against allowlist
    if model not in ALLOWED_MODELS:
        return {"error": f"Model '{model}' is not in the allowed list. Allowed: {sorted(ALLOWED_MODELS)}"}

    logger.info("[Ollama] Starting pull for model: %s", model)

    async def stream_pull():
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(
                connect=10.0,
                read=600.0,   # model downloads can take a long time
                write=10.0,
                pool=10.0,
            )) as client:
                async with client.stream(
                    "POST",
                    f"{OLLAMA_BASE_URL}/api/pull",
                    json={"name": model},
                ) as resp:
                    if resp.status_code != 200:
                        body = await resp.aread()
                        error_line = json.dumps({"error": f"Ollama pull failed: {resp.status_code} - {body.decode()}"})
                        yield error_line + "\n"
                        return

                    async for line in resp.aiter_lines():
                        if not line.strip():
                            continue
                        # Pass through Ollama's NDJSON directly
                        yield line + "\n"

                        # Log final status
                        try:
                            obj = json.loads(line)
                            if obj.get("status") == "success":
                                logger.info("[Ollama] Pull complete for model: %s", model)
                        except json.JSONDecodeError:
                            pass

        except httpx.ConnectError:
            error_line = json.dumps({"error": "Cannot connect to Ollama. Is it running? Start it with: ollama serve"})
            yield error_line + "\n"
        except Exception as e:
            error_line = json.dumps({"error": f"Pull failed: {str(e)}"})
            yield error_line + "\n"

    return StreamingResponse(
        stream_pull(),
        media_type="application/x-ndjson",
    )
