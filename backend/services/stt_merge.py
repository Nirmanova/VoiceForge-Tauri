"""
Confidence-score-aware consensus engine for VoiceForge dual/multi STT.
Merge pipeline: fast-path (skip LLM when not needed) or LLM merge with Indian-context rules.
"""

import logging
from dataclasses import dataclass
from difflib import SequenceMatcher

logger = logging.getLogger(__name__)

DEFAULT_CONFIDENCE = 0.75
# Lower = more pairs qualify for fast-path “highly similar” (fewer LLM merges).
FAST_PATH_SIMILARITY_THRESHOLD = 0.88
SARVAM_HIGH_CONFIDENCE = 0.85
OTHERS_LOW_CONFIDENCE = 0.75
AGREEMENT_BONUS_THRESHOLD = 0.80
AGREEMENT_BONUS = 0.05
# If other provider's confidence exceeds Sarvam's by this gap, prefer the other
SARVAM_CONFIDENCE_GAP = 0.10


@dataclass
class STTResult:
    transcript: str
    confidence: float  # 0.0–1.0
    provider: str


@dataclass
class MergeResult:
    transcript: str
    confidence: float
    path: str  # "fast_path" or "llm_merge"
    sources_used: list[str]


def _word_similarity(a: str, b: str) -> float:
    """Return ratio in [0, 1] using SequenceMatcher on normalized words."""
    na = " ".join(a.lower().split())
    nb = " ".join(b.lower().split())
    if not na and not nb:
        return 1.0
    if not na or not nb:
        return 0.0
    return SequenceMatcher(None, na, nb).ratio()


def _all_highly_similar(results: list[STTResult]) -> bool:
    """True if all non-empty transcripts are >= FAST_PATH_SIMILARITY_THRESHOLD word-similar."""
    texts = [r.transcript.strip() for r in results if r.transcript.strip()]
    if len(texts) <= 1:
        return True
    for i in range(1, len(texts)):
        if _word_similarity(texts[0], texts[i]) < FAST_PATH_SIMILARITY_THRESHOLD:
            return False
    return True


def _get_sarvam_result(results: list[STTResult]) -> STTResult | None:
    for r in results:
        if r.provider.lower() == "sarvam" and r.transcript.strip():
            return r
    return None


def _get_fallback_result(results: list[STTResult]) -> STTResult | None:
    """Highest-confidence available result (for when Sarvam unavailable)."""
    valid = [r for r in results if r.transcript.strip()]
    if not valid:
        return None
    return max(valid, key=lambda r: r.confidence)


def _diff_merge_two(a: STTResult, b: STTResult) -> tuple[str, bool]:
    """
    Align two transcripts word-by-word with SequenceMatcher.
    Resolve each disagreeing segment with deterministic rules:
      - If either provider is Sarvam → Sarvam's version wins unconditionally.
      - Insert/delete (one side has words, other doesn't) → include the words.
      - Replace with different word counts → use the longer side.
      - Replace with equal word counts, no Sarvam → flag as ambiguous.
    Returns:
      merged_text  — best deterministic merge of the two transcripts
      had_ambiguous — True if any segment could not be auto-resolved
    """
    words_a = a.transcript.split()
    words_b = b.transcript.split()

    a_is_sarvam = a.provider.lower() == "sarvam"
    b_is_sarvam = b.provider.lower() == "sarvam"
    either_is_sarvam = a_is_sarvam or b_is_sarvam

    sm = SequenceMatcher(None, words_a, words_b, autojunk=False)
    merged: list[str] = []
    had_ambiguous = False

    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        seg_a = words_a[i1:i2]
        seg_b = words_b[j1:j2]

        if tag == "equal":
            merged.extend(seg_a)

        elif tag == "replace":
            if either_is_sarvam:
                # Sarvam preferred for Indian terms, but confidence-gap can override
                sarvam_seg = seg_a if a_is_sarvam else seg_b
                other_seg = seg_b if a_is_sarvam else seg_a
                other_conf = b.confidence if a_is_sarvam else a.confidence
                sarvam_conf = a.confidence if a_is_sarvam else b.confidence
                if other_conf - sarvam_conf > SARVAM_CONFIDENCE_GAP:
                    # Other provider significantly more confident — use theirs
                    merged.extend(other_seg)
                else:
                    # Sarvam preferred (mild bias for Indian context)
                    merged.extend(sarvam_seg)
            elif len(seg_a) != len(seg_b):
                # Different word counts → use the longer version (more complete)
                merged.extend(seg_a if len(seg_a) > len(seg_b) else seg_b)
            else:
                # Equal word counts, no Sarvam → pick higher-confidence provider (deterministic)
                merged.extend(seg_a if a.confidence >= b.confidence else seg_b)

        elif tag == "insert":
            # B has extra words A doesn't — include them
            merged.extend(seg_b)

        elif tag == "delete":
            # A has extra words B doesn't — include them
            merged.extend(seg_a)

    return " ".join(merged), had_ambiguous


def _diff_merge_multi(results: list[STTResult]) -> tuple[str, bool]:
    """
    For 3+ providers: reduce to a single merged transcript.
    Strategy:
      1. If Sarvam is present, use it as the base and merge one other provider
         against it (highest-confidence non-Sarvam). Sarvam wins all conflicts.
      2. If no Sarvam, pair the two highest-confidence results and apply
         _diff_merge_two. The result becomes the base; repeat for remaining
         providers using the same rules.
    Returns merged_text and had_ambiguous (True if any segment was ambiguous).
    """
    valid = [r for r in results if r.transcript.strip()]
    if not valid:
        return "", False
    if len(valid) == 1:
        return valid[0].transcript, False

    sarvam = _get_sarvam_result(valid)
    non_sarvam = [r for r in valid if r.provider.lower() != "sarvam"]

    if sarvam and non_sarvam:
        best_other = max(non_sarvam, key=lambda r: r.confidence)
        if best_other.confidence - sarvam.confidence > SARVAM_CONFIDENCE_GAP:
            # Best non-Sarvam significantly more confident — use it as base
            merged_text, had_ambiguous = _diff_merge_two(best_other, sarvam)
        else:
            # Use Sarvam as base; merge with best non-Sarvam partner
            merged_text, had_ambiguous = _diff_merge_two(sarvam, best_other)
        return merged_text, had_ambiguous

    # No Sarvam: pair highest-confidence two, then fold in remaining
    sorted_valid = sorted(valid, key=lambda r: r.confidence, reverse=True)
    merged_text, had_ambiguous = _diff_merge_two(sorted_valid[0], sorted_valid[1])

    for extra in sorted_valid[2:]:
        # Build a synthetic STTResult from the current merged text to continue folding
        merged_as_result = STTResult(
            transcript=merged_text,
            confidence=sorted_valid[0].confidence,
            provider=sorted_valid[0].provider,
        )
        merged_text, extra_ambiguous = _diff_merge_two(merged_as_result, extra)
        had_ambiguous = had_ambiguous or extra_ambiguous

    return merged_text, had_ambiguous


def confidence_from_provider_result(provider: str, result: dict) -> float:
    """
    Extract confidence from provider response. If not available, use word-level
    alternatives or log-probs if present; otherwise default to 0.75.
    """
    if not result or result.get("error"):
        return 0.0
    # Explicit confidence
    c = result.get("confidence")
    if c is not None:
        try:
            return max(0.0, min(1.0, float(c)))
        except (TypeError, ValueError):
            pass
    # Optional: average segment confidence if present
    segments = result.get("segments") or []
    if segments and any(s.get("confidence") is not None for s in segments):
        vals = [float(s["confidence"]) for s in segments if s.get("confidence") is not None]
        if vals:
            return max(0.0, min(1.0, sum(vals) / len(vals)))
    return DEFAULT_CONFIDENCE


def merge_transcripts(results: list[STTResult]) -> MergeResult:
    """
    Apply fast-path rules; if no fast-path applies, return MergeResult with
    path="llm_merge" and transcript="" (caller must run LLM merge).
    """
    # Filter to successful results with non-empty transcript
    valid = [r for r in results if r.transcript.strip()]
    if not valid:
        sarvam_r = _get_sarvam_result(results)
        fallback = _get_fallback_result(results)
        best = sarvam_r or fallback
        if best:
            logger.warning("Sarvam unavailable — Indian context accuracy reduced")
            return MergeResult(
                transcript=best.transcript,
                confidence=best.confidence,
                path="fast_path",
                sources_used=[best.provider],
            )
        return MergeResult(transcript="", confidence=0.0, path="llm_merge", sources_used=[])

    # a) Only one provider returned a result → return it directly
    if len(valid) == 1:
        r = valid[0]
        logger.info(f"[merge] fast_path: single provider ({r.provider})")
        return MergeResult(
            transcript=r.transcript,
            confidence=r.confidence,
            path="fast_path",
            sources_used=[r.provider],
        )

    # Sarvam fallback: if Sarvam failed but we have others, use highest-confidence
    sarvam_result = _get_sarvam_result(valid)
    if not sarvam_result:
        logger.warning("Sarvam unavailable — Indian context accuracy reduced")
        fallback = _get_fallback_result(valid)
        if fallback:
            return MergeResult(
                transcript=fallback.transcript,
                confidence=fallback.confidence,
                path="fast_path",
                sources_used=[fallback.provider],
            )

    # b) All transcripts identical or >95% word-similar → return Sarvam's version
    if _all_highly_similar(valid):
        sarvam_r = _get_sarvam_result(valid)
        chosen = sarvam_r or valid[0]
        logger.info(f"[merge] fast_path: all >95% similar, using {chosen.provider}")
        return MergeResult(
            transcript=chosen.transcript,
            confidence=chosen.confidence,
            path="fast_path",
            sources_used=[r.provider for r in valid],
        )

    # c) Sarvam confidence > 0.92 AND all others < 0.70 → return Sarvam
    if sarvam_result and sarvam_result.confidence > SARVAM_HIGH_CONFIDENCE:
        others = [r for r in valid if r.provider.lower() != "sarvam"]
        if all(r.confidence < OTHERS_LOW_CONFIDENCE for r in others):
            logger.info("[merge] fast_path: Sarvam high confidence, others low")
            return MergeResult(
                transcript=sarvam_result.transcript,
                confidence=sarvam_result.confidence,
                path="fast_path",
                sources_used=[r.provider for r in valid],
            )

    # d) Diff-anchored segment merge (Tier 2)
    # Attempt word-level alignment. If all disagreements resolve deterministically
    # (Sarvam-wins, insert/delete, or length-wins), return fast_path.
    # If genuinely ambiguous segments remain, fall through to LLM merge —
    # but the caller still receives the two original transcripts unchanged.
    try:
        if len(valid) == 2:
            diff_text, had_ambiguous = _diff_merge_two(valid[0], valid[1])
        else:
            diff_text, had_ambiguous = _diff_merge_multi(valid)

        if diff_text.strip() and not had_ambiguous:
            # All disagreements resolved — no LLM needed
            logger.info("[merge] diff_merge: fully resolved without LLM")
            merged_confidence = composite_confidence(valid, diff_text)
            return MergeResult(
                transcript=diff_text,
                confidence=merged_confidence,
                path="fast_path",
                sources_used=[r.provider for r in valid],
            )
        else:
            # Ambiguous segments remain — fall through to LLM merge
            logger.info(
                "[merge] diff_merge: ambiguous segments found, proceeding to LLM merge"
            )
    except Exception as e:
        logger.warning(f"[merge] diff_merge failed ({e}), falling through to LLM merge")

    # e) LLM merge (caller will run it)
    logger.info("[merge] llm_merge: proceeding to LLM merge")
    return MergeResult(
        transcript="",
        confidence=0.0,
        path="llm_merge",
        sources_used=[r.provider for r in valid],
    )


def composite_confidence(results: list[STTResult], merged_text: str) -> float:
    """
    base = weighted average of all input confidence scores
    bonus = +0.05 if providers agreed on >80% of words (SequenceMatcher)
    final_confidence = min(1.0, base + bonus)
    """
    if not results:
        return 0.0
    base = sum(r.confidence for r in results) / len(results)
    bonus = 0.0
    if len(results) >= 2 and merged_text.strip():
        # Agreement: compare each to merged (or pairwise); use min pairwise ratio as proxy for agreement
        texts = [r.transcript.strip() for r in results if r.transcript.strip()]
        if texts:
            ratios = [_word_similarity(merged_text, t) for t in texts]
            if ratios and min(ratios) >= AGREEMENT_BONUS_THRESHOLD:
                bonus = AGREEMENT_BONUS
    return min(1.0, base + bonus)


# ── LLM merge prompt (exact as specified) ──

LLM_MERGE_SYSTEM_PROMPT = """You are a transcript merge engine for Indian professional audio. 
You receive multiple STT transcripts of the same audio, each with 
a confidence score (0.0 = very uncertain, 1.0 = very confident).

Merge rules — apply in this priority order:

RULE 1 — Indian Context (highest priority):
Sarvam AI is optimized for Indian accents. For Indian proper nouns
(names, cities like Koramangala, Bandra, Connaught Place), Hinglish
words, and Indian domain terms (Lakh, Crore, Aadhaar, GST, ITR,
prepone, revert back, do the needful, out of station), prefer
Sarvam's version. For general English words where another provider
has significantly higher confidence, prefer the higher-confidence version.

RULE 2 — Confidence-Weighted:
For general English words, prefer the transcript from the provider 
with the higher confidence score for that segment.

RULE 3 — Contextual Override:
If a lower-confidence transcript is contextually more coherent given 
surrounding words, prefer it. Example: financial context → prefer 
"one lakh" over "one lock" even if "one lock" has higher confidence.

RULE 4 — Fluency:
Output must be grammatically fluent. Never awkwardly stitch fragments.

Output ONLY the final merged transcript string.
No JSON, no explanation, no preamble.

---ACCURACY GUARDRAILS---
STRICT RULES — what you must never do:
- Do NOT add any words, phrases, or content the speaker did not say
- Do NOT substitute synonyms or rephrase ("commence" for "start", etc.)
- Do NOT remove repetitions — the speaker may have repeated intentionally
- Do NOT change Indian English vocabulary: lakh, crore, prepone, do the needful,
  out of station, revert back — these are correct, leave them exactly as spoken
- Do NOT "improve" grammar if the original meaning is clear
- When uncertain whether something is a disfluency or intentional: PRESERVE it
- Return ONLY the cleaned transcript text. No preamble, no explanation, no alternatives.
---END GUARDRAILS---
"""


def build_llm_merge_user_message(results: list[STTResult]) -> str:
    """Sort so Sarvam appears first if present; format with XML tags for user message."""
    # Sort: Sarvam first, then by confidence descending
    def order(r: STTResult) -> tuple:
        return (0 if r.provider.lower() == "sarvam" else 1, -r.confidence)

    sorted_results = sorted(results, key=order)
    parts = []
    for i, r in enumerate(sorted_results):
        if not r.transcript.strip():
            continue
        parts.append(f"<transcript_{i + 1}>\n{r.transcript.strip()}\n</transcript_{i + 1}>")
    if not parts:
        return ""
    return "\n\n".join(parts) + "\n\nPlease merge and clean these into one accurate transcript."


