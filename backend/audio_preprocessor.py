"""
audio_preprocessor.py
FFmpeg-based audio pre-processing pipeline for VoiceForge.
Strips silence, filters noise, normalizes levels, resamples to target sample rate mono.
Must be fail-open: always returns a usable audio path even if FFmpeg fails.
"""

import asyncio
import logging
import os
import shutil
import tempfile
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

logger = logging.getLogger(__name__)

# --- Tunable via environment variables ---
MIN_DURATION_S = float(os.getenv("VF_MIN_DURATION_S", "0.3"))


class AudioPreprocessorError(Exception):
    pass


class AudioPreprocessor:
    def __init__(self, ffmpeg_path: Optional[str] = None):
        self.ffmpeg_path = ffmpeg_path or self._resolve_ffmpeg()
        if not self.ffmpeg_path:
            raise AudioPreprocessorError(
                "FFmpeg not found. VoiceForge expects a bundled FFmpeg binary."
            )
        logger.info(f"[AudioPreprocessor] FFmpeg: {self.ffmpeg_path}")

    async def process(self, input_path: str, target_sample_rate: int = 16000) -> str:
        """
        Run the full pipeline. Returns path to cleaned mono WAV at target_sample_rate.
        Caller must call cleanup(returned_path) when done, OR use process_ctx().
        Returns original input_path unchanged if preprocessing fails.
        """
        input_path = str(input_path)
        if not self._is_valid_audio_file(input_path):
            logger.warning(f"[AudioPreprocessor] Invalid input, skipping: {input_path}")
            return input_path

        # ── Fast path: skip FFmpeg entirely if the file is already a mono
        #    PCM WAV at the exact target sample rate.  The frontend records
        #    16 kHz/mono/16-bit PCM WAV, which is exactly what providers
        #    need — resampling it again is pure waste (~1.5-3 s saved).
        if self._is_matching_wav(input_path, target_sample_rate):
            logger.info(
                "[AudioPreprocessor] Already mono PCM WAV @ %d Hz — skipping FFmpeg",
                target_sample_rate,
            )
            return input_path

        duration = await self._get_duration(input_path)
        if duration is not None and duration < MIN_DURATION_S:
            logger.info(f"[AudioPreprocessor] Short clip ({duration:.2f}s), skipping")
            return input_path

        output_path = self._make_temp_wav()
        try:
            await self._run_ffmpeg_pipeline(input_path, output_path, target_sample_rate)
            if self._is_valid_audio_file(output_path):
                logger.info(
                    f"[AudioPreprocessor] OK: "
                    f"{self._get_file_size_kb(input_path):.0f}KB → "
                    f"{self._get_file_size_kb(output_path):.0f}KB"
                )
                return output_path
            else:
                logger.warning("[AudioPreprocessor] Output invalid, using original")
                self._safe_delete(output_path)
                return input_path
        except Exception as e:
            logger.error(f"[AudioPreprocessor] Failed: {e}. Using original.")
            self._safe_delete(output_path)
            return input_path

    @asynccontextmanager
    async def process_ctx(self, input_path: str, target_sample_rate: int = 16000):
        """Async context manager: auto-deletes the temp file on exit."""
        clean_path = await self.process(input_path, target_sample_rate)
        try:
            yield clean_path
        finally:
            if clean_path != input_path:
                self.cleanup(clean_path)

    def cleanup(self, path: str) -> None:
        self._safe_delete(path)

    async def _run_ffmpeg_pipeline(
        self, input_path: str, output_path: str, target_sample_rate: int
    ) -> None:
        # Format conversion only: resample + mono. No loudnorm, no HPF.
        resample_filter = f"aresample={target_sample_rate}"
        format_filter = "aformat=channel_layouts=mono:sample_fmts=s16"
        filtergraph = ",".join([resample_filter, format_filter])

        cmd = [
            self.ffmpeg_path,
            "-y",
            "-loglevel",
            "error",
            "-i",
            input_path,
            "-af",
            filtergraph,
            "-ar",
            str(target_sample_rate),
            "-ac",
            "1",
            "-sample_fmt",
            "s16",
            "-f",
            "wav",
            output_path,
        ]
        logger.debug(f"[AudioPreprocessor] cmd: {' '.join(cmd)}")

        try:
            proc = await asyncio.create_subprocess_exec(
                *cmd,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            try:
                _, stderr_bytes = await asyncio.wait_for(proc.communicate(), timeout=30)
            except asyncio.TimeoutError:
                proc.kill()
                await proc.communicate()  # ensure process resources are released
                raise AudioPreprocessorError("FFmpeg timed out after 30 seconds")
        except FileNotFoundError:
            raise AudioPreprocessorError(f"FFmpeg not found at: {self.ffmpeg_path}")

        if proc.returncode != 0:
            error_msg = stderr_bytes.decode(errors="replace").strip() or "unknown error"
            raise AudioPreprocessorError(
                f"FFmpeg exit {proc.returncode}: {error_msg}"
            )

    def _resolve_ffmpeg(self) -> Optional[str]:
        base_dir = Path(__file__).parent
        bundled_paths = [
            base_dir / "_internal" / "ffmpeg.exe",
            base_dir / "_internal" / "ffmpeg",
            base_dir / "bin" / "ffmpeg.exe",
            base_dir / "bin" / "ffmpeg",
            base_dir / "ffmpeg.exe",
            base_dir / "ffmpeg",
            base_dir.parent / "resources" / "ffmpeg.exe",
            base_dir.parent / "resources" / "ffmpeg",
        ]
        for path in bundled_paths:
            if path.exists() and os.access(path, os.X_OK):
                return str(path)
        return shutil.which("ffmpeg")

    async def _get_duration(self, path: str) -> Optional[float]:
        ffprobe = self.ffmpeg_path.replace("ffmpeg", "ffprobe")
        if not Path(ffprobe).exists():
            ffprobe = shutil.which("ffprobe") or ffprobe
        try:
            proc = await asyncio.create_subprocess_exec(
                ffprobe,
                "-v", "error",
                "-show_entries", "format=duration",
                "-of", "default=noprint_wrappers=1:nokey=1",
                path,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            try:
                stdout_bytes, _ = await asyncio.wait_for(proc.communicate(), timeout=5)
            except asyncio.TimeoutError:
                proc.kill()
                await proc.communicate()
                return None
            if proc.returncode == 0 and stdout_bytes.strip():
                return float(stdout_bytes.decode(errors="replace").strip())
        except Exception:
            pass
        return None

    @staticmethod
    def _is_matching_wav(path: str, target_rate: int) -> bool:
        """Return True if *path* is already a mono 16-bit PCM WAV at *target_rate*.

        Reads only the 44-byte WAV header — no subprocess, takes microseconds.
        """
        try:
            with open(path, "rb") as f:
                hdr = f.read(44)
            if len(hdr) < 44:
                return False
            # RIFF / WAVE container
            if hdr[0:4] != b"RIFF" or hdr[8:12] != b"WAVE":
                return False
            # fmt sub-chunk
            if hdr[12:16] != b"fmt ":
                return False
            audio_fmt = int.from_bytes(hdr[20:22], "little")  # 1 = PCM
            channels = int.from_bytes(hdr[22:24], "little")
            sample_rate = int.from_bytes(hdr[24:28], "little")
            bits = int.from_bytes(hdr[34:36], "little")
            return (
                audio_fmt == 1
                and channels == 1
                and sample_rate == target_rate
                and bits == 16
            )
        except Exception:
            return False

    def _is_valid_audio_file(self, path: str) -> bool:
        try:
            return Path(path).exists() and Path(path).stat().st_size > 1024
        except Exception:
            return False

    def _get_file_size_kb(self, path: str) -> float:
        try:
            return Path(path).stat().st_size / 1024
        except Exception:
            return 0.0

    def _make_temp_wav(self) -> str:
        fd, path = tempfile.mkstemp(suffix="_vf_clean.wav", prefix="voiceforge_")
        os.close(fd)
        return path

    def _safe_delete(self, path: str) -> None:
        try:
            if path and Path(path).exists():
                Path(path).unlink()
        except Exception as e:
            logger.debug(f"[AudioPreprocessor] Could not delete {path}: {e}")
