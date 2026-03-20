import json
import httpx
from services.http_utils import request_with_retry


async def process(text: str, model: str, system_prompt: str, api_key: str, timeout: int = 30):
    api_key = (api_key or "").strip()
    if not api_key:
        return {
            "processed_text": text,
            "usage": None,
            "error": "Groq API key is required.",
        }

    async with httpx.AsyncClient(timeout=timeout) as client:
        resp = await request_with_retry(client, "post",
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
            },
        )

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


async def process_stream(text: str, model: str, system_prompt: str, api_key: str, timeout: int = 30):
    """Stream Groq chat completion; yields (content_delta, usage_or_none). usage is set on final chunk."""
    async with httpx.AsyncClient(timeout=timeout) as client:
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
