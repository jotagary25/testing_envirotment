import json
import shutil
import subprocess

import pytest

from transcriptor.audio import AudioExtractionError, extract_audio

pytestmark = pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg is not installed")


def make_media(path, *, with_audio: bool) -> None:
    command = ["ffmpeg", "-nostdin", "-y", "-loglevel", "error"]
    command += ["-f", "lavfi", "-i", "testsrc=duration=2:size=160x120:rate=10"]
    if with_audio:
        command += ["-f", "lavfi", "-i", "sine=frequency=440:duration=2:sample_rate=44100", "-ac", "2"]
    subprocess.run(command + [str(path)], check=True)


def probe_streams(path) -> list[dict]:
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-show_streams", "-of", "json", str(path)],
        check=True,
        capture_output=True,
        text=True,
    )
    return json.loads(result.stdout)["streams"]


def test_video_becomes_a_single_mono_16khz_audio_track(tmp_path):
    video = tmp_path / "meeting.mp4"
    make_media(video, with_audio=True)

    audio = extract_audio(video, tmp_path / "meeting.mp3")

    [stream] = probe_streams(audio)
    assert stream["codec_type"] == "audio"
    assert stream["channels"] == 1
    assert stream["sample_rate"] == "16000"
    assert float(stream["duration"]) == pytest.approx(2.0, abs=0.2)


def test_media_without_an_audio_track_is_rejected(tmp_path):
    silent = tmp_path / "silent.mp4"
    make_media(silent, with_audio=False)

    with pytest.raises(AudioExtractionError) as error:
        extract_audio(silent, tmp_path / "silent.mp3")

    assert "silent.mp4" in str(error.value)


def test_missing_media_file_is_rejected(tmp_path):
    with pytest.raises(AudioExtractionError) as error:
        extract_audio(tmp_path / "nope.mp4", tmp_path / "nope.mp3")

    assert "nope.mp4" in str(error.value)
