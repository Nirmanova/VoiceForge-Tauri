import logging
import math
import httpx
from services.http_utils import request_with_retry

logger = logging.getLogger(__name__)


async def transcribe(
    audio_path: str, model: str, language: str, api_key: str,
    dictionary: list = [], timeout: int = 60,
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
            "error": "OpenAI API key is required.",
        }

    # OpenAI only accepts ISO-639-1 (e.g. "en"). Use "en" for "en-IN" and hint via prompt.
    api_language = "en" if language == "en-IN" else language

    # Build prompt with priority: dictionary terms > accent > base context
    # This guarantees high-value content is never truncated by lower-value content.
    PROMPT_LIMIT = 800  # OpenAI Whisper prompt limit: 224 tokens ≈ ~900 chars; 800 is safe margin

    # Step 1: Build high-priority suffix (always included in full)
    accent_hint = (
        "Indian English accent. Transcribe intended meaning; R may sound like L, S like sh."
        if language == "en-IN"
        else ""
    )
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
        f"[OpenAISTT] Prompt assembled: {len(final_prompt)} chars "
        f"(base={len(base_context)}, suffix={len(high_priority)})"
    )

    with open(audio_path, "rb") as f:
        file_bytes = f.read()

    if audio_path.lower().endswith(".wav"):
        mime_type, ext = "audio/wav", "audio.wav"
    elif audio_path.lower().endswith(".ogg"):
        mime_type, ext = "audio/ogg", "audio.ogg"
    else:
        mime_type, ext = "audio/webm", "audio.webm"

    files = {"file": (ext, file_bytes, mime_type)}
    data = {
        "model": model,
        "response_format": "verbose_json",
    }
    if api_language and api_language != "auto":
        data["language"] = api_language
    if final_prompt:
        data["prompt"] = final_prompt

    # Use shared client if provided (keeps TCP connections alive), else create a local one
    if client is not None:
        resp = await request_with_retry(client, "post",
            "https://api.openai.com/v1/audio/transcriptions",
            headers={"Authorization": f"Bearer {api_key}"},
            files=files,
            data=data,
        )
    else:
        async with httpx.AsyncClient(timeout=timeout) as _client:
            resp = await request_with_retry(_client, "post",
                "https://api.openai.com/v1/audio/transcriptions",
                headers={"Authorization": f"Bearer {api_key}"},
                files=files,
                data=data,
            )

    if resp.status_code != 200:
        raise Exception(f"OpenAI STT error: {resp.status_code} - {resp.text}")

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
