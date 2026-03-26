"""
Command Mode — lightweight voice-command text transformation.

Single STT provider → single LLM call → return transformed text.
Does NOT use PRISM prompts, multi-provider merge, corrections, or snippets.
"""

import logging
from services.prism_llm import call_prism_llm
from services.stt import (
    sarvam, elevenlabs, openai_stt, gemini_stt, groq_stt,
    local_whisper, indic_whisper, assemblyai_stt, deepgram,
)

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# System prompt for the command-mode LLM call
# ---------------------------------------------------------------------------

COMMAND_SYSTEM_PROMPT = """\
<role>
Text editor executing voice commands on existing text.
Output ONLY the transformed text. Never converse, explain, or acknowledge.
If the command is unclear or you cannot execute it, return the target text unchanged.
</role>

<rules>
- You receive TARGET TEXT and a spoken COMMAND from the user.
- Apply the command to the target text and return ONLY the result.
- Preserve formatting structure (paragraphs, lists, line breaks) unless the command explicitly changes it.
- Indian context: preserve ₹ symbols, lakh/crore formatting, Indian professional terms (GST, TDS, PAN, ITR, GSTR, challan, etc.).
- If target text is empty and the command is generative ("write a...", "draft a..."), generate the requested content.
- NEVER wrap output in quotes, code blocks, or markdown formatting unless the command specifically asks for it.
- NEVER add preamble like "Here's the revised text:" — output the text directly.
</rules>

<supported-commands>
TONE/STYLE: "make this more formal/casual/professional/friendly", "rewrite for [audience]", "make shorter/concise/longer/detailed", "simplify"
TRANSLATION: "translate to Hindi/Marathi/English", "convert to Hinglish"
FORMATTING: "bold [X]", "make this a list/bullet points/numbered list", "format as email"
EDITING: "fix grammar/spelling", "remove last sentence/paragraph", "change [X] to [Y]", "add [X] at beginning/end", "split into paragraphs", "combine into one paragraph"
GENERATION: "reply to this", "summarize", "write a follow-up", "draft a response saying [X]"
</supported-commands>"""


# ---------------------------------------------------------------------------
# Provider dispatch table (mirrors routers/stt.py)
# ---------------------------------------------------------------------------

_STT_PROVIDERS = {
    "sarvam": sarvam,
    "elevenlabs": elevenlabs,
    "openai": openai_stt,
    "gemini": gemini_stt,
    "groq": groq_stt,
    "local_whisper": local_whisper,
    "indic_whisper": indic_whisper,
    "assemblyai": assemblyai_stt,
    "deepgram": deepgram,
}


def build_command_user_message(
    target_text: str,
    command: str,
    app_context: str = "",
) -> str:
    """Build the structured user message for the command-mode LLM call."""
    parts = [
        f"<target-text>\n{target_text}\n</target-text>",
        f"\n<command>\n{command}\n</command>",
    ]
    if app_context:
        parts.append(f"\n<app-context>\n{app_context}\n</app-context>")
    return "".join(parts)


async def transcribe_command(
    audio_path: str,
    provider: str,
    model: str,
    language: str,
    api_key: str,
    timeout: int = 15,
) -> str:
    """Transcribe command audio using a single STT provider. Returns transcript string."""
    module = _STT_PROVIDERS.get(provider)
    if module is None:
        raise ValueError(f"Unknown STT provider for command mode: {provider}")

    logger.info("[CommandMode] Transcribing with %s / %s", provider, model)
    result = await module.transcribe(
        audio_path=audio_path,
        model=model,
        language=language,
        api_key=api_key,
        dictionary=[],
        timeout=timeout,
        stt_hint_prompt="",
    )

    if result.get("error"):
        raise RuntimeError(f"STT error ({provider}): {result['error']}")

    transcript = (result.get("transcript") or "").strip()
    if not transcript:
        raise RuntimeError("STT returned empty transcript")

    logger.info("[CommandMode] Transcribed command: %s", transcript[:120])
    return transcript


async def execute_command(
    audio_path: str,
    target_text: str,
    app_context: str,
    stt_provider: str,
    stt_model: str,
    stt_language: str,
    stt_api_key: str,
    llm_provider: str,
    llm_model: str,
    llm_api_key: str,
) -> dict:
    """
    Full command-mode pipeline:
      1. Transcribe the spoken command (single STT provider).
      2. Call LLM with command system prompt + target text.
      3. Return {"result": str, "command": str, "success": bool}.
    """
    # 1. Transcribe
    command_text = await transcribe_command(
        audio_path=audio_path,
        provider=stt_provider,
        model=stt_model,
        language=stt_language,
        api_key=stt_api_key,
    )

    # 2. Build user message & call LLM
    user_message = build_command_user_message(target_text, command_text, app_context)
    logger.info("[CommandMode] Calling LLM (%s / %s)", llm_provider, llm_model)

    transformed = await call_prism_llm(
        provider=llm_provider,
        api_key=llm_api_key,
        system_prompt=COMMAND_SYSTEM_PROMPT,
        user_message=user_message,
        model=llm_model or None,
    )

    if not transformed:
        logger.warning("[CommandMode] LLM returned empty result, falling back to target text")
        transformed = target_text

    logger.info("[CommandMode] Result length: %d chars", len(transformed))
    return {
        "result": transformed,
        "command": command_text,
        "success": True,
    }
