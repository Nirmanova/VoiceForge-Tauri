"""
Voice snippet / template insertion system.

Replaces trigger phrases in transcripts with saved content.
Applied as the last step in the post-processing pipeline.
"""

import json
import logging
from pathlib import Path

logger = logging.getLogger("voiceforge.snippets")

SNIPPETS_FILE = Path.home() / ".voiceforge" / "snippets.json"

DEFAULT_SNIPPETS = [
    {"trigger": "insert disclaimer", "content": "The views expressed herein are solely those of the author and do not necessarily reflect the views of the organization."},
    {"trigger": "insert GST clause", "content": "All amounts are inclusive of applicable GST unless otherwise stated."},
    {"trigger": "insert salutation", "content": "Dear Sir/Madam,"},
    {"trigger": "insert sign off", "content": "Yours sincerely,"},
    {"trigger": "insert regards", "content": "Best regards,"},
]


def _ensure_dir() -> None:
    SNIPPETS_FILE.parent.mkdir(parents=True, exist_ok=True)


def load_snippets() -> list[dict]:
    """Load snippets from disk. Returns default snippets if file missing or invalid."""
    if not SNIPPETS_FILE.exists():
        return list(DEFAULT_SNIPPETS)
    try:
        with open(SNIPPETS_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, list):
            return [{"trigger": str(s.get("trigger", "")), "content": str(s.get("content", ""))} for s in data]
        return list(DEFAULT_SNIPPETS)
    except Exception as e:
        logger.warning("Failed to load snippets: %s — using defaults", e)
        return list(DEFAULT_SNIPPETS)


def save_snippets(snippets: list[dict]) -> None:
    """Persist snippets to disk."""
    _ensure_dir()
    with open(SNIPPETS_FILE, "w", encoding="utf-8") as f:
        json.dump(snippets, f, indent=2, ensure_ascii=False)


def apply_snippets(text: str) -> str:
    """
    Replace trigger phrases in text with their content.
    Matches case-insensitively. First match wins.
    """
    if not text or not text.strip():
        return text
    snippets = load_snippets()
    result = text
    lower = result.lower()
    for s in snippets:
        trigger = (s.get("trigger") or "").strip()
        content = (s.get("content") or "").strip()
        if not trigger:
            continue
        trigger_lower = trigger.lower()
        idx = lower.find(trigger_lower)
        if idx >= 0:
            result = result[:idx] + content + result[idx + len(trigger):]
            lower = result.lower()
    return result


def add_snippet(trigger: str, content: str) -> str:
    """Add a snippet. Returns the new trigger (normalized)."""
    snippets = load_snippets()
    trigger = trigger.strip()
    content = content.strip()
    if not trigger:
        raise ValueError("Trigger cannot be empty")
    for s in snippets:
        if s.get("trigger", "").strip().lower() == trigger.lower():
            s["content"] = content
            save_snippets(snippets)
            return trigger
    snippets.append({"trigger": trigger, "content": content})
    save_snippets(snippets)
    return trigger


def update_snippet(index: int, trigger: str, content: str) -> None:
    """Update snippet at index."""
    snippets = load_snippets()
    if index < 0 or index >= len(snippets):
        raise IndexError("Snippet index out of range")
    trigger = trigger.strip()
    content = content.strip()
    if not trigger:
        raise ValueError("Trigger cannot be empty")
    snippets[index] = {"trigger": trigger, "content": content}
    save_snippets(snippets)


def delete_snippet(index: int) -> None:
    """Delete snippet at index."""
    snippets = load_snippets()
    if index < 0 or index >= len(snippets):
        raise IndexError("Snippet index out of range")
    snippets.pop(index)
    save_snippets(snippets)
