import json

import httpx
import pytest

from transcriptor.engines.assemblyai import AssemblyAIEngine
from transcriptor.ports import JobNotReadyError, TranscriptionError
from transcriptor.transcript import Utterance

API_KEY = "secret-test-key"
UPLOAD_URL = "https://cdn.assemblyai.test/upload/abc"

COMPLETED = {
    "id": "t-1",
    "status": "completed",
    "audio_duration": 125,
    "utterances": [
        {"speaker": "A", "text": "Buenos días.", "start": 240, "end": 1500},
        {"speaker": "B", "text": "Hola, ¿empezamos?", "start": 1600, "end": 3200},
    ],
}


class FakeApi:
    """Records every request and replays scripted answers.

    A scripted poll is a dict (200 with that JSON), an int (that HTTP status)
    or an exception (raised as a transport failure).
    """

    def __init__(self, polls=(), upload=200, understanding=None):
        self.polls = list(polls)
        self.upload = upload
        self.understanding = understanding or {}
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        request.read()
        self.requests.append(request)
        if request.url.path == "/v2/upload":
            return self.answer(self.upload, {"upload_url": UPLOAD_URL})
        if request.url.host == "llm-gateway.assemblyai.com":
            return httpx.Response(200, json=self.understanding)
        if request.method == "POST":
            return httpx.Response(200, json={"id": "t-1", "status": "queued"})
        return self.answer(self.polls.pop(0), None)

    @staticmethod
    def answer(scripted, success_body) -> httpx.Response:
        if isinstance(scripted, Exception):
            raise scripted
        if isinstance(scripted, dict):
            return httpx.Response(200, json=scripted)
        if scripted == 200:
            return httpx.Response(200, json=success_body)
        return httpx.Response(scripted, text="provider said no")

    def body_sent_to(self, path: str) -> dict:
        [request] = [r for r in self.requests if r.method == "POST" and r.url.path == path]
        return json.loads(request.content)

    def poll_count(self) -> int:
        return len([r for r in self.requests if r.method == "GET"])


def make_engine(api: FakeApi, **options) -> AssemblyAIEngine:
    client = httpx.Client(transport=httpx.MockTransport(api))
    return AssemblyAIEngine(API_KEY, client=client, sleep=lambda seconds: None, **options)


@pytest.fixture
def audio(tmp_path):
    path = tmp_path / "meeting.mp3"
    path.write_bytes(b"fake-audio-bytes")
    return path


def test_whole_file_is_submitted_in_one_diarized_request(audio):
    api = FakeApi()

    job_id = make_engine(api).submit(audio, language="es")

    uploads = [r for r in api.requests if r.url.path == "/v2/upload"]
    assert job_id == "t-1"
    assert len(uploads) == 1
    assert uploads[0].content == b"fake-audio-bytes"
    assert uploads[0].headers["authorization"] == API_KEY
    assert api.body_sent_to("/v2/transcript") == {
        "audio_url": UPLOAD_URL,
        "speech_models": ["universal-3-5-pro"],
        "language_code": "es",
        "speaker_labels": True,
    }


def test_fetch_waits_until_the_transcript_is_completed():
    api = FakeApi(polls=[{"status": "queued"}, {"status": "processing"}, COMPLETED])

    assert make_engine(api).fetch("t-1") == COMPLETED
    assert api.poll_count() == 3


def test_fetch_keeps_waiting_through_transient_failures():
    api = FakeApi(polls=[503, httpx.ReadTimeout("slow"), {"status": "processing"}, 429, 500, COMPLETED])

    assert make_engine(api, max_consecutive_failures=3).fetch("t-1") == COMPLETED


def test_fetch_gives_up_after_repeated_failures_and_names_the_job():
    api = FakeApi(polls=[503, httpx.ConnectError("offline"), 503])

    with pytest.raises(JobNotReadyError) as error:
        make_engine(api, max_consecutive_failures=3).fetch("t-1")

    assert error.value.job_id == "t-1"
    assert "t-1" in str(error.value)
    assert api.poll_count() == 3


def test_fetch_stops_at_the_maximum_wait_and_names_the_job():
    api = FakeApi(polls=[{"status": "processing"}] * 3)

    with pytest.raises(JobNotReadyError) as error:
        make_engine(api, poll_seconds=5, max_wait_seconds=10).fetch("t-1")

    assert error.value.job_id == "t-1"
    assert api.poll_count() == 3


def test_failed_transcription_reports_the_provider_reason_and_is_not_resumable():
    api = FakeApi(polls=[{"status": "error", "error": "Audio duration is too short."}])

    with pytest.raises(TranscriptionError) as error:
        make_engine(api).fetch("t-1")

    assert "Audio duration is too short." in str(error.value)
    assert not isinstance(error.value, JobNotReadyError)


def test_unknown_job_is_rejected_immediately():
    api = FakeApi(polls=[404])

    with pytest.raises(TranscriptionError) as error:
        make_engine(api).fetch("nope")

    assert "404" in str(error.value)
    assert not isinstance(error.value, JobNotReadyError)
    assert api.poll_count() == 1


def test_rejected_api_key_is_reported_without_leaking_it(audio):
    api = FakeApi(upload=401)

    with pytest.raises(TranscriptionError) as error:
        make_engine(api).submit(audio, language="es")

    assert "401" in str(error.value)
    assert "ASSEMBLYAI_API_KEY" in str(error.value)
    assert API_KEY not in str(error.value)


def test_network_failure_while_uploading_is_reported_as_a_transcription_error(audio):
    api = FakeApi(upload=httpx.ConnectError("offline"))

    with pytest.raises(TranscriptionError) as error:
        make_engine(api).submit(audio, language="es")

    assert "offline" in str(error.value)
    assert API_KEY not in str(error.value)


def test_completed_response_becomes_utterances_with_their_labels():
    result = make_engine(FakeApi()).parse(COMPLETED)

    assert result.utterances == [
        Utterance(speaker="A", start_ms=240, end_ms=1500, text="Buenos días."),
        Utterance(speaker="B", start_ms=1600, end_ms=3200, text="Hola, ¿empezamos?"),
    ]
    assert result.duration_ms == 125_000


def test_recording_without_detected_speech_is_reported():
    with pytest.raises(TranscriptionError) as error:
        make_engine(FakeApi()).parse({"status": "completed", "audio_duration": 3, "utterances": None})

    assert "no speech" in str(error.value).lower()


def test_response_in_an_unexpected_shape_is_reported():
    malformed = {"status": "completed", "utterances": [{"speaker": "A", "start": 0, "end": 10}]}

    with pytest.raises(TranscriptionError) as error:
        make_engine(FakeApi()).parse(malformed)

    assert "unexpected" in str(error.value).lower()


def test_participants_are_matched_to_labels_and_shared_names_keep_both_labels():
    api = FakeApi(
        understanding={
            "speech_understanding": {
                "response": {
                    "speaker_identification": {"mapping": {"A": "Gary", "B": "B", "C": "Gary"}, "status": "success"}
                }
            }
        }
    )

    names = make_engine(api).identify_speakers("t-1", ["Gary", "María"])

    assert names == {"A": "Gary", "C": "Gary"}
    assert api.body_sent_to("/v1/understanding") == {
        "transcript_id": "t-1",
        "speech_understanding": {
            "request": {
                "speaker_identification": {
                    "speaker_type": "name",
                    "speakers": [{"name": "Gary"}, {"name": "María"}],
                    "effort": "medium",
                }
            }
        },
    }
