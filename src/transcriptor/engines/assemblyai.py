"""AssemblyAI engine: upload the whole file once, transcribe with diarization, poll.

API reference: https://www.assemblyai.com/docs/api-reference/transcripts/submit
Speaker identification: https://www.assemblyai.com/docs/speech-understanding/speaker-identification
"""

import time
from collections.abc import Callable, Iterator, Sequence
from pathlib import Path

import httpx

from transcriptor.ports import EngineResult, JobNotReadyError, TranscriptionError
from transcriptor.transcript import Utterance

BASE_URL = "https://api.assemblyai.com"
UNDERSTANDING_URL = "https://llm-gateway.assemblyai.com/v1/understanding"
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
        max_consecutive_failures: int = 60,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self._headers = {"authorization": api_key}
        self._client = client or httpx.Client(timeout=httpx.Timeout(300.0, connect=30.0))
        self._poll_seconds = poll_seconds
        self._max_wait_seconds = max_wait_seconds
        self._max_consecutive_failures = max_consecutive_failures
        self._sleep = sleep

    def submit(self, audio: Path, *, language: str) -> str:
        upload_headers = {
            **self._headers,
            "content-type": "application/octet-stream",
            # An explicit length keeps httpx from switching to chunked transfer encoding.
            "content-length": str(audio.stat().st_size),
        }
        upload = self._post(f"{BASE_URL}/v2/upload", headers=upload_headers, content=_read_chunks(audio))
        body = {
            "audio_url": upload["upload_url"],
            "speech_models": [SPEECH_MODEL],
            "language_code": language,
            "speaker_labels": True,
        }
        return self._post(f"{BASE_URL}/v2/transcript", headers=self._headers, json=body)["id"]

    def fetch(self, job_id: str) -> dict:
        """Poll until the transcript is done.

        A network error, a 429 or a 5xx is treated as "not ready yet": the job
        is already paid for, so one bad poll must not throw it away.
        """
        waited = 0.0
        failures = 0
        while True:
            failure = None
            try:
                response = self._client.get(f"{BASE_URL}/v2/transcript/{job_id}", headers=self._headers)
            except httpx.TransportError as error:
                failure = f"network error: {error}"
            else:
                if response.status_code == 429 or response.status_code >= 500:
                    failure = f"HTTP {response.status_code}"
                else:
                    transcript = self._json(response)
                    if transcript.get("status") == "completed":
                        return transcript
                    if transcript.get("status") == "error":
                        raise TranscriptionError(
                            f"AssemblyAI could not transcribe the file: {transcript.get('error')}"
                        )
            failures = failures + 1 if failure else 0
            if failures >= self._max_consecutive_failures:
                raise JobNotReadyError(
                    f"AssemblyAI could not be reached {failures} times in a row "
                    f"while waiting for transcript {job_id} (last: {failure})",
                    job_id,
                )
            if waited >= self._max_wait_seconds:
                raise JobNotReadyError(
                    f"AssemblyAI transcript {job_id} was still not ready after {int(waited)} seconds", job_id
                )
            self._sleep(self._poll_seconds)
            waited += self._poll_seconds

    def parse(self, raw: dict) -> EngineResult:
        try:
            utterances = [
                Utterance(speaker=item["speaker"], start_ms=item["start"], end_ms=item["end"], text=item["text"])
                for item in raw.get("utterances") or []
            ]
            duration = raw.get("audio_duration")
            duration_ms = int(duration * 1000) if duration is not None else None
        except (KeyError, TypeError, AttributeError) as error:
            raise TranscriptionError(
                f"AssemblyAI returned a response in an unexpected shape ({type(error).__name__}: {error})"
            ) from error
        if not utterances:
            raise TranscriptionError("AssemblyAI found no speech in the recording")
        return EngineResult(utterances=utterances, duration_ms=duration_ms)

    def identify_speakers(self, job_id: str, participants: Sequence[str]) -> dict[str, str]:
        """Ask AssemblyAI which label belongs to which participant.

        This runs on the finished transcript and only its `mapping` ({label: name})
        is used, so the utterances keep their original labels even when two labels
        get the same name.
        """
        body = {
            "transcript_id": job_id,
            "speech_understanding": {
                "request": {
                    "speaker_identification": {
                        "speaker_type": "name",
                        "speakers": [{"name": name} for name in participants],
                        # "medium" is the documented setting for meetings with unclear turns.
                        "effort": "medium",
                    }
                }
            },
        }
        result = self._post(UNDERSTANDING_URL, headers=self._headers, json=body)
        understanding = (result.get("speech_understanding") or {}).get("response") or {}
        mapping = (understanding.get("speaker_identification") or {}).get("mapping") or {}
        return {
            label: name for label, name in mapping.items() if isinstance(name, str) and name and name != label
        }

    def _post(self, url: str, **request) -> dict:
        try:
            response = self._client.post(url, **request)
        except httpx.TransportError as error:
            raise TranscriptionError(f"Could not reach AssemblyAI: {error}") from error
        return self._json(response)

    @staticmethod
    def _json(response: httpx.Response) -> dict:
        if not response.is_success:
            hint = " Check ASSEMBLYAI_API_KEY." if response.status_code in (401, 403) else ""
            raise TranscriptionError(
                f"AssemblyAI answered {response.status_code} for {response.request.url.path}: "
                f"{response.text[:300]}.{hint}"
            )
        try:
            return response.json()
        except ValueError as error:
            raise TranscriptionError(
                f"AssemblyAI answered {response.request.url.path} with something that is not JSON"
            ) from error


def _read_chunks(path: Path) -> Iterator[bytes]:
    with path.open("rb") as file:
        while chunk := file.read(UPLOAD_CHUNK_BYTES):
            yield chunk
