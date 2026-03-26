import logging
import os
import time
from contextlib import asynccontextmanager

# Configure root logger so all VoiceForge modules emit INFO+ to console
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    datefmt="%H:%M:%S",
)

logger = logging.getLogger(__name__)

# CPU thread tuning — must be set before any ML library is imported.
# Uses physical core count (cpu_count // 2) to avoid hyperthreading
# contention. Safe no-ops on AMD/Qualcomm hardware.
_physical_cores = str(min((os.cpu_count() or 4) // 2, 8))
os.environ.setdefault("OMP_NUM_THREADS", _physical_cores)
os.environ.setdefault("MKL_NUM_THREADS", _physical_cores)
os.environ.setdefault("OMP_WAIT_POLICY", "PASSIVE")
os.environ.setdefault("KMP_AFFINITY", "granularity=fine,compact,1,0")

import asyncio
import httpx
from pathlib import Path
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from config import APP_VERSION, VOICEFORGE_MKDTEMP_PREFIX
from routers import health, stt, llm, context, history, corrections, snippets, command
from routers import ollama as ollama_mgmt
from services.hardware import get_device_config
from services.llm.ollama import check_and_cache_ollama
from state import set_backend_ready


def _load_models_sync() -> None:
    """Heavy model loading in thread pool. Sets OpenVINO cache for fast subsequent loads."""
    try:
        cache_dir = Path.home() / ".voiceforge" / "model_cache"
        cache_dir.mkdir(parents=True, exist_ok=True)
        try:
            import openvino as ov
            core = ov.Core()
            core.set_property({"CACHE_DIR": str(cache_dir)})
            logger.info("[VoiceForge] OpenVINO cache configured: %s", cache_dir)
        except Exception as e:
            logger.debug("OpenVINO not available (optional): %s", e)
        get_device_config()
        check_and_cache_ollama()
    except Exception as e:
        logger.warning("Model loading failed: %s — continuing with fallback", e)
    set_backend_ready(True)
    logger.info("[VoiceForge] Backend ready — models loaded")


def _cleanup_stale_temp_files():
    """Remove leftover VoiceForge temp dirs older than 1 hour on startup.

    Only deletes directories created with tempfile.mkdtemp(prefix=VOICEFORGE_MKDTEMP_PREFIX)
    so we never remove other apps' UUID-shaped temp folders.
    """
    import tempfile
    import time
    import shutil

    temp_root = Path(tempfile.gettempdir())
    cutoff = time.time() - 3600
    count = 0
    for d in temp_root.iterdir():
        try:
            if (
                d.is_dir()
                and d.name.startswith(VOICEFORGE_MKDTEMP_PREFIX)
                and d.stat().st_mtime < cutoff
            ):
                shutil.rmtree(d, ignore_errors=True)
                count += 1
        except OSError:
            pass
    if count:
        logger.info("[VoiceForge] Cleaned up %d stale VoiceForge temp directories", count)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    Start FastAPI immediately. Run hardware detection and Ollama probe in background
    so /health returns quickly and the UI can show a loading state until ready.
    """
    _cleanup_stale_temp_files()

    try:
        from services.history_service import init_db, cleanup_old_sessions
        init_db()
        retention_days = int(os.environ.get("VOICEFORGE_HISTORY_RETENTION_DAYS", "0"))
        if retention_days > 0:
            n = cleanup_old_sessions(retention_days)
            if n:
                logger.info("[VoiceForge] History cleanup: removed %d old sessions", n)
    except Exception as e:
        logger.warning("[VoiceForge] History init/cleanup failed: %s", e)

    # Shared httpx client — keeps TCP connections alive across requests,
    # avoiding TLS handshake overhead (~50-200ms) per STT/LLM call.
    app.state.http_client = httpx.AsyncClient(
        timeout=httpx.Timeout(90.0),
        limits=httpx.Limits(max_keepalive_connections=20, max_connections=100),
    )
    logger.info("[VoiceForge] Shared httpx client initialized")

    asyncio.create_task(_load_models_in_background())

    # Schedule periodic history cleanup (daily)
    async def _periodic_history_cleanup():
        while True:
            await asyncio.sleep(86400)  # 24 hours
            try:
                retention_days = int(os.environ.get("VOICEFORGE_HISTORY_RETENTION_DAYS", "0"))
                if retention_days > 0:
                    from services.history_service import cleanup_old_sessions
                    n = cleanup_old_sessions(retention_days)
                    if n:
                        logger.info("[VoiceForge] Periodic cleanup: removed %d old sessions", n)
            except Exception as e:
                logger.warning("[VoiceForge] Periodic cleanup failed: %s", e)

    asyncio.create_task(_periodic_history_cleanup())
    yield

    # Graceful shutdown — close shared httpx client
    try:
        await app.state.http_client.aclose()
        logger.info("[VoiceForge] Shared httpx client closed")
    except Exception:
        pass


async def _load_models_in_background() -> None:
    """Run model loading in thread pool without blocking the event loop."""
    loop = asyncio.get_event_loop()
    await loop.run_in_executor(None, _load_models_sync)


app = FastAPI(title="VoiceForge Backend", version=APP_VERSION, lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5000",
        "http://localhost:5173",
        "http://127.0.0.1:5000",
        "http://127.0.0.1:5173",
        "https://tauri.localhost",
        "tauri://localhost",
    ],
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Content-Type", "Authorization"],
)

@app.middleware("http")
async def log_request_timing(request, call_next):
    start = time.perf_counter()
    response = await call_next(request)
    duration_ms = (time.perf_counter() - start) * 1000
    if request.url.path.startswith("/api/stt/"):
        logger.info("[HTTP] %s %s %.1fms", request.method, request.url.path, duration_ms)
    return response

app.include_router(health.router, prefix="/api")
app.include_router(stt.router, prefix="/api/stt")
app.include_router(llm.router, prefix="/api/llm")
app.include_router(context.router, prefix="/api/context")
app.include_router(history.router, prefix="/api/history", tags=["history"])
app.include_router(corrections.router, prefix="/api/corrections", tags=["corrections"])
app.include_router(snippets.router, prefix="/api/snippets", tags=["snippets"])
app.include_router(ollama_mgmt.router, prefix="/api/ollama", tags=["ollama"])
app.include_router(command.router, prefix="/api/command", tags=["command"])


@app.post("/api/test-key")
async def test_api_key(data: dict):
    provider = (data.get("provider") or "").strip().lower()
    api_key = (data.get("api_key") or "").strip()
    key_type = data.get("type", "stt")

    if not api_key:
        return {"success": False, "message": "No API key provided"}

    try:
        import httpx
        async with httpx.AsyncClient(timeout=10) as client:
            if provider == "openai":
                resp = await client.get(
                    "https://api.openai.com/v1/models",
                    headers={"Authorization": f"Bearer {api_key}"},
                )
                if resp.status_code == 200:
                    return {"success": True, "message": "OpenAI API key is valid"}
                return {"success": False, "message": "Invalid API key"}

            elif provider == "groq":
                resp = await client.get(
                    "https://api.groq.com/openai/v1/models",
                    headers={"Authorization": f"Bearer {api_key}"},
                )
                if resp.status_code == 200:
                    return {"success": True, "message": "Groq API key is valid"}
                return {"success": False, "message": "Invalid API key"}

            elif provider == "anthropic":
                resp = await client.get(
                    "https://api.anthropic.com/v1/models",
                    headers={
                        "x-api-key": api_key,
                        "anthropic-version": "2023-06-01",
                    },
                )
                if resp.status_code == 200:
                    return {"success": True, "message": "Anthropic API key is valid"}
                return {"success": False, "message": "Invalid API key"}

            elif provider == "gemini":
                resp = await client.get(
                    f"https://generativelanguage.googleapis.com/v1beta/models?key={api_key}"
                )
                if resp.status_code == 200:
                    return {"success": True, "message": "Gemini API key is valid"}
                return {"success": False, "message": "Invalid API key"}

            elif provider == "sarvam":
                return {"success": True, "message": "Sarvam key saved (validation requires audio)"}

            elif provider == "elevenlabs":
                resp = await client.get(
                    "https://api.elevenlabs.io/v1/user",
                    headers={"xi-api-key": api_key},
                )
                if resp.status_code == 200:
                    return {"success": True, "message": "ElevenLabs API key is valid"}
                return {"success": False, "message": "Invalid API key"}

            elif provider == "assemblyai":
                resp = await client.get(
                    "https://api.assemblyai.com/v2/account",
                    headers={"Authorization": api_key},
                )
                if resp.status_code == 200:
                    return {"success": True, "message": "AssemblyAI API key is valid"}
                return {"success": False, "message": "Invalid API key"}

            elif provider == "deepgram":
                resp = await client.get(
                    "https://api.deepgram.com/v1/projects",
                    headers={"Authorization": f"Token {api_key}"},
                )
                if resp.status_code == 200:
                    return {"success": True, "message": "Deepgram API key is valid"}
                return {"success": False, "message": "Invalid API key"}

            elif provider == "perplexity":
                resp = await client.post(
                    "https://api.perplexity.ai/chat/completions",
                    headers={
                        "Authorization": f"Bearer {api_key}",
                        "Content-Type": "application/json",
                    },
                    json={
                        "model": "sonar",
                        "messages": [{"role": "user", "content": "ping"}],
                        "max_tokens": 1,
                    },
                )
                if resp.status_code == 200:
                    return {"success": True, "message": "Perplexity API key is valid"}
                return {"success": False, "message": "Invalid API key or quota error"}

            return {"success": True, "message": f"Key saved for {provider}"}

    except Exception as e:
        return {"success": False, "message": f"Connection error: {str(e)}"}


# Serve built frontend static files (production)
dist_dir = os.path.join(os.path.dirname(__file__), "..", "dist")
if os.path.isdir(dist_dir):
    app.mount("/assets", StaticFiles(directory=os.path.join(dist_dir, "assets")), name="assets")

    @app.get("/{path:path}")
    async def serve_spa(path: str):
        if path.startswith("api/"):
            from fastapi import HTTPException
            raise HTTPException(status_code=404, detail="Not found")
        index_path = os.path.join(dist_dir, "index.html")
        return FileResponse(index_path)


if __name__ == "__main__":
    import uvicorn
    try:
        port = int(os.environ.get("VOICEFORGE_PORT", os.environ.get("PORT", "8000")))
        if not (1 <= port <= 65535):
            raise ValueError(f"Port {port} out of range")
    except (ValueError, TypeError) as e:
        logger.warning("Invalid port config (%s), falling back to 8000", e)
        port = 8000
    uvicorn.run(app, host="127.0.0.1", port=port)
