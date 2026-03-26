"""
Local LLM post-processing via Ollama.

Uses qwen3:8b by default.  Ollama runs on CPU (or CUDA if an NVIDIA GPU
is present).  It does NOT use Intel NPU or DirectML — the speed gain comes
entirely from eliminating the cloud API network round trip.

Expected latency: ~1-3 s locally vs 2-8 s for a cloud API call.
Cost: zero per call after one-time model download (~5 GB).

qwen3:8b uses think=False for fast real-time responses without reasoning overhead.
"""

import json
import logging
from typing import Optional

import httpx

logger = logging.getLogger(__name__)

OLLAMA_BASE_URL = "http://localhost:11434"
DEFAULT_MODEL = "qwen3:8b"

# Cached at startup — never queried per-call.
_ollama_available: Optional[bool] = None
_ollama_model_name: Optional[str] = None
_ollama_models: list[str] = []


# ── Startup probe (synchronous — called from executor) ───────────────────

def check_and_cache_ollama() -> bool:
    """Synchronous probe called once at startup via run_in_executor.

    Caches result in module-level ``_ollama_available`` and ``_ollama_models``.
    Never call this per-transcription — always use ``is_ollama_ready()``.
    """
    global _ollama_available, _ollama_model_name, _ollama_models
    try:
        resp = httpx.get(f"{OLLAMA_BASE_URL}/api/tags", timeout=3.0)
        if resp.status_code == 200:
            raw_models = resp.json().get("models", [])
            all_names = []
            for m in raw_models:
                name = m.get("name", "")
                all_names.append(name)
                # Also add short form without tag (e.g. "qwen3:8b" → "qwen3")
                if ":" in name:
                    short = name.split(":")[0]
                    if short not in all_names:
                        all_names.append(short)
            _ollama_models = all_names
            # Ollama is available if the server is reachable
            _ollama_available = True
            match = next((m for m in all_names if DEFAULT_MODEL in m), None)
            _ollama_model_name = match
        else:
            _ollama_available = False
            _ollama_models = []
    except Exception:
        _ollama_available = False
        _ollama_models = []
    logger.info("Ollama available: %s (models: %s)", _ollama_available, _ollama_models)
    return _ollama_available


# ── Cached status helpers ────────────────────────────────────────────────

def is_ollama_ready() -> bool:
    """Return cached availability instantly.  No network call."""
    return _ollama_available is True


def get_ollama_status() -> dict:
    """Return cached status dict for the Settings UI."""
    return {
        "available": _ollama_available,
        "model": _ollama_model_name or DEFAULT_MODEL,
        "base_url": OLLAMA_BASE_URL,
        "downloaded_models": _ollama_models,
    }


async def recheck_ollama() -> dict:
    """Force re-check.  Only called from Settings -> Re-check button."""
    import asyncio
    global _ollama_available
    _ollama_available = None
    loop = asyncio.get_event_loop()
    await loop.run_in_executor(None, check_and_cache_ollama)
    return get_ollama_status()


# ── Inference ────────────────────────────────────────────────────────────

async def process(
    text: str,
    model: str,
    system_prompt: str,
    api_key: str = "",
    timeout: int = 30,
    client: httpx.AsyncClient | None = None,
    *,
    max_retries: int = 3,
) -> dict:
    """Run LLM post-processing locally via Ollama.

    Matches the same return shape as the cloud LLM providers so the
    router can use it as a drop-in replacement.
    """
    payload = {
        "model": model or _ollama_model_name or DEFAULT_MODEL,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": text},
        ],
        "stream": False,
        "think": False,
        "options": {
            "temperature": 0.1,
            "num_predict": 2048,
        },
    }

    import asyncio as _asyncio
    owns_client = client is None
    if owns_client:
        client = httpx.AsyncClient(timeout=float(timeout))
    try:
        last_err = None
        data = None
        for attempt in range(max_retries):
            try:
                resp = await client.post(f"{OLLAMA_BASE_URL}/api/chat", json=payload)
                resp.raise_for_status()
                data = resp.json()
                break
            except (httpx.ConnectError, httpx.ReadTimeout, httpx.HTTPStatusError) as e:
                last_err = e
                if attempt < max_retries - 1:
                    logger.warning(
                        "Ollama request failed (attempt %d/%d): %s",
                        attempt + 1,
                        max_retries,
                        e,
                    )
                    await _asyncio.sleep(1.0 * (attempt + 1))
                else:
                    raise Exception(
                        f"Ollama failed after {max_retries} attempts: {e}"
                    ) from e
    finally:
        if owns_client:
            await client.aclose()

    processed = data.get("message", {}).get("content", text)
    return {
        "processed_text": processed,
        "usage": {
            "prompt_tokens": data.get("prompt_eval_count", 0),
            "completion_tokens": data.get("eval_count", 0),
        },
    }


async def process_stream(text: str, model: str, system_prompt: str, api_key: str = "", timeout: int = 30, client: httpx.AsyncClient | None = None):
    """Stream Ollama chat completion; yields (content_delta, usage_or_none)."""
    payload = {
        "model": model or _ollama_model_name or DEFAULT_MODEL,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": text},
        ],
        "stream": True,
        "think": False,
        "options": {"temperature": 0.1, "num_predict": 2048},
    }
    owns_client = client is None
    if owns_client:
        client = httpx.AsyncClient(timeout=float(timeout))
    try:
        async with client.stream("POST", f"{OLLAMA_BASE_URL}/api/chat", json=payload) as resp:
            if resp.status_code != 200:
                body = await resp.aread()
                raise Exception(f"Ollama error: {resp.status_code} - {body.decode()}")
            usage = None
            async for line in resp.aiter_lines():
                if not line.strip():
                    continue
                try:
                    obj = json.loads(line)
                except json.JSONDecodeError:
                    continue
                content = obj.get("message", {}).get("content", "")
                if content:
                    yield content, None
                if obj.get("done"):
                    usage = {
                        "prompt_tokens": obj.get("prompt_eval_count", 0),
                        "completion_tokens": obj.get("eval_count", 0),
                    }
            if usage is None:
                usage = {}
            yield "", usage
    finally:
        if owns_client:
            await client.aclose()


async def stream_chat_completion(
    messages: list[dict],
    model: str,
    api_key: str = "",
    timeout: int = 120,
    client: httpx.AsyncClient | None = None,
):
    """Stream Ollama /api/chat with arbitrary messages (conversation mode)."""
    payload = {
        "model": model or _ollama_model_name or DEFAULT_MODEL,
        "messages": messages,
        "stream": True,
        "think": False,
        "options": {"temperature": 0.2, "num_predict": 2048},
    }
    owns_client = client is None
    if owns_client:
        client = httpx.AsyncClient(timeout=float(timeout))
    try:
        async with client.stream("POST", f"{OLLAMA_BASE_URL}/api/chat", json=payload) as resp:
            if resp.status_code != 200:
                body = await resp.aread()
                raise Exception(f"Ollama error: {resp.status_code} - {body.decode()}")
            usage = None
            async for line in resp.aiter_lines():
                if not line.strip():
                    continue
                try:
                    obj = json.loads(line)
                except json.JSONDecodeError:
                    continue
                content = obj.get("message", {}).get("content", "")
                if content:
                    yield content, None
                if obj.get("done"):
                    usage = {
                        "prompt_tokens": obj.get("prompt_eval_count", 0),
                        "completion_tokens": obj.get("eval_count", 0),
                    }
            if usage is None:
                usage = {}
            yield "", usage
    finally:
        if owns_client:
            await client.aclose()
