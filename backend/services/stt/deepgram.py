import logging
import httpx

logger = logging.getLogger(__name__)

DEEPGRAM_API_URL = "https://api.deepgram.com/v1/listen"


async def transcribe(
    audio_path: str,
    model: str,
    language: str,
    api_key: str,
    dictionary: list | None = None,
    timeout: int = 60,
    stt_hint_prompt: str = "",
):
    api_key = (api_key or "").strip()
    if not api_key:
        return {
            "transcript": "",
            "segments": [],
            "speakers": [],
            "confidence": None,
            "error": "Deepgram API key is required.",
        }

    if dictionary is None:
        dictionary = []

    with open(audio_path, "rb") as f:
        file_bytes = f.read()

    if audio_path.lower().endswith(".wav"):
        content_type = "audio/wav"
    elif audio_path.lower().endswith(".ogg"):
        content_type = "audio/ogg"
    else:
        content_type = "audio/webm"

    # Build query parameters
    params = {
        "model": model or "nova-3",
        "smart_format": "true",
        "punctuate": "true",
    }

    # Language mapping: Deepgram uses base language codes
    api_language = (language or "").strip()
    if api_language == "en-IN":
        api_language = "en"
    if api_language and api_language != "auto":
        params["language"] = api_language
    # When "auto" or empty, omit language param — Deepgram auto-detects

    # Add keywords from dictionary if available (Deepgram supports keywords boosting)
    words = [d.get("word", "") for d in dictionary if d.get("word")]
    if words:
        # Deepgram accepts keywords as repeated query params with optional boost
        params["keywords"] = words

    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(
                DEEPGRAM_API_URL,
                params=params,
                headers={
                    "Authorization": f"Token {api_key}",
                    "Content-Type": content_type,
                },
                content=file_bytes,
            )
    except httpx.TimeoutException:
        raise Exception(f"Deepgram request timed out after {timeout}s")
    except httpx.ConnectError as e:
        raise Exception(f"Deepgram connection failed: {e}")

    if resp.status_code == 401:
        raise Exception("Deepgram API key is invalid or expired.")
    if resp.status_code == 402:
        raise Exception("Deepgram account has insufficient credits.")
    if resp.status_code != 200:
        error_text = resp.text[:300] if resp.text else f"HTTP {resp.status_code}"
        raise Exception(f"Deepgram STT error: {resp.status_code} - {error_text}")

    result = resp.json()

    # Extract transcript from Deepgram response structure
    channels = result.get("results", {}).get("channels", [])
    if not channels:
        return {
            "transcript": "",
            "segments": [],
            "speakers": [],
            "confidence": None,
        }

    alternatives = channels[0].get("alternatives", [])
    if not alternatives:
        return {
            "transcript": "",
            "segments": [],
            "speakers": [],
            "confidence": None,
        }

    best = alternatives[0]
    transcript = best.get("transcript", "")

    # Confidence: available for Nova models, may be None for Whisper models
    confidence = best.get("confidence")

    # Extract word-level segments if available
    words_data = best.get("words", [])
    segments = []
    if words_data:
        # Group words into sentence-like segments by punctuation
        current_segment = {"start": words_data[0].get("start", 0), "end": 0, "text": ""}
        for w in words_data:
            word_text = w.get("punctuated_word", w.get("word", ""))
            current_segment["end"] = w.get("end", 0)
            current_segment["text"] += (" " if current_segment["text"] else "") + word_text
            # Split on sentence-ending punctuation
            if word_text and word_text[-1] in ".!?":
                segments.append(current_segment)
                current_segment = {"start": w.get("end", 0), "end": 0, "text": ""}
        # Don't forget the last segment
        if current_segment["text"]:
            segments.append(current_segment)

    return {
        "transcript": transcript,
        "segments": segments,
        "speakers": [],
        "confidence": confidence,
    }
