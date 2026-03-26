"""
AssemblyAI STT provider (Universal-3 Pro / Universal-2).

REST API flow: upload audio -> submit transcript -> poll until done.
Requires: httpx (already a project dependency).
API key: https://www.assemblyai.com/dashboard/signup
"""

import asyncio
import logging
import time
import httpx

logger = logging.getLogger(__name__)

BASE = "https://api.assemblyai.com/v2"
# Adaptive polling: start fast, ramp up. Catches quick completions without hammering the API.
# Schedule: 0.3, 0.3, 0.5, 0.5, 0.8, 0.8, 1.0, 1.0, ... (1.0s for remaining)
_POLL_SCHEDULE = [0.3, 0.3, 0.5, 0.5, 0.8, 0.8] + [1.0] * 24  # 30 entries
MAX_POLLS = 30

# API uses speech_models (array). Universal-3-Pro supports EN/ES/PT/FR/DE/IT; falls back to Universal-2 for others.
_MODEL_MAP: dict[str, list[str]] = {
    "universal-3-pro": ["universal-3-pro", "universal-2"],
    "universal-3": ["universal-3-pro", "universal-2"],
    "universal-2": ["universal-2"],
    "nano": ["universal-2"],  # nano deprecated; use universal-2
}

_ASSEMBLYAI_BASE_PROMPT = (
    "Indian professional audio — Chartered Accountant, legal, finance context. "
    "Preserve exactly as spoken: GSTIN, GSTR-1, GSTR-3B, GSTR-9, GSTR-9C, "
    "ITR, TDS, TCS, PAN, Aadhaar, ITC, RCM, IGST, CGST, SGST, UTGST, GST, "
    "DRC-01, DRC-03, ASMT-10, SCN, adjudication, assessee, proviso, suo motu, "
    "ex parte, prima facie, ICAI, ROC, MCA, NCLT, NCLAT, ITAT, DIN, CIN, LLPIN, "
    "NBFC, NPA, IRAC, AIF, PMS, SEBI, RBI, FEMA, PMLA, UDYAM, MSME, "
    "lakh, crore, rupee, paise, 26AS, AIS, TIS, Form 3CD, Form 16, Form 26Q, "
    "Section 16(4), Section 9, Section 7, proviso, sub-section, clause, "
    "Nagpur, Maharashtra, Vidarbha, Hindi and Marathi code-switching expected."
)


def _build_assemblyai_prompt(hint_prompt: str, dictionary: list | None) -> str:
    parts = [_ASSEMBLYAI_BASE_PROMPT]
    if hint_prompt and hint_prompt.strip():
        parts.append(f"Additional context: {hint_prompt.strip()}")
    if dictionary:
        terms = ", ".join(d.get("word", "") for d in dictionary[:50] if d.get("word"))
        if terms:
            parts.append(f"Domain terms: {terms}")
    result = " ".join(parts)
    return result[:2000]  # AssemblyAI prompt hard limit


async def _run_transcription(
    client: httpx.AsyncClient,
    audio_path: str,
    model: str,
    language: str,
    headers: dict,
    dictionary: list | None,
    stt_hint_prompt: str,
) -> dict:
    """Core upload → submit → poll logic. Accepts an already-open httpx client."""

    # 1) Upload audio
    try:
        with open(audio_path, "rb") as f:
            audio_bytes = f.read()
        if not audio_bytes:
            return {
                "transcript": "", "segments": [], "speakers": [],
                "confidence": None, "error": "Upload failed: empty audio file",
            }
        resp = await client.post(
            f"{BASE}/upload",
            headers={**headers, "content-type": "application/octet-stream"},
            content=audio_bytes,
        )
        resp.raise_for_status()
        upload_url = resp.json().get("upload_url")
        if not upload_url:
            return {
                "transcript": "", "segments": [], "speakers": [],
                "confidence": None, "error": "Upload failed: no upload_url",
            }
    except httpx.HTTPStatusError as e:
        try:
            msg = e.response.json().get("error", str(e))
        except Exception:
            msg = str(e)
        logger.warning("AssemblyAI upload failed: %s", msg)
        return {
            "transcript": "", "segments": [], "speakers": [],
            "confidence": None, "error": f"AssemblyAI upload failed: {msg}",
        }
    except Exception as e:
        logger.warning("AssemblyAI upload failed: %s", e)
        return {
            "transcript": "", "segments": [], "speakers": [],
            "confidence": None, "error": f"AssemblyAI upload failed: {e}",
        }

    # 2) Submit transcription job
    speech_models = _MODEL_MAP.get(model, ["universal-2"])
    body: dict = {
        "audio_url": upload_url,
        "speech_models": speech_models,
        "punctuate": True,
        "format_text": True,
        "prompt": _build_assemblyai_prompt(stt_hint_prompt, dictionary or []),
    }
    if language and language not in ("auto", ""):
        lmap = {
            "en": "en", "en-in": "en", "en-us": "en", "en-gb": "en",
            "hi": "hi", "hi-in": "hi",
        }
        mapped = lmap.get(language.lower())
        if mapped:
            body["language_code"] = mapped
        else:
            body["language_detection"] = True
    else:
        body["language_detection"] = True

    try:
        resp = await client.post(
            f"{BASE}/transcript",
            headers={**headers, "content-type": "application/json"},
            json=body,
        )
        resp.raise_for_status()
        tid = resp.json().get("id")
        if not tid:
            return {
                "transcript": "", "segments": [], "speakers": [],
                "confidence": None, "error": "Submit failed: no transcript id",
            }
    except httpx.HTTPStatusError as e:
        try:
            msg = e.response.json().get("error", str(e))
        except Exception:
            msg = str(e)
        logger.warning("AssemblyAI submit failed: %s", msg)
        return {
            "transcript": "", "segments": [], "speakers": [],
            "confidence": None, "error": f"AssemblyAI submit failed: {msg}",
        }
    except Exception as e:
        logger.warning("AssemblyAI submit failed: %s", e)
        return {
            "transcript": "", "segments": [], "speakers": [],
            "confidence": None, "error": f"AssemblyAI submit failed: {e}",
        }

    # 3) Poll for completion
    poll_timeout = httpx.Timeout(10.0)
    consecutive_failures = 0

    async def _poll_once() -> dict | None:
        nonlocal consecutive_failures
        try:
            r = await client.get(
                f"{BASE}/transcript/{tid}", headers=headers, timeout=poll_timeout
            )
            r.raise_for_status()
            consecutive_failures = 0
            return r.json()
        except Exception as e:
            consecutive_failures += 1
            logger.warning("[AssemblyAI] Poll request failed (%d/3): %s", consecutive_failures, e)
            if consecutive_failures >= 3:
                raise RuntimeError(
                    f"AssemblyAI polling failed after 3 consecutive errors: {e}"
                ) from e
            return None

    def _handle_completed(data: dict) -> dict:
        # Parse utterances if present (e.g. when speaker_labels was requested externally)
        speakers = []
        for utt in (data.get("utterances") or []):
            speakers.append({
                "speaker": utt.get("speaker", "A"),
                "text": utt.get("text", ""),
                "start": (utt.get("start") or 0) / 1000.0,
                "end": (utt.get("end") or 0) / 1000.0,
            })
        out = {
            "transcript": data.get("text", "") or "",
            "segments": [],
            "speakers": speakers,
            "confidence": data.get("confidence"),
        }
        if data.get("speech_model_used"):
            out["speech_model_used"] = data["speech_model_used"]
        return out

    for attempt in range(MAX_POLLS):
        if attempt > 0:
            await asyncio.sleep(_POLL_SCHEDULE[min(attempt, len(_POLL_SCHEDULE) - 1)])
        data = await _poll_once()
        if data is None:
            continue
        status = data.get("status")
        if status == "error":
            error_msg = data.get("error", "Unknown AssemblyAI error")
            logger.error("AssemblyAI transcription error: %s", error_msg)
            raise ValueError(f"AssemblyAI error: {error_msg}")
        if status == "completed":
            return _handle_completed(data)
        if status not in ("queued", "processing"):
            logger.warning("Unexpected AssemblyAI status: %s", status)

    raise TimeoutError("AssemblyAI transcription timed out after max polls")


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
    """Transcribe audio via AssemblyAI.

    Pass ``client`` to reuse an existing httpx.AsyncClient (avoids per-request
    TLS handshake overhead). If omitted, a short-lived client is created.
    """
    api_key = (api_key or "").strip()
    if not api_key:
        return {
            "transcript": "", "segments": [], "speakers": [],
            "confidence": None, "error": "AssemblyAI API key is required.",
        }

    headers = {"Authorization": api_key}
    client_timeout = httpx.Timeout(max(timeout, 60), connect=15)

    if client is not None:
        return await _run_transcription(
            client, audio_path, model, language, headers, dictionary, stt_hint_prompt
        )
    else:
        async with httpx.AsyncClient(timeout=client_timeout) as _client:
            return await _run_transcription(
                _client, audio_path, model, language, headers, dictionary, stt_hint_prompt
            )
