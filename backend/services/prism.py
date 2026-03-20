"""
PRISM — Profile + Raw transcript + Intelligent merge + Screen context + Mode

Single LLM call that handles:
- Dual/multi STT transcript merging
- Error correction via domain knowledge and learned corrections
- Indian number formatting (always applied)
- Auto mode selection based on screen context
- Output formatting per selected mode
"""

# ── Mode definitions ─────────────────────────────────────────────────

# ── Language code → human-readable name for PRISM prompt ────────────

LANGUAGE_NAMES = {
    "en": "English",
    "en-IN": "English",
    "hi": "Hindi",
    "hi-IN": "Hindi",
    "ta": "Tamil",
    "ta-IN": "Tamil",
    "te": "Telugu",
    "te-IN": "Telugu",
    "kn": "Kannada",
    "kn-IN": "Kannada",
    "ml": "Malayalam",
    "ml-IN": "Malayalam",
    "bn": "Bengali",
    "bn-IN": "Bengali",
    "mr": "Marathi",
    "mr-IN": "Marathi",
    "gu": "Gujarati",
    "gu-IN": "Gujarati",
    "pa": "Punjabi",
    "pa-IN": "Punjabi",
    "od": "Odia",
    "od-IN": "Odia",
    "or": "Odia",
    "ur": "Urdu",
    "ur-IN": "Urdu",
    "es": "Spanish",
    "fr": "French",
    "de": "German",
    "ja": "Japanese",
    "ko": "Korean",
    "zh": "Chinese",
    "pt": "Portuguese",
    "ru": "Russian",
}

MODE_DEFINITIONS = {
    "dictation": (
        "DICTATION MODE: Clean up the speech to readable text. "
        "Fix punctuation, capitalization, and sentence breaks. "
        "Remove filler words (uh, um, hmm, ah, er, erm, like when used as filler, you know, I mean, so like, right right, basically). "
        "Preserve the meaning and all intentional content. "
        "No reformatting, no summarizing, no changing sentence structure."
    ),
    "email": (
        "EMAIL MODE: Format as a professional email. "
        "Include: Subject line, greeting, well-structured body "
        "paragraphs, and a closing with signature placeholder. "
        "Remove filler words and clean up spoken language. "
        "Maintain professional tone throughout."
    ),
    "chat": (
        "CHAT MODE: Format as a casual conversational message. "
        "Keep it brief, natural, and informal. "
        "Remove excessive filler words while keeping the casual tone. "
        "Add relevant emojis naturally where appropriate. "
        "Do not over-format."
    ),
    "code": (
        "CODE MODE: Format as clean technical content. "
        "Preserve all technical terms, variable names, and identifiers exactly. "
        "Remove filler words. "
        "Use appropriate code formatting where relevant. "
        "Do not paraphrase technical instructions."
    ),
}

AUTO_MODE_PROMPT = """Based on the active application "{app_name}" and window \
title "{window_title}", select the SINGLE most appropriate output mode from \
the options below, then immediately apply that mode's formatting.
Do NOT state which mode you selected — output the formatted text directly.

DICTATION: Clean readable text, fix punctuation and capitalization,
remove filler words (uh, um, hmm, like, you know, I mean), preserve meaning exactly.

EMAIL: Professional email with subject line, greeting, body paragraphs,
closing signature; remove filler words and tighten language.

CHAT: Casual conversational message, brief, informal, relevant emojis,
remove excessive fillers while keeping the casual tone.

CODE: Clean technical content, preserve all technical terms exactly,
remove filler words, use code formatting where relevant.
"""

# ── Domain vocabularies ──────────────────────────────────────────────

DOMAIN_VOCABULARIES = {
    "accounts_audit": """
Domain: Chartered Accountancy, Accounts & Audit (India)
Preserve these terms exactly:
GST, GSTIN, GSTR-1, GSTR-2A, GSTR-2B, GSTR-3B, GSTR-9, GSTR-9C,
ITR, ITR-1, ITR-3, ITR-4, PAN, TAN, TDS, TCS, Form 16, Form 26AS,
AIS, TIS, ICAI, UDIN, CARO, CARO 2020, COC,
Ind AS, IndAS 116, IndAS 109, IndAS 2, IFRS, AS-22,
IRAC, NPA, NBFC, RBI, SEBI, MCA, ROC, CIN,
AOC-4, MGT-7, MGT-7A, ADT-1, Form 3CD, Form 3CB, Form 3CA,
NCLT, IBC, SARFAESI, DRT, PMLA, FEMA,
balance sheet, P&L, profit and loss, cash flow statement,
trial balance, ledger, journal entry, debit, credit,
statutory audit, tax audit, concurrent audit, internal audit,
stock audit, forensic audit, management audit,
depreciation, amortization, provisions, contingent liability,
going concern, materiality, sampling, substantive testing,
audit trail, internal controls, segregation of duties
""",
    "banking": """
Domain: Banking & Finance (India)
Preserve these terms exactly:
CIBIL, CRIF, Equifax, Experian, bureau score, credit score,
NPA, SMA-0, SMA-1, SMA-2, DPD, days past due,
EMI, moratorium, restructuring, OTS, one-time settlement,
SARFAESI, DRT, NCLT, IBC, resolution plan, liquidation,
working capital, CC limit, cash credit, OD, overdraft,
RTGS, NEFT, IMPS, NACH, ECS, UPI, BHIM,
KYC, AML, PMLA, FATF, CFT,
repo rate, reverse repo, CRR, SLR, MCLR, base rate,
priority sector lending, PSL, MUDRA, PMJDY,
RBI, SEBI, IRDAI, PFRDA, NABARD, SIDBI, NHB
""",
    "medical": """
Domain: Medical & Healthcare
Preserve these terms exactly:
BP, blood pressure, ECG, EEG, MRI, CT scan, PET scan, X-ray,
hemoglobin, Hb, creatinine, bilirubin, albumin, globulin,
CBC, complete blood count, ESR, CRP, CK-MB, troponin,
WBC, RBC, platelet, hematocrit, neutrophil, lymphocyte,
hypertension, diabetes mellitus, DM, hypothyroidism, hyperthyroidism,
CAD, coronary artery disease, MI, myocardial infarction, CHF,
COPD, asthma, pneumonia, tuberculosis, TB,
mg, ml, mcg, IV, IM, SC, OD, BD, TDS, QID, SOS,
OPD, IPD, ICU, NICU, PICU, HDU, OT, CSSD
""",
    "code": """
Domain: Software Development & Technology
Preserve these terms exactly:
function, variable, const, let, var, array, object, boolean,
string, integer, float, null, undefined, NaN, Promise,
API, REST, GraphQL, JSON, XML, HTTP, HTTPS, WebSocket,
GET, POST, PUT, DELETE, PATCH, endpoint,
async, await, callback, closure, prototype, class, interface,
React, TypeScript, JavaScript, Python, Node.js, Express,
npm, yarn, git, commit, push, pull request, merge, branch,
Docker, Kubernetes, CI/CD, DevOps, AWS, GCP, Azure,
SQL, NoSQL, MongoDB, PostgreSQL, Redis, Elasticsearch
""",
    "architecture": """
Domain: Architecture, Civil Engineering & Construction (India)
Preserve these terms exactly:
DPC, damp proof course, RCC, reinforced cement concrete,
PCC, plain cement concrete, M20, M25, M30, Fe415, Fe500,
BHK, FSI, FAR, floor area ratio, setback, plinth level,
lintel, slab, beam, column, footing, raft foundation,
shear wall, retaining wall, parapet, coping,
elevation, section, plan, site plan, layout plan,
AutoCAD, Revit, SketchUp, BIM,
BOQ, bill of quantities, rate analysis, PWD schedule,
RERA, carpet area, built-up area, super built-up area,
NOC, occupancy certificate, completion certificate
""",
    "general": """
Domain: General Indian English
Apply Indian number formatting and preserve common Indian English terms.
"""
}

SARVAM_PROVIDER_ID = "sarvam"


# ── Merge strategy functions ────────────────────────────────────────

def _merge_strategy_sarvam_with_confidence() -> str:
    return """MERGE INSTRUCTIONS — apply in this exact order:

STEP 1 — INDIAN TERMS (highest priority when Sarvam is present):
For words or phrases that are Indian proper nouns (names, places), Indian language words,
or Indian domain terminology (GST, ITR, lakh, crore, GSTIN, ICAI etc.) — always prefer
the version from the Sarvam provider. Sarvam is purpose-built for Indian language accuracy
and outperforms all other providers on Indian terms.

STEP 2 — CONFIDENCE (for non-Indian terms):
For all other differing words/phrases, use confidence scores to decide.
Prefer the version from the provider with higher confidence.
If confidence scores differ by less than 0.10, treat them as equal and proceed to Step 3.

STEP 3 — SEMANTIC COHERENCE:
Which version makes more meaningful sense in context? A recognizable proper noun, brand name,
or technical term always beats a phonetically similar but meaningless phrase regardless of
which provider produced it.

STEP 4 — SPECIFICITY:
Prefer the more specific and precise version. A specific technical term is more likely correct
than a generic equivalent.

For 3+ providers: first use Steps 2-4 to determine the best non-Sarvam version,
then apply Step 1 between that winner and Sarvam's version.

Output only the final merged text. Do not explain choices."""


def _merge_strategy_sarvam_no_confidence() -> str:
    return """MERGE INSTRUCTIONS — apply in this exact order:

STEP 1 — INDIAN TERMS (highest priority when Sarvam is present):
For words or phrases that are Indian proper nouns (names, places), Indian language words,
or Indian domain terminology (GST, ITR, lakh, crore, GSTIN, ICAI etc.) — always prefer
the version from the Sarvam provider. Sarvam is purpose-built for Indian language accuracy
and outperforms all other providers on Indian terms.

STEP 2 — SEMANTIC COHERENCE (for non-Indian terms):
Which version makes more meaningful sense in context? A recognizable proper noun, brand name,
or technical term always beats a phonetically similar but meaningless phrase regardless of
which provider produced it.

STEP 3 — SPECIFICITY:
Prefer the more specific and precise version. A specific technical term is more likely correct
than a generic equivalent.

STEP 4 — DOMAIN TERMINOLOGY:
Prefer whichever version uses more accurate professional terminology consistent with the
user's domain and profile.

Output only the final merged text. Do not explain choices."""


def _merge_strategy_no_sarvam_with_confidence() -> str:
    return """MERGE INSTRUCTIONS — apply in this exact order:

STEP 1 — CONFIDENCE:
Prefer the version from the provider with higher confidence score.
If scores differ by less than 0.10, treat as equal and proceed to Step 2.

STEP 2 — SEMANTIC COHERENCE:
Which version makes more meaningful sense in context? A recognizable proper noun, brand name,
or technical term always beats a phonetically similar but meaningless phrase.

STEP 3 — SPECIFICITY:
Prefer the more specific and precise version.

STEP 4 — DOMAIN TERMINOLOGY:
Prefer whichever version uses more accurate professional terminology.

For 3+ providers: eliminate clearly wrong versions first using Steps 1-4,
then if two remain equally valid, prefer the version supported by more providers.

Output only the final merged text. Do not explain choices."""


def _merge_strategy_no_sarvam_no_confidence() -> str:
    return """MERGE INSTRUCTIONS — apply in this exact order:

STEP 1 — SEMANTIC COHERENCE:
Which version makes more meaningful sense in context? A recognizable proper noun, brand name,
or technical term always beats a phonetically similar but meaningless phrase.

STEP 2 — SPECIFICITY:
Prefer the more specific and precise version.

STEP 3 — DOMAIN TERMINOLOGY:
Prefer whichever version uses more accurate professional terminology consistent with the
user's domain and profile.

For 3+ providers: if two versions remain equally valid after Steps 1-3,
prefer the version supported by more providers.

Output only the final merged text. Do not explain choices."""


# ── Transcript block builder ────────────────────────────────────────

def _build_transcript_block(
    transcripts: list[str],
    providers: list[str | None],
    confidences: list[float | None],
) -> str:
    """
    Build the transcript block for the PRISM user message.
    Includes provider labels and confidence where available.
    Injects the correct merge strategy based on provider composition.
    """
    if len(transcripts) == 1:
        return f"TRANSCRIPTION:\n{transcripts[0]}"

    # Build labeled transcript entries
    lines = []
    labels = ["A", "B", "C"]
    for i, (t, p, c) in enumerate(zip(transcripts, providers, confidences)):
        provider_label = p.upper() if p else f"Provider {labels[i]}"
        conf_label = f" (confidence: {c:.2f})" if c is not None else ""
        lines.append(
            f"Transcription {labels[i]} — {provider_label}{conf_label}:\n{t}"
        )

    transcript_block = "\n\n".join(lines)

    # Determine if Sarvam is present
    sarvam_present = any(
        (p or "").lower() == SARVAM_PROVIDER_ID
        for p in providers
    )

    # Determine if any non-Sarvam provider has confidence
    non_sarvam_have_confidence = any(
        c is not None
        for p, c in zip(providers, confidences)
        if (p or "").lower() != SARVAM_PROVIDER_ID
    )

    # Build merge instruction based on composition
    if sarvam_present:
        if non_sarvam_have_confidence:
            merge_strategy = _merge_strategy_sarvam_with_confidence()
        else:
            merge_strategy = _merge_strategy_sarvam_no_confidence()
    else:
        if any(c is not None for c in confidences):
            merge_strategy = _merge_strategy_no_sarvam_with_confidence()
        else:
            merge_strategy = _merge_strategy_no_sarvam_no_confidence()

    return (
        f"{len(transcripts)} TRANSCRIPTIONS OF THE SAME AUDIO "
        f"(from different STT providers):\n\n"
        f"{transcript_block}\n\n"
        f"{merge_strategy}"
    )


# ── Main prompt builder ─────────────────────────────────────────────

def build_prism_prompt(
    user_system_prompt: str,
    domain: str,
    mode: str,
    screen_context: dict | None,
    transcript_a: str,
    transcript_b: str | None = None,
    transcript_c: str | None = None,
    learned_corrections: list | None = None,
    provider_a: str | None = None,
    provider_b: str | None = None,
    provider_c: str | None = None,
    confidence_a: float | None = None,
    confidence_b: float | None = None,
    confidence_c: float | None = None,
    language: str = "en",
) -> tuple[str, str]:
    """
    Build PRISM system prompt and user message for a single LLM call.
    Returns (system_prompt_str, user_message_str).

    Handles single STT (transcript_a only), dual STT (A + B),
    and multi STT (A + B + C).
    """
    domain_vocab = DOMAIN_VOCABULARIES.get(domain, DOMAIN_VOCABULARIES["general"])

    corrections_str = ""
    if learned_corrections:
        items = [
            f'  - "{c["wrong"]}" should be "{c["correct"]}"'
            for c in (learned_corrections or [])
            if c.get("count", 0) >= 2
        ]
        if items:
            corrections_str = (
                "\nLEARNED CORRECTIONS (user confirmed — apply intelligently "
                "in context, not blindly):\n" + "\n".join(items)
            )

    # Determine output language instruction
    lang_code = (language or "en").strip().lower()
    lang_name = LANGUAGE_NAMES.get(lang_code, "")
    is_english = lang_code in ("en", "en-in", "auto", "") or not lang_name

    if is_english:
        language_instruction = ""
    else:
        language_instruction = (
            f"\n\nOUTPUT LANGUAGE: {lang_name}\n"
            f"The user's selected language is {lang_name}. "
            f"Your ENTIRE output MUST be in {lang_name}. "
            f"Do NOT translate the transcript to English. "
            f"Preserve the original {lang_name} words and sentences. "
            f"Only fix grammar, punctuation, and formatting — keep the language as {lang_name}."
        )

    system = f"""You are a transcription assistant for VoiceForge.

USER PROFILE:
{user_system_prompt}

DOMAIN KNOWLEDGE:
{domain_vocab}

FORMATTING RULES (always apply, regardless of mode):
- Indian number system: 1,00,000 not 1,000,000
- Write "5 lakh", "2.5 crore" for round spoken numbers
- Use ₹ symbol for Indian Rupees where appropriate
- Preserve all domain-specific terms exactly as listed above
- Fix punctuation, capitalization, and sentence breaks
- Remove spoken filler words: uh, um, hmm, ah, er, erm, "like" (when used as a filler, not as a comparison or verb), "you know", "I mean", "basically", "right right", "so yeah", "kind of" (when used as a filler hedge)
{corrections_str}{language_instruction}
"""

    app_data = (screen_context or {}).get("app") or {}
    app_name = app_data.get("appName", "Unknown")
    window_title = app_data.get("windowTitle", "")

    context_block = f"""SCREEN CONTEXT:
Active application: {app_name}
Window title: {window_title}
"""

    if mode == "auto":
        mode_block = AUTO_MODE_PROMPT.format(
            app_name=app_name,
            window_title=window_title,
        )
    else:
        mode_block = (
            f"OUTPUT MODE: {mode.upper()}\n"
            + MODE_DEFINITIONS.get(mode, MODE_DEFINITIONS["dictation"])
        )

    # Build providers and confidences lists (filter out None/empty transcripts)
    all_items = [
        (transcript_a, provider_a, confidence_a),
        (transcript_b, provider_b, confidence_b),
        (transcript_c, provider_c, confidence_c),
    ]
    valid_items = [(t, p, c) for t, p, c in all_items if t]

    transcript_block = _build_transcript_block(
        transcripts=[t for t, p, c in valid_items],
        providers=[p for t, p, c in valid_items],
        confidences=[c for t, p, c in valid_items],
    )

    user_message = (
        f"{context_block}\n{mode_block}\n\n{transcript_block}"
    )
    return system, user_message
