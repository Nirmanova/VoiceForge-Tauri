"""
Protected terms engine for VoiceForge.

Locks Indian regulatory/financial tokens before LLM post-processing and restores
them after. This prevents the LLM from "improving" compliance terms like
GSTR-3B → "GST Return 3B" or Section 16(4) → "section 16 subsection 4".

Usage:
    locked_text, restore_map = lock_protected_terms(raw_transcript)
    llm_result = call_llm(locked_text)
    final_text = restore_protected_terms(llm_result, restore_map)
"""

import re
import logging

logger = logging.getLogger(__name__)

_PROTECTED_PATTERNS = [
    # GST filing forms — must preserve hyphens and numbers exactly
    r"\bGSTR[-\s]?[0-9]+[A-Z]*\b",
    r"\bGSTIN\b",
    r"\bGST\b",
    # Income tax forms and references
    r"\bITR[-\s]?[0-9A-Z]*\b",
    r"\bTDS\b",
    r"\bTCS\b",
    r"\b26AS\b",
    r"\bAIS\b",
    r"\bTIS\b",
    r"\bForm\s+(?:3CD|3CEB|16|16A|26Q|27Q|15CA|15CB)\b",
    # Entity identifiers
    r"\bPAN\b",
    r"\bTAN\b",
    r"\bDIN\b",
    r"\bCIN\b",
    r"\bLLPIN\b",
    r"\bUDYAM[-\s]?\w*\b",
    r"\bAadhaar\b",
    # Compliance notices
    r"\bDRC[-\s]?0[0-9]\b",
    r"\bASMT[-\s]?[0-9]+\b",
    r"\bSCN\b",
    # Tax types
    r"\bIGST\b",
    r"\bCGST\b",
    r"\bSGST\b",
    r"\bUTGST\b",
    r"\bITC\b",
    r"\bRCM\b",
    # Section references — preserve subsection notation
    r"\bSection\s+\d+[A-Z]*(?:\(\w+\))*\b",
    r"\bu/s\s+\d+\b",
    r"\bu/r\s+\d+\b",
    # Regulatory bodies
    r"\bICAI\b",
    r"\bROC\b",
    r"\bMCA\b",
    r"\bNCLT\b",
    r"\bNCLAT\b",
    r"\bITAT\b",
    r"\bSEBI\b",
    r"\bRBI\b",
    r"\bFEMA\b",
    r"\bPMLA\b",
    r"\bNBFC\b",
    r"\bNPA\b",
    r"\bIRAC\b",
    # Indian number system
    r"₹\s*[\d,]+(?:\.\d+)?\s*(?:lakh|crore|thousand)",
    r"\b\d+(?:\.\d+)?\s*(?:lakh|crore)\b",
]

_PLACEHOLDER_TPL = "__PROT{i:04d}__"
_compiled = [re.compile(p, re.IGNORECASE) for p in _PROTECTED_PATTERNS]


def lock_protected_terms(text: str) -> tuple[str, dict[str, str]]:
    """
    Replace all protected regulatory terms with numbered placeholders.
    Returns (locked_text, restore_map).
    Always call restore_protected_terms() on the LLM output before returning to user.
    """
    restore_map: dict[str, str] = {}
    counter = 0

    for pattern in _compiled:
        matches = list(pattern.finditer(text))
        for m in reversed(matches):  # reverse to preserve offsets
            placeholder = _PLACEHOLDER_TPL.format(i=counter)
            restore_map[placeholder] = m.group(0)
            text = text[: m.start()] + placeholder + text[m.end() :]
            counter += 1

    logger.debug("[ProtectedTerms] Locked %d terms", counter)
    return text, restore_map


def restore_protected_terms(text: str, restore_map: dict[str, str]) -> str:
    """Restore all placeholders to their original protected terms."""
    for placeholder, original in restore_map.items():
        text = text.replace(placeholder, original)
    return text
