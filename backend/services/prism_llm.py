"""
Routes PRISM LLM calls to the appropriate provider service.
"""

import asyncio
import logging

from services.llm import groq, openai_llm, gemini_llm, claude, ollama

logger = logging.getLogger(__name__)

# Tighter than generic LLM routes — fail-open to raw transcript; avoids long hangs.
PRISM_TIMEOUT_SECONDS = 18.0

# Per-pass timeouts for the two-pass pipeline (dual/multi STT only)
PRISM_MERGE_TIMEOUT = 10.0   # Merge Pass: word selection + merge (text-only, no vision)
PRISM_FORMAT_TIMEOUT = 10.0  # Format Pass: mode formatting (may include vision/screenshot)

# Local models (Ollama) on CPU need much more time
PRISM_OLLAMA_MERGE_TIMEOUT = 120.0   # 2 min for merge on CPU
PRISM_OLLAMA_FORMAT_TIMEOUT = 120.0  # 2 min for format on CPU
PRISM_OLLAMA_TIMEOUT_SECONDS = 120.0


def get_merge_timeout(provider: str) -> float:
    """Return appropriate merge timeout based on provider."""
    if (provider or "").strip().lower() == "ollama":
        return PRISM_OLLAMA_MERGE_TIMEOUT
    return PRISM_MERGE_TIMEOUT


def get_format_timeout(provider: str) -> float:
    """Return appropriate format timeout based on provider."""
    if (provider or "").strip().lower() == "ollama":
        return PRISM_OLLAMA_FORMAT_TIMEOUT
    return PRISM_FORMAT_TIMEOUT

# Default models per provider when not specified
DEFAULT_MODELS = {
    "groq": "llama-3.3-70b-versatile",
    "openai": "gpt-4o-mini",
    "anthropic": "claude-3-5-haiku-20241022",
    "gemini": "gemini-2.0-flash",
    "ollama": "qwen3:8b",
    "ollama_local": "qwen3:8b",
}

# Providers that support vision/multimodal input
VISION_PROVIDERS = {"openai", "anthropic", "gemini", "groq"}

# ── Gemini Caching Strategy ──────────────────────────────────────────
# Gemini 2.5 models have IMPLICIT caching: when identical prompt content
# (system instruction) is sent in successive requests, Google automatically
# caches and reuses it at reduced cost (up to 90% savings on cached tokens).
# No code changes needed — the compressed, stable system prompt in prism.py
# naturally benefits from this.
#
# Explicit caching (cachedContents API) requires a minimum of 32,768 tokens,
# which is far above our ~2,500 token PRISM system prompt, so it's not viable.
# ─────────────────────────────────────────────────────────────────────


async def call_prism_llm(
    provider: str,
    api_key: str,
    system_prompt: str,
    user_message: str,
    model: str | None = None,
    http_client: "httpx.AsyncClient | None" = None,
    screenshot_base64: str | None = None,
    timeout: float | None = None,
) -> str:
    """
    Execute the PRISM LLM call and return the completion text.
    Raises ValueError on unsupported provider.
    Raises TimeoutError if LLM takes longer than the effective timeout.
    Returns empty string on any other failure (fail-open — caller shows raw).

    timeout: override the default PRISM_TIMEOUT_SECONDS (used by two-pass pipeline).
    """
    effective_timeout = timeout if timeout is not None else PRISM_TIMEOUT_SECONDS
    provider = provider.strip().lower()
    model = (model or "").strip() or DEFAULT_MODELS.get(provider, "")

    try:
        coro = _route_to_provider(
            provider, api_key, system_prompt, user_message, model,
            http_client=http_client,
            screenshot_base64=screenshot_base64,
            max_retries=1,
            timeout_seconds=effective_timeout,
        )
        result = await asyncio.wait_for(coro, timeout=effective_timeout)
        return result or ""
    except asyncio.TimeoutError:
        raise TimeoutError(
            f"PRISM LLM call timed out after {effective_timeout}s"
        )
    except Exception as e:
        logger.error("PRISM LLM call failed (%s): %s", provider, e)
        return ""


async def _route_to_provider(
    provider: str,
    api_key: str,
    system_prompt: str,
    user_message: str,
    model: str,
    http_client: "httpx.AsyncClient | None" = None,
    screenshot_base64: str | None = None,
    *,
    max_retries: int = 2,
    timeout_seconds: float = PRISM_TIMEOUT_SECONDS,
) -> str:
    """Route to the correct existing LLM service."""
    timeout = int(timeout_seconds)

    # Only pass screenshot to vision-capable providers
    img = screenshot_base64 if provider in VISION_PROVIDERS else None

    if provider == "groq":
        result = await groq.process(
            user_message, model, system_prompt, api_key, timeout,
            client=http_client,
            screenshot_base64=img,
            max_retries=max_retries,
        )
    elif provider == "openai":
        result = await openai_llm.process(
            user_message, model, system_prompt, api_key, timeout,
            client=http_client,
            screenshot_base64=img,
            max_retries=max_retries,
        )
    elif provider == "anthropic":
        result = await claude.process(
            user_message, model, system_prompt, api_key, timeout,
            client=http_client,
            screenshot_base64=img,
            max_retries=max_retries,
        )
    elif provider == "gemini":
        result = await gemini_llm.process(
            user_message, model, system_prompt, api_key, timeout,
            client=http_client,
            screenshot_base64=img,
            max_retries=max_retries,
        )
    elif provider in ("ollama", "ollama_local"):
        from services.llm.ollama import is_ollama_ready
        if not is_ollama_ready():
            raise ValueError("Ollama not available")
        result = await ollama.process(
            user_message, model or "qwen3:8b", system_prompt, api_key, timeout,
            client=http_client,
            max_retries=max_retries,
        )
    else:
        raise ValueError(f"Unsupported LLM provider for PRISM: {provider}")

    processed = result.get("processed_text", "")
    if result.get("error"):
        raise ValueError(result["error"])
    return processed
