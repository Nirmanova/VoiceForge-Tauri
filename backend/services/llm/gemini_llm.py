import httpx
from services.http_utils import request_with_retry


async def process(text: str, model: str, system_prompt: str, api_key: str, timeout: int = 30):
    api_key = (api_key or "").strip()
    if not api_key:
        return {
            "processed_text": text,
            "usage": None,
            "error": "Gemini API key is required.",
        }

    payload = {
        "contents": [
            {"role": "user", "parts": [{"text": text}]},
        ],
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "generationConfig": {"temperature": 0.1, "maxOutputTokens": 4096},
    }

    async with httpx.AsyncClient(timeout=timeout) as client:
        resp = await request_with_retry(client, "post",
            f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}",
            json=payload,
        )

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
