"""
Local Whisper STT via faster-whisper (CTranslate2).

Expects 16-bit PCM mono WAV at 16 kHz (as produced by the audio_processor pipeline).
No API key required. Optional dependency: pip install faster-whisper
"""

import asyncio
import logging
import math
import threading

from services.hardware import get_device_config

logger = logging.getLogger(__name__)

_whisper_model = None
_whisper_model_name: str = ""
_whisper_model_lock = threading.Lock()

LOCAL_WHISPER_AVAILABLE = False
WhisperModel = None

try:
    from faster_whisper import WhisperModel as _WhisperModel
    WhisperModel = _WhisperModel
    LOCAL_WHISPER_AVAILABLE = True
except ImportError:
    pass


def _get_model(model_name: str):
    """Return a cached WhisperModel, creating it only when the name changes."""
    global _whisper_model, _whisper_model_name

    if _whisper_model is not None and _whisper_model_name == model_name:
        return _whisper_model

    with _whisper_model_lock:
        # Double-checked locking
        if _whisper_model is not None and _whisper_model_name == model_name:
            return _whisper_model

        hw = get_device_config()
        device = hw.device
        compute_type = hw.compute_type

        logger.info(
            f"[LocalWhisper] Loading model '{model_name}' "
            f"on device='{device}' compute_type='{compute_type}'"
        )

        _whisper_model = WhisperModel(model_name, device=device, compute_type=compute_type)
        _whisper_model_name = model_name
        return _whisper_model


def _transcribe_sync(
    audio_path: str,
    model: str,
    language: str | None,
    initial_prompt: str = "",
) -> tuple[str, list, float | None]:
    """Synchronous transcription; run in executor. Returns (text, segments, confidence)."""
    if not LOCAL_WHISPER_AVAILABLE or WhisperModel is None:
        raise RuntimeError("faster-whisper is not installed. Install with: pip install faster-whisper")
    w = _get_model(model)
    # language=None means auto-detect; otherwise use ISO-639-1 (e.g. "en", "hi")
    lang = None if not language or language in ("auto", "") else language
    if lang and lang == "en-IN":
        lang = "en"
    segments_generator, info = w.transcribe(
        audio_path,
        language=lang,
        beam_size=1,
        initial_prompt=initial_prompt[:224] if initial_prompt else None,
    )
    segments_list = []
    full_text_parts = []
    avg_logprobs = []
    for s in segments_generator:
        segments_list.append({"start": s.start, "end": s.end, "text": (s.text or "").strip()})
        if s.text:
            full_text_parts.append(s.text.strip())
        if hasattr(s, "avg_logprob") and s.avg_logprob is not None:
            avg_logprobs.append(s.avg_logprob)

    confidence = None
    if avg_logprobs:
        confidence = math.exp(sum(avg_logprobs) / len(avg_logprobs))

    return " ".join(full_text_parts), segments_list, confidence


async def transcribe(
    audio_path: str,
    model: str,
    language: str,
    api_key: str,
    dictionary: list | None = None,
    timeout: int = 60,
    stt_hint_prompt: str = "",
):
    """Transcribe using local faster-whisper. Ignores api_key. Expects 16 kHz mono WAV."""
    if not LOCAL_WHISPER_AVAILABLE:
        return {
            "transcript": "",
            "segments": [],
            "speakers": [],
            "confidence": None,
            "error": "faster-whisper not installed. Install with: pip install faster-whisper",
        }
    lang = None if not language or language in ("auto", "") else language
    if lang == "en-IN":
        lang = "en"
    loop = asyncio.get_event_loop()
    try:
        text, segments, confidence = await asyncio.wait_for(
            loop.run_in_executor(
                None,
                _transcribe_sync,
                audio_path,
                model,
                lang,
                stt_hint_prompt or "",
            ),
            timeout=timeout,
        )
    except asyncio.TimeoutError:
        return {
            "transcript": "",
            "segments": [],
            "speakers": [],
            "confidence": None,
            "error": "Local Whisper transcription timed out",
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
        "segments": segments,
        "speakers": [],
        "confidence": confidence,
    }
