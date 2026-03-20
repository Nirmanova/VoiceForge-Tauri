from fastapi import APIRouter
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel
from typing import Optional
from services.llm import groq, openai_llm, gemini_llm, claude, ollama
from services.protected_terms import lock_protected_terms, restore_protected_terms
import json

router = APIRouter()


class LLMRequest(BaseModel):
    text: str
    provider: str = "groq"
    model: str = "llama-3.3-70b-versatile"
    system_prompt: str = ""
    api_key: str = ""
    dictionary: list = []
    timeout: int = 30


@router.post("/process")
async def process(req: LLMRequest):
    if req.system_prompt == "":
        return {"processed_text": req.text, "usage": None}

    locked_text, restore_map = lock_protected_terms(req.text)

    dict_context = ""
    if req.dictionary:
        words = [
            f"'{d.get('word', '')}'" + (f" (pronounced: {d['pronunciation']})" if d.get('pronunciation') else "")
            for d in req.dictionary
        ]
        dict_context = f"\n\nCustom vocabulary — always use these exact spellings when you encounter these words: {', '.join(words)}"

    system_prompt = req.system_prompt.replace("{{dictionary}}", dict_context)

    try:
        if req.provider == "groq":
            result = await groq.process(locked_text, req.model, system_prompt, req.api_key, req.timeout)
        elif req.provider == "openai":
            result = await openai_llm.process(locked_text, req.model, system_prompt, req.api_key, req.timeout)
        elif req.provider == "gemini":
            result = await gemini_llm.process(locked_text, req.model, system_prompt, req.api_key, req.timeout)
        elif req.provider == "anthropic":
            result = await claude.process(locked_text, req.model, system_prompt, req.api_key, req.timeout)
        elif req.provider in ("ollama", "ollama_local"):
            from services.llm.ollama import is_ollama_ready
            if not is_ollama_ready():
                return JSONResponse(
                    status_code=503,
                    content={"error": "Ollama not available", "processed_text": req.text, "fallback": True}
                )
            result = await ollama.process(locked_text, req.model or "qwen3:8b", system_prompt, req.api_key, req.timeout)
        else:
            return JSONResponse(
                status_code=400,
                content={"error": f"Unknown provider: {req.provider}", "processed_text": req.text, "fallback": True}
            )

        processed = result.get("processed_text", "")
        result["processed_text"] = restore_protected_terms(processed, restore_map)
        return result
    except Exception as e:
        return JSONResponse(
            status_code=502,
            content={"error": str(e), "processed_text": req.text, "fallback": True}
        )


@router.post("/process-stream")
async def process_stream(req: LLMRequest):
    """Stream LLM response (Groq only). Returns NDJSON: one line per chunk { \"delta\": \"...\" } then { \"done\": true, \"usage\": {...} }."""
    if req.system_prompt == "":
        async def empty():
            yield json.dumps({"delta": "", "done": True, "usage": None}) + "\n"
        return StreamingResponse(empty(), media_type="application/x-ndjson")

    locked_text, restore_map = lock_protected_terms(req.text)

    dict_context = ""
    if req.dictionary:
        words = [
            f"'{d.get('word', '')}'" + (f" (pronounced: {d['pronunciation']})" if d.get('pronunciation') else "")
            for d in req.dictionary
        ]
        dict_context = f"\n\nCustom vocabulary — always use these exact spellings when you encounter these words: {', '.join(words)}"

    system_prompt = req.system_prompt.replace("{{dictionary}}", dict_context)

    if req.provider in ("ollama", "ollama_local"):
        from services.llm.ollama import is_ollama_ready
        if not is_ollama_ready():
            return JSONResponse(
                status_code=503,
                content={"error": "Ollama not available", "processed_text": req.text}
            )
        async def ollama_stream():
            last_usage = None
            accumulated = ""
            try:
                async for content, usage in ollama.process_stream(locked_text, req.model or "qwen3:8b", system_prompt, req.api_key, req.timeout):
                    if content:
                        accumulated += content
                        yield json.dumps({"delta": content}) + "\n"
                    if usage is not None:
                        last_usage = usage
                final = restore_protected_terms(accumulated, restore_map)
                if final != accumulated:
                    yield json.dumps({"delta": "", "restored": final}) + "\n"
                yield json.dumps({"done": True, "usage": last_usage}) + "\n"
            except Exception as e:
                yield json.dumps({"error": str(e), "done": True}) + "\n"
        return StreamingResponse(ollama_stream(), media_type="application/x-ndjson")

    if req.provider != "groq":
        return JSONResponse(
            status_code=400,
            content={"error": "Streaming only supported for Groq", "processed_text": req.text}
        )

    async def stream():
        last_usage = None
        accumulated = ""
        try:
            async for content, usage in groq.process_stream(locked_text, req.model, system_prompt, req.api_key, req.timeout):
                if content:
                    accumulated += content
                    yield json.dumps({"delta": content}) + "\n"
                if usage is not None:
                    last_usage = usage
            final = restore_protected_terms(accumulated, restore_map)
            if final != accumulated:
                yield json.dumps({"delta": "", "restored": final}) + "\n"
            yield json.dumps({"done": True, "usage": last_usage}) + "\n"
        except Exception as e:
            yield json.dumps({"error": str(e), "done": True}) + "\n"

    return StreamingResponse(stream(), media_type="application/x-ndjson")
