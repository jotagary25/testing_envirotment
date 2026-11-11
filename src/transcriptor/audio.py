"""Extract the audio track of a recording into the shape the engine works best with.

Mono 16 kHz MP3 at 128 kbps is AssemblyAI's documented recommendation for
reducing file size without hurting transcription quality. The whole track is
kept in one file: splitting it is what breaks speaker attribution.
"""

import subprocess
from pathlib import Path


class AudioExtractionError(RuntimeError):
    """Raised when the audio track cannot be extracted from a media file."""


def extract_audio(media: Path, destination: Path) -> Path:
    if not media.is_file():
        raise AudioExtractionError(f"Media file not found: {media}")
    command = [
        "ffmpeg", "-nostdin", "-y", "-loglevel", "error",
        "-i", str(media),
        "-vn",
        # Keeps timestamps aligned when a screen recording has gaps in its audio.
        "-af", "aresample=async=1",
        "-ac", "1",
        "-ar", "16000",
        "-c:a", "libmp3lame",
        "-b:a", "128k",
        str(destination),
    ]  # fmt: skip
    try:
        result = subprocess.run(command, capture_output=True, text=True)
    except FileNotFoundError as error:
        raise AudioExtractionError("ffmpeg is not installed or not on PATH") from error
    if result.returncode != 0:
        reason = result.stderr.strip().splitlines()[-1] if result.stderr.strip() else "unknown error"
        raise AudioExtractionError(f"ffmpeg could not extract audio from {media.name}: {reason}")
    return destination
