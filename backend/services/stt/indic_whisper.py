"""
IndicWhisper STT by AI4Bharat (Hugging Face).

Uses parthiv11/indic_whisper_nodcil — fine-tuned Whisper for Indian languages (Hindi, etc.).
Expects 16-bit PCM mono WAV at 16 kHz. No API key required.
Optional dependency: pip install transformers torch
"""

import asyncio

INDIC_WHISPER_AVAILABLE = False
try:
    from transformers import pipeline  # noqa: F401
    INDIC_WHISPER_AVAILABLE = True
except ImportError:
    pass

_pipeline = None


def _get_pipeline():
    global _pipeline
    if _pipeline is not None:
        return _pipeline
    try:
        from transformers import pipeline
        _pipeline = pipeline(
            "automatic-speech-recognition",
            model="parthiv11/indic_whisper_nodcil",
            chunk_length_s=30,
            return_timestamps=False,
        )
        return _pipeline
    except Exception:
        return None


def _transcribe_sync(audio_path: str) -> str:
    """Synchronous transcription; run in executor."""
    pipe = _get_pipeline()
    if pipe is None:
        raise RuntimeError(
            "IndicWhisper requires: pip install transformers torch. "
            "First run may download the model."
        )
    out = pipe(audio_path)
    if isinstance(out, dict) and "text" in out:
        return (out["text"] or "").strip()
    if isinstance(out, list) and len(out) > 0 and isinstance(out[0], dict) and "text" in out[0]:
        return (out[0]["text"] or "").strip()
    return ""


async def transcribe(
    audio_path: str,
    model: str,
    language: str,
    api_key: str,
    dictionary: list | None = None,
    timeout: int = 60,
    stt_hint_prompt: str = "",  # accepted for API consistency; not used by IndicWhisper
):
    """Transcribe using IndicWhisper (AI4Bharat). Ignores api_key and model. Expects 16 kHz mono WAV."""
    if not INDIC_WHISPER_AVAILABLE:
        return {
            "transcript": "",
            "segments": [],
            "speakers": [],
            "confidence": None,
            "error": "IndicWhisper requires: pip install transformers torch",
        }

    loop = asyncio.get_event_loop()
    try:
        text = await asyncio.wait_for(
            loop.run_in_executor(None, _transcribe_sync, audio_path),
            timeout=timeout,
        )
    except asyncio.TimeoutError:
        return {
            "transcript": "",
            "segments": [],
            "speakers": [],
            "confidence": None,
            "error": "IndicWhisper transcription timed out",
        }
    except Exception as e:
        return {
            "transcript": "",
            "segments": [],
            "speakers": [],
            "confidence": None,
            "error": str(e),
        }
    return {
        "transcript": text,
        "segments": [],
        "speakers": [],
        "confidence": None,
    }
