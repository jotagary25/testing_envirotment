"""What the application does: transcribe a recording, and name its speakers."""

import json
import tempfile
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path

from transcriptor.audio import extract_audio
from transcriptor.ports import TranscriptionEngine, TranscriptionError
from transcriptor.rendering import render_markdown
from transcriptor.storage import load_transcript, save_transcript
from transcriptor.transcript import Transcript, Utterance

TRANSCRIPT_SUFFIX = ".transcript.json"


class TranscriptExistsError(RuntimeError):
    """Raised instead of silently replacing a transcript that may hold corrected names."""


class OutputDirectoryError(RuntimeError):
    """Raised when results could not be stored, before anything is sent or paid for."""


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
    resume_job: str | None = None,
    report: Callable[[str], None] = lambda message: None,
) -> tuple[Transcript, TranscriptFiles]:
    """Transcribe a recording, or collect a job an earlier run already submitted.

    Everything that can fail cheaply is checked before the paid request, and
    the provider's response is written to disk before it is interpreted.
    """
    files = TranscriptFiles.for_recording(media, out_dir)
    if files.transcript.exists() and not force:
        raise TranscriptExistsError(
            f"{files.transcript} already exists. Use --force to transcribe again and replace it."
        )
    ensure_writable(out_dir)

    job_id = resume_job or submit_recording(media, engine, language, report)
    report("Waiting for the transcript (several minutes for a long meeting)...")
    raw = engine.fetch(job_id)
    files.raw.write_text(json.dumps(raw, ensure_ascii=False, indent=2), encoding="utf-8")

    try:
        result = engine.parse(raw)
    except TranscriptionError as error:
        raise TranscriptionError(f"{error}. The engine's response was saved to {files.raw}") from error

    transcript = Transcript(
        source=media.name,
        engine=engine.name,
        language=language,
        utterances=result.utterances,
        speaker_names=match_participants(engine, job_id, participants, result.utterances, report),
        duration_ms=result.duration_ms,
    )
    save_transcript(files.transcript, transcript)
    files.markdown.write_text(render_markdown(transcript), encoding="utf-8")
    return transcript, files


def ensure_writable(directory: Path) -> None:
    try:
        directory.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryFile(dir=directory):
            pass
    except OSError as error:
        raise OutputDirectoryError(f"Cannot write to {directory}: {error.strerror or error}") from error


def submit_recording(
    media: Path, engine: TranscriptionEngine, language: str, report: Callable[[str], None]
) -> str:
    with tempfile.TemporaryDirectory() as scratch:
        report("Extracting audio...")
        audio = extract_audio(media, Path(scratch) / f"{media.stem}.mp3")
        report(f"Uploading to {engine.name}...")
        job_id = engine.submit(audio, language=language)
    report(f"Submitted as job {job_id}. If this run is interrupted, collect it later with --resume {job_id}")
    return job_id


def match_participants(
    engine: TranscriptionEngine,
    job_id: str,
    participants: Sequence[str],
    utterances: Sequence[Utterance],
    report: Callable[[str], None],
) -> dict[str, str]:
    """Best-effort naming: a failure here must never cost the transcript that is already paid for."""
    if not participants:
        return {}
    try:
        names = engine.identify_speakers(job_id, participants)
    except TranscriptionError as error:
        report(f"warning: speakers could not be matched to names ({error}). Name them with `speakers`.")
        return {}
    labels = {utterance.speaker for utterance in utterances}
    return {label: name for label, name in names.items() if label in labels}


def name_speakers(transcript_path: Path, names: dict[str, str]) -> Transcript:
    """Assign names to speaker labels and regenerate the Markdown. The text is never altered."""
    transcript = load_transcript(transcript_path)
    transcript.name_speakers(names)
    save_transcript(transcript_path, transcript)
    markdown_path_for(transcript_path).write_text(render_markdown(transcript), encoding="utf-8")
    return transcript
