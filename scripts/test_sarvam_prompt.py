#!/usr/bin/env python3
"""
Test whether Sarvam API supports the 'prompt' parameter.

Run with: python scripts/test_sarvam_prompt.py
Requires: SARVAM_API_KEY env var, requests (pip install requests)

Creates a minimal WAV, sends to Sarvam with and without prompt.
Prints API response status and body so you can see if prompt is supported.
"""

import os
import struct
import sys
from pathlib import Path

try:
    import requests
except ImportError:
    print("Error: pip install requests")
    sys.exit(1)

API_URL = "https://api.sarvam.ai/speech-to-text"
SARVAM_DOMAIN_PROMPT = (
    "Indian English professional dictation. Terms: GST, GSTIN, GSTR-1, GSTR-3B, "
    "ITR, TDS, PAN, lakh, crore, Section 44AD, Section 80C, ICAI, FY 2024-25."
)


def create_minimal_wav(path: Path, duration_sec: float = 1.0, sample_rate: int = 16000) -> None:
    n_samples = int(duration_sec * sample_rate)
    n_bytes = n_samples * 2
    with open(path, "wb") as f:
        f.write(b"RIFF")
        f.write(struct.pack("<I", 36 + n_bytes))
        f.write(b"WAVE")
        f.write(b"fmt ")
        f.write(struct.pack("<I", 16))
        f.write(struct.pack("<H", 1))
        f.write(struct.pack("<H", 1))
        f.write(struct.pack("<I", sample_rate))
        f.write(struct.pack("<I", sample_rate * 2))
        f.write(struct.pack("<H", 2))
        f.write(struct.pack("<H", 16))
        f.write(b"data")
        f.write(struct.pack("<I", n_bytes))
        f.write(b"\x00" * n_bytes)


def main() -> None:
    api_key = os.environ.get("SARVAM_API_KEY", "").strip()
    if not api_key:
        print("Set SARVAM_API_KEY and run again.")
        print("This script tests whether Sarvam API accepts the 'prompt' parameter.")
        sys.exit(1)

    wav_path = Path(__file__).parent / "test_sarvam_minimal.wav"
    create_minimal_wav(wav_path)

    headers = {"api-subscription-key": api_key}

    # Test 1: WITH prompt
    print("--- Test 1: Request WITH prompt parameter ---")
    with open(wav_path, "rb") as f:
        files = {"file": ("audio.wav", f, "audio/wav")}
        data = {
            "model": "saaras:v3",
            "mode": "transcribe",
            "language_code": "en-IN",
            "prompt": SARVAM_DOMAIN_PROMPT,
        }
        r1 = requests.post(API_URL, headers=headers, files=files, data=data, timeout=30)
    print(f"Status: {r1.status_code}")
    print(f"Body: {r1.text[:500]}")
    if r1.status_code in (400, 422):
        err_lower = r1.text.lower()
        if "prompt" in err_lower or "unexpected" in err_lower:
            print("\n>>> PROMPT NOT SUPPORTED: API rejected the prompt parameter.")
            print(">>> Code should retry without prompt (already implemented in sarvam.py).")
        else:
            print("\n>>> Other validation error (not necessarily prompt-related).")
    elif r1.status_code == 200:
        print("\n>>> PROMPT SUPPORTED: API accepted the request.")
    else:
        print(f"\n>>> Unexpected status (e.g. 403 = bad key, 429 = rate limit).")

    # Test 2: WITHOUT prompt (baseline)
    print("\n--- Test 2: Request WITHOUT prompt (baseline) ---")
    with open(wav_path, "rb") as f:
        files = {"file": ("audio.wav", f, "audio/wav")}
        data = {
            "model": "saaras:v3",
            "mode": "transcribe",
            "language_code": "en-IN",
        }
        r2 = requests.post(API_URL, headers=headers, files=files, data=data, timeout=30)
    print(f"Status: {r2.status_code}")
    print(f"Body: {r2.text[:300]}")
    if r2.status_code == 200:
        print("\n>>> Baseline (no prompt) works.")
    else:
        print(f"\n>>> Baseline failed - check API key / network.")

    wav_path.unlink(missing_ok=True)
    print("\nDone.")


if __name__ == "__main__":
    main()
