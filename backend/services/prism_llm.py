"""
Routes PRISM LLM calls to the appropriate provider service.
"""

import asyncio
import logging

from services.llm import groq, openai_llm, gemini_llm, claude, ollama

logger = logging.getLogger(__name__)

PRISM_TIMEOUT_SECONDS = 30.0

# Default models per provider when not specified
DEFAULT_MODELS = {
    "groq": "llama-3.1-8b-instant",
    "openai": "gpt-4o-mini",
    "anthropic": "claude-3-5-haiku-20241022",
    "gemini": "gemini-2.0-flash",
    "ollama": "qwen3:8b",
    "ollama_local": "qwen3:8b",
}


async def call_prism_llm(
    provider: str,
    api_key: str,
    system_prompt: str,
    user_message: str,
    model: str | None = None,
) -> str:
    """
    Execute the PRISM LLM call and return the completion text.
    Raises ValueError on unsupported provider.
    Raises TimeoutError if LLM takes longer than PRISM_TIMEOUT_SECONDS.
    Returns empty string on any other failure (fail-open — caller shows raw).
    """
    provider = provider.strip().lower()
    model = (model or "").strip() or DEFAULT_MODELS.get(provider, "")

    try:
        coro = _route_to_provider(
            provider, api_key, system_prompt, user_message, model
        )
        result = await asyncio.wait_for(coro, timeout=PRISM_TIMEOUT_SECONDS)
        return result or ""
    except asyncio.TimeoutError:
        raise TimeoutError(
            f"PRISM LLM call timed out after {PRISM_TIMEOUT_SECONDS}s"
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
) -> str:
    """Route to the correct existing LLM service."""
    timeout = int(PRISM_TIMEOUT_SECONDS)

    if provider == "groq":
        result = await groq.process(
            user_message, model, system_prompt, api_key, timeout
        )
    elif provider == "openai":
        result = await openai_llm.process(
            user_message, model, system_prompt, api_key, timeout
        )
    elif provider == "anthropic":
        result = await claude.process(
            user_message, model, system_prompt, api_key, timeout
        )
    elif provider == "gemini":
        result = await gemini_llm.process(
            user_message, model, system_prompt, api_key, timeout
        )
    elif provider in ("ollama", "ollama_local"):
        from services.llm.ollama import is_ollama_ready
        if not is_ollama_ready():
            raise ValueError("Ollama not available")
        result = await ollama.process(
            user_message, model or "qwen3:8b", system_prompt, api_key, timeout
        )
    else:
        raise ValueError(f"Unsupported LLM provider for PRISM: {provider}")

    processed = result.get("processed_text", "")
    if result.get("error"):
        raise ValueError(result["error"])
    return processed
