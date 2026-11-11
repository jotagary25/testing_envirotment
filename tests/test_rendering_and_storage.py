from transcriptor.rendering import render_markdown
from transcriptor.storage import load_transcript, save_transcript
from transcriptor.transcript import Transcript, Utterance


def make_transcript() -> Transcript:
    return Transcript(
        source="weekly sync.mp4",
        engine="fake",
        language="es",
        duration_ms=3_725_000,
        utterances=[
            Utterance(speaker="A", start_ms=5_000, end_ms=9_000, text="Buenos días."),
            Utterance(speaker="B", start_ms=3_661_000, end_ms=3_670_000, text="Cerramos aquí."),
        ],
        speaker_names={"A": "Gary"},
    )


def test_markdown_lists_every_utterance_in_order_with_time_and_speaker():
    markdown = render_markdown(make_transcript())

    assert markdown.startswith("# weekly sync.mp4\n")
    assert "- Duration: 01:02:05" in markdown
    assert "- Speakers: Gary, Speaker B" in markdown
    first = markdown.index("**[00:00:05] Gary:** Buenos días.")
    second = markdown.index("**[01:01:01] Speaker B:** Cerramos aquí.")
    assert first < second


def test_saved_transcript_loads_back_identical(tmp_path):
    path = tmp_path / "weekly.transcript.json"
    original = make_transcript()

    save_transcript(path, original)

    assert load_transcript(path) == original
