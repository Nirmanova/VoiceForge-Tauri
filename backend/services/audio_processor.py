"""
Audio format conversion for VoiceForge.

Format conversion only — no enhancement, no filtering.
`convert_to_wav` can produce 16-bit PCM mono WAV at 16 kHz when pydub is available.

The STT router currently passes uploads through `encode_audio_for_provider`, which returns
the original path (browser typically sends WebM/Opus; cloud STT APIs accept that). Local
Whisper / IndicWhisper use faster-whisper / HF pipelines that read the file path directly.
"""

import logging
import os
import tempfile
import uuid
from pathlib import Path

logger = logging.getLogger(__name__)

try:
    from pydub import AudioSegment
    PYDUB_AVAILABLE = True
except ImportError:
    PYDUB_AVAILABLE = False

try:
    import static_ffmpeg
    static_ffmpeg.add_paths()
except ImportError:
    pass

WAV_SAMPLE_RATE = 16000
WAV_CHANNELS = 1
WAV_SAMPLE_WIDTH = 2  # 16-bit PCM

PROVIDER_SAMPLE_RATES = {
    "groq": 16000,
    "openai": 16000,
    "local_whisper": 16000,
    "indic_whisper": 16000,
    "gemini": 16000,
    "sarvam": 16000,
    "elevenlabs": 44100,
    "assemblyai": 16000,
    "deepgram": 16000,
}


def convert_to_wav(audio_path: str) -> str:
    """Convert any supported format (webm, ogg, mp3, etc.) to 16-bit PCM mono WAV at 16 kHz."""
    if not PYDUB_AVAILABLE:
        return audio_path
    try:
        audio = AudioSegment.from_file(audio_path)
        try:
            from config import VOICEFORGE_MKDTEMP_PREFIX
            prefix = VOICEFORGE_MKDTEMP_PREFIX
        except ImportError:
            prefix = "voiceforge-"
        temp_dir = tempfile.mkdtemp(prefix=prefix)
        out_path = os.path.join(temp_dir, f"{uuid.uuid4().hex}.wav")
        audio = (
            audio.set_frame_rate(WAV_SAMPLE_RATE)
            .set_channels(WAV_CHANNELS)
            .set_sample_width(WAV_SAMPLE_WIDTH)
        )
        audio.export(out_path, format="wav")
        return out_path
    except Exception:
        return audio_path


def encode_audio_for_provider(processed_path: str, provider: str) -> str:
    """Return the path to upload for this provider (currently the original file unchanged)."""
    return processed_path
