"""What the application does: transcribe a recording, and name its speakers."""

import json
import tempfile
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path

from transcriptor.audio import extract_audio
from transcriptor.ports import TranscriptionEngine
from transcriptor.rendering import render_markdown
from transcriptor.storage import load_transcript, save_transcript
from transcriptor.transcript import Transcript

TRANSCRIPT_SUFFIX = ".transcript.json"


class TranscriptExistsError(RuntimeError):
    """Raised instead of silently replacing a transcript that may hold corrected names."""


@dataclass(frozen=True)
class TranscriptFiles:
    transcript: Path
    markdown: Path
    raw: Path

    @classmethod
    def for_recording(cls, media: Path, out_dir: Path) -> "TranscriptFiles":
        return cls(
            transcript=out_dir / f"{media.stem}{TRANSCRIPT_SUFFIX}",
            markdown=out_dir / f"{media.stem}.md",
            raw=out_dir / f"{media.stem}.raw.json",
        )


def markdown_path_for(transcript_path: Path) -> Path:
    return transcript_path.with_name(transcript_path.name.removesuffix(TRANSCRIPT_SUFFIX) + ".md")


def transcribe_recording(
    media: Path,
    out_dir: Path,
    *,
    engine: TranscriptionEngine,
    language: str,
    participants: Sequence[str] = (),
    force: bool = False,
    report: Callable[[str], None] = lambda message: None,
) -> tuple[Transcript, TranscriptFiles]:
    files = TranscriptFiles.for_recording(media, out_dir)
    if files.transcript.exists() and not force:
        raise TranscriptExistsError(
            f"{files.transcript} already exists. Use --force to transcribe again and replace it."
        )

    with tempfile.TemporaryDirectory() as scratch:
        report("Extracting audio...")
        audio = extract_audio(media, Path(scratch) / f"{media.stem}.mp3")
        report(f"Transcribing with {engine.name} (several minutes for a long meeting)...")
        result = engine.transcribe(audio, language=language, participants=participants)

    out_dir.mkdir(parents=True, exist_ok=True)
    # The raw response is saved first: it is the paid result and must survive any later failure.
    files.raw.write_text(json.dumps(result.raw, ensure_ascii=False, indent=2), encoding="utf-8")
    transcript = Transcript(
        source=media.name,
        engine=engine.name,
        language=language,
        utterances=result.utterances,
        speaker_names=dict(result.speaker_names),
        duration_ms=result.duration_ms,
    )
    save_transcript(files.transcript, transcript)
    files.markdown.write_text(render_markdown(transcript), encoding="utf-8")
    return transcript, files


def name_speakers(transcript_path: Path, names: dict[str, str]) -> Transcript:
    """Assign names to speaker labels and regenerate the Markdown. The text is never altered."""
    transcript = load_transcript(transcript_path)
    transcript.name_speakers(names)
    save_transcript(transcript_path, transcript)
    markdown_path_for(transcript_path).write_text(render_markdown(transcript), encoding="utf-8")
    return transcript
