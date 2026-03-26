"""
PRISM — Profile + Raw transcript + Intelligent merge + Screen context + Mode

Handles:
- Single STT: one combined LLM call (build_prism_prompt)
- Dual/Multi STT: two-pass pipeline (build_merge_prompt → build_format_prompt)
  - Merge Pass: word selection + merge (accuracy-focused, no mode/screen/screenshot)
  - Format Pass: mode formatting (presentation-focused, no merge rules/vocabulary)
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
    "dictation": "DICTATION: Clean text, fix punct/caps/sentences, rm fillers, keep meaning exactly. No reformatting/summarizing.",
    "email": "EMAIL: Professional email — subject+greeting+body+closing. Rm fillers, professional tone.",
    "chat": "CHAT: Casual, brief, informal, add emojis where natural. Rm excess fillers, keep casual tone.",
    "code": "CODE: Clean technical content. Preserve all terms/vars/identifiers exactly. Code formatting where relevant.",
}

AUTO_MODE_PROMPT = """App="{app_name}" Window="{window_title}" — pick ONE mode, apply directly, don't state which:
D=dictation: clean,fix punct/caps,rm fillers,keep meaning
E=email: subject+greeting+body+closing,professional
C=chat: brief,casual,emojis,informal
X=code: preserve tech terms,code format
"""

# ── Domain vocabularies ──────────────────────────────────────────────

DOMAIN_VOCABULARIES = {
    "accounts_audit": """[DOMAIN:CA/Audit(IN)] Preserve exactly:
GST,GSTIN,GSTR-1,GSTR-2A,GSTR-2B,GSTR-3B,GSTR-9,GSTR-9C,
ITR,ITR-1,ITR-3,ITR-4,PAN,TAN,TDS,TCS,Form 16,Form 26AS,
AIS,TIS,ICAI,UDIN,CARO,CARO 2020,COC,
Ind AS,IndAS 116,IndAS 109,IndAS 2,IFRS,AS-22,
IRAC,NPA,NBFC,RBI,SEBI,MCA,ROC,CIN,
AOC-4,MGT-7,MGT-7A,ADT-1,Form 3CD,Form 3CB,Form 3CA,
NCLT,IBC,SARFAESI,DRT,PMLA,FEMA,
balance sheet,P&L,profit and loss,cash flow statement,
trial balance,ledger,journal entry,debit,credit,
statutory/tax/concurrent/internal/stock/forensic/management audit,
depreciation,amortization,provisions,contingent liability,
going concern,materiality,sampling,substantive testing,
audit trail,internal controls,segregation of duties
""",
    "banking": """[DOMAIN:Banking/Finance(IN)] Preserve exactly:
CIBIL,CRIF,Equifax,Experian,bureau score,credit score,
NPA,SMA-0,SMA-1,SMA-2,DPD,days past due,
EMI,moratorium,restructuring,OTS,one-time settlement,
SARFAESI,DRT,NCLT,IBC,resolution plan,liquidation,
working capital,CC limit,cash credit,OD,overdraft,
RTGS,NEFT,IMPS,NACH,ECS,UPI,BHIM,
KYC,AML,PMLA,FATF,CFT,
repo rate,reverse repo,CRR,SLR,MCLR,base rate,
priority sector lending,PSL,MUDRA,PMJDY,
RBI,SEBI,IRDAI,PFRDA,NABARD,SIDBI,NHB
""",
    "medical": """[DOMAIN:Medical] Preserve exactly:
BP,blood pressure,ECG,EEG,MRI,CT scan,PET scan,X-ray,
hemoglobin,Hb,creatinine,bilirubin,albumin,globulin,
CBC,complete blood count,ESR,CRP,CK-MB,troponin,
WBC,RBC,platelet,hematocrit,neutrophil,lymphocyte,
hypertension,diabetes mellitus,DM,hypothyroidism,hyperthyroidism,
CAD,coronary artery disease,MI,myocardial infarction,CHF,
COPD,asthma,pneumonia,tuberculosis,TB,
mg,ml,mcg,IV,IM,SC,OD,BD,TDS,QID,SOS,
OPD,IPD,ICU,NICU,PICU,HDU,OT,CSSD
""",
    "code": """[DOMAIN:Software/Tech] Preserve exactly:
function,variable,const,let,var,array,object,boolean,
string,integer,float,null,undefined,NaN,Promise,
API,REST,GraphQL,JSON,XML,HTTP,HTTPS,WebSocket,
GET,POST,PUT,DELETE,PATCH,endpoint,
async,await,callback,closure,prototype,class,interface,
React,TypeScript,JavaScript,Python,Node.js,Express,
npm,yarn,git,commit,push,pull request,merge,branch,
Docker,Kubernetes,CI/CD,DevOps,AWS,GCP,Azure,
SQL,NoSQL,MongoDB,PostgreSQL,Redis,Elasticsearch
""",
    "architecture": """[DOMAIN:Architecture/Civil(IN)] Preserve exactly:
DPC,damp proof course,RCC,reinforced cement concrete,
PCC,plain cement concrete,M20,M25,M30,Fe415,Fe500,
BHK,FSI,FAR,floor area ratio,setback,plinth level,
lintel,slab,beam,column,footing,raft foundation,
shear wall,retaining wall,parapet,coping,
elevation,section,plan,site plan,layout plan,
AutoCAD,Revit,SketchUp,BIM,
BOQ,bill of quantities,rate analysis,PWD schedule,
RERA,carpet area,built-up area,super built-up area,
NOC,occupancy certificate,completion certificate
""",
    "general": "[DOMAIN:General IN-English] Apply Indian number format, preserve Indian English terms."
}

# ── Transcript block builder ────────────────────────────────────────

def _build_transcript_block(
    transcripts: list[str],
    providers: list[str | None],
    confidences: list[float | None],
) -> str:
    """
    Build the transcript block for the PRISM user message.
    Includes provider labels and confidence where available.
    Merge rules come entirely from user's PRISM Instructions (Settings → Prompts).
    """
    if len(transcripts) == 1:
        return f"[TRANSCRIPT]\n{transcripts[0]}"

    labels = ["A", "B", "C"]
    lines = []
    for i, (t, p, c) in enumerate(zip(transcripts, providers, confidences)):
        lbl = p.upper() if p else f"Provider {labels[i]}"
        conf = f"(conf:{c:.2f})" if c is not None else ""
        lines.append(f"[{labels[i]}:{lbl}{conf}]\n{t}")

    transcript_block = "\n".join(lines)

    return f"{len(transcripts)} STT transcripts (same audio, different providers):\n{transcript_block}\nOutput merged text only."


def _format_user_dictionary_block(entries: list | None) -> str:
    """Short block so PRISM honors the same words sent to STT hint APIs."""
    if not entries:
        return ""
    lines: list[str] = []
    for e in entries[:100]:
        if not isinstance(e, dict):
            continue
        w = (e.get("word") or "").strip()
        if not w:
            continue
        parts = [w]
        pr = (e.get("pronunciation") or "").strip()
        if pr:
            parts.append(f"(say: {pr})")
        ctx = (e.get("context") or "").strip()
        if ctx:
            parts.append(f"[{ctx}]")
        lines.append("  - " + " ".join(parts))
    if not lines:
        return ""
    return (
        "\nCUSTOM VOCABULARY (exact spellings when context fits — same list as STT):\n"
        + "\n".join(lines)
    )


def _resolved_user_profile(user_system_prompt: str) -> str:
    """
    Always send a non-empty profile block to the LLM when PRISM runs.
    Empty Profile settings still get an explicit instruction to follow mode/domain/rules.
    """
    t = (user_system_prompt or "").strip()
    if t:
        return t
    return (
        "(No custom text in VoiceForge Profile → System prompt. "
        "Still apply mode, domain, screen context, learned corrections, and all formatting rules.)"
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
    screenshot_base64: str | None = None,
    mode_system_prompt: str = "",
    user_dictionary: list | None = None,
    prism_instructions: str = "",
    prism_flags: dict | None = None,
) -> tuple[str, str, str | None]:
    """
    Build PRISM system prompt and user message for a single LLM call.
    Returns (system_prompt_str, user_message_str, screenshot_base64_or_none).

    Handles single STT (transcript_a only), dual STT (A + B),
    and multi STT (A + B + C).

    user_dictionary: same entries as STT hint APIs (word, pronunciation, context).
    prism_instructions: optional extra system-level rules from Settings (appended after core PRISM system text).
    prism_flags: granular toggles for individual prompt components (all default to True if missing).
    """
    flags = prism_flags or {}

    # ── Conditionally build each block based on flags ──
    domain_vocab = (
        DOMAIN_VOCABULARIES.get(domain, DOMAIN_VOCABULARIES["general"])
        if flags.get("domainVocabulary", True) else ""
    )

    corrections_str = ""
    if flags.get("learnedCorrections", True) and learned_corrections:
        items = [
            f'  - "{c["wrong"]}" should be "{c["correct"]}"'
            for c in (learned_corrections or [])
            if c.get("count", 0) >= 1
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

    profile_text = (
        _resolved_user_profile(user_system_prompt)
        if flags.get("userProfile", True) else ""
    )
    dict_block = (
        _format_user_dictionary_block(user_dictionary)
        if flags.get("customVocabulary", True) else ""
    )

    # Suppress screenshot if flag is off
    if not flags.get("screenshot", True):
        screenshot_base64 = None

    # Suppress screen context if flag is off
    if not flags.get("screenContext", True):
        screen_context = None

    system = "You are a transcription assistant for VoiceForge.\n"

    # PRISM instructions are merge/word-selection rules — only relevant when multiple transcripts exist
    is_multi = bool(transcript_b)
    pi = (prism_instructions or "").strip()
    if pi and is_multi and flags.get("prismInstructions", True):
        system += f"\nPRISM INSTRUCTIONS (apply first — word selection and merge rules):\n{pi}\n"

    system += f"""
The USER MESSAGE section below contains raw dictation transcript text.
You MUST apply the OUTPUT MODE instructions exactly as specified to format this text.
The OUTPUT MODE instructions are your primary directive — follow every rule in them.
CRITICAL: Do NOT converse, reply, or answer the text. You must ONLY rewrite/format the input text.
Output ONLY the final formatted text — no explanations, labels, or preamble.

DOMAIN KNOWLEDGE:
{domain_vocab}{dict_block}
{corrections_str}

USER PROFILE:
{profile_text}
{language_instruction}
"""

    app_data = (screen_context or {}).get("app") or {}
    app_name = app_data.get("appName", "Unknown")
    window_title = app_data.get("windowTitle", "")

    context_block = ""
    if flags.get("screenContext", True):
        context_block = f"""SCREEN CONTEXT:
Active application: {app_name}
Window title: {window_title}
"""

    if flags.get("outputMode", True):
        mode_norm = (mode or "auto").strip().lower()
        custom_mode = (mode_system_prompt or "").strip()

        if mode_norm == "auto":
            mode_block = AUTO_MODE_PROMPT.format(
                app_name=app_name,
                window_title=window_title,
            )
        elif mode_norm == "raw":
            mode_block = ""
        elif custom_mode:
            label = "CUSTOM" if mode_norm == "custom" else mode_norm.replace("_", " ").upper()
            mode_block = f"OUTPUT MODE: {label}\n{custom_mode}"
        else:
            mode_block = (
                f"OUTPUT MODE: {mode_norm.upper()}\n"
                + MODE_DEFINITIONS.get(mode_norm, MODE_DEFINITIONS["dictation"])
            )
    else:
        mode_block = ""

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
    return system, user_message, screenshot_base64 or None


# ── Shared helpers for two-pass pipeline ───────────────────────────

def _build_language_instruction(language: str) -> str:
    """Build language output instruction. Shared by all prompt builders."""
    lang_code = (language or "en").strip().lower()
    lang_name = LANGUAGE_NAMES.get(lang_code, "")
    is_english = lang_code in ("en", "en-in", "auto", "") or not lang_name

    if is_english:
        return ""
    return (
        f"\n\nOUTPUT LANGUAGE: {lang_name}\n"
        f"The user's selected language is {lang_name}. "
        f"Your ENTIRE output MUST be in {lang_name}. "
        f"Do NOT translate the transcript to English. "
        f"Preserve the original {lang_name} words and sentences. "
        f"Only fix grammar, punctuation, and formatting — keep the language as {lang_name}."
    )


def _build_corrections_str(learned_corrections: list | None) -> str:
    """Build learned corrections block. Shared by merge and single-call builders."""
    if not learned_corrections:
        return ""
    items = [
        f'  - "{c["wrong"]}" should be "{c["correct"]}"'
        for c in (learned_corrections or [])
        if c.get("count", 0) >= 1
    ]
    if not items:
        return ""
    return (
        "\nLEARNED CORRECTIONS (user confirmed — apply intelligently "
        "in context, not blindly):\n" + "\n".join(items)
    )


def _build_mode_block(
    mode: str,
    mode_system_prompt: str,
    app_name: str,
    window_title: str,
) -> str:
    """Build the mode instruction block. Shared by format and single-call builders."""
    mode_norm = (mode or "auto").strip().lower()
    custom_mode = (mode_system_prompt or "").strip()

    if mode_norm == "auto":
        return AUTO_MODE_PROMPT.format(
            app_name=app_name,
            window_title=window_title,
        )
    elif mode_norm == "raw":
        return ""
    elif custom_mode:
        label = "CUSTOM" if mode_norm == "custom" else mode_norm.replace("_", " ").upper()
        return f"OUTPUT MODE: {label}\n{custom_mode}"
    else:
        return (
            f"OUTPUT MODE: {mode_norm.upper()}\n"
            + MODE_DEFINITIONS.get(mode_norm, MODE_DEFINITIONS["dictation"])
        )


# ── Two-pass prompt builders (dual/multi STT only) ────────────────

def build_merge_prompt(
    user_system_prompt: str,
    domain: str,
    transcript_a: str,
    transcript_b: str,
    transcript_c: str | None = None,
    learned_corrections: list | None = None,
    provider_a: str | None = None,
    provider_b: str | None = None,
    provider_c: str | None = None,
    confidence_a: float | None = None,
    confidence_b: float | None = None,
    confidence_c: float | None = None,
    language: str = "en",
    user_dictionary: list | None = None,
    prism_instructions: str = "",
    prism_flags: dict | None = None,
) -> tuple[str, str]:
    """
    Merge Pass: build prompt for word selection and transcript merging.
    Returns (system_prompt, user_message). No screenshot, no mode, no screen context.

    Used for dual/multi STT only. Single STT uses build_prism_prompt() instead.
    prism_flags: granular toggles for individual prompt components.
    """
    flags = prism_flags or {}

    domain_vocab = (
        DOMAIN_VOCABULARIES.get(domain, DOMAIN_VOCABULARIES["general"])
        if flags.get("domainVocabulary", True) else ""
    )
    corrections_str = (
        _build_corrections_str(learned_corrections)
        if flags.get("learnedCorrections", True) else ""
    )
    language_instruction = _build_language_instruction(language)
    profile_text = (
        _resolved_user_profile(user_system_prompt)
        if flags.get("userProfile", True) else ""
    )
    dict_block = (
        _format_user_dictionary_block(user_dictionary)
        if flags.get("customVocabulary", True) else ""
    )

    system = "You are a transcription merge assistant for VoiceForge.\n"

    # PRISM instructions first — user's word selection/merge rules take highest priority
    pi = (prism_instructions or "").strip()
    if pi and flags.get("prismInstructions", True):
        system += f"\nPRISM INSTRUCTIONS (apply first — word selection and merge rules):\n{pi}\n"

    system += f"""
DOMAIN KNOWLEDGE:
{domain_vocab}{dict_block}
{corrections_str}

USER PROFILE:
{profile_text}
{language_instruction}

MERGE PASS CONSTRAINT: Output ONLY the merged/corrected transcript text. Do NOT format, restructure, add greetings, or change sentence structure. Preserve all words and meaning exactly.
"""

    # Build transcript block (always 2+ transcripts for merge pass)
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

    return system, transcript_block


def build_format_prompt(
    merged_text: str,
    mode: str,
    screen_context: dict | None = None,
    user_system_prompt: str = "",
    language: str = "en",
    screenshot_base64: str | None = None,
    mode_system_prompt: str = "",
    prism_flags: dict | None = None,
) -> tuple[str, str, str | None]:
    """
    Format Pass: build prompt for mode-based formatting of already-merged text.
    Returns (system_prompt, user_message, screenshot_base64_or_none).

    Used for dual/multi STT after merge pass. Single STT uses build_prism_prompt().
    prism_flags: granular toggles for individual prompt components.
    """
    flags = prism_flags or {}

    language_instruction = _build_language_instruction(language)
    profile_text = (
        _resolved_user_profile(user_system_prompt)
        if flags.get("userProfile", True) else ""
    )

    # Suppress screenshot/screen context if flags are off
    if not flags.get("screenshot", True):
        screenshot_base64 = None
    if not flags.get("screenContext", True):
        screen_context = None

    system = "You are a text formatting assistant for VoiceForge.\n"

    system += f"""
The USER MESSAGE section below contains raw dictation transcript text.
You MUST apply the OUTPUT MODE instructions exactly as specified to format this text.
The OUTPUT MODE instructions are your primary directive — follow every rule in them.
CRITICAL: Do NOT converse, reply, or answer the text. You must ONLY rewrite/format the input text.
Output ONLY the final formatted text — no explanations, labels, or preamble.

USER PROFILE:
{profile_text}
{language_instruction}
"""

    app_data = (screen_context or {}).get("app") or {}
    app_name = app_data.get("appName", "Unknown")
    window_title = app_data.get("windowTitle", "")

    context_block = ""
    if flags.get("screenContext", True):
        context_block = f"""SCREEN CONTEXT:
Active application: {app_name}
Window title: {window_title}
"""

    mode_block = (
        _build_mode_block(mode, mode_system_prompt, app_name, window_title)
        if flags.get("outputMode", True) else ""
    )

    user_message = f"{context_block}\n{mode_block}\n\nUSER MESSAGE:\n{merged_text}"

    return system, user_message, screenshot_base64 or None
