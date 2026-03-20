"""
Sarvam AI Speech-to-Text service — saaras:v3

Uses the Sarvam REST API (https://api.sarvam.ai/speech-to-text) with the
latest saaras:v3 model.  Optimal sample rate: 16 kHz mono WAV.

Key behaviour:
  • model fixed to saaras:v3
  • language_code defaults to "en-IN" for Indian English, "unknown" for auto
  • mode is "transcribe" for all smart modes, "verbatim" only for raw mode
  • Domain vocabulary is handled by PRISM (prism.py), not here
"""

import asyncio
import logging
import httpx
import os
import shutil
import tempfile
import uuid

try:
    from pydub import AudioSegment
    from pydub.silence import detect_silence
    PYDUB_AVAILABLE = True
except ImportError:
    PYDUB_AVAILABLE = False

from services.audio_processor import WAV_CHANNELS, WAV_SAMPLE_RATE, WAV_SAMPLE_WIDTH
from services.http_utils import request_with_retry

logger = logging.getLogger(__name__)

# Sarvam REST API limits chunks to ~30 s; we split at 25 s to be safe.
CHUNK_DURATION_MS = 25000
SAFE_LIMIT_MS = 28000

_SARVAM_SEM = asyncio.Semaphore(3)


def _resolve_mode(selected_mode: str) -> str:
    """Return the saaras:v3 `mode` value based on the app's selected mode."""
    if selected_mode == "raw":
        return "verbatim"
    return "transcribe"


def _resolve_language(language: str) -> str:
    """Normalise language to a value accepted by saaras:v3.

    saaras:v3 accepts BCP-47 codes like 'en-IN', 'hi-IN', or 'unknown'.
    If the caller passes a bare ISO-639-1 code (e.g. 'en', 'hi') we
    append '-IN'.  Empty / 'auto' becomes 'unknown' for auto-detection.
    For Indian English, prefer 'en-IN' over generic 'en'.
    """
    if not language or language in ("auto", "unknown", ""):
        return "unknown"
    if "-" not in language and len(language) <= 3:
        return f"{language}-IN"
    return language


async def _transcribe_single(
    audio_path: str,
    model: str,
    language: str,
    api_key: str,
    mode: str = "transcribe",
    timeout: int = 60,
) -> str:
    mime_type = "audio/wav"
    if audio_path.endswith(".webm"):
        mime_type = "audio/webm"
    elif audio_path.endswith(".mp3"):
        mime_type = "audio/mpeg"

    with open(audio_path, "rb") as f:
        file_bytes = f.read()

    filename = "audio.wav" if mime_type == "audio/wav" else "audio.webm"

    data = {
        "model": model,
        "mode": mode,
        "language_code": _resolve_language(language),
    }

    async with httpx.AsyncClient(timeout=timeout) as client:
        files = {"file": (filename, file_bytes, mime_type)}
        resp = await request_with_retry(
            client, "post",
            "https://api.sarvam.ai/speech-to-text",
            headers={"api-subscription-key": api_key},
            files=files,
            data=data,
        )

    if resp.status_code != 200:
        raise Exception(f"Sarvam API error: {resp.status_code} - {resp.text}")

    result = resp.json()
    return result.get("transcript", "")


async def _limited_transcribe(
    audio_path: str,
    model: str,
    language: str,
    api_key: str,
    mode: str = "transcribe",
    timeout: int = 60,
) -> str:
    async with _SARVAM_SEM:
        return await _transcribe_single(audio_path, model, language, api_key, mode, timeout)


def _split_audio_chunks(audio: "AudioSegment") -> list:
    duration_ms = len(audio)

    if duration_ms <= SAFE_LIMIT_MS:
        return [audio]

    silence_points = detect_silence(audio, min_silence_len=300, silence_thresh=-42, seek_step=10)
    split_candidates = [(s + e) // 2 for s, e in silence_points]

    chunks = []
    current_start = 0

    while current_start < duration_ms:
        chunk_end = min(current_start + CHUNK_DURATION_MS, duration_ms)

        if chunk_end >= duration_ms:
            chunks.append(audio[current_start:duration_ms])
            break

        best_split = chunk_end
        for point in split_candidates:
            if current_start + (CHUNK_DURATION_MS * 0.4) <= point <= chunk_end:
                best_split = point

        chunks.append(audio[current_start:best_split])
        current_start = best_split

    return chunks if chunks else [audio]


async def transcribe(
    audio_path: str,
    model: str,
    language: str,
    api_key: str,
    dictionary: list = [],
    timeout: int = 60,
    selected_mode: str = "clean",
    stt_hint_prompt: str = "",  # accepted for API consistency; Sarvam REST has no prompt field
):
    """Transcribe audio via Sarvam saaras:v3.

    Parameters
    ----------
    selected_mode : str
        The app-level mode id (e.g. "dictation", "email", "raw").
        Used to decide between `transcribe` and `verbatim` on the API side.
    stt_hint_prompt : str
        Accepted for API consistency with other providers but not sent to
        Sarvam — their REST API has no prompt/hint field.
    """
    # Always use saaras:v3 regardless of what the frontend sends
    model = "saaras:v3"
    mode = _resolve_mode(selected_mode)

    if not PYDUB_AVAILABLE:
        transcript = await _transcribe_single(audio_path, model, language, api_key, mode, timeout)
        return {
            "transcript": transcript,
            "segments": [],
            "speakers": [],
            "confidence": None,
        }

    try:
        audio = AudioSegment.from_file(audio_path)
        duration_ms = len(audio)
    except Exception:
        transcript = await _transcribe_single(audio_path, model, language, api_key, mode, timeout)
        return {
            "transcript": transcript,
            "segments": [],
            "speakers": [],
            "confidence": None,
        }

    if duration_ms <= SAFE_LIMIT_MS:
        transcript = await _transcribe_single(audio_path, model, language, api_key, mode, timeout)
        return {
            "transcript": transcript,
            "segments": [],
            "speakers": [],
            "confidence": None,
            "chunks_processed": 1,
        }

    # Long audio — split into chunks and transcribe sequentially
    chunks = _split_audio_chunks(audio)
    chunk_files: list[str] = []
    transcripts: list[str] = []
    temp_dir = tempfile.mkdtemp()

    try:
        for chunk in chunks:
            chunk_path = os.path.join(temp_dir, f"chunk_{uuid.uuid4().hex}.wav")
            chunk = (
                chunk.set_frame_rate(WAV_SAMPLE_RATE)
                .set_channels(WAV_CHANNELS)
                .set_sample_width(WAV_SAMPLE_WIDTH)
            )
            chunk.export(chunk_path, format="wav")
            chunk_files.append(chunk_path)

        tasks = [
            _limited_transcribe(cp, model, language, api_key, mode, timeout)
            for cp in chunk_files
        ]
        results = await asyncio.gather(*tasks, return_exceptions=True)
        for r in results:
            if isinstance(r, Exception):
                continue
            if r:
                transcripts.append(r)

        return {
            "transcript": " ".join(transcripts),
            "segments": [],
            "speakers": [],
            "confidence": None,
            "chunks_processed": len(chunks),
        }
    finally:
        for cf in chunk_files:
            try:
                os.remove(cf)
            except OSError:
                pass
        try:
            shutil.rmtree(temp_dir, ignore_errors=True)
        except OSError:
            pass
