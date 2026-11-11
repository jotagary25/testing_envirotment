import json

import httpx
import pytest

from transcriptor.engines.assemblyai import AssemblyAIEngine
from transcriptor.ports import TranscriptionError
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
    """Records every request and replays scripted poll responses."""

    def __init__(self, polls, upload_status=200):
        self.polls = list(polls)
        self.upload_status = upload_status
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        request.read()
        self.requests.append(request)
        if request.url.path == "/v2/upload":
            if self.upload_status != 200:
                return httpx.Response(self.upload_status, text="Unauthorized")
            return httpx.Response(200, json={"upload_url": UPLOAD_URL})
        if request.method == "POST" and request.url.path == "/v2/transcript":
            return httpx.Response(200, json={"id": "t-1", "status": "queued"})
        return httpx.Response(200, json=self.polls.pop(0))

    def submitted_body(self) -> dict:
        [submit] = [r for r in self.requests if r.method == "POST" and r.url.path == "/v2/transcript"]
        return json.loads(submit.content)


def make_engine(api: FakeApi) -> AssemblyAIEngine:
    client = httpx.Client(transport=httpx.MockTransport(api))
    return AssemblyAIEngine(API_KEY, client=client, sleep=lambda seconds: None)


@pytest.fixture
def audio(tmp_path):
    path = tmp_path / "meeting.mp3"
    path.write_bytes(b"fake-audio-bytes")
    return path


def test_whole_file_is_sent_in_one_diarized_request_and_utterances_come_back(audio):
    api = FakeApi(polls=[{"status": "queued"}, {"status": "processing"}, COMPLETED])

    result = make_engine(api).transcribe(audio, language="es")

    uploads = [r for r in api.requests if r.url.path == "/v2/upload"]
    assert len(uploads) == 1
    assert uploads[0].content == b"fake-audio-bytes"
    assert uploads[0].headers["authorization"] == API_KEY
    assert api.submitted_body() == {
        "audio_url": UPLOAD_URL,
        "speech_models": ["universal-3-5-pro"],
        "language_code": "es",
        "speaker_labels": True,
    }
    assert result.utterances == [
        Utterance(speaker="A", start_ms=240, end_ms=1500, text="Buenos días."),
        Utterance(speaker="B", start_ms=1600, end_ms=3200, text="Hola, ¿empezamos?"),
    ]
    assert result.speaker_names == {}
    assert result.duration_ms == 125_000
    assert result.raw == COMPLETED


def test_participants_are_identified_by_name_while_labels_stay_stable(audio):
    identified = {
        **COMPLETED,
        "speech_understanding": {
            "response": {"speaker_identification": {"mapping": {"A": "Gary", "B": "B"}, "status": "success"}}
        },
        "utterances": [
            {"speaker": "Gary", "text": "Buenos días.", "start": 240, "end": 1500},
            {"speaker": "B", "text": "Hola, ¿empezamos?", "start": 1600, "end": 3200},
        ],
    }
    api = FakeApi(polls=[identified])

    result = make_engine(api).transcribe(audio, language="es", participants=["Gary", "María"])

    assert api.submitted_body()["speech_understanding"] == {
        "request": {
            "speaker_identification": {
                "speaker_type": "name",
                "speakers": [{"name": "Gary"}, {"name": "María"}],
                "effort": "medium",
            }
        }
    }
    assert [u.speaker for u in result.utterances] == ["A", "B"]
    assert result.speaker_names == {"A": "Gary"}


def test_failed_transcription_reports_the_provider_reason(audio):
    api = FakeApi(polls=[{"status": "error", "error": "Audio duration is too short."}])

    with pytest.raises(TranscriptionError) as error:
        make_engine(api).transcribe(audio, language="es")

    assert "Audio duration is too short." in str(error.value)


def test_rejected_api_key_is_reported_without_leaking_it(audio):
    api = FakeApi(polls=[], upload_status=401)

    with pytest.raises(TranscriptionError) as error:
        make_engine(api).transcribe(audio, language="es")

    assert "401" in str(error.value)
    assert "ASSEMBLYAI_API_KEY" in str(error.value)
    assert API_KEY not in str(error.value)


def test_recording_without_detected_speech_is_reported(audio):
    api = FakeApi(polls=[{"status": "completed", "audio_duration": 3, "utterances": None}])

    with pytest.raises(TranscriptionError) as error:
        make_engine(api).transcribe(audio, language="es")

    assert "no speech" in str(error.value).lower()
