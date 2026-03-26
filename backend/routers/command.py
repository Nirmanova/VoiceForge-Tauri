"""
Router for Command Mode — voice-driven text transformation.

POST /command  →  transcribe command audio + LLM transform → return result.
"""

import os
import shutil
import uuid
import tempfile
import logging
from pathlib import Path
from fastapi import APIRouter, UploadFile, File, Form
from fastapi.responses import JSONResponse
from services.audio_processor import convert_to_wav
from services.command_mode import execute_command

logger = logging.getLogger(__name__)

router = APIRouter()


@router.post("")
async def command_endpoint(
    audio: UploadFile = File(...),
    target_text: str = Form(""),
    app_context: str = Form(""),
    sample_rate: int = Form(16000),
    stt_provider: str = Form("groq"),
    stt_model: str = Form("whisper-large-v3"),
    stt_language: str = Form("en"),
    stt_api_key: str = Form(""),
    llm_provider: str = Form("groq"),
    llm_model: str = Form(""),
    llm_api_key: str = Form(""),
):
    """
    Command Mode endpoint.

    Receives recorded command audio + target text, transcribes the command
    with a single STT provider, transforms the target text via LLM, and
    returns the result.
    """
    tmp_dir = None
    temp_path = None
    wav_path = None
    try:
        # Per-request temp dir (cleaned up by main.py stale-dir sweep if orphaned)
        tmp_dir = tempfile.mkdtemp(prefix="voiceforge_")
        suffix = Path(audio.filename or "audio.wav").suffix or ".wav"
        temp_path = os.path.join(tmp_dir, f"cmd_{uuid.uuid4().hex}{suffix}")
        content = await audio.read()
        with open(temp_path, "wb") as f:
            f.write(content)

        # Convert to WAV if needed
        wav_path = convert_to_wav(temp_path)

        # Execute the command pipeline
        result = await execute_command(
            audio_path=wav_path,
            target_text=target_text,
            app_context=app_context,
            stt_provider=stt_provider,
            stt_model=stt_model,
            stt_language=stt_language,
            stt_api_key=stt_api_key,
            llm_provider=llm_provider,
            llm_model=llm_model,
            llm_api_key=llm_api_key,
        )

        return result

    except Exception as e:
        logger.error("[CommandMode] Error: %s", e, exc_info=True)
        return JSONResponse(
            status_code=200,  # Return 200 so frontend gets structured error
            content={
                "result": "",
                "command": "",
                "success": False,
                "error": str(e),
            },
        )
    finally:
        # Clean up per-request temp directory
        if tmp_dir and os.path.isdir(tmp_dir):
            try:
                shutil.rmtree(tmp_dir, ignore_errors=True)
            except OSError:
                pass
