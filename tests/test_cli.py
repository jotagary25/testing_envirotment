import json
import shutil
import subprocess

import pytest

from transcriptor.cli import main
from transcriptor.ports import EngineResult, TranscriptionError
from transcriptor.transcript import Utterance

pytestmark = pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg is not installed")


class FakeEngine:
    name = "fake/engine"

    def __init__(self, failure: str | None = None):
        self.failure = failure
        self.calls: list[dict] = []

    def transcribe(self, audio, *, language, participants=()):
        self.calls.append(
            {"suffix": audio.suffix, "existed": audio.is_file(), "language": language, "participants": list(participants)}
        )
        if self.failure:
            raise TranscriptionError(self.failure)
        return EngineResult(
            utterances=[
                Utterance(speaker="A", start_ms=0, end_ms=4_000, text="Buenos días, soy Gary."),
                Utterance(speaker="B", start_ms=4_000, end_ms=9_000, text="Hola Gary, empecemos."),
            ],
            speaker_names={"A": "Gary"},
            duration_ms=9_000,
            raw={"id": "t-1", "status": "completed"},
        )


@pytest.fixture
def recording(tmp_path):
    path = tmp_path / "weekly.wav"
    subprocess.run(
        ["ffmpeg", "-nostdin", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=duration=1", str(path)],
        check=True,
    )
    return path


def test_transcribe_writes_markdown_transcript_and_raw_response(recording, tmp_path, capsys):
    engine = FakeEngine()
    out_dir = tmp_path / "out"

    exit_code = main(
        ["transcribe", str(recording), "--participants", "Gary, María", "--out-dir", str(out_dir)],
        engine=engine,
    )

    assert exit_code == 0
    assert engine.calls == [
        {"suffix": ".mp3", "existed": True, "language": "es", "participants": ["Gary", "María"]}
    ]
    markdown = (out_dir / "weekly.md").read_text(encoding="utf-8")
    assert "**[00:00:00] Gary:** Buenos días, soy Gary." in markdown
    assert "**[00:00:04] Speaker B:** Hola Gary, empecemos." in markdown
    stored = json.loads((out_dir / "weekly.transcript.json").read_text(encoding="utf-8"))
    assert stored["source"] == "weekly.wav"
    assert stored["speaker_names"] == {"A": "Gary"}
    assert json.loads((out_dir / "weekly.raw.json").read_text(encoding="utf-8")) == {"id": "t-1", "status": "completed"}
    assert "weekly.md" in capsys.readouterr().out


def test_transcribe_refuses_to_overwrite_an_existing_transcript(recording, capsys):
    existing = recording.with_name("weekly.transcript.json")
    existing.write_text("{}", encoding="utf-8")
    engine = FakeEngine()

    exit_code = main(["transcribe", str(recording)], engine=engine)

    assert exit_code == 1
    assert engine.calls == []
    assert existing.read_text(encoding="utf-8") == "{}"
    assert "--force" in capsys.readouterr().err


def test_transcribe_without_an_api_key_explains_how_to_set_it(recording, monkeypatch, capsys):
    monkeypatch.delenv("ASSEMBLYAI_API_KEY", raising=False)

    exit_code = main(["transcribe", str(recording)])

    assert exit_code == 1
    assert "ASSEMBLYAI_API_KEY" in capsys.readouterr().err
    assert not recording.with_name("weekly.transcript.json").exists()


def test_engine_failure_is_reported_and_writes_nothing(recording, capsys):
    exit_code = main(["transcribe", str(recording)], engine=FakeEngine(failure="quota exceeded"))

    assert exit_code == 1
    assert "quota exceeded" in capsys.readouterr().err
    assert not recording.with_name("weekly.transcript.json").exists()
    assert not recording.with_name("weekly.md").exists()


@pytest.fixture
def transcript_path(recording):
    main(["transcribe", str(recording)], engine=FakeEngine())
    return recording.with_name("weekly.transcript.json")


def test_speakers_lists_each_label_with_name_and_a_quote(transcript_path, capsys):
    capsys.readouterr()

    exit_code = main(["speakers", str(transcript_path)])

    output = capsys.readouterr().out
    assert exit_code == 0
    assert "A  Gary" in output
    assert "B  (unnamed)" in output
    assert "[00:00:04] Hola Gary, empecemos." in output


def test_speakers_assigns_names_and_regenerates_the_markdown(transcript_path):
    exit_code = main(["speakers", str(transcript_path), "B=María López", "A=Gary F."])

    stored = json.loads(transcript_path.read_text(encoding="utf-8"))
    markdown = transcript_path.with_name("weekly.md").read_text(encoding="utf-8")
    assert exit_code == 0
    assert stored["speaker_names"] == {"A": "Gary F.", "B": "María López"}
    assert [u["text"] for u in stored["utterances"]] == ["Buenos días, soy Gary.", "Hola Gary, empecemos."]
    assert "**[00:00:00] Gary F.:** Buenos días, soy Gary." in markdown
    assert "**[00:00:04] María López:** Hola Gary, empecemos." in markdown


def test_speakers_rejects_an_unknown_label_and_changes_nothing(transcript_path, capsys):
    before = transcript_path.read_text(encoding="utf-8")

    exit_code = main(["speakers", str(transcript_path), "Z=Nobody"])

    assert exit_code == 1
    assert "Labels in this transcript: A, B" in capsys.readouterr().err
    assert transcript_path.read_text(encoding="utf-8") == before
