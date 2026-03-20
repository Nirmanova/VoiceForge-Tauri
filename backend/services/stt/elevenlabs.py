import math
import httpx
from services.http_utils import request_with_retry


async def transcribe(
    audio_path: str, model: str, language: str, api_key: str,
    dictionary: list = [], timeout: int = 60,
    stt_hint_prompt: str = "",  # accepted, not forwarded to API
):
    api_key = (api_key or "").strip()
    if not api_key:
        return {
            "transcript": "",
            "segments": [],
            "speakers": [],
            "confidence": None,
            "error": "ElevenLabs API key is required.",
        }

    mime_type = "audio/webm"
    if audio_path.endswith(".wav"):
        mime_type = "audio/wav"
    elif audio_path.endswith(".mp3"):
        mime_type = "audio/mpeg"

    with open(audio_path, "rb") as f:
        file_bytes = f.read()

    # ElevenLabs uses ISO-639-1; no separate en-IN. Send "en" for Indian English.
    api_language = "en" if language == "en-IN" else language

    async with httpx.AsyncClient(timeout=timeout) as client:
        files = {"file": ("audio.webm", file_bytes, mime_type)}
        data = {"model_id": model}
        if api_language and api_language != "auto":
            data["language_code"] = api_language
        resp = await request_with_retry(client, "post",
            "https://api.elevenlabs.io/v1/speech-to-text",
            headers={"xi-api-key": api_key},
            files=files,
            data=data,
        )

    if resp.status_code != 200:
        raise Exception(f"ElevenLabs API error: {resp.status_code} - {resp.text}")

    result = resp.json()
    speakers = []
    confidence = None
    if "words" in result:
        speaker_set = set()
        logprobs = []
        for word in result["words"]:
            if "speaker" in word:
                speaker_set.add(word["speaker"])
            if word.get("type") == "word" and "logprob" in word:
                logprobs.append(word["logprob"])
        speakers = list(speaker_set)
        if logprobs:
            confidence = math.exp(sum(logprobs) / len(logprobs))

    return {
        "transcript": result.get("text", ""),
        "segments": [],
        "speakers": speakers,
        "confidence": confidence,
    }
