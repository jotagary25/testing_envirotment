"""Command line interface: `transcriptor transcribe` and `transcriptor speakers`."""

import argparse
import os
import sys
from pathlib import Path

from transcriptor.audio import AudioExtractionError
from transcriptor.engines.assemblyai import AssemblyAIEngine
from transcriptor.ports import JobNotReadyError, TranscriptionEngine, TranscriptionError
from transcriptor.rendering import format_timestamp
from transcriptor.storage import load_transcript
from transcriptor.transcript import Transcript, UnknownSpeakerError
from transcriptor.usecases import (
    OutputDirectoryError,
    TranscriptExistsError,
    name_speakers,
    transcribe_recording,
)

API_KEY_VARIABLE = "ASSEMBLYAI_API_KEY"
QUOTE_PREVIEW_CHARS = 200


class MissingApiKeyError(RuntimeError):
    pass


def main(argv: list[str] | None = None, *, engine: TranscriptionEngine | None = None) -> int:
    arguments = build_parser().parse_args(argv)
    try:
        if arguments.command == "transcribe":
            run_transcribe(arguments, engine)
        else:
            run_speakers(arguments)
    except JobNotReadyError as error:
        print(f"error: {error}", file=sys.stderr)
        print(
            "The job may still finish. Collect it without uploading or paying again with:\n"
            f'  transcriptor transcribe "{arguments.media}" --resume {error.job_id}',
            file=sys.stderr,
        )
        return 1
    except (
        AudioExtractionError,
        MissingApiKeyError,
        OutputDirectoryError,
        TranscriptExistsError,
        TranscriptionError,
        UnknownSpeakerError,
        OSError,
    ) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="transcriptor",
        description="Turn a meeting recording into a complete transcript with named speakers.",
    )
    commands = parser.add_subparsers(dest="command", required=True)

    transcribe = commands.add_parser(
        "transcribe",
        help="transcribe a video or audio file",
        description=f"Transcribe a whole recording in one request. Needs {API_KEY_VARIABLE} in the environment.",
    )
    transcribe.add_argument("media", type=Path, help="video or audio file of the meeting")
    transcribe.add_argument(
        "--participants",
        type=participant_list,
        default=[],
        metavar='"Name, Name"',
        help="people in the meeting, comma separated; the engine matches them to voices "
        "when their names are said during the conversation",
    )
    transcribe.add_argument("--language", default="es", help="spoken language code (default: es)")
    transcribe.add_argument("--out-dir", type=Path, help="where to write the results (default: next to the media file)")
    transcribe.add_argument("--force", action="store_true", help="transcribe again and replace an existing transcript")
    transcribe.add_argument(
        "--resume",
        metavar="JOB_ID",
        help="collect a job submitted by an earlier run instead of uploading the recording again",
    )

    speakers = commands.add_parser(
        "speakers",
        help="list the speakers of a transcript, or name them",
        description="Without assignments, list every speaker with sample quotes. "
        "With assignments, name the speakers and regenerate the Markdown.",
    )
    speakers.add_argument("transcript", type=Path, help="the .transcript.json file written by `transcribe`")
    speakers.add_argument(
        "assignments",
        nargs="*",
        type=assignment,
        metavar="LABEL=NAME",
        help='for example: A=Gary "B=María López"',
    )
    return parser


def participant_list(value: str) -> list[str]:
    return [name.strip() for name in value.split(",") if name.strip()]


def assignment(value: str) -> tuple[str, str]:
    label, separator, name = value.partition("=")
    if not separator or not label.strip() or not name.strip():
        raise argparse.ArgumentTypeError(f"expected LABEL=NAME, got {value!r}")
    return label.strip(), name.strip()


def run_transcribe(arguments: argparse.Namespace, engine: TranscriptionEngine | None) -> None:
    media: Path = arguments.media
    transcript, files = transcribe_recording(
        media,
        arguments.out_dir or media.parent,
        engine=engine or engine_from_environment(),
        language=arguments.language,
        participants=arguments.participants,
        force=arguments.force,
        resume_job=arguments.resume,
        report=lambda message: print(message, file=sys.stderr),
    )
    print(f"Transcript: {files.markdown}")
    print(f"Data:       {files.transcript}")
    print()
    print_speakers(transcript)
    print()
    print(f'Name or correct speakers with: transcriptor speakers "{files.transcript}" LABEL=NAME')


def run_speakers(arguments: argparse.Namespace) -> None:
    if arguments.assignments:
        transcript = name_speakers(arguments.transcript, dict(arguments.assignments))
    else:
        transcript = load_transcript(arguments.transcript)
    print_speakers(transcript)


def engine_from_environment() -> TranscriptionEngine:
    api_key = os.environ.get(API_KEY_VARIABLE, "").strip()
    if not api_key:
        raise MissingApiKeyError(
            f"{API_KEY_VARIABLE} is not set. Create a key at https://www.assemblyai.com/dashboard "
            f"and run: export {API_KEY_VARIABLE}=<your key>"
        )
    return AssemblyAIEngine(api_key)


def print_speakers(transcript: Transcript) -> None:
    for summary in transcript.speaker_summaries():
        turns = "turn" if summary.turns == 1 else "turns"
        print(
            f"{summary.label}  {summary.name or '(unnamed)'} - "
            f"{summary.turns} {turns}, {format_timestamp(summary.talk_ms)} talking"
        )
        for quote in summary.samples:
            text = quote.text if len(quote.text) <= QUOTE_PREVIEW_CHARS else quote.text[:QUOTE_PREVIEW_CHARS] + "..."
            print(f"    [{format_timestamp(quote.start_ms)}] {text}")


if __name__ == "__main__":
    sys.exit(main())
