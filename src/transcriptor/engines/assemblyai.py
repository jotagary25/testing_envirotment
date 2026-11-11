"""AssemblyAI engine: upload the whole file once, transcribe with diarization, poll.

API reference: https://www.assemblyai.com/docs/api-reference/transcripts/submit
Speaker identification: https://www.assemblyai.com/docs/speech-understanding/speaker-identification
"""

import time
from collections.abc import Callable, Iterator, Sequence
from pathlib import Path

import httpx

from transcriptor.ports import EngineResult, TranscriptionError
from transcriptor.transcript import Utterance

BASE_URL = "https://api.assemblyai.com"
SPEECH_MODEL = "universal-3-5-pro"
UPLOAD_CHUNK_BYTES = 1024 * 1024


class AssemblyAIEngine:
    name = f"assemblyai/{SPEECH_MODEL}"

    def __init__(
        self,
        api_key: str,
        *,
        client: httpx.Client | None = None,
        poll_seconds: float = 5.0,
        max_wait_seconds: float = 3 * 60 * 60,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self._headers = {"authorization": api_key}
        self._client = client or httpx.Client(timeout=httpx.Timeout(300.0, connect=30.0))
        self._poll_seconds = poll_seconds
        self._max_wait_seconds = max_wait_seconds
        self._sleep = sleep

    def transcribe(
        self, audio: Path, *, language: str, participants: Sequence[str] = ()
    ) -> EngineResult:
        upload_url = self._upload(audio)
        transcript_id = self._submit(upload_url, language, participants)
        return parse_response(self._wait_until_done(transcript_id))

    def _upload(self, audio: Path) -> str:
        headers = {
            **self._headers,
            "content-type": "application/octet-stream",
            # An explicit length keeps httpx from switching to chunked transfer encoding.
            "content-length": str(audio.stat().st_size),
        }
        response = self._client.post(f"{BASE_URL}/v2/upload", headers=headers, content=_read_chunks(audio))
        return self._json(response)["upload_url"]

    def _submit(self, upload_url: str, language: str, participants: Sequence[str]) -> str:
        body: dict = {
            "audio_url": upload_url,
            "speech_models": [SPEECH_MODEL],
            "language_code": language,
            "speaker_labels": True,
        }
        if participants:
            body["speech_understanding"] = {
                "request": {
                    "speaker_identification": {
                        "speaker_type": "name",
                        "speakers": [{"name": name} for name in participants],
                        # "medium" is the documented setting for meetings with unclear turns.
                        "effort": "medium",
                    }
                }
            }
        response = self._client.post(f"{BASE_URL}/v2/transcript", headers=self._headers, json=body)
        return self._json(response)["id"]

    def _wait_until_done(self, transcript_id: str) -> dict:
        waited = 0.0
        while True:
            response = self._client.get(f"{BASE_URL}/v2/transcript/{transcript_id}", headers=self._headers)
            transcript = self._json(response)
            if transcript.get("status") == "completed":
                return transcript
            if transcript.get("status") == "error":
                raise TranscriptionError(f"AssemblyAI could not transcribe the file: {transcript.get('error')}")
            if waited >= self._max_wait_seconds:
                raise TranscriptionError(
                    f"AssemblyAI transcript {transcript_id} was still not ready after {int(waited)} seconds"
                )
            self._sleep(self._poll_seconds)
            waited += self._poll_seconds

    @staticmethod
    def _json(response: httpx.Response) -> dict:
        if response.is_success:
            return response.json()
        hint = " Check ASSEMBLYAI_API_KEY." if response.status_code in (401, 403) else ""
        raise TranscriptionError(
            f"AssemblyAI answered {response.status_code} for {response.request.url.path}: "
            f"{response.text[:300]}.{hint}"
        )


def parse_response(raw: dict) -> EngineResult:
    """Turn a completed AssemblyAI transcript into utterances with stable speaker labels.

    When speaker identification ran, AssemblyAI overwrites each utterance's
    speaker with the inferred name and reports `mapping` as {label: name}.
    The label is restored here so names stay a layer the user can correct.
    """
    understanding = (raw.get("speech_understanding") or {}).get("response") or {}
    mapping = (understanding.get("speaker_identification") or {}).get("mapping") or {}
    speaker_names = {label: name for label, name in mapping.items() if name and name != label}
    label_by_name: dict[str, str] = {}
    for label, name in speaker_names.items():
        label_by_name.setdefault(name, label)

    utterances = [
        Utterance(
            speaker=label_by_name.get(item["speaker"], item["speaker"]),
            start_ms=item["start"],
            end_ms=item["end"],
            text=item["text"],
        )
        for item in raw.get("utterances") or []
    ]
    if not utterances:
        raise TranscriptionError("AssemblyAI found no speech in the recording")

    used_labels = {utterance.speaker for utterance in utterances}
    duration = raw.get("audio_duration")
    return EngineResult(
        utterances=utterances,
        speaker_names={label: name for label, name in speaker_names.items() if label in used_labels},
        duration_ms=int(duration * 1000) if duration is not None else None,
        raw=raw,
    )


def _read_chunks(path: Path) -> Iterator[bytes]:
    with path.open("rb") as file:
        while chunk := file.read(UPLOAD_CHUNK_BYTES):
            yield chunk
