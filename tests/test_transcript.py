import pytest

from transcriptor.transcript import Transcript, UnknownSpeakerError, Utterance


def make_transcript() -> Transcript:
    return Transcript(
        source="meeting.mp4",
        engine="fake",
        language="es",
        duration_ms=60_000,
        utterances=[
            Utterance(speaker="A", start_ms=0, end_ms=4_000, text="Buenos días a todos."),
            Utterance(speaker="B", start_ms=4_000, end_ms=5_000, text="Hola."),
            Utterance(speaker="A", start_ms=5_000, end_ms=15_000, text="Hoy revisamos el plan de despliegue."),
            Utterance(speaker="B", start_ms=15_000, end_ms=21_000, text="Tengo dudas sobre la migración."),
        ],
    )


def test_unnamed_speaker_is_shown_by_its_label():
    assert make_transcript().display_name("A") == "Speaker A"


def test_naming_a_speaker_changes_its_display_name_and_keeps_the_text():
    transcript = make_transcript()
    texts_before = [u.text for u in transcript.utterances]

    transcript.name_speakers({"A": "Gary"})

    assert transcript.display_name("A") == "Gary"
    assert transcript.display_name("B") == "Speaker B"
    assert [u.speaker for u in transcript.utterances] == ["A", "B", "A", "B"]
    assert [u.text for u in transcript.utterances] == texts_before


def test_naming_an_unknown_label_is_rejected_and_changes_nothing():
    transcript = make_transcript()

    with pytest.raises(UnknownSpeakerError) as error:
        transcript.name_speakers({"A": "Gary", "Z": "Nobody"})

    assert "Z" in str(error.value)
    assert "A, B" in str(error.value)
    assert transcript.speaker_names == {}


def test_speaker_summaries_report_turns_talk_time_and_longest_quotes_in_order():
    transcript = make_transcript()
    transcript.name_speakers({"B": "María"})

    first, second = transcript.speaker_summaries(samples=1)

    assert (first.label, first.name, first.turns, first.talk_ms) == ("A", None, 2, 14_000)
    assert [u.text for u in first.samples] == ["Hoy revisamos el plan de despliegue."]
    assert (second.label, second.name, second.turns, second.talk_ms) == ("B", "María", 2, 7_000)
    assert [u.text for u in second.samples] == ["Tengo dudas sobre la migración."]
