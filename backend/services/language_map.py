"""
Auto-map language codes between STT providers.

Sarvam uses: hi-IN, en-IN, ta-IN, te-IN, kn-IN, ml-IN, bn-IN, mr-IN, gu-IN, pa-IN, od-IN, ur-IN
OpenAI uses: en, hi, ta, te, kn, ml, bn, mr, gu, pa, ur, auto
ElevenLabs uses: en, hi, auto
Gemini uses: en, hi, auto
"""

PROVIDER_LANGUAGE_MAP = {
    "sarvam": {
        "en": "en-IN",
        "hi": "hi-IN",
        "ta": "ta-IN",
        "te": "te-IN",
        "kn": "kn-IN",
        "ml": "ml-IN",
        "bn": "bn-IN",
        "mr": "mr-IN",
        "gu": "gu-IN",
        "pa": "pa-IN",
        "od": "od-IN",
        "ur": "ur-IN",
        "auto": "hi-IN",
    },
    "openai": {
        "en-IN": "en",
        "hi-IN": "hi",
        "ta-IN": "ta",
        "te-IN": "te",
        "kn-IN": "kn",
        "ml-IN": "ml",
        "bn-IN": "bn",
        "mr-IN": "mr",
        "gu-IN": "gu",
        "pa-IN": "pa",
        "od-IN": "or",
        "ur-IN": "ur",
    },
    "elevenlabs": {
        "en-IN": "en",
        "hi-IN": "hi",
        "ta-IN": "auto",
        "te-IN": "auto",
        "kn-IN": "auto",
        "ml-IN": "auto",
        "bn-IN": "auto",
        "mr-IN": "auto",
        "gu-IN": "auto",
        "pa-IN": "auto",
        "od-IN": "auto",
        "ur-IN": "auto",
    },
    "gemini": {
        "en-IN": "en",
        "hi-IN": "hi",
        "ta-IN": "auto",
        "te-IN": "auto",
        "kn-IN": "auto",
        "ml-IN": "auto",
        "bn-IN": "auto",
        "mr-IN": "auto",
        "gu-IN": "auto",
        "pa-IN": "auto",
        "od-IN": "auto",
        "ur-IN": "auto",
    },
    "deepgram": {
        "en-IN": "en",
        "hi-IN": "hi",
        "ta-IN": "auto",
        "te-IN": "auto",
        "kn-IN": "auto",
        "ml-IN": "auto",
        "bn-IN": "auto",
        "mr-IN": "auto",
        "gu-IN": "auto",
        "pa-IN": "auto",
        "od-IN": "auto",
        "ur-IN": "auto",
    },
}


def map_language(source_provider: str, source_language: str, target_provider: str) -> str:
    """
    Convert a language code from source_provider's format to target_provider's format.

    Examples:
        map_language("sarvam", "en-IN", "openai") → "en"
        map_language("openai", "en", "sarvam") → "en-IN"
        map_language("openai", "hi", "sarvam") → "hi-IN"
    """
    if source_provider == target_provider:
        return source_language

    if source_language == "auto":
        return "auto"

    target_map = PROVIDER_LANGUAGE_MAP.get(target_provider, {})
    if source_language in target_map:
        return target_map[source_language]

    source_map = PROVIDER_LANGUAGE_MAP.get(source_provider, {})
    if source_language in source_map:
        canonical = source_map[source_language]
        if canonical in target_map:
            return target_map[canonical]

    if target_provider == "sarvam" and len(source_language) <= 3:
        sarvam_code = f"{source_language}-IN"
        valid = ["hi-IN", "en-IN", "ta-IN", "te-IN", "kn-IN", "ml-IN", "bn-IN", "mr-IN", "gu-IN", "pa-IN", "od-IN", "ur-IN"]
        if sarvam_code in valid:
            return sarvam_code

    if target_provider != "sarvam" and "-" in source_language:
        return source_language.split("-")[0]

    return source_language
