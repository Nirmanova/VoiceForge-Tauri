import logging
import math
import httpx
from services.http_utils import request_with_retry

logger = logging.getLogger(__name__)

# When language is auto/empty, default to "en" to avoid Whisper language detection
# overhead (~100ms) and occasional misidentification of Indian-accented English.
GROQ_DEFAULT_LANGUAGE = "en"


async def transcribe(
    audio_path: str,
    model: str,
    language: str,
    api_key: str,
    dictionary: list | None = None,
    timeout: int = 60,
    stt_hint_prompt: str = "",
    client: httpx.AsyncClient | None = None,
):
    api_key = (api_key or "").strip()
    if not api_key:
        return {
            "transcript": "",
            "segments": [],
            "speakers": [],
            "confidence": None,
            "error": "Groq API key is required.",
        }

    if dictionary is None:
        dictionary = []
    if audio_path.lower().endswith(".wav"):
        mime_type = "audio/wav"
    elif audio_path.lower().endswith(".ogg"):
        mime_type = "audio/ogg"
    else:
        mime_type = "audio/webm"
    with open(audio_path, "rb") as f:
        file_bytes = f.read()

    # Build prompt with priority: dictionary terms > accent > base context
    # This guarantees high-value content is never truncated by lower-value content.
    PROMPT_LIMIT = 800  # Groq Whisper prompt limit: 224 tokens ≈ ~900 chars; 800 is safe margin

    # Step 1: Build high-priority suffix (always included in full)
    accent_hint = "Indian English accent." if language in ("en", "en-IN") else ""
    words = [d.get("word", "") for d in (dictionary or []) if d.get("word")]
    vocab_part = ("Vocabulary: " + ", ".join(words)) if words else ""

    high_priority = ""
    if vocab_part and accent_hint:
        high_priority = accent_hint + " " + vocab_part
    elif vocab_part:
        high_priority = vocab_part
    elif accent_hint:
        high_priority = accent_hint

    # Step 2: Calculate remaining space for base context (formatter output)
    reserved = len(high_priority) + (1 if high_priority else 0)  # +1 for separator space
    base_budget = max(0, PROMPT_LIMIT - reserved)

    # Step 3: Truncate base context to fit, then assemble
    base_context = (stt_hint_prompt or "").replace("\n", " ").strip()[:base_budget] if stt_hint_prompt else ""

    if base_context and high_priority:
        final_prompt = base_context + " " + high_priority
    elif base_context:
        final_prompt = base_context
    else:
        final_prompt = high_priority

    # Final safety truncation — should never trigger if logic above is correct
    final_prompt = final_prompt[:PROMPT_LIMIT]

    logger.debug(
        f"[GroqSTT] Prompt assembled: {len(final_prompt)} chars "
        f"(base={len(base_context)}, suffix={len(high_priority)})"
    )
    api_language = "en" if language == "en-IN" else language
    if api_language in ("auto", "", None):
        api_language = GROQ_DEFAULT_LANGUAGE

    files = {"file": ("audio.wav", file_bytes, mime_type)}
    data = {
        "model": model,
        "response_format": "verbose_json",
        "temperature": 0,  # Deterministic output, reduces hallucinations on short utterances
    }
    if api_language:
        data["language"] = api_language
    if final_prompt:
        data["prompt"] = final_prompt

    # Use shared client if provided (keeps TCP connections alive), else create a local one
    if client is not None:
        resp = await request_with_retry(
            client, "post",
            "https://api.groq.com/openai/v1/audio/transcriptions",
            headers={"Authorization": f"Bearer {api_key}"},
            files=files,
            data=data,
        )
    else:
        async with httpx.AsyncClient(timeout=timeout) as _client:
            resp = await request_with_retry(
                _client, "post",
                "https://api.groq.com/openai/v1/audio/transcriptions",
                headers={"Authorization": f"Bearer {api_key}"},
                files=files,
                data=data,
            )

    if resp.status_code != 200:
        raise Exception(f"Groq STT error: {resp.status_code} - {resp.text}")

    result = resp.json()
    raw_segments = result.get("segments", [])
    segments = [
        {"start": s.get("start", 0), "end": s.get("end", 0), "text": s.get("text", "")}
        for s in raw_segments
    ]

    # Extract confidence from segment avg_logprob (verbose_json provides this)
    confidence = None
    logprobs = [s["avg_logprob"] for s in raw_segments if "avg_logprob" in s]
    if logprobs:
        confidence = math.exp(sum(logprobs) / len(logprobs))

    return {
        "transcript": result.get("text", ""),
        "segments": segments,
        "speakers": [],
        "confidence": confidence,
    }
