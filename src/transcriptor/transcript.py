"""The transcript model: who said what, when, and what each speaker is called.

Speaker labels ("A", "B") are stable identifiers assigned by diarization.
Names are a separate mapping on top of them, so naming or renaming a speaker
never touches the transcribed text.
"""

from dataclasses import dataclass, field


class UnknownSpeakerError(ValueError):
    """Raised when a name is assigned to a label that is not in the transcript."""


@dataclass(frozen=True)
class Utterance:
    speaker: str
    start_ms: int
    end_ms: int
    text: str


@dataclass(frozen=True)
class SpeakerSummary:
    label: str
    name: str | None
    turns: int
    talk_ms: int
    samples: tuple[Utterance, ...]


@dataclass
class Transcript:
    source: str
    engine: str
    language: str
    utterances: list[Utterance]
    speaker_names: dict[str, str] = field(default_factory=dict)
    duration_ms: int | None = None

    def labels(self) -> list[str]:
        """Speaker labels in order of first appearance."""
        return list(dict.fromkeys(utterance.speaker for utterance in self.utterances))

    def display_name(self, label: str) -> str:
        return self.speaker_names.get(label) or f"Speaker {label}"

    def name_speakers(self, names: dict[str, str]) -> None:
        """Assign display names to labels. Rejects the whole request on an unknown label."""
        known = self.labels()
        unknown = [label for label in names if label not in known]
        if unknown:
            raise UnknownSpeakerError(
                f"Unknown speaker label(s): {', '.join(unknown)}. "
                f"Labels in this transcript: {', '.join(known)}."
            )
        self.speaker_names.update(names)

    def speaker_summaries(self, samples: int = 3) -> list[SpeakerSummary]:
        """Per speaker: turns, talk time, and their longest quotes in chronological order.

        The longest quotes are the ones that best reveal who is speaking.
        """
        summaries = []
        for label in self.labels():
            turns = [u for u in self.utterances if u.speaker == label]
            longest = sorted(turns, key=lambda u: len(u.text), reverse=True)[:samples]
            summaries.append(
                SpeakerSummary(
                    label=label,
                    name=self.speaker_names.get(label),
                    turns=len(turns),
                    talk_ms=sum(u.end_ms - u.start_ms for u in turns),
                    samples=tuple(sorted(longest, key=lambda u: u.start_ms)),
                )
            )
        return summaries
