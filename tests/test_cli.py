import json
import shutil
import subprocess

import pytest

from transcriptor.cli import main
from transcriptor.ports import EngineResult, JobNotReadyError, TranscriptionError
from transcriptor.transcript import Utterance

pytestmark = pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg is not installed")

RAW = {"id": "t-1", "status": "completed"}


class FakeEngine:
    name = "fake/engine"

    def __init__(self, fetch_error=None, parse_error=None, identify_error=None):
        self.fetch_error = fetch_error
        self.parse_error = parse_error
        self.identify_error = identify_error
        self.submitted: list[dict] = []
        self.fetched: list[str] = []
        self.identified: list[tuple[str, list[str]]] = []

    def submit(self, audio, *, language):
        self.submitted.append({"suffix": audio.suffix, "existed": audio.is_file(), "language": language})
        return "t-1"

    def fetch(self, job_id):
        self.fetched.append(job_id)
        if self.fetch_error:
            raise self.fetch_error
        return RAW

    def parse(self, raw):
        if self.parse_error:
            raise self.parse_error
        return EngineResult(
            utterances=[
                Utterance(speaker="A", start_ms=0, end_ms=4_000, text="Buenos días, soy Gary."),
                Utterance(speaker="B", start_ms=4_000, end_ms=9_000, text="Hola Gary, empecemos."),
            ],
            duration_ms=9_000,
        )

    def identify_speakers(self, job_id, participants):
        self.identified.append((job_id, list(participants)))
        if self.identify_error:
            raise self.identify_error
        return {"A": "Gary"}


@pytest.fixture
def recording(tmp_path):
    path = tmp_path / "weekly.wav"
    subprocess.run(
        ["ffmpeg", "-nostdin", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=duration=1", str(path)],
        check=True,
    )
    return path


def written_files(recording) -> set[str]:
    return {path.name for path in recording.parent.iterdir()} - {recording.name}


def test_transcribe_writes_markdown_transcript_and_raw_response(recording, tmp_path, capsys):
    engine = FakeEngine()
    out_dir = tmp_path / "out"

    exit_code = main(
        ["transcribe", str(recording), "--participants", "Gary, María", "--out-dir", str(out_dir)],
        engine=engine,
    )

    assert exit_code == 0
    assert engine.submitted == [{"suffix": ".mp3", "existed": True, "language": "es"}]
    assert engine.fetched == ["t-1"]
    assert engine.identified == [("t-1", ["Gary", "María"])]
    markdown = (out_dir / "weekly.md").read_text(encoding="utf-8")
    assert "**[00:00:00] Gary:** Buenos días, soy Gary." in markdown
    assert "**[00:00:04] Speaker B:** Hola Gary, empecemos." in markdown
    stored = json.loads((out_dir / "weekly.transcript.json").read_text(encoding="utf-8"))
    assert stored["source"] == "weekly.wav"
    assert stored["speaker_names"] == {"A": "Gary"}
    assert json.loads((out_dir / "weekly.raw.json").read_text(encoding="utf-8")) == RAW
    captured = capsys.readouterr()
    assert "weekly.md" in captured.out
    assert "t-1" in captured.err


def test_transcribe_without_participants_does_not_ask_for_names(recording):
    engine = FakeEngine()

    assert main(["transcribe", str(recording)], engine=engine) == 0

    assert engine.identified == []
    stored = json.loads(recording.with_name("weekly.transcript.json").read_text(encoding="utf-8"))
    assert stored["speaker_names"] == {}


def test_transcribe_refuses_to_overwrite_an_existing_transcript(recording, capsys):
    existing = recording.with_name("weekly.transcript.json")
    existing.write_text("{}", encoding="utf-8")
    engine = FakeEngine()

    exit_code = main(["transcribe", str(recording)], engine=engine)

    assert exit_code == 1
    assert engine.submitted == []
    assert existing.read_text(encoding="utf-8") == "{}"
    assert "--force" in capsys.readouterr().err


def test_transcribe_without_an_api_key_explains_how_to_set_it(recording, monkeypatch, capsys):
    monkeypatch.delenv("ASSEMBLYAI_API_KEY", raising=False)

    exit_code = main(["transcribe", str(recording)])

    assert exit_code == 1
    assert "ASSEMBLYAI_API_KEY" in capsys.readouterr().err
    assert written_files(recording) == set()


def test_unwritable_output_directory_is_rejected_before_anything_is_sent(recording, tmp_path, capsys):
    blocker = tmp_path / "not-a-directory"
    blocker.write_text("", encoding="utf-8")
    engine = FakeEngine()

    exit_code = main(["transcribe", str(recording), "--out-dir", str(blocker / "out")], engine=engine)

    assert exit_code == 1
    assert engine.submitted == []
    assert "error: Cannot write to" in capsys.readouterr().err


def test_failed_transcription_is_reported_and_writes_nothing(recording, capsys):
    engine = FakeEngine(fetch_error=TranscriptionError("quota exceeded"))

    exit_code = main(["transcribe", str(recording)], engine=engine)

    captured = capsys.readouterr()
    assert exit_code == 1
    assert "quota exceeded" in captured.err
    assert "The job may still finish" not in captured.err
    assert written_files(recording) == set()


def test_interrupted_wait_explains_how_to_resume_the_paid_job(recording, capsys):
    engine = FakeEngine(fetch_error=JobNotReadyError("AssemblyAI unreachable for transcript t-1", "t-1"))

    exit_code = main(["transcribe", str(recording)], engine=engine)

    assert exit_code == 1
    assert f'transcriptor transcribe "{recording}" --resume t-1' in capsys.readouterr().err


def test_resume_collects_an_existing_job_without_uploading_again(recording):
    engine = FakeEngine()

    exit_code = main(["transcribe", str(recording), "--resume", "t-9", "--participants", "Gary"], engine=engine)

    assert exit_code == 0
    assert engine.submitted == []
    assert engine.fetched == ["t-9"]
    assert engine.identified == [("t-9", ["Gary"])]
    assert "Buenos días, soy Gary." in recording.with_name("weekly.md").read_text(encoding="utf-8")


def test_raw_response_survives_a_response_that_cannot_be_parsed(recording, capsys):
    engine = FakeEngine(parse_error=TranscriptionError("AssemblyAI returned a response in an unexpected shape"))

    exit_code = main(["transcribe", str(recording)], engine=engine)

    raw_path = recording.with_name("weekly.raw.json")
    assert exit_code == 1
    assert json.loads(raw_path.read_text(encoding="utf-8")) == RAW
    assert str(raw_path) in capsys.readouterr().err
    assert not recording.with_name("weekly.transcript.json").exists()


def test_failed_name_matching_keeps_the_transcript_and_warns(recording, capsys):
    engine = FakeEngine(identify_error=TranscriptionError("understanding service down"))

    exit_code = main(["transcribe", str(recording), "--participants", "Gary"], engine=engine)

    stored = json.loads(recording.with_name("weekly.transcript.json").read_text(encoding="utf-8"))
    assert exit_code == 0
    assert stored["speaker_names"] == {}
    assert len(stored["utterances"]) == 2
    assert "understanding service down" in capsys.readouterr().err


@pytest.fixture
def transcript_path(recording):
    main(["transcribe", str(recording), "--participants", "Gary"], engine=FakeEngine())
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


def test_speakers_on_a_missing_transcript_reports_a_clean_error(tmp_path, capsys):
    exit_code = main(["speakers", str(tmp_path / "nope.transcript.json")])

    assert exit_code == 1
    assert capsys.readouterr().err.startswith("error: ")
