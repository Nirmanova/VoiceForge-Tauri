#!/usr/bin/env python3
"""
VoiceForge STT test script.

Sends a sample audio file to the backend STT endpoints and prints transcript/errors.
Run with the VoiceForge app running (backend must be up) or start the backend manually.

Usage:
  python scripts/test_stt.py [--port 8000] [--audio path/to/audio.wav]
  python scripts/test_stt.py --dual  # Test dual STT (Sarvam + ElevenLabs)

If --audio is omitted, creates a minimal 5-second WAV (silence) for pipeline testing.
For meaningful transcripts, use a real speech file.

Requires: requests (pip install requests)
"""

from __future__ import annotations

import argparse
import json
import struct
import sys
from pathlib import Path

try:
    import requests
except ImportError:
    print("Error: 'requests' is required. Run: pip install requests")
    sys.exit(1)

PORTS = [8000, 8001, 8002]
DEFAULT_PRIMARY = "elevenlabs"
DEFAULT_PRIMARY_MODEL = "eleven_multilingual_v2"
DEFAULT_SECONDARY = "sarvam"
DEFAULT_SECONDARY_MODEL = "saaras:v3"


def create_sample_wav(path: Path, duration_sec: float = 5.0, sample_rate: int = 44100) -> None:
    """Create a minimal valid WAV file (silence) for pipeline testing."""
    n_samples = int(duration_sec * sample_rate)
    n_bytes = n_samples * 2  # 16-bit
    with open(path, "wb") as f:
        # RIFF header
        f.write(b"RIFF")
        f.write(struct.pack("<I", 36 + n_bytes))
        f.write(b"WAVE")
        # fmt chunk
        f.write(b"fmt ")
        f.write(struct.pack("<I", 16))
        f.write(struct.pack("<H", 1))  # PCM
        f.write(struct.pack("<H", 1))  # mono
        f.write(struct.pack("<I", sample_rate))
        f.write(struct.pack("<I", sample_rate * 2))
        f.write(struct.pack("<H", 2))
        f.write(struct.pack("<H", 16))
        # data chunk
        f.write(b"data")
        f.write(struct.pack("<I", n_bytes))
        f.write(b"\x00" * n_bytes)
    print(f"Created sample WAV: {path} ({duration_sec}s, {sample_rate} Hz, {path.stat().st_size} bytes)")


def find_backend_port() -> int | None:
    for port in PORTS:
        try:
            r = requests.get(f"http://127.0.0.1:{port}/api/health", timeout=2)
            if r.ok:
                return port
        except Exception:
            continue
    return None


def test_single(
    base_url: str,
    audio_path: Path,
    provider: str = "openai",
    model: str = "whisper-1",
    language: str = "en",
    api_key: str = "",
) -> dict:
    """POST to /api/stt/transcribe and return parsed JSON."""
    url = f"{base_url}/stt/transcribe"
    with open(audio_path, "rb") as f:
        files = {"audio": (audio_path.name, f, "audio/wav")}
        data = {
            "provider": provider,
            "model": model,
            "language": language,
            "api_key": api_key,
            "dictionary": "[]",
            "timeout": "60",
            "post_processing": "true",
            "mode": "auto",
            "user_system_prompt": "",
            "domain": "general",
            "stt_hint_prompt": "",
        }
        r = requests.post(url, files=files, data=data, timeout=90)
    try:
        return r.json()
    except Exception:
        return {"error": r.text or f"HTTP {r.status_code}", "transcript": ""}


def test_dual(
    base_url: str,
    audio_path: Path,
    primary_provider: str = DEFAULT_PRIMARY,
    primary_model: str = DEFAULT_PRIMARY_MODEL,
    primary_language: str = "en",
    primary_api_key: str = "",
    secondary_provider: str = DEFAULT_SECONDARY,
    secondary_model: str = DEFAULT_SECONDARY_MODEL,
    secondary_language: str = "",
    secondary_api_key: str = "",
) -> dict:
    """POST to /api/stt/transcribe-dual and return parsed JSON."""
    url = f"{base_url}/stt/transcribe-dual"
    with open(audio_path, "rb") as f:
        files = {"audio": (audio_path.name, f, "audio/wav")}
        data = {
            "primary_provider": primary_provider,
            "primary_model": primary_model,
            "primary_language": primary_language,
            "primary_api_key": primary_api_key,
            "secondary_provider": secondary_provider,
            "secondary_model": secondary_model,
            "secondary_language": secondary_language,
            "secondary_api_key": secondary_api_key,
            "dictionary": "[]",
            "timeout": "60",
            "post_processing": "true",
            "mode": "auto",
            "user_system_prompt": "",
            "domain": "general",
            "llm_provider": "",
            "llm_model": "",
            "llm_api_key": "",
            "llm_timeout": "30",
            "stt_hint_prompt": "",
        }
        r = requests.post(url, files=files, data=data, timeout=120)
    try:
        return r.json()
    except Exception:
        return {"error": r.text or f"HTTP {r.status_code}", "transcript": ""}


def main() -> None:
    ap = argparse.ArgumentParser(description="Test VoiceForge STT endpoints")
    ap.add_argument("--port", type=int, default=None, help=f"Backend port (default: first of {PORTS} with backend)")
    ap.add_argument("--audio", type=Path, default=None, help="Path to WAV file (default: create 5s silence)")
    ap.add_argument("--dual", action="store_true", help="Test dual STT (default)")
    ap.add_argument("--single", action="store_true", help="Test single provider instead of dual")
    ap.add_argument("--primary-key", default="", help="Primary provider API key (env: ELEVENLABS_API_KEY)")
    ap.add_argument("--secondary-key", default="", help="Secondary provider API key (env: SARVAM_API_KEY)")
    args = ap.parse_args()

    import os
    primary_key = args.primary_key or os.environ.get("ELEVENLABS_API_KEY", "")
    secondary_key = args.secondary_key or os.environ.get("SARVAM_API_KEY", "")

    port = args.port or find_backend_port()
    if not port:
        print("Error: No backend found. Start VoiceForge or run the backend on one of", PORTS)
        sys.exit(1)
    base_url = f"http://127.0.0.1:{port}/api"
    print(f"Using backend at {base_url}\n")

    if args.audio:
        audio_path = args.audio.resolve()
        if not audio_path.exists():
            print(f"Error: Audio file not found: {audio_path}")
            sys.exit(1)
        print(f"Using audio: {audio_path} ({audio_path.stat().st_size} bytes)")
    else:
        audio_path = Path(__file__).parent / "test_sample.wav"
        create_sample_wav(audio_path)

    if args.dual or (not args.single and not args.dual):
        # Default to dual since that's the failing case
        if not args.dual and not args.single:
            print("Testing dual STT (default). Use --single for single provider.\n")
        print("--- Dual STT (transcribe-dual) ---")
        result = test_dual(
            base_url,
            audio_path,
            primary_api_key=primary_key,
            secondary_api_key=secondary_key,
        )
        print("Response:")
        print(json.dumps(result, indent=2))
        if result.get("error"):
            print("\n[ERROR]", result["error"])
        if result.get("transcript"):
            print("\n[TRANSCRIPT]", result["transcript"])
        if result.get("primary_error"):
            print("\n[PRIMARY ERROR]", result["primary_error"])
        if result.get("secondary_error"):
            print("\n[SECONDARY ERROR]", result["secondary_error"])

    if args.single:
        print("\n--- Single STT (transcribe) ---")
        result = test_single(base_url, audio_path, api_key=primary_key or secondary_key)
        print("Response:")
        print(json.dumps(result, indent=2))
        if result.get("error"):
            print("\n[ERROR]", result["error"])
        if result.get("transcript"):
            print("\n[TRANSCRIPT]", result["transcript"])


if __name__ == "__main__":
    main()
