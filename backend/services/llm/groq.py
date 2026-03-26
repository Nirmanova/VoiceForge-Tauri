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
            "error": "Groq API key is required.",
        }

    # Build user content — multimodal if screenshot provided
    if screenshot_base64:
        user_content = [
            {"type": "text", "text": text},
            {"type": "image_url", "image_url": {
                "url": f"data:image/jpeg;base64,{screenshot_base64}",
                "detail": "low",
            }},
        ]
    else:
        user_content = text

    owns_client = client is None
    if owns_client:
        client = httpx.AsyncClient(timeout=timeout)
    try:
        resp = await request_with_retry(
            client,
            "post",
            "https://api.groq.com/openai/v1/chat/completions",
            max_retries=max_retries,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            json={
                "model": model,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_content},
                ],
                "temperature": 0.1,
                "max_tokens": 4096,
            },
        )
    finally:
        if owns_client:
            await client.aclose()

    if resp.status_code != 200:
        raise Exception(f"Groq API error: {resp.status_code} - {resp.text}")

    result = resp.json()
    try:
        processed = result["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError):
        raise Exception(f"Unexpected Groq response format: {str(result)[:200]}")
    usage = result.get("usage", {})

    return {
        "processed_text": processed,
        "usage": {
            "prompt_tokens": usage.get("prompt_tokens", 0),
            "completion_tokens": usage.get("completion_tokens", 0),
        },
    }


async def process_stream(text: str, model: str, system_prompt: str, api_key: str, timeout: int = 30, client: httpx.AsyncClient | None = None):
    """Stream Groq chat completion; yields (content_delta, usage_or_none). usage is set on final chunk."""
    owns_client = client is None
    if owns_client:
        client = httpx.AsyncClient(timeout=timeout)
    try:
        async with client.stream(
            "POST",
            "https://api.groq.com/openai/v1/chat/completions",
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            json={
                "model": model,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": text},
                ],
                "temperature": 0.1,
                "max_tokens": 4096,
                "stream": True,
            },
        ) as resp:
            if resp.status_code != 200:
                body = await resp.aread()
                raise Exception(f"Groq API error: {resp.status_code} - {body.decode()}")
            usage = None
            async for line in resp.aiter_lines():
                if not line.startswith("data: "):
                    continue
                data = line[6:].strip()
                if data == "[DONE]":
                    break
                try:
                    obj = json.loads(data)
                except json.JSONDecodeError:
                    continue
                if not isinstance(obj, dict):
                    continue
                choices = obj.get("choices") or []
                if not choices:
                    continue
                delta = choices[0].get("delta") or {}
                content = delta.get("content")
                if content:
                    yield content, None
                if obj.get("usage"):
                    usage = obj["usage"]
            if usage is None:
                usage = {}
            yield "", usage
    finally:
        if owns_client:
            await client.aclose()


async def stream_chat_completion(
    messages: list[dict],
    model: str,
    api_key: str,
    timeout: int = 90,
    client: httpx.AsyncClient | None = None,
):
    """Stream chat completions with an arbitrary message list (conversation mode)."""
    api_key = (api_key or "").strip()
    if not api_key:
        raise ValueError("Groq API key is required.")

    owns_client = client is None
    if owns_client:
        client = httpx.AsyncClient(timeout=timeout)
    try:
        async with client.stream(
            "POST",
            "https://api.groq.com/openai/v1/chat/completions",
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            json={
                "model": model,
                "messages": messages,
                "temperature": 0.2,
                "max_tokens": 4096,
                "stream": True,
            },
        ) as resp:
            if resp.status_code != 200:
                body = await resp.aread()
                raise Exception(f"Groq API error: {resp.status_code} - {body.decode()}")
            usage = None
            async for line in resp.aiter_lines():
                if not line.startswith("data: "):
                    continue
                data = line[6:].strip()
                if data == "[DONE]":
                    break
                try:
                    obj = json.loads(data)
                except json.JSONDecodeError:
                    continue
                if not isinstance(obj, dict):
                    continue
                choices = obj.get("choices") or []
                if not choices:
                    continue
                delta = choices[0].get("delta") or {}
                content = delta.get("content")
                if content:
                    yield content, None
                if obj.get("usage"):
                    usage = obj["usage"]
            if usage is None:
                usage = {}
            yield "", usage
    finally:
        if owns_client:
            await client.aclose()
