"""
Correction learning pipeline — learns from user edits to improve accuracy over time.
"""

import json
import os
import re
from pathlib import Path
from difflib import SequenceMatcher

CORRECTIONS_PATH = Path.home() / ".voiceforge" / "corrections.json"
VOCAB_PATH = Path.home() / ".voiceforge" / "custom_vocabulary.json"

AUTO_PROMOTE_THRESHOLD = 3

# Module-level cache — avoids re-reading the file on every transcription request.
# Invalidated automatically whenever the file's mtime changes (e.g. after a write).
_corrections_cache: list | None = None
_corrections_mtime: float = 0.0


def load_corrections() -> list:
    global _corrections_cache, _corrections_mtime
    if not CORRECTIONS_PATH.exists():
        _corrections_cache = []
        return []
    try:
        mtime = os.path.getmtime(CORRECTIONS_PATH)
        if _corrections_cache is not None and mtime == _corrections_mtime:
            return _corrections_cache
        _corrections_cache = json.loads(CORRECTIONS_PATH.read_text(encoding="utf-8"))
        _corrections_mtime = mtime
        return _corrections_cache
    except Exception:
        return []


def _save(data: list, path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


def save_correction(
    original: str,
    corrected: str,
    promote_threshold: int = AUTO_PROMOTE_THRESHOLD,
    *,
    manual: bool = False,
) -> dict:
    """Extract word-level corrections and save. Returns info about any auto-promotion.

    When *manual* is True the wrong→correct pair is stored directly (no
    SequenceMatcher diffing) with a high count so it is always applied.
    """
    corrections = load_corrections()
    promoted_term = None

    if manual:
        # Direct manual entry — store the entire wrong/correct pair as-is.
        # Use a high count so apply_corrections() always picks it up
        # (its default min_count is 2).
        wrong = original.strip()
        right = corrected.strip()
        if wrong and right and wrong.lower() != right.lower():
            existing = next(
                (c for c in corrections if c.get("wrong", "").lower() == wrong.lower()),
                None,
            )
            if existing:
                existing["correct"] = right
                existing["count"] = max(existing.get("count", 1), AUTO_PROMOTE_THRESHOLD)
                existing["manual"] = True
            else:
                corrections.append({
                    "wrong": wrong,
                    "correct": right,
                    "count": AUTO_PROMOTE_THRESHOLD,
                    "manual": True,
                })
        _save(corrections, CORRECTIONS_PATH)
        return {"promoted": promoted_term}

    # Auto-learning path: diff two texts and extract single-word replacements.
    sm = SequenceMatcher(None, original.split(), corrected.split())
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "replace" and (i2 - i1) == 1 and (j2 - j1) == 1:
            wrong = original.split()[i1]
            right = corrected.split()[j1]
            if wrong.lower() == right.lower():
                continue
            existing = next((c for c in corrections if c.get("wrong", "").lower() == wrong.lower()), None)
            if existing:
                existing["count"] = existing.get("count", 1) + 1
                existing["correct"] = right
                if existing["count"] >= promote_threshold:
                    promoted_term = _auto_promote_to_vocabulary(right)
            else:
                corrections.append({"wrong": wrong, "correct": right, "count": 1})
    _save(corrections, CORRECTIONS_PATH)
    return {"promoted": promoted_term}


def _auto_promote_to_vocabulary(term: str) -> str | None:
    vocab = []
    if VOCAB_PATH.exists():
        try:
            vocab = json.loads(VOCAB_PATH.read_text(encoding="utf-8"))
        except Exception:
            vocab = []
    if not isinstance(vocab, list):
        vocab = []
    if term not in vocab:
        vocab.append(term)
        _save(vocab, VOCAB_PATH)
        return term
    return None


def apply_corrections(text: str, min_count: int = 2) -> str:
    """Apply learned corrections. Only patterns seen at least min_count times."""
    for c in load_corrections():
        if c.get("count", 0) >= min_count:
            wrong = c.get("wrong", "")
            correct = c.get("correct", "")
            if wrong and correct:
                text = re.sub(r"\b" + re.escape(wrong) + r"\b", correct, text, flags=re.IGNORECASE)
    return text


def delete_correction(word: str) -> bool:
    """Remove correction by wrong-word key. Returns True if found and removed."""
    corrections = load_corrections()
    orig_len = len(corrections)
    corrections = [c for c in corrections if c.get("wrong", "").lower() != word.lower()]
    if len(corrections) < orig_len:
        _save(corrections, CORRECTIONS_PATH)
        return True
    return False


def reset_all_corrections() -> int:
    """Clear all corrections. Returns count removed."""
    n = len(load_corrections())
    _save([], CORRECTIONS_PATH)
    return n
