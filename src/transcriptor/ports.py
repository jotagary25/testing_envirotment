"""The boundary between the application and any transcription provider.

A transcription is a paid, long-running job, so the port exposes its steps
separately: the application can report the job id as soon as it exists, save
the provider's response before interpreting it, and resume a job that was
submitted by an earlier run.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

from transcriptor.transcript import Utterance


class TranscriptionError(RuntimeError):
    """Raised when a provider cannot produce a transcript."""


class JobNotReadyError(TranscriptionError):
    """Raised when waiting for a job was given up; the job may still finish and can be resumed."""

    def __init__(self, message: str, job_id: str) -> None:
        super().__init__(message)
        self.job_id = job_id


@dataclass(frozen=True)
class EngineResult:
    utterances: list[Utterance]
    duration_ms: int | None


class TranscriptionEngine(Protocol):
    name: str

    def submit(self, audio: Path, *, language: str) -> str:
        """Send one whole audio file for diarized transcription and return its job id."""
        ...

    def fetch(self, job_id: str) -> dict:
        """Wait for a job and return the provider's untouched response."""
        ...

    def parse(self, raw: dict) -> EngineResult:
        """Interpret a provider response as utterances with stable speaker labels."""
        ...

    def identify_speakers(self, job_id: str, participants: Sequence[str]) -> dict[str, str]:
        """Match participant names to speaker labels. Returns {label: name} for the matches found."""
        ...
