import httpx
from services.http_utils import request_with_retry


async def process(text: str, model: str, system_prompt: str, api_key: str, timeout: int = 30):
    api_key = (api_key or "").strip()
    if not api_key:
        return {
            "processed_text": text,
            "usage": None,
            "error": "Claude API key is required.",
        }

    async with httpx.AsyncClient(timeout=timeout) as client:
        resp = await request_with_retry(client, "post",
            "https://api.anthropic.com/v1/messages",
            headers={
                "x-api-key": api_key,
                "anthropic-version": "2023-06-01",
                "content-type": "application/json",
            },
            json={
                "model": model,
                "max_tokens": 4096,
                "system": system_prompt,
                "messages": [{"role": "user", "content": text}],
            },
        )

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
