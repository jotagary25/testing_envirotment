"""The boundary between the application and any transcription provider."""

from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

from transcriptor.transcript import Utterance


class TranscriptionError(RuntimeError):
    """Raised when a provider cannot produce a transcript."""


@dataclass(frozen=True)
class EngineResult:
    utterances: list[Utterance]
    # Names the provider inferred, keyed by stable speaker label.
    speaker_names: dict[str, str]
    duration_ms: int | None
    # The provider's untouched response, kept so a paid request never has to be repeated.
    raw: dict


class TranscriptionEngine(Protocol):
    name: str

    def transcribe(
        self, audio: Path, *, language: str, participants: Sequence[str] = ()
    ) -> EngineResult:
        """Transcribe one whole audio file with speaker attribution."""
        ...
