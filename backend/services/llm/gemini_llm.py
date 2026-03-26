import json
import httpx
from services.http_utils import request_with_retry


async def process(
    text: str,
    model: str,
    system_prompt: str,
    api_key: str,
    timeout: int = 30,
    client: httpx.AsyncClient | None = None,
    screenshot_base64: str | None = None,
    *,
    max_retries: int = 2,
):
    api_key = (api_key or "").strip()
    if not api_key:
        return {
            "processed_text": text,
            "usage": None,
            "error": "Gemini API key is required.",
        }

    # Build user parts — multimodal if screenshot provided
    user_parts = [{"text": text}]
    if screenshot_base64:
        user_parts.append({
            "inlineData": {
                "mimeType": "image/jpeg",
                "data": screenshot_base64,
            }
        })

    payload = {
        "contents": [
            {"role": "user", "parts": user_parts},
        ],
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "generationConfig": {"temperature": 0.1, "maxOutputTokens": 4096},
    }

    owns_client = client is None
    if owns_client:
        client = httpx.AsyncClient(timeout=timeout)
    try:
        resp = await request_with_retry(
            client,
            "post",
            f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}",
            max_retries=max_retries,
            json=payload,
        )
    finally:
        if owns_client:
            await client.aclose()

    if resp.status_code != 200:
        raise Exception(f"Gemini API error: {resp.status_code} - {resp.text}")

    result = resp.json()
    try:
        processed = result["candidates"][0]["content"]["parts"][0]["text"]
    except (KeyError, IndexError):
        processed = text

    usage_meta = result.get("usageMetadata", {})
    return {
        "processed_text": processed,
        "usage": {
            "prompt_tokens": usage_meta.get("promptTokenCount", 0),
            "completion_tokens": usage_meta.get("candidatesTokenCount", 0),
        },
    }


def _openai_history_to_gemini_contents(history: list[dict], user_question: str) -> list[dict]:
    contents: list[dict] = []
    for h in history or []:
        role = (h.get("role") or "").strip().lower()
        text = (h.get("content") or "").strip()
        if not text:
            continue
        g_role = "model" if role == "assistant" else "user"
        if g_role not in ("user", "model"):
            continue
        contents.append({"role": g_role, "parts": [{"text": text}]})
    contents.append({"role": "user", "parts": [{"text": user_question}]})
    return contents


def _grounding_to_sources(result: dict) -> list[dict]:
    meta = result.get("groundingMetadata") or result.get("grounding_metadata") or {}
    chunks = meta.get("groundingChunks") or meta.get("grounding_chunks") or []
    out = []
    for ch in chunks:
        web = (ch.get("web") or ch) if isinstance(ch, dict) else {}
        if not isinstance(web, dict):
            continue
        uri = web.get("uri") or web.get("url") or ""
        title = web.get("title") or uri
        if uri:
            out.append({"title": title or uri, "url": uri})
    return out


async def stream_conversation(
    history: list[dict],
    user_question: str,
    system_prompt: str,
    model: str,
    api_key: str,
    *,
    google_search: bool = False,
    client: httpx.AsyncClient | None = None,
    timeout: int = 120,
):
    """Stream Gemini; yields (text_delta, None) then final ('', usage_dict_or_none, sources_or_none)."""
    api_key = (api_key or "").strip()
    if not api_key:
        raise ValueError("Gemini API key is required.")

    contents = _openai_history_to_gemini_contents(history, user_question)
    payload: dict = {
        "contents": contents,
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "generationConfig": {"temperature": 0.2, "maxOutputTokens": 4096},
    }
    if google_search:
        payload["tools"] = [{"google_search": {}}]

    owns_client = client is None
    if owns_client:
        client = httpx.AsyncClient(timeout=timeout)
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:streamGenerateContent?key={api_key}"
    try:
        async with client.stream("POST", url, json=payload) as resp:
            if resp.status_code != 200:
                body = await resp.aread()
                raise Exception(f"Gemini API error: {resp.status_code} - {body.decode()}")
            usage_meta = None
            last_sources: list[dict] = []
            async for line in resp.aiter_lines():
                raw = line.strip()
                if not raw:
                    continue
                if raw.startswith("data:"):
                    raw = raw[5:].strip()
                if raw == "[DONE]":
                    break
                try:
                    obj = json.loads(raw)
                except json.JSONDecodeError:
                    continue
                cands = obj.get("candidates") or []
                for c in cands:
                    content = c.get("content") or {}
                    for part in content.get("parts") or []:
                        t = part.get("text")
                        if t:
                            yield t, None, None
                    gm = c.get("groundingMetadata") or {}
                    if gm:
                        last_sources = _grounding_to_sources({"groundingMetadata": gm})
                um = obj.get("usageMetadata")
                if um:
                    usage_meta = {
                        "prompt_tokens": um.get("promptTokenCount", 0),
                        "completion_tokens": um.get("candidatesTokenCount", 0),
                    }
            yield "", usage_meta or {}, last_sources
    finally:
        if owns_client:
            await client.aclose()
