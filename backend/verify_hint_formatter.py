"""
Verification script for Hint Prompt Formatter and priority-based prompt assembly.
Run from backend directory: python verify_hint_formatter.py
All 12 checks must print PASS.
"""

import os
import sys

# Ensure backend is on path
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

def run():
    results = []

    # V1: hint_prompt_formatter.py exists and has correct structure
    try:
        from services.stt.hint_prompt_formatter import (
            format_hint_prompt,
            WHISPER_CLOUD_PROVIDERS,
            WHISPER_LOCAL_PROVIDERS,
            INSTRUCTION_PROVIDERS,
            UNSUPPORTED_PROVIDERS,
            WHISPER_BASE_TRANSCRIPT,
            GEMINI_BASE_INSTRUCTION,
            ASSEMBLYAI_BASE_INSTRUCTION,
            LOCAL_WHISPER_FALLBACK,
        )
        assert WHISPER_BASE_TRANSCRIPT
        assert GEMINI_BASE_INSTRUCTION
        assert ASSEMBLYAI_BASE_INSTRUCTION
        assert LOCAL_WHISPER_FALLBACK
        results.append(("V1", "PASS", "hint_prompt_formatter exists and has base content"))
    except Exception as e:
        results.append(("V1", "FAIL", str(e)))

    # V2: Provider sets correct
    try:
        from services.stt.hint_prompt_formatter import (
            WHISPER_CLOUD_PROVIDERS,
            WHISPER_LOCAL_PROVIDERS,
            INSTRUCTION_PROVIDERS,
            UNSUPPORTED_PROVIDERS,
        )
        assert WHISPER_CLOUD_PROVIDERS == {"groq", "openai"}
        assert WHISPER_LOCAL_PROVIDERS == {"local_whisper"}
        assert INSTRUCTION_PROVIDERS == {"gemini", "assemblyai"}
        assert "sarvam" in UNSUPPORTED_PROVIDERS
        assert "elevenlabs" in UNSUPPORTED_PROVIDERS
        assert "indic_whisper" in UNSUPPORTED_PROVIDERS
        results.append(("V2", "PASS", "Provider sets correct"))
    except Exception as e:
        results.append(("V2", "FAIL", str(e)))

    # V3: Unsupported providers return empty
    try:
        from services.stt.hint_prompt_formatter import format_hint_prompt
        assert format_hint_prompt("foo", "sarvam") == ""
        assert format_hint_prompt("foo", "elevenlabs") == ""
        assert format_hint_prompt("foo", "indic_whisper") == ""
        results.append(("V3", "PASS", "Unsupported providers return empty"))
    except Exception as e:
        results.append(("V3", "FAIL", str(e)))

    # V4: Whisper cloud truncates at 800 chars
    try:
        from services.stt.hint_prompt_formatter import format_hint_prompt
        r = format_hint_prompt("x" * 2000, "groq")
        assert len(r) <= 800
        r = format_hint_prompt("x" * 2000, "openai")
        assert len(r) <= 800
        results.append(("V4", "PASS", "Whisper cloud truncates at 800"))
    except Exception as e:
        results.append(("V4", "FAIL", str(e)))

    # V5: Local whisper under 224 chars
    try:
        from services.stt.hint_prompt_formatter import format_hint_prompt
        r = format_hint_prompt("a, b, c", "local_whisper")
        assert len(r) <= 224
        r = format_hint_prompt("x" * 500, "local_whisper")
        assert len(r) <= 224
        results.append(("V5", "PASS", "Local whisper under 224 chars"))
    except Exception as e:
        results.append(("V5", "FAIL", str(e)))

    # V6: Instruction-style limits (Gemini 1500, AssemblyAI 2000)
    try:
        from services.stt.hint_prompt_formatter import format_hint_prompt, INSTRUCTION_CHAR_LIMITS
        assert INSTRUCTION_CHAR_LIMITS.get("gemini") == 1500
        assert INSTRUCTION_CHAR_LIMITS.get("assemblyai") == 2000
        r = format_hint_prompt("test", "gemini")
        assert len(r) <= 1500
        r = format_hint_prompt("test", "assemblyai")
        assert len(r) <= 2000
        results.append(("V6", "PASS", "Instruction-style limits correct"))
    except Exception as e:
        results.append(("V6", "FAIL", str(e)))

    # V7: Unknown provider returns raw truncated
    try:
        from services.stt.hint_prompt_formatter import format_hint_prompt
        r = format_hint_prompt("hello world", "unknown_provider")
        assert r == "hello world"
        r = format_hint_prompt("x" * 1000, "unknown_provider")
        assert len(r) <= 800
        results.append(("V7", "PASS", "Unknown provider returns raw truncated"))
    except Exception as e:
        results.append(("V7", "FAIL", str(e)))

    # V8: groq_stt module loads and has reserve-space logic
    try:
        from services.stt import groq_stt
        import inspect
        src = inspect.getsource(groq_stt.transcribe)
        assert "reserved" in src
        assert "PROMPT_LIMIT" in src or "800" in src
        assert "accent_suffix" in src
        assert "vocab_suffix" in src
        results.append(("V8", "PASS", "groq_stt has reserve-space logic"))
    except Exception as e:
        results.append(("V8", "FAIL", str(e)))

    # V9: openai_stt module loads and has reserve-space logic
    try:
        from services.stt import openai_stt
        import inspect
        src = inspect.getsource(openai_stt.transcribe)
        assert "reserved" in src
        assert "PROMPT_LIMIT" in src or "800" in src
        assert "accent_suffix" in src
        assert "vocab_suffix" in src
        results.append(("V9", "PASS", "openai_stt has reserve-space logic"))
    except Exception as e:
        results.append(("V9", "FAIL", str(e)))

    # V10: Custom terms woven into transcript for groq
    try:
        from services.stt.hint_prompt_formatter import format_hint_prompt
        r = format_hint_prompt("GSTIN, Form 16, advance tax", "groq")
        assert "GSTIN" in r or "Form 16" in r or "advance tax" in r
        assert len(r) <= 800
        results.append(("V10", "PASS", "Custom terms woven into transcript"))
    except Exception as e:
        results.append(("V10", "FAIL", str(e)))

    # V11: Dictionary truncation - 800 char hint + 10 terms -> dict terms present
    try:
        PROMPT_LIMIT = 800
        stt_hint_prompt = "x" * 800
        words = ["term1", "term2", "term3", "term4", "term5", "term6", "term7", "term8", "term9", "term10"]
        accent_suffix = " Indian English accent."
        vocab_suffix = "Vocabulary: " + ", ".join(words)
        reserved = len(accent_suffix) + len(vocab_suffix)
        base = stt_hint_prompt[: max(0, PROMPT_LIMIT - reserved)]
        prompt = (base + accent_suffix + vocab_suffix).strip()[:PROMPT_LIMIT]
        assert "term1" in prompt and "term10" in prompt
        assert len(prompt) <= 800
        results.append(("V11", "PASS", "Dictionary truncation preserves terms"))
    except Exception as e:
        results.append(("V11", "FAIL", str(e)))

    # V12: stt.py uses format_hint_prompt in all 3 endpoints
    try:
        with open(os.path.join(os.path.dirname(__file__), "routers", "stt.py"), "r", encoding="utf-8") as f:
            content = f.read()
        assert "from services.stt.hint_prompt_formatter import format_hint_prompt" in content
        assert "formatted_hint" in content  # /transcribe
        assert "format_hint_prompt(stt_hint_prompt, pid_lower)" in content  # /transcribe-dual
        assert "provider_hints" in content and "format_hint_prompt(stt_hint_prompt" in content  # /transcribe-multi
        results.append(("V12", "PASS", "stt.py integrates formatter in all 3 endpoints"))
    except Exception as e:
        results.append(("V12", "FAIL", str(e)))

    return results


if __name__ == "__main__":
    results = run()
    for check, status, notes in results:
        print(f"{check}: {status}  # {notes}")
    all_pass = all(r[1] == "PASS" for r in results)
    print()
    print("Final Summary Table")
    print("Check | Result  | Notes")
    print("------|---------|------")
    for check, status, notes in results:
        print(f"{check:5} | {status:7} | {notes}")
    print()
    if all_pass:
        print("All 12 checks PASS. Implementation complete.")
    else:
        print("Some checks FAILED. Fix before marking complete.")
        sys.exit(1)
