"""Perplexity Sonar — OpenAI-compatible chat completions (streaming)."""

import json
import httpx

PERPLEXITY_BASE = "https://api.perplexity.ai"


async def stream_chat_completion(
    messages: list[dict],
    model: str,
    api_key: str,
    timeout: int = 120,
    client: httpx.AsyncClient | None = None,
):
    api_key = (api_key or "").strip()
    if not api_key:
        raise ValueError("Perplexity API key is required.")

    owns_client = client is None
    if owns_client:
        client = httpx.AsyncClient(timeout=timeout)
    try:
        async with client.stream(
            "POST",
            f"{PERPLEXITY_BASE}/chat/completions",
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            json={
                "model": model or "sonar",
                "messages": messages,
                "temperature": 0.2,
                "max_tokens": 4096,
                "stream": True,
            },
        ) as resp:
            if resp.status_code != 200:
                body = await resp.aread()
                raise Exception(f"Perplexity API error: {resp.status_code} - {body.decode()}")
            usage = None
            last_citations = None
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
                if choices:
                    delta = choices[0].get("delta") or {}
                    content = delta.get("content")
                    if content:
                        yield content, None, None
                if obj.get("citations") is not None:
                    last_citations = obj.get("citations")
                if obj.get("usage"):
                    usage = obj["usage"]
            if usage is None:
                usage = {}
            yield "", usage, last_citations
    finally:
        if owns_client:
            await client.aclose()
