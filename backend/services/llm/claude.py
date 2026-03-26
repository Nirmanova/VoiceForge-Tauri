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
            "error": "Claude API key is required.",
        }

    # Build user content — multimodal if screenshot provided
    if screenshot_base64:
        user_content = [
            {"type": "image", "source": {
                "type": "base64",
                "media_type": "image/jpeg",
                "data": screenshot_base64,
            }},
            {"type": "text", "text": text},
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
            "https://api.anthropic.com/v1/messages",
            max_retries=max_retries,
            headers={
                "x-api-key": api_key,
                "anthropic-version": "2023-06-01",
                "content-type": "application/json",
            },
            json={
                "model": model,
                "max_tokens": 4096,
                "system": system_prompt,
                "messages": [{"role": "user", "content": user_content}],
            },
        )
    finally:
        if owns_client:
            await client.aclose()

    if resp.status_code != 200:
        raise Exception(f"Claude API error: {resp.status_code} - {resp.text}")

    result = resp.json()
    processed = ""
    for block in result.get("content", []):
        if block.get("type") == "text":
            processed += block.get("text", "")

    usage = result.get("usage", {})
    return {
        "processed_text": processed,
        "usage": {
            "prompt_tokens": usage.get("input_tokens", 0),
            "completion_tokens": usage.get("output_tokens", 0),
        },
    }


async def stream_chat_completion(
    messages: list[dict],
    system: str,
    model: str,
    api_key: str,
    timeout: int = 120,
    client: httpx.AsyncClient | None = None,
):
    """Stream Claude messages API; yields (text_delta, usage_or_none). Final yield is ('', usage)."""
    api_key = (api_key or "").strip()
    if not api_key:
        raise ValueError("Claude API key is required.")

    owns_client = client is None
    if owns_client:
        client = httpx.AsyncClient(timeout=timeout)
    try:
        async with client.stream(
            "POST",
            "https://api.anthropic.com/v1/messages",
            headers={
                "x-api-key": api_key,
                "anthropic-version": "2023-06-01",
                "content-type": "application/json",
            },
            json={
                "model": model,
                "max_tokens": 4096,
                "system": system,
                "messages": messages,
                "stream": True,
            },
        ) as resp:
            if resp.status_code != 200:
                body = await resp.aread()
                raise Exception(f"Claude API error: {resp.status_code} - {body.decode()}")
            usage = None
            buf = ""
            async for chunk in resp.aiter_bytes():
                if not chunk:
                    continue
                buf += chunk.decode("utf-8", errors="replace")
                while "\n\n" in buf:
                    block, buf = buf.split("\n\n", 1)
                    line = block.strip()
                    if not line.startswith("data:"):
                        continue
                    raw = line[5:].strip()
                    if raw == "[DONE]":
                        break
                    try:
                        evt = json.loads(raw)
                    except json.JSONDecodeError:
                        continue
                    et = evt.get("type")
                    if et == "content_block_delta":
                        delta = evt.get("delta") or {}
                        if delta.get("type") == "text_delta" and delta.get("text"):
                            yield delta["text"], None
                    elif et == "message_delta":
                        u = evt.get("usage") or {}
                        if u:
                            usage = {
                                "prompt_tokens": u.get("input_tokens", 0),
                                "completion_tokens": u.get("output_tokens", 0),
                            }
            if usage is None:
                usage = {}
            yield "", usage
    finally:
        if owns_client:
            await client.aclose()
