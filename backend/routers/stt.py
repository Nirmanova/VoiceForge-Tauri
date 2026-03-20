import asyncio
import json as _json
import os
import sys
import shutil
import time
import uuid
import tempfile
from pathlib import Path
from fastapi import APIRouter, UploadFile, File, Form, Body, Request, HTTPException
from fastapi.responses import JSONResponse, StreamingResponse
from services.stt import sarvam, elevenlabs, openai_stt, gemini_stt, groq_stt, local_whisper, indic_whisper, assemblyai_stt, deepgram
from services.stt.hint_prompt_formatter import format_hint_prompt
from services.audio_processor import encode_audio_for_provider
from services.prism import build_prism_prompt
from services.prism_llm import call_prism_llm
from services.correction_service import load_corrections
from services.snippet_service import apply_snippets
from services.language_map import map_language
from services.stt_merge import STTResult, merge_transcripts, confidence_from_provider_result
from config import VOICEFORGE_MKDTEMP_PREFIX
import logging

logger = logging.getLogger(__name__)

router = APIRouter()


def _ms_since(start: float) -> float:
    """Milliseconds elapsed since `start` (from time.perf_counter())."""
    return round((time.perf_counter() - start) * 1000, 1)

# Max upload size: 50 MB
MAX_UPLOAD_BYTES = 50 * 1024 * 1024

# Per-provider timeouts (seconds). AssemblyAI uses polling so needs longer.
STT_PROVIDER_TIMEOUTS = {
    "assemblyai": 18.0,
    "elevenlabs": 15.0,
    "sarvam": 12.0,
    "groq": 12.0,
    "openai": 12.0,
    "gemini": 12.0,
    "local_whisper": 20.0,
    "indic_whisper": 20.0,
    "deepgram": 12.0,
}
DEFAULT_STT_TIMEOUT = 12.0

# Retry config for transient errors (503, 429, timeouts)
MAX_RETRIES = 1
RETRY_DELAY_SECONDS = 2.0
RETRYABLE_STATUS_CODES = {429, 502, 503, 504}


def _is_retryable_error(result: dict) -> bool:
    """Check if an STT result contains a retryable error (503, 429, timeout, etc.)."""
    err = result.get("error", "")
    if not err:
        return False
    err_lower = err.lower()
    if "timeout" in err_lower:
        return True
    for code in RETRYABLE_STATUS_CODES:
        if str(code) in err:
            return True
    if any(phrase in err_lower for phrase in ("service unavailable", "too many requests", "rate limit", "overloaded")):
        return True
    return False


def _effective_stt_timeout(provider: str, timeout: int) -> float:
    """Wait at least the provider floor (slow polling APIs) and at most the client-requested timeout."""
    floor = STT_PROVIDER_TIMEOUTS.get(provider.lower(), DEFAULT_STT_TIMEOUT)
    try:
        u = float(timeout)
    except (TypeError, ValueError):
        return floor
    if u <= 0:
        return floor
    return max(u, floor)


def _stt_coro_factory(
    provider_lower: str,
    provider_module,
    upload_path: str,
    model: str,
    language: str,
    api_key: str,
    dict_entries: list,
    timeout: int,
    mode: str,
    formatted_hint: str,
    http_client,
):
    """Return a zero-arg factory so each retry awaits a fresh coroutine."""

    def factory():
        if provider_lower == "sarvam":
            return provider_module.transcribe(
                upload_path,
                model,
                language,
                api_key,
                dict_entries,
                timeout,
                selected_mode=mode,
                stt_hint_prompt=formatted_hint,
            )
        if provider_lower in ("openai", "groq", "assemblyai"):
            return provider_module.transcribe(
                upload_path,
                model,
                language,
                api_key,
                dict_entries,
                timeout,
                stt_hint_prompt=formatted_hint,
                client=http_client,
            )
        return provider_module.transcribe(
            upload_path,
            model,
            language,
            api_key if provider_lower not in ("local_whisper", "indic_whisper") else (api_key or ""),
            dict_entries,
            timeout,
            stt_hint_prompt=formatted_hint,
        )

    return factory


async def _with_timeout(coro_factory, provider: str, timeout: float | None = None, *, is_factory: bool = False, max_retries: int | None = None) -> dict:
    """Wrap STT coroutine with timeout and retry logic.

    If is_factory=True, coro_factory is a callable that returns a new coroutine on each call
    (needed for retries — a consumed coroutine can't be awaited again).
    If is_factory=False (default, backward-compat), coro_factory is the coroutine itself
    and retries won't re-create it (retry will use the error from the first attempt).
    Pass max_retries=0 to disable retries (useful for dual/multi STT where the
    other provider acts as the fallback).
    """
    retries = max_retries if max_retries is not None else MAX_RETRIES
    if timeout is not None and timeout > 0:
        t = float(timeout)
    else:
        t = STT_PROVIDER_TIMEOUTS.get(provider.lower(), DEFAULT_STT_TIMEOUT)
    last_result = {"error": f"{provider} failed", "transcript": ""}

    for attempt in range(1 + retries):
        try:
            coro = coro_factory() if is_factory else coro_factory
            result = await asyncio.wait_for(coro, timeout=t)

            # If the provider returned an error dict, check if retryable
            if result.get("error") and _is_retryable_error(result) and attempt < retries:
                logger.warning(
                    "STT provider %s returned retryable error (attempt %d/%d): %s",
                    provider, attempt + 1, 1 + retries, result["error"],
                )
                last_result = result
                await asyncio.sleep(RETRY_DELAY_SECONDS)
                if not is_factory:
                    return result  # can't retry a consumed coroutine
                continue

            return result

        except asyncio.TimeoutError:
            logger.warning(
                "STT provider %s timed out after %.1fs (attempt %d/%d)",
                provider, t, attempt + 1, 1 + retries,
            )
            last_result = {"error": f"{provider} timeout", "transcript": ""}
            if attempt < retries and is_factory:
                await asyncio.sleep(RETRY_DELAY_SECONDS)
                continue
            return last_result

        except Exception as e:
            logger.error(
                "STT provider %s failed (attempt %d/%d): %s",
                provider, attempt + 1, 1 + retries, e,
            )
            last_result = {"error": str(e), "transcript": ""}
            if attempt < retries and is_factory:
                await asyncio.sleep(RETRY_DELAY_SECONDS)
                continue
            return last_result

    return last_result


def _cleanup_paths(paths: list[str]):
    for path in paths:
        try:
            if path and os.path.exists(path):
                os.remove(path)
                parent = os.path.dirname(path)
                if parent and os.path.isdir(parent):
                    try:
                        os.rmdir(parent)
                    except OSError:
                        pass
        except OSError:
            pass


@router.post("/transcribe")
async def transcribe(
    request: Request,
    audio: UploadFile = File(...),
    provider: str = Form("openai"),
    model: str = Form("whisper-1"),
    language: str = Form("en"),
    api_key: str = Form(""),
    dictionary: str = Form("[]"),
    timeout: int = Form(60),
    stt_hint_prompt: str = Form(""),
    user_system_prompt: str = Form(""),
    domain: str = Form("general"),
    screen_context: str = Form("{}"),
    post_processing: str = Form("true"),
    llm_provider: str = Form("groq"),
    llm_model: str = Form(""),
    llm_api_key: str = Form(""),
    mode: str = Form("auto"),
):
    t0 = time.perf_counter()
    provider_lower = (provider or "").strip().lower()
    logger.info(f"[VoiceForge STT] transcribe received: provider={provider_lower}, model={model}, language={language}")

    temp_dir = tempfile.mkdtemp(prefix=VOICEFORGE_MKDTEMP_PREFIX)
    ext = os.path.splitext(audio.filename or "audio.webm")[1] or ".webm"
    safe_filename = f"{uuid.uuid4().hex}{ext}"
    audio_path = os.path.join(temp_dir, safe_filename)

    content = await audio.read()
    if len(content) > MAX_UPLOAD_BYTES:
        return JSONResponse(status_code=413, content={"error": f"File too large ({len(content)} bytes). Max is {MAX_UPLOAD_BYTES // (1024*1024)} MB.", "transcript": ""})
    with open(audio_path, "wb") as f:
        f.write(content)
    t_upload = time.perf_counter()

    paths_to_clean: list[str] = [audio_path]

    try:
        dict_entries = _json.loads(dictionary) if dictionary else []
    except _json.JSONDecodeError:
        dict_entries = []

    formatted_hint = format_hint_prompt(stt_hint_prompt, provider_lower)

    upload_path = encode_audio_for_provider(audio_path, provider_lower)
    t_encode = time.perf_counter()

    try:
        providers_map = {
            "sarvam": sarvam,
            "elevenlabs": elevenlabs,
            "openai": openai_stt,
            "gemini": gemini_stt,
            "groq": groq_stt,
            "local_whisper": local_whisper,
            "indic_whisper": indic_whisper,
            "assemblyai": assemblyai_stt,
            "deepgram": deepgram,
        }

        provider_module = providers_map.get(provider_lower)
        if not provider_module:
            return JSONResponse(
                status_code=400,
                content={"error": f"Unknown provider: {provider_lower}", "transcript": ""}
            )

        logger.info(f"[VoiceForge STT] calling {provider_lower}.transcribe with model={model}, language={language}")
        http_client = getattr(request.app.state, "http_client", None)
        stt_factory = _stt_coro_factory(
            provider_lower,
            provider_module,
            upload_path,
            model,
            language,
            api_key,
            dict_entries,
            timeout,
            mode,
            formatted_hint,
            http_client,
        )
        eff_timeout = _effective_stt_timeout(provider_lower, timeout)
        result = await _with_timeout(
            stt_factory, provider_lower, timeout=eff_timeout, is_factory=True
        )
        t_stt = time.perf_counter()

        if result.get("error"):
            return JSONResponse(
                status_code=502,
                content={"error": result["error"], "transcript": result.get("transcript", "")}
            )

        raw_transcript = result.get("transcript", "")

        # ── PRISM pipeline ───────────────────────────────────────────────────
        do_post_process = post_processing.strip().lower() in ("true", "1", "yes")

        if not do_post_process or mode == "raw":
            timing = {"upload_ms": round((t_upload - t0) * 1000, 1), "encode_ms": round((t_encode - t_upload) * 1000, 1), "stt_ms": round((t_stt - t_encode) * 1000, 1), "total_ms": _ms_since(t0)}
            logger.info("[STT timing] /transcribe (raw) %s", timing)
            return JSONResponse({"transcript": raw_transcript, "raw": True, "timing": timing})

        if not llm_api_key:
            logger.warning("[PRISM] Skipped in /transcribe: no LLM API key configured (provider=%s)", llm_provider)
            return JSONResponse({
                "transcript": raw_transcript,
                "raw": True,
                "warning": "No LLM API key configured. Returning raw transcript.",
            })

        try:
            ctx = _json.loads(screen_context) if screen_context else {}
        except Exception:
            ctx = {}

        corrections = load_corrections()
        system_p, user_msg = build_prism_prompt(
            user_system_prompt=user_system_prompt,
            domain=domain,
            mode=mode,
            screen_context=ctx,
            transcript_a=raw_transcript,
            transcript_b=None,
            transcript_c=None,
            learned_corrections=corrections,
            provider_a=provider_lower,
            provider_b=None,
            provider_c=None,
            confidence_a=result.get("confidence"),
            confidence_b=None,
            confidence_c=None,
            language=language,
        )

        try:
            prism_result = await call_prism_llm(
                provider=llm_provider,
                api_key=llm_api_key,
                system_prompt=system_p,
                user_message=user_msg,
                model=llm_model or None,
            )
        except Exception as exc:
            logger.error("[PRISM] LLM call failed in /transcribe: %s", exc)
            prism_result = ""

        t_prism = time.perf_counter()

        timing = {
            "upload_ms": round((t_upload - t0) * 1000, 1),
            "encode_ms": round((t_encode - t_upload) * 1000, 1),
            "stt_ms": round((t_stt - t_encode) * 1000, 1),
            "prism_ms": round((t_prism - t_stt) * 1000, 1),
            "total_ms": _ms_since(t0),
        }
        logger.info("[STT timing] /transcribe %s", timing)

        if not prism_result:
            logger.error("[PRISM] Empty result in /transcribe — returning raw transcript (provider=%s, model=%s)", llm_provider, llm_model)
            return JSONResponse({
                "transcript": raw_transcript,
                "raw": True,
                "warning": "PRISM LLM call failed. Returning raw transcript.",
                "timing": timing,
            })

        final_text = apply_snippets(prism_result)
        return JSONResponse({"transcript": final_text, "raw": False, "timing": timing})
    except Exception as e:
        return JSONResponse(
            status_code=502,
            content={"error": str(e), "transcript": ""}
        )
    finally:
        _cleanup_paths(paths_to_clean)


@router.post("/transcribe-stream")
async def transcribe_stream(
    request: Request,
    audio: UploadFile = File(...),
    provider: str = Form("openai"),
    model: str = Form("whisper-1"),
    language: str = Form("en"),
    api_key: str = Form(""),
    dictionary: str = Form("[]"),
    timeout: int = Form(60),
    stt_hint_prompt: str = Form(""),
    user_system_prompt: str = Form(""),
    domain: str = Form("general"),
    screen_context: str = Form("{}"),
    post_processing: str = Form("true"),
    llm_provider: str = Form("groq"),
    llm_model: str = Form(""),
    llm_api_key: str = Form(""),
    mode: str = Form("auto"),
):
    """
    Two-stage streaming transcription endpoint.
    Emits NDJSON events so the frontend can show raw text immediately:
      {"stage": "transcribed", "raw": "...", "confidence": ..., "speakers": [...]}
      {"stage": "complete", "transcript": "...", "raw": true|false}
    This lets the UI display the raw transcript within 0.5-2s while PRISM
    polishes it in the background — then updates the display silently.
    """
    provider_lower = (provider or "").strip().lower()

    # Read the UploadFile BEFORE entering the generator — FastAPI may close
    # the underlying SpooledTemporaryFile before a lazily-evaluated generator
    # starts, causing "I/O operation on closed file".
    audio_content = await audio.read()
    audio_ext = os.path.splitext(audio.filename or "audio.webm")[1] or ".webm"

    async def event_generator():
        t0 = time.perf_counter()
        temp_dir = tempfile.mkdtemp(prefix=VOICEFORGE_MKDTEMP_PREFIX)
        safe_filename = f"{uuid.uuid4().hex}{audio_ext}"
        audio_path = os.path.join(temp_dir, safe_filename)
        paths_to_clean: list[str] = [audio_path]

        try:
            if len(audio_content) > MAX_UPLOAD_BYTES:
                yield _json.dumps({"stage": "error", "error": f"File too large. Max is {MAX_UPLOAD_BYTES // (1024*1024)} MB."}) + "\n"
                return
            with open(audio_path, "wb") as f:
                f.write(audio_content)
            t_upload = time.perf_counter()

            try:
                dict_entries = _json.loads(dictionary) if dictionary else []
            except _json.JSONDecodeError:
                dict_entries = []

            formatted_hint = format_hint_prompt(stt_hint_prompt, provider_lower)

            upload_path = encode_audio_for_provider(audio_path, provider_lower)

            providers_map = {
                "sarvam": sarvam,
                "elevenlabs": elevenlabs,
                "openai": openai_stt,
                "gemini": gemini_stt,
                "groq": groq_stt,
                "local_whisper": local_whisper,
                "indic_whisper": indic_whisper,
                "assemblyai": assemblyai_stt,
                "deepgram": deepgram,
            }

            provider_module = providers_map.get(provider_lower)
            if not provider_module:
                yield _json.dumps({"stage": "error", "error": f"Unknown provider: {provider_lower}"}) + "\n"
                return

            http_client = getattr(request.app.state, "http_client", None)
            stt_factory = _stt_coro_factory(
                provider_lower,
                provider_module,
                upload_path,
                model,
                language,
                api_key,
                dict_entries,
                timeout,
                mode,
                formatted_hint,
                http_client,
            )
            eff_timeout = _effective_stt_timeout(provider_lower, timeout)

            # ── Stage 1: STT ────────────────────────────────────────────────
            result = await _with_timeout(
                stt_factory, provider_lower, timeout=eff_timeout, is_factory=True
            )
            t_stt = time.perf_counter()

            if result.get("error"):
                yield _json.dumps({"stage": "error", "error": result["error"]}) + "\n"
                return

            raw_transcript = result.get("transcript", "")

            # Emit raw immediately — frontend shows this within 0.5-2s
            yield _json.dumps({
                "stage": "transcribed",
                "raw": raw_transcript,
                "confidence": result.get("confidence"),
                "speakers": result.get("speakers", []),
                "speech_model_used": result.get("speech_model_used"),
                "stt_ms": round((t_stt - t_upload) * 1000, 1),
            }) + "\n"

            # ── Stage 2: PRISM ───────────────────────────────────────────────
            do_post_process = post_processing.strip().lower() in ("true", "1", "yes")

            if not do_post_process or mode == "raw":
                timing = {"upload_ms": round((t_upload - t0) * 1000, 1), "stt_ms": round((t_stt - t_upload) * 1000, 1), "total_ms": _ms_since(t0)}
                logger.info("[STT timing] /transcribe-stream (raw) %s", timing)
                yield _json.dumps({"stage": "complete", "transcript": raw_transcript, "raw": True, "timing": timing}) + "\n"
                return
            if not llm_api_key:
                timing = {"upload_ms": round((t_upload - t0) * 1000, 1), "stt_ms": round((t_stt - t_upload) * 1000, 1), "total_ms": _ms_since(t0)}
                logger.warning("[PRISM] Skipped in /transcribe-stream: no LLM API key (provider=%s)", llm_provider)
                yield _json.dumps({"stage": "complete", "transcript": raw_transcript, "raw": True, "timing": timing}) + "\n"
                return

            try:
                ctx = _json.loads(screen_context) if screen_context else {}
            except Exception:
                ctx = {}

            corrections = load_corrections()
            system_p, user_msg = build_prism_prompt(
                user_system_prompt=user_system_prompt,
                domain=domain,
                mode=mode,
                screen_context=ctx,
                transcript_a=raw_transcript,
                transcript_b=None,
                transcript_c=None,
                learned_corrections=corrections,
                provider_a=provider_lower,
                provider_b=None,
                provider_c=None,
                confidence_a=result.get("confidence"),
                confidence_b=None,
                confidence_c=None,
                language=language,
            )

            try:
                prism_result = await call_prism_llm(
                    provider=llm_provider,
                    api_key=llm_api_key,
                    system_prompt=system_p,
                    user_message=user_msg,
                    model=llm_model or None,
                )
            except Exception as exc:
                logger.error("[PRISM] LLM call failed in /transcribe-stream: %s", exc)
                prism_result = ""

            t_prism = time.perf_counter()
            final_text = apply_snippets(prism_result) if prism_result else raw_transcript
            timing = {
                "upload_ms": round((t_upload - t0) * 1000, 1),
                "stt_ms": round((t_stt - t_upload) * 1000, 1),
                "prism_ms": round((t_prism - t_stt) * 1000, 1),
                "total_ms": _ms_since(t0),
            }
            logger.info("[STT timing] /transcribe-stream %s", timing)
            yield _json.dumps({
                "stage": "complete",
                "transcript": final_text,
                "raw": not bool(prism_result),
                "timing": timing,
            }) + "\n"

        except Exception as e:
            logger.error("[transcribe-stream] Unhandled error: %s", e)
            yield _json.dumps({"stage": "error", "error": str(e)}) + "\n"
        finally:
            _cleanup_paths(paths_to_clean)

    return StreamingResponse(event_generator(), media_type="application/x-ndjson")


@router.post("/transcribe-dual")
async def transcribe_dual(
    request: Request,
    audio: UploadFile = File(...),
    primary_provider: str = Form("openai"),
    primary_model: str = Form("whisper-1"),
    primary_language: str = Form("en"),
    primary_api_key: str = Form(""),
    secondary_provider: str = Form("sarvam"),
    secondary_model: str = Form("saaras:v3"),
    secondary_language: str = Form(""),
    secondary_api_key: str = Form(""),
    dictionary: str = Form("[]"),
    timeout: int = Form(60),
    stt_hint_prompt: str = Form(""),
    user_system_prompt: str = Form(""),
    domain: str = Form("general"),
    screen_context: str = Form("{}"),
    post_processing: str = Form("true"),
    llm_provider: str = Form("groq"),
    llm_model: str = Form(""),
    llm_api_key: str = Form(""),
    mode: str = Form("auto"),
):
    t0 = time.perf_counter()
    temp_dir = tempfile.mkdtemp(prefix=VOICEFORGE_MKDTEMP_PREFIX)
    ext = os.path.splitext(audio.filename or "audio.webm")[1] or ".webm"
    safe_filename = f"{uuid.uuid4().hex}{ext}"
    audio_path = os.path.join(temp_dir, safe_filename)

    content = await audio.read()
    if len(content) > MAX_UPLOAD_BYTES:
        return JSONResponse(status_code=413, content={"error": f"File too large ({len(content)} bytes). Max is {MAX_UPLOAD_BYTES // (1024*1024)} MB.", "transcript": ""})
    with open(audio_path, "wb") as f:
        f.write(content)
    t_upload = time.perf_counter()

    logger.info("[STT] Dual received audio: %s bytes", len(content))

    paths_to_clean: list[str] = [audio_path]

    ogg_files_to_cleanup: list[str] = []
    try:
        try:
            dict_entries = _json.loads(dictionary) if dictionary else []
        except _json.JSONDecodeError:
            dict_entries = []

        if not secondary_language:
            secondary_language = map_language(primary_provider, primary_language, secondary_provider)

        upload_paths: dict[str, str] = {}
        primary_lower = (primary_provider or "").strip().lower()
        secondary_lower = (secondary_provider or "").strip().lower()

        for pid in set([primary_lower, secondary_lower]):
            encoded = encode_audio_for_provider(audio_path, pid)
            upload_paths[pid] = encoded
            if encoded != audio_path:
                ogg_files_to_cleanup.append(encoded)

        providers_map = {
            "sarvam": sarvam,
            "elevenlabs": elevenlabs,
            "openai": openai_stt,
            "gemini": gemini_stt,
            "groq": groq_stt,
            "assemblyai": assemblyai_stt,
            "deepgram": deepgram,
            "local_whisper": local_whisper,
            "indic_whisper": indic_whisper,
        }

        http_client = getattr(request.app.state, "http_client", None)

        async def run_stt(provider_id, model, language, api_key):
            pid_lower = (provider_id or "").strip().lower()
            try:
                provider_module = providers_map.get(pid_lower)
                if not provider_module:
                    return {"error": f"Unknown provider: {pid_lower}", "transcript": ""}
                path = upload_paths.get(pid_lower, audio_path)
                logger.info("[STT] Calling %s with path=%s size=%s bytes", pid_lower, path, os.path.getsize(path) if path and os.path.exists(path) else "N/A")
                hint = format_hint_prompt(stt_hint_prompt, pid_lower)
                if pid_lower == "sarvam":
                    result = await provider_module.transcribe(
                        path, model, language, api_key,
                        dict_entries, timeout, selected_mode=mode,
                        stt_hint_prompt=hint,
                    )
                elif pid_lower in ("openai", "groq", "assemblyai"):
                    result = await provider_module.transcribe(
                        path, model, language, api_key, dict_entries, timeout,
                        stt_hint_prompt=hint, client=http_client,
                    )
                else:
                    result = await provider_module.transcribe(
                        path, model, language, api_key, dict_entries, timeout,
                        stt_hint_prompt=hint,
                    )
                return result
            except Exception as e:
                logger.exception("[STT] %s failed: %s", pid_lower, e)
                return {"error": str(e), "transcript": ""}

        # max_retries=0 for dual STT — if one provider fails, the other is
        # the fallback.  Retrying a failing provider just wastes 14-26 seconds.
        primary_result, secondary_result = await asyncio.gather(
            _with_timeout(
                lambda: run_stt(primary_provider, primary_model, primary_language, primary_api_key),
                primary_provider,
                timeout=_effective_stt_timeout(primary_lower, timeout),
                is_factory=True,
                max_retries=0,
            ),
            _with_timeout(
                lambda: run_stt(secondary_provider, secondary_model, secondary_language, secondary_api_key),
                secondary_provider,
                timeout=_effective_stt_timeout(secondary_lower, timeout),
                is_factory=True,
                max_retries=0,
            ),
            return_exceptions=True,
        )
        t_stt = time.perf_counter()

        if isinstance(primary_result, Exception):
            logger.warning("Primary STT exception: %s", primary_result)
            primary_result = {"error": str(primary_result), "transcript": ""}
        if isinstance(secondary_result, Exception):
            logger.warning("Secondary STT exception: %s", secondary_result)
            secondary_result = {"error": str(secondary_result), "transcript": ""}

        primary_transcript = primary_result.get("transcript", "")
        secondary_transcript = secondary_result.get("transcript", "")

        if not primary_transcript.strip() and not secondary_transcript.strip():
            p_err = primary_result.get("error", "unknown")
            s_err = secondary_result.get("error", "unknown")
            logger.warning(
                "[STT] Both providers returned empty transcript. primary_err=%s secondary_err=%s",
                p_err, s_err,
            )
            raise HTTPException(
                status_code=503,
                detail=f"Both STT providers failed — {primary_lower}: {p_err}, {secondary_lower}: {s_err}. Retries exhausted.",
            )

        raw_transcript_a = primary_transcript
        raw_transcript_b = secondary_transcript
        raw_transcript = primary_transcript or secondary_transcript

        do_post_process = post_processing.strip().lower() in ("true", "1", "yes")

        if not do_post_process or mode == "raw":
            return {
                "primary_transcript": primary_transcript,
                "secondary_transcript": secondary_transcript,
                "primary_provider": primary_provider,
                "secondary_provider": secondary_provider,
                "primary_error": primary_result.get("error"),
                "secondary_error": secondary_result.get("error"),
                "merged_transcript": raw_transcript,
                "raw": True,
            }

        if not llm_api_key:
            return {
                "primary_transcript": primary_transcript,
                "secondary_transcript": secondary_transcript,
                "primary_provider": primary_provider,
                "secondary_provider": secondary_provider,
                "primary_error": primary_result.get("error"),
                "secondary_error": secondary_result.get("error"),
                "merged_transcript": raw_transcript,
                "raw": True,
                "warning": "No LLM API key configured. Returning raw transcript.",
            }

        # ── Fast-path merge: skip PRISM LLM when providers agree ─────────
        stt_results = []
        if primary_transcript.strip():
            stt_results.append(STTResult(
                transcript=primary_transcript,
                confidence=confidence_from_provider_result(primary_lower, primary_result),
                provider=primary_lower,
            ))
        if secondary_transcript.strip():
            stt_results.append(STTResult(
                transcript=secondary_transcript,
                confidence=confidence_from_provider_result(secondary_lower, secondary_result),
                provider=secondary_lower,
            ))

        if len(stt_results) >= 2:
            merge_result = merge_transcripts(stt_results)
            if merge_result.path == "fast_path" and merge_result.transcript.strip():
                logger.info("[STT Dual] Fast-path merge succeeded (%s), skipping PRISM LLM", merge_result.sources_used)
                fast_text = apply_snippets(merge_result.transcript)
                timing = {"upload_ms": round((t_upload - t0) * 1000, 1), "stt_ms": round((t_stt - t_upload) * 1000, 1), "merge_ms": round((time.perf_counter() - t_stt) * 1000, 1), "total_ms": _ms_since(t0)}
                logger.info("[STT timing] /transcribe-dual (fast_path) %s", timing)
                return {
                    "primary_transcript": primary_transcript,
                    "secondary_transcript": secondary_transcript,
                    "primary_provider": primary_provider,
                    "secondary_provider": secondary_provider,
                    "primary_error": primary_result.get("error"),
                    "secondary_error": secondary_result.get("error"),
                    "primary_speech_model_used": primary_result.get("speech_model_used"),
                    "secondary_speech_model_used": secondary_result.get("speech_model_used"),
                    "speakers": primary_result.get("speakers", []) or secondary_result.get("speakers", []),
                    "merged_transcript": fast_text,
                    "merge_path": "fast_path",
                    "merge_confidence": merge_result.confidence,
                    "sources_used": merge_result.sources_used,
                    "raw": False,
                    "timing": timing,
                }
            # Fall through to PRISM LLM if fast-path returned "llm_merge"

        try:
            ctx = _json.loads(screen_context) if screen_context else {}
        except Exception:
            ctx = {}

        corrections = load_corrections()
        system_p, user_msg = build_prism_prompt(
            user_system_prompt=user_system_prompt,
            domain=domain,
            mode=mode,
            screen_context=ctx,
            transcript_a=raw_transcript_a,
            transcript_b=raw_transcript_b,
            transcript_c=None,
            learned_corrections=corrections,
            provider_a=primary_lower,
            provider_b=secondary_lower,
            provider_c=None,
            confidence_a=primary_result.get("confidence"),
            confidence_b=secondary_result.get("confidence"),
            confidence_c=None,
            language=primary_language,
        )

        try:
            prism_result = await call_prism_llm(
                provider=llm_provider,
                api_key=llm_api_key,
                system_prompt=system_p,
                user_message=user_msg,
                model=llm_model or None,
            )
        except Exception as exc:
            logger.error("[PRISM] LLM call failed in /transcribe-dual: %s", exc)
            prism_result = ""

        if not prism_result:
            return {
                "primary_transcript": primary_transcript,
                "secondary_transcript": secondary_transcript,
                "primary_provider": primary_provider,
                "secondary_provider": secondary_provider,
                "primary_error": primary_result.get("error"),
                "secondary_error": secondary_result.get("error"),
                "merged_transcript": raw_transcript,
                "raw": True,
                "warning": "PRISM LLM call failed. Returning raw transcript.",
            }

        t_prism = time.perf_counter()
        final_text = apply_snippets(prism_result)
        timing = {
            "upload_ms": round((t_upload - t0) * 1000, 1),
            "stt_ms": round((t_stt - t_upload) * 1000, 1),
            "prism_ms": round((t_prism - t_stt) * 1000, 1),
            "total_ms": _ms_since(t0),
        }
        logger.info("[STT timing] /transcribe-dual (prism) %s", timing)
        return {
            "primary_transcript": primary_transcript,
            "secondary_transcript": secondary_transcript,
            "primary_provider": primary_provider,
            "secondary_provider": secondary_provider,
            "primary_error": primary_result.get("error"),
            "secondary_error": secondary_result.get("error"),
            "primary_speech_model_used": primary_result.get("speech_model_used"),
            "secondary_speech_model_used": secondary_result.get("speech_model_used"),
            "speakers": primary_result.get("speakers", []) or secondary_result.get("speakers", []),
            "merged_transcript": final_text,
            "merge_path": "prism",
            "raw": False,
            "timing": timing,
        }
    finally:
        for ogg_file in ogg_files_to_cleanup:
            if ogg_file and os.path.exists(ogg_file):
                try:
                    os.unlink(ogg_file)
                except Exception:
                    pass
        _cleanup_paths(paths_to_clean)


@router.post("/transcribe-dual-stream")
async def transcribe_dual_stream(
    request: Request,
    audio: UploadFile = File(...),
    primary_provider: str = Form("openai"),
    primary_model: str = Form("whisper-1"),
    primary_language: str = Form("en"),
    primary_api_key: str = Form(""),
    secondary_provider: str = Form("sarvam"),
    secondary_model: str = Form("saaras:v3"),
    secondary_language: str = Form(""),
    secondary_api_key: str = Form(""),
    dictionary: str = Form("[]"),
    timeout: int = Form(60),
    stt_hint_prompt: str = Form(""),
    user_system_prompt: str = Form(""),
    domain: str = Form("general"),
    screen_context: str = Form("{}"),
    post_processing: str = Form("true"),
    llm_provider: str = Form("groq"),
    llm_model: str = Form(""),
    llm_api_key: str = Form(""),
    mode: str = Form("auto"),
):
    """
    Streaming dual STT — NDJSON events for progressive UI updates.
    Events:
      {"stage":"first_done","provider":"...","raw":"..."}  — first provider done, show as draft
      {"stage":"transcribed","primary":"...","secondary":"...","primary_provider":"...","secondary_provider":"..."}
      {"stage":"complete","transcript":"...","merge_path":"fast_path"|"prism","raw":bool}
      {"stage":"error","error":"..."}
    """
    audio_content = await audio.read()
    audio_ext = os.path.splitext(audio.filename or "audio.webm")[1] or ".webm"

    async def event_generator():
        t0 = time.perf_counter()
        temp_dir = tempfile.mkdtemp(prefix=VOICEFORGE_MKDTEMP_PREFIX)
        safe_filename = f"{uuid.uuid4().hex}{audio_ext}"
        audio_path = os.path.join(temp_dir, safe_filename)
        paths_to_clean: list[str] = [audio_path]
        ogg_files_to_cleanup: list[str] = []

        try:
            if len(audio_content) > MAX_UPLOAD_BYTES:
                yield _json.dumps({"stage": "error", "error": f"File too large. Max is {MAX_UPLOAD_BYTES // (1024*1024)} MB."}) + "\n"
                return
            with open(audio_path, "wb") as f:
                f.write(audio_content)
            t_upload = time.perf_counter()

            try:
                dict_entries = _json.loads(dictionary) if dictionary else []
            except _json.JSONDecodeError:
                dict_entries = []

            sec_lang = secondary_language
            if not sec_lang:
                sec_lang = map_language(primary_provider, primary_language, secondary_provider)

            upload_paths: dict[str, str] = {}
            primary_lower = (primary_provider or "").strip().lower()
            secondary_lower = (secondary_provider or "").strip().lower()

            for pid in set([primary_lower, secondary_lower]):
                encoded = encode_audio_for_provider(audio_path, pid)
                upload_paths[pid] = encoded
                if encoded != audio_path:
                    ogg_files_to_cleanup.append(encoded)

            providers_map = {
                "sarvam": sarvam, "elevenlabs": elevenlabs, "openai": openai_stt,
                "gemini": gemini_stt, "groq": groq_stt, "assemblyai": assemblyai_stt,
                "deepgram": deepgram, "local_whisper": local_whisper, "indic_whisper": indic_whisper,
            }

            http_client = getattr(request.app.state, "http_client", None)

            async def run_stt(provider_id, model_name, language, api_key):
                pid_lower = (provider_id or "").strip().lower()
                try:
                    provider_module = providers_map.get(pid_lower)
                    if not provider_module:
                        return {"error": f"Unknown provider: {pid_lower}", "transcript": ""}
                    path = upload_paths.get(pid_lower, audio_path)
                    hint = format_hint_prompt(stt_hint_prompt, pid_lower)
                    if pid_lower == "sarvam":
                        result = await provider_module.transcribe(
                            path, model_name, language, api_key,
                            dict_entries, timeout, selected_mode=mode,
                            stt_hint_prompt=hint,
                        )
                    elif pid_lower in ("openai", "groq", "assemblyai"):
                        result = await provider_module.transcribe(
                            path, model_name, language, api_key, dict_entries, timeout,
                            stt_hint_prompt=hint, client=http_client,
                        )
                    else:
                        result = await provider_module.transcribe(
                            path, model_name, language, api_key, dict_entries, timeout,
                            stt_hint_prompt=hint,
                        )
                    return result
                except Exception as e:
                    return {"error": str(e), "transcript": ""}

            # Run both STT providers and emit the first one as a draft
            primary_task = asyncio.create_task(
                _with_timeout(
                    lambda: run_stt(primary_provider, primary_model, primary_language, primary_api_key),
                    primary_provider,
                    timeout=_effective_stt_timeout(primary_lower, timeout),
                    is_factory=True, max_retries=0,
                )
            )
            secondary_task = asyncio.create_task(
                _with_timeout(
                    lambda: run_stt(secondary_provider, secondary_model, sec_lang, secondary_api_key),
                    secondary_provider,
                    timeout=_effective_stt_timeout(secondary_lower, timeout),
                    is_factory=True, max_retries=0,
                )
            )

            # Emit the first result as a draft
            done, pending = await asyncio.wait(
                [primary_task, secondary_task],
                return_when=asyncio.FIRST_COMPLETED,
            )
            first_done = done.pop()
            first_result = first_done.result() if not first_done.exception() else {"error": str(first_done.exception()), "transcript": ""}
            first_provider = primary_lower if first_done is primary_task else secondary_lower
            first_transcript = first_result.get("transcript", "")

            if first_transcript.strip():
                yield _json.dumps({
                    "stage": "first_done",
                    "provider": first_provider,
                    "raw": first_transcript,
                    "confidence": first_result.get("confidence"),
                    "speakers": first_result.get("speakers", []),
                }) + "\n"

            # Wait for the second provider
            if pending:
                second_done_set = await asyncio.wait(pending)
                second_done = second_done_set[0].pop()
                second_result = second_done.result() if not second_done.exception() else {"error": str(second_done.exception()), "transcript": ""}
            else:
                second_result = {"error": "No second task", "transcript": ""}

            # Assign results to primary/secondary
            if first_done is primary_task:
                primary_result = first_result
                secondary_result = second_result
            else:
                primary_result = second_result
                secondary_result = first_result

            t_stt = time.perf_counter()

            if isinstance(primary_result, Exception):
                primary_result = {"error": str(primary_result), "transcript": ""}
            if isinstance(secondary_result, Exception):
                secondary_result = {"error": str(secondary_result), "transcript": ""}

            primary_transcript = primary_result.get("transcript", "")
            secondary_transcript = secondary_result.get("transcript", "")

            if not primary_transcript.strip() and not secondary_transcript.strip():
                p_err = primary_result.get("error", "unknown")
                s_err = secondary_result.get("error", "unknown")
                yield _json.dumps({"stage": "error", "error": f"Both STT providers failed — {primary_lower}: {p_err}, {secondary_lower}: {s_err}"}) + "\n"
                return

            raw_transcript = primary_transcript or secondary_transcript

            # Emit both transcripts
            yield _json.dumps({
                "stage": "transcribed",
                "primary": primary_transcript,
                "secondary": secondary_transcript,
                "primary_provider": primary_lower,
                "secondary_provider": secondary_lower,
                "primary_error": primary_result.get("error"),
                "secondary_error": secondary_result.get("error"),
            }) + "\n"

            do_post_process = post_processing.strip().lower() in ("true", "1", "yes")

            if not do_post_process or mode == "raw" or not llm_api_key:
                timing = {"upload_ms": round((t_upload - t0) * 1000, 1), "stt_ms": round((t_stt - t_upload) * 1000, 1), "total_ms": _ms_since(t0)}
                logger.info("[STT timing] /transcribe-dual-stream (raw) %s", timing)
                yield _json.dumps({"stage": "complete", "transcript": raw_transcript, "raw": True, "timing": timing}) + "\n"
                return

            # ── Fast-path merge ──────────────────────────────────────────
            stt_results = []
            if primary_transcript.strip():
                stt_results.append(STTResult(
                    transcript=primary_transcript,
                    confidence=confidence_from_provider_result(primary_lower, primary_result),
                    provider=primary_lower,
                ))
            if secondary_transcript.strip():
                stt_results.append(STTResult(
                    transcript=secondary_transcript,
                    confidence=confidence_from_provider_result(secondary_lower, secondary_result),
                    provider=secondary_lower,
                ))

            if len(stt_results) >= 2:
                merge_result = merge_transcripts(stt_results)
                if merge_result.path == "fast_path" and merge_result.transcript.strip():
                    logger.info("[STT Dual Stream] Fast-path merge succeeded, skipping PRISM")
                    fast_text = apply_snippets(merge_result.transcript)
                    timing = {"upload_ms": round((t_upload - t0) * 1000, 1), "stt_ms": round((t_stt - t_upload) * 1000, 1), "merge_ms": round((time.perf_counter() - t_stt) * 1000, 1), "total_ms": _ms_since(t0)}
                    logger.info("[STT timing] /transcribe-dual-stream (fast_path) %s", timing)
                    yield _json.dumps({
                        "stage": "complete",
                        "transcript": fast_text,
                        "merge_path": "fast_path",
                        "merge_confidence": merge_result.confidence,
                        "raw": False,
                        "timing": timing,
                    }) + "\n"
                    return

            # ── PRISM LLM merge ──────────────────────────────────────────
            try:
                ctx = _json.loads(screen_context) if screen_context else {}
            except Exception:
                ctx = {}

            corrections = load_corrections()
            system_p, user_msg = build_prism_prompt(
                user_system_prompt=user_system_prompt,
                domain=domain,
                mode=mode,
                screen_context=ctx,
                transcript_a=primary_transcript,
                transcript_b=secondary_transcript,
                transcript_c=None,
                learned_corrections=corrections,
                provider_a=primary_lower,
                provider_b=secondary_lower,
                provider_c=None,
                confidence_a=primary_result.get("confidence"),
                confidence_b=secondary_result.get("confidence"),
                confidence_c=None,
                language=primary_language,
            )

            try:
                prism_result = await call_prism_llm(
                    provider=llm_provider,
                    api_key=llm_api_key,
                    system_prompt=system_p,
                    user_message=user_msg,
                    model=llm_model or None,
                )
            except Exception as exc:
                logger.error("[PRISM] LLM call failed in /transcribe-dual-stream: %s", exc)
                prism_result = ""

            t_prism = time.perf_counter()
            final_text = apply_snippets(prism_result) if prism_result else raw_transcript
            timing = {
                "upload_ms": round((t_upload - t0) * 1000, 1),
                "stt_ms": round((t_stt - t_upload) * 1000, 1),
                "prism_ms": round((t_prism - t_stt) * 1000, 1),
                "total_ms": _ms_since(t0),
            }
            logger.info("[STT timing] /transcribe-dual-stream (prism) %s", timing)
            yield _json.dumps({
                "stage": "complete",
                "transcript": final_text,
                "merge_path": "prism" if prism_result else None,
                "raw": not bool(prism_result),
                "timing": timing,
            }) + "\n"

        except Exception as e:
            logger.error("[transcribe-dual-stream] Unhandled error: %s", e)
            yield _json.dumps({"stage": "error", "error": str(e)}) + "\n"
        finally:
            for ogg_file in ogg_files_to_cleanup:
                if ogg_file and os.path.exists(ogg_file):
                    try:
                        os.unlink(ogg_file)
                    except Exception:
                        pass
            _cleanup_paths(paths_to_clean)

    return StreamingResponse(event_generator(), media_type="application/x-ndjson")


# ── Multi-STT (3+ providers) ────────────────────────────────────────────────

@router.post("/transcribe-multi")
async def transcribe_multi(
    request: Request,
    audio: UploadFile = File(...),
    providers_json: str = Form("[]"),
    dictionary: str = Form("[]"),
    timeout: int = Form(60),
    stt_hint_prompt: str = Form(""),
    user_system_prompt: str = Form(""),
    domain: str = Form("general"),
    screen_context: str = Form("{}"),
    post_processing: str = Form("true"),
    llm_provider: str = Form("groq"),
    llm_model: str = Form(""),
    llm_api_key: str = Form(""),
    mode: str = Form("auto"),
):
    """
    Multi-STT: run N providers in parallel, apply fast-path or LLM merge.
    providers_json shape:
      [
        {"provider": "sarvam",     "model": "saaras:v3",  "language": "en-IN", "api_key": "..."},
        {"provider": "elevenlabs", "model": "scribe_v2",  "language": "en",    "api_key": "..."},
        {"provider": "openai",     "model": "whisper-1",  "language": "en",    "api_key": "..."}
      ]
    """
    import json as _json

    try:
        provider_configs: list[dict] = _json.loads(providers_json) if providers_json else []
    except Exception:
        return JSONResponse(status_code=400, content={"error": "Invalid providers_json"})

    if len(provider_configs) < 2:
        return JSONResponse(
            status_code=400,
            content={"error": "Multi-STT requires at least 2 providers"},
        )

    temp_dir = tempfile.mkdtemp(prefix=VOICEFORGE_MKDTEMP_PREFIX)
    ext = os.path.splitext(audio.filename or "audio.webm")[1] or ".webm"
    safe_filename = f"{uuid.uuid4().hex}{ext}"
    audio_path = os.path.join(temp_dir, safe_filename)
    content = await audio.read()
    if len(content) > MAX_UPLOAD_BYTES:
        return JSONResponse(status_code=413, content={"error": f"File too large ({len(content)} bytes). Max is {MAX_UPLOAD_BYTES // (1024*1024)} MB.", "transcript": ""})
    with open(audio_path, "wb") as f:
        f.write(content)

    paths_to_clean: list[str] = [audio_path]

    active_providers = [(cfg.get("provider") or "").strip().lower() for cfg in provider_configs]

    ogg_files_to_cleanup: list[str] = []

    try:
        try:
            dict_entries = _json.loads(dictionary) if dictionary else []
        except Exception:
            dict_entries = []

        upload_paths: dict[str, str] = {}
        for pid in set(active_providers):
            encoded = encode_audio_for_provider(audio_path, pid)
            upload_paths[pid] = encoded
            if encoded != audio_path:
                ogg_files_to_cleanup.append(encoded)

        providers_map = {
            "sarvam": sarvam,
            "elevenlabs": elevenlabs,
            "openai": openai_stt,
            "gemini": gemini_stt,
            "groq": groq_stt,
            "local_whisper": local_whisper,
            "indic_whisper": indic_whisper,
            "assemblyai": assemblyai_stt,
            "deepgram": deepgram,
        }

        provider_hints = {p: format_hint_prompt(stt_hint_prompt, p) for p in active_providers}

        http_client = getattr(request.app.state, "http_client", None)

        async def run_one(cfg: dict) -> dict:
            pid = (cfg.get("provider", "") or "").strip().lower()
            model = cfg.get("model", "")
            language = cfg.get("language", "en")
            api_key = cfg.get("api_key", "")
            path = upload_paths.get(pid, audio_path)
            hint = provider_hints.get(pid, "")
            try:
                mod = providers_map.get(pid)
                if not mod:
                    return {"provider": pid, "error": f"Unknown provider: {pid}", "transcript": ""}
                if pid == "sarvam":
                    result = await mod.transcribe(
                        path, model, language, api_key,
                        dict_entries, timeout, selected_mode=mode,
                        stt_hint_prompt=hint,
                    )
                elif pid in ("openai", "groq", "assemblyai"):
                    result = await mod.transcribe(
                        path, model, language, api_key, dict_entries, timeout,
                        stt_hint_prompt=hint, client=http_client,
                    )
                else:
                    result = await mod.transcribe(
                        path, model, language, api_key, dict_entries, timeout,
                        stt_hint_prompt=hint,
                    )
                result["provider"] = pid
                return result
            except Exception as e:
                return {"provider": pid, "error": str(e), "transcript": ""}

        gather_results = await asyncio.gather(
            *[
                _with_timeout(
                    lambda c=cfg: run_one(c),
                    cfg.get("provider", "unknown"),
                    timeout=_effective_stt_timeout(
                        (cfg.get("provider") or "").strip().lower(), timeout
                    ),
                    is_factory=True,
                )
                for cfg in provider_configs
            ],
            return_exceptions=True,
        )

        raw_results: list[dict] = []
        for i, r in enumerate(gather_results):
            if isinstance(r, Exception):
                pid = provider_configs[i].get("provider", "unknown")
                logger.warning("STT provider %s exception: %s", pid, r)
                raw_results.append({"provider": pid, "error": str(r), "transcript": ""})
            else:
                raw_results.append(r)

        valid = [r for r in raw_results if r.get("transcript", "").strip()]
        if not valid:
            raise HTTPException(
                status_code=503,
                detail="All STT providers failed. Check API keys and network.",
            )

        transcripts = [r.get("transcript", "") for r in raw_results]
        raw_transcript_a = transcripts[0] if len(transcripts) > 0 else ""
        raw_transcript_b = transcripts[1] if len(transcripts) > 1 else None
        raw_transcript_c = transcripts[2] if len(transcripts) > 2 else None

        # Extract provider names and confidence scores for PRISM
        provider_name_a = raw_results[0].get("provider") if len(raw_results) > 0 else None
        provider_name_b = raw_results[1].get("provider") if len(raw_results) > 1 else None
        provider_name_c = raw_results[2].get("provider") if len(raw_results) > 2 else None
        confidence_a = raw_results[0].get("confidence") if len(raw_results) > 0 else None
        confidence_b = raw_results[1].get("confidence") if len(raw_results) > 1 else None
        confidence_c = raw_results[2].get("confidence") if len(raw_results) > 2 else None
        raw_transcript = raw_transcript_a or (raw_transcript_b or raw_transcript_c or "")

        do_post_process = post_processing.strip().lower() in ("true", "1", "yes")

        if not do_post_process or mode == "raw":
            results_summary = [
                {"provider": r.get("provider", ""), "transcript": r.get("transcript", ""),
                 "error": r.get("error"), "speech_model_used": r.get("speech_model_used")}
                for r in raw_results
            ]
            return {"results": results_summary, "merged_transcript": raw_transcript, "raw": True}

        if not llm_api_key:
            results_summary = [
                {"provider": r.get("provider", ""), "transcript": r.get("transcript", ""),
                 "error": r.get("error"), "speech_model_used": r.get("speech_model_used")}
                for r in raw_results
            ]
            return {
                "results": results_summary,
                "merged_transcript": raw_transcript,
                "raw": True,
                "warning": "No LLM API key configured. Returning raw transcript.",
            }

        # ── Fast-path merge: skip PRISM LLM when providers agree ─────────
        stt_results_for_merge = [
            STTResult(
                transcript=r.get("transcript", ""),
                confidence=confidence_from_provider_result(r.get("provider", ""), r),
                provider=r.get("provider", ""),
            )
            for r in raw_results if r.get("transcript", "").strip()
        ]
        if len(stt_results_for_merge) >= 2:
            merge_result = merge_transcripts(stt_results_for_merge)
            if merge_result.path == "fast_path" and merge_result.transcript.strip():
                logger.info("[STT Multi] Fast-path merge succeeded (%s), skipping PRISM LLM", merge_result.sources_used)
                fast_text = apply_snippets(merge_result.transcript)
                results_summary = [
                    {"provider": r.get("provider", ""), "transcript": r.get("transcript", ""),
                     "error": r.get("error"), "confidence": r.get("confidence"),
                     "speech_model_used": r.get("speech_model_used")}
                    for r in raw_results
                ]
                return {
                    "results": results_summary,
                    "merged_transcript": fast_text,
                    "merge_path": "fast_path",
                    "merge_confidence": merge_result.confidence,
                    "sources_used": merge_result.sources_used,
                    "raw": False,
                }
            # Fall through to PRISM LLM if fast-path returned "llm_merge"

        try:
            ctx = _json.loads(screen_context) if screen_context else {}
        except Exception:
            ctx = {}

        corrections = load_corrections()
        # Use the first provider's language as the output language
        multi_language = provider_configs[0].get("language", "en") if provider_configs else "en"
        system_p, user_msg = build_prism_prompt(
            user_system_prompt=user_system_prompt,
            domain=domain,
            mode=mode,
            screen_context=ctx,
            transcript_a=raw_transcript_a,
            transcript_b=raw_transcript_b,
            transcript_c=raw_transcript_c,
            learned_corrections=corrections,
            provider_a=provider_name_a,
            provider_b=provider_name_b,
            provider_c=provider_name_c,
            confidence_a=confidence_a,
            confidence_b=confidence_b,
            confidence_c=confidence_c,
            language=multi_language,
        )

        try:
            prism_result = await call_prism_llm(
                provider=llm_provider,
                api_key=llm_api_key,
                system_prompt=system_p,
                user_message=user_msg,
                model=llm_model or None,
            )
        except Exception as exc:
            logger.error("[PRISM] LLM call failed in /transcribe-multi: %s", exc)
            prism_result = ""

        if not prism_result:
            results_summary = [
                {"provider": r.get("provider", ""), "transcript": r.get("transcript", ""),
                 "error": r.get("error"), "speech_model_used": r.get("speech_model_used")}
                for r in raw_results
            ]
            return {
                "results": results_summary,
                "merged_transcript": raw_transcript,
                "raw": True,
                "warning": "PRISM LLM call failed. Returning raw transcript.",
            }

        final_text = apply_snippets(prism_result)
        results_summary = [
            {"provider": r.get("provider", ""), "transcript": r.get("transcript", ""),
             "error": r.get("error"), "speech_model_used": r.get("speech_model_used")}
            for r in raw_results
        ]
        return {
            "results": results_summary,
            "merged_transcript": final_text,
            "merge_path": "prism",
            "raw": False,
        }

    finally:
        for ogg_file in ogg_files_to_cleanup:
            if ogg_file and os.path.exists(ogg_file):
                try:
                    os.unlink(ogg_file)
                except Exception:
                    pass
        _cleanup_paths(paths_to_clean)


# ── Models status (for draft pipeline and Performance tab) ──


@router.get("/models-status")
async def models_status():
    """Return status of local models (Whisper, IndicWhisper) for UI and draft pipeline."""
    result: dict = {}
    whisper_models: dict = {}
    try:
        from faster_whisper import WhisperModel  # noqa: F401
        import huggingface_hub  # noqa: F401
        cache_dir = Path(
            os.environ.get("HF_HOME", str(Path.home() / ".cache" / "huggingface" / "hub"))
        )
        for mid in ("tiny", "base", "small"):
            hf_name = f"Systran/faster-whisper-{mid}"
            model_path = cache_dir / f"models--{hf_name.replace('/', '--')}"
            downloaded = model_path.exists() and any(model_path.rglob("model.bin"))
            size_mb = None
            if downloaded:
                try:
                    size_mb = round(
                        sum(f.stat().st_size for f in model_path.rglob("*") if f.is_file())
                        / (1024 * 1024)
                    )
                except Exception:
                    pass
            whisper_models[mid] = {"downloaded": downloaded, "size_mb": size_mb}
    except ImportError:
        for mid in ("tiny", "base", "small"):
            whisper_models[mid] = {"downloaded": False, "size_mb": None}
    result["local_whisper"] = {"models": whisper_models}
    try:
        import transformers  # noqa: F401
        cache_dir = Path(
            os.environ.get("HF_HOME", str(Path.home() / ".cache" / "huggingface" / "hub"))
        )
        indic_path = cache_dir / "models--parthiv11--indic_whisper_nodcil"
        result["indic_whisper"] = {"downloaded": indic_path.exists()}
    except ImportError:
        result["indic_whisper"] = {"downloaded": False}
    return result


@router.post("/delete-model")
async def delete_model(body: dict | None = Body(None)):
    provider = (body or {}).get("provider", "")
    model_id = (body or {}).get("model", "")
    if not provider or not model_id:
        return JSONResponse(
            status_code=400,
            content={"success": False, "message": "provider and model required"},
        )
    cache_dir = Path(
        os.environ.get("HF_HOME", str(Path.home() / ".cache" / "huggingface" / "hub"))
    )
    if provider == "local_whisper":
        model_path = cache_dir / f"models--Systran--faster-whisper-{model_id}"
    elif provider == "indic_whisper":
        model_path = cache_dir / "models--parthiv11--indic_whisper_nodcil"
    else:
        return JSONResponse(
            status_code=400,
            content={"success": False, "message": f"Unknown provider: {provider}"},
        )
    if not model_path.exists():
        return {"success": True, "message": "Model was not downloaded."}
    try:
        shutil.rmtree(model_path)
        return {"success": True, "message": f"Model '{model_id}' deleted."}
    except Exception as e:
        return JSONResponse(
            status_code=500, content={"success": False, "message": str(e)}
        )


# ── In-app download/install for Local Whisper and IndicWhisper (no terminal commands) ──

async def _run_pip_install(packages: list[str], timeout: int = 300) -> tuple[bool, str]:
    """Run pip install with current Python. Returns (success, message)."""
    try:
        proc = await asyncio.create_subprocess_exec(
            sys.executable, "-m", "pip", "install", "--quiet", *packages,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=timeout)
        if proc.returncode != 0:
            err = (stderr or stdout or b"").decode("utf-8", errors="replace").strip()
            return False, err or f"pip exited with code {proc.returncode}"
        return True, "Packages installed."
    except asyncio.TimeoutError:
        return False, "Installation timed out."
    except FileNotFoundError:
        return False, "pip not found. Run the app with Python (e.g. from source) to use in-app install."
    except Exception as e:
        return False, str(e)


async def _download_local_whisper_model(model: str, timeout: int = 600) -> tuple[bool, str]:
    """Trigger model download by loading WhisperModel in a subprocess."""
    try:
        proc = await asyncio.create_subprocess_exec(
            sys.executable, "-c",
            f"from faster_whisper import WhisperModel; WhisperModel({repr(model)}, download_root=None)",
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        _, stderr = await asyncio.wait_for(proc.communicate(), timeout=timeout)
        if proc.returncode != 0:
            err = (stderr or b"").decode("utf-8", errors="replace").strip()
            return False, err or f"Model download failed (code {proc.returncode})"
        return True, f"Model '{model}' downloaded."
    except asyncio.TimeoutError:
        return False, "Model download timed out."
    except Exception as e:
        return False, str(e)


async def _download_indic_whisper_model(timeout: int = 600) -> tuple[bool, str]:
    """Trigger IndicWhisper model download by loading pipeline in a subprocess."""
    try:
        proc = await asyncio.create_subprocess_exec(
            sys.executable, "-c",
            (
                "from transformers import pipeline; "
                'pipeline("automatic-speech-recognition", model="parthiv11/indic_whisper_nodcil", chunk_length_s=30)'
            ),
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        _, stderr = await asyncio.wait_for(proc.communicate(), timeout=timeout)
        if proc.returncode != 0:
            err = (stderr or b"").decode("utf-8", errors="replace").strip()
            return False, err or "Model download failed."
        return True, "IndicWhisper model downloaded."
    except asyncio.TimeoutError:
        return False, "Model download timed out."
    except Exception as e:
        return False, str(e)


@router.post("/install-local-whisper")
async def install_local_whisper(body: dict | None = Body(None)):
    """Install faster-whisper and download the chosen model. No terminal commands needed. Restart app after install."""
    model = (body or {}).get("model", "tiny")
    # Step 1: pip install
    ok, msg = await _run_pip_install(["faster-whisper"])
    if not ok:
        return JSONResponse(status_code=502, content={"success": False, "message": msg, "restart_required": False})
    # Step 2: download model
    ok2, msg2 = await _download_local_whisper_model(model)
    if not ok2:
        return JSONResponse(
            status_code=502,
            content={
                "success": False,
                "message": f"Packages installed but model download failed: {msg2}",
                "restart_required": True,
            },
        )
    return {
        "success": True,
        "message": f"Local Whisper and model '{model}' are ready. Restart VoiceForge to use them.",
        "restart_required": True,
    }


@router.post("/install-indic-whisper")
async def install_indic_whisper():
    """Install transformers + torch and download IndicWhisper model. No terminal commands needed. Restart app after install."""
    ok, msg = await _run_pip_install(["transformers", "torch", "sentencepiece"], timeout=400)
    if not ok:
        return JSONResponse(status_code=502, content={"success": False, "message": msg, "restart_required": False})
    ok2, msg2 = await _download_indic_whisper_model()
    if not ok2:
        return JSONResponse(
            status_code=502,
            content={
                "success": False,
                "message": f"Packages installed but model download failed: {msg2}",
                "restart_required": True,
            },
        )
    return {
        "success": True,
        "message": "IndicWhisper is ready. Restart VoiceForge to use it.",
        "restart_required": True,
    }
