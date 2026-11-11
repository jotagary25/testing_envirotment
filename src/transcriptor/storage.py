"""Persist a transcript as JSON, the source of truth the Markdown is rendered from."""

import json
from dataclasses import asdict
from pathlib import Path

from transcriptor.transcript import Transcript, Utterance

FORMAT_VERSION = 1


def save_transcript(path: Path, transcript: Transcript) -> None:
    document = {"version": FORMAT_VERSION, **asdict(transcript)}
    path.write_text(json.dumps(document, ensure_ascii=False, indent=2), encoding="utf-8")


def load_transcript(path: Path) -> Transcript:
    document = json.loads(path.read_text(encoding="utf-8"))
    return Transcript(
        source=document["source"],
        engine=document["engine"],
        language=document["language"],
        utterances=[Utterance(**utterance) for utterance in document["utterances"]],
        speaker_names=document["speaker_names"],
        duration_ms=document["duration_ms"],
    )
