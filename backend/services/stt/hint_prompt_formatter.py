"""
hint_prompt_formatter.py
========================
Formats the user's raw stt_hint_prompt into the optimal format for each
STT provider based on how that provider actually uses the prompt field.

Provider behaviour summary:
  Whisper decoder (Groq, OpenAI):
    prompt= is fed as a fake prior transcript to bias the decoder.
    Must look like natural speech. Limit: 800 chars.

  Whisper local (local_whisper):
    initial_prompt= same mechanism but hard 224-char limit.
    User vocab takes priority. Formatter pre-truncates at 220 chars.

  Instruction-style (Gemini, AssemblyAI):
    Real instruction/directive field. Explicit rules work here.
    Gemini limit: 1500 chars.
    AssemblyAI limit: 2000 chars (assemblyai_stt.py truncates at [:2000]).

  No prompt support (Sarvam, ElevenLabs, IndicWhisper):
    Always return "".
"""

# ---------------------------------------------------------------------------
# Provider classification
# ---------------------------------------------------------------------------

# Whisper decoder mechanism — fake prior transcript style
WHISPER_CLOUD_PROVIDERS = {"groq", "openai"}

# Same Whisper mechanism but 224-char hard limit
WHISPER_LOCAL_PROVIDERS = {"local_whisper"}

# Instruction-style prompt fields (SpeechLLM / real instruction field)
# AssemblyAI: Universal-3-Pro SpeechLLM, instruction-style, 2000-char limit
# Gemini: base_instruction field, instruction-style, 1500-char limit
INSTRUCTION_PROVIDERS = {"gemini", "assemblyai"}

# No effective prompt support — always return ""
UNSUPPORTED_PROVIDERS = {"sarvam", "elevenlabs", "indic_whisper"}

# Per-provider character limits for instruction-style providers
INSTRUCTION_CHAR_LIMITS = {
    "gemini": 1500,
    "assemblyai": 2000,
}

# ---------------------------------------------------------------------------
# Base content — injected regardless of user's custom hint
# ---------------------------------------------------------------------------

# For Whisper-based cloud providers (Groq, OpenAI):
# Must look like a real transcript — this is fed as prior decoder context.
# Contains Indian CA vocabulary in natural sentence form.
WHISPER_BASE_TRANSCRIPT = (
    "Transcribe only spoken words. Do not add parenthetical sound tags. "
    "The GSTIN is 27AABCU9603R1ZX and the PAN is AABCU9603R. "
    "TDS under Section 194C was deducted at 1%. "
    "The ITR was filed on the income tax portal before the due date. "
    "GST liability for the quarter was twelve lakh fifty thousand rupees. "
    "The MCA portal shows the DIN and CIN of the director. "
    "UDIN was generated on the ICAI portal for the audit report."
)

# For Gemini (base_instruction field — real instruction):
GEMINI_BASE_INSTRUCTION = (
    "You are transcribing speech from an Indian Chartered Accountant. "
    "Preserve these regulatory terms exactly as spoken, do not alter spelling: "
    "GSTIN, PAN, TDS, ITR, GST, MCA, NCLT, SEBI, RBI, FEMA, IBC, "
    "DIN, CIN, UDIN, ICAI, NIFTY, SENSEX, NPA, IRAC, CIBIL, DPD. "
    "Use Indian number formatting: lakh, crore, not million or billion. "
    "Do not translate Hindi or Marathi words — transcribe them phonetically. "
    "Do not add punctuation or filler words that were not spoken. "
    "Do not include parenthetical descriptions of background sounds, music, or noise. "
    "Preserve brand names, company names, and proper nouns exactly."
)

# For AssemblyAI (Universal-3-Pro SpeechLLM — instruction-style):
# Per AssemblyAI docs: "prompting is more instructional than contextual —
# the model responds best to explicit formatting rules and behavioral instructions"
ASSEMBLYAI_BASE_INSTRUCTION = (
    "You are transcribing speech from an Indian Chartered Accountant. "
    "Formatting rules: "
    "1. Preserve all regulatory abbreviations exactly: "
    "GSTIN, PAN, TDS, ITR, GST, MCA, NCLT, SEBI, RBI, FEMA, IBC, "
    "DIN, CIN, UDIN, ICAI, NPA, IRAC, CIBIL, DPD. "
    "2. Use Indian number formatting: lakh and crore, never million or billion. "
    "3. Do not translate Hindi or Marathi words — transcribe phonetically. "
    "4. Do not add words, filler phrases, or punctuation not spoken. "
    "5. Do not output parenthetical sound or music labels (e.g. (applause), (traffic)). "
    "6. Preserve proper nouns, company names, and brand names exactly as spoken."
)

# For Local Whisper — compact fallback when user provides no custom hint.
# Must fit within 224 chars. This is a comma list, not a sentence.
LOCAL_WHISPER_FALLBACK = (
    "GSTIN, PAN, TDS, ITR, GST, MCA, UDIN, ICAI, "
    "lakh, crore, Section 194C, DIN, CIN, NCLT, SEBI, "
    "spoken words only, no sound effect captions"
)  # compact; local_whisper truncates at 220


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

def format_hint_prompt(raw_hint: str, provider: str) -> str:
    """
    Format raw_hint into the optimal prompt string for the given provider.

    Args:
        raw_hint: The user's custom vocabulary/context string from VoiceForge
                  settings. May be empty, comma-separated terms, or free-form.
        provider: Lowercase provider key matching PROVIDER_SAMPLE_RATES in stt.py.
                  e.g. "groq", "openai", "gemini", "assemblyai", "sarvam".

    Returns:
        Formatted prompt string ready to pass to the provider.
        Returns "" if the provider does not support a prompt parameter.
    """
    provider = (provider or "").lower().strip()
    raw_hint = (raw_hint or "").strip()

    if provider in UNSUPPORTED_PROVIDERS:
        return ""

    if provider in INSTRUCTION_PROVIDERS:
        return _format_for_instruction_style(raw_hint, provider)

    if provider in WHISPER_CLOUD_PROVIDERS:
        return _format_for_whisper_cloud(raw_hint)

    if provider in WHISPER_LOCAL_PROVIDERS:
        return _format_for_whisper_local(raw_hint)

    # Unknown provider — return raw hint safely truncated
    return raw_hint[:800]


# ---------------------------------------------------------------------------
# Internal formatters
# ---------------------------------------------------------------------------

def _format_for_whisper_cloud(raw_hint: str) -> str:
    """
    Build a fake-transcript-style prompt for Groq and OpenAI.

    Strategy: Start with Indian CA base transcript. If user provided custom
    terms, weave them into a natural sentence appended to the base.
    Sentence style is far more effective than keyword lists for Whisper's
    decoder, which uses this as prior context, not as instructions.
    Truncate to 800 chars (safe margin under the 224-token limit).
    """
    user_sentence = _terms_to_transcript_sentence(raw_hint)
    combined = WHISPER_BASE_TRANSCRIPT
    if user_sentence:
        combined = combined + " " + user_sentence
    return combined[:800]


def _format_for_whisper_local(raw_hint: str) -> str:
    """
    Build a compact prompt for Local Whisper (hard 224-char limit).

    Strategy: User's custom terms have higher value than the base transcript
    because the user knows exactly what vocabulary appears in their recording.
    If user provided nothing, fall back to the standard CA term compact list.
    Pre-truncate at 220 chars (local_whisper.py also truncates at 224 — two
    layers of defence).
    """
    if not raw_hint:
        return LOCAL_WHISPER_FALLBACK[:220]

    terms = [t.strip() for t in raw_hint.split(",") if t.strip()]
    if terms:
        compact = ", ".join(terms)
        if len(compact) <= 220:
            return compact
        # Truncate term list to fit — drop terms from the end
        result = ""
        for term in terms:
            candidate = result + (", " if result else "") + term
            if len(candidate) > 220:
                break
            result = candidate
        return result

    # Free-form text — just truncate
    return raw_hint[:220]


def _format_for_instruction_style(raw_hint: str, provider: str) -> str:
    """
    Build an instruction-style prompt for Gemini and AssemblyAI.

    Both providers use their prompt field as a real instruction/directive field.
    Strategy: Start with provider-specific base instructions, then append
    user's custom terms as an explicit "also preserve" directive.

    Char limits:
      Gemini:     1500 chars
      AssemblyAI: 2000 chars (assemblyai_stt.py already truncates at [:2000])
    """
    char_limit = INSTRUCTION_CHAR_LIMITS.get(provider, 1500)

    if provider == "gemini":
        base = GEMINI_BASE_INSTRUCTION
    elif provider == "assemblyai":
        base = ASSEMBLYAI_BASE_INSTRUCTION
    else:
        base = GEMINI_BASE_INSTRUCTION  # safe fallback for future providers

    if raw_hint:
        terms = [t.strip() for t in raw_hint.split(",") if t.strip()]
        if terms:
            user_directive = (
                " Additionally, preserve these specific terms exactly as spoken: "
                + ", ".join(terms) + "."
            )
        else:
            user_directive = f" Additional context: {raw_hint}"
        return (base + user_directive)[:char_limit]

    return base[:char_limit]


def _terms_to_transcript_sentence(raw_hint: str) -> str:
    """
    Convert a comma-separated term list or free-form text into a sentence
    that looks like a natural transcript fragment. Used only for Whisper
    cloud providers where the prompt must look like prior speech.

    "GSTIN, Form 16, advance tax" becomes:
    "The discussion covered GSTIN, Form 16, and advance tax."

    If raw_hint looks like prose (has spaces, few commas), return it as-is.
    """
    if not raw_hint:
        return ""

    # If it looks like free-form prose, use it directly
    if " " in raw_hint and raw_hint.count(",") <= 1:
        return raw_hint.strip()

    # Comma-separated terms — build a natural sentence
    terms = [t.strip() for t in raw_hint.split(",") if t.strip()]
    if not terms:
        return ""
    if len(terms) == 1:
        return f"The discussion covered {terms[0]}."
    if len(terms) == 2:
        return f"The discussion covered {terms[0]} and {terms[1]}."
    return (
        "The discussion covered "
        + ", ".join(terms[:-1])
        + f", and {terms[-1]}."
    )
