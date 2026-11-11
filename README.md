# transcriptor

Turn a meeting recording (video or audio) into a complete transcript with named speakers.

The whole recording is sent to the transcription engine in **one request**. Splitting a
recording into pieces is what makes speakers get mixed up: speaker labels are assigned
per request, so each piece numbers its speakers on its own.

## Setup

Requirements: [uv](https://docs.astral.sh/uv/) and `ffmpeg`.

```bash
uv sync
```

Create an API key at <https://www.assemblyai.com/dashboard> and export it:

```bash
export ASSEMBLYAI_API_KEY=<your key>
```

## Transcribe a meeting

```bash
uv run transcriptor transcribe recordings/weekly.mp4 --participants "Gary, María, Juan"
```

This writes three files next to the recording (or into `--out-dir`):

| File | Purpose |
| --- | --- |
| `weekly.md` | The transcript to read: time, speaker and text for every turn |
| `weekly.transcript.json` | Source of truth: utterances, stable speaker labels, names |
| `weekly.raw.json` | The engine's untouched response, so a paid request never has to be repeated |

Options:

- `--participants "Name, Name"`: the engine matches these names to voices using what is
  said in the meeting ("thanks, María"). A name nobody says cannot be matched. Matching is
  best effort: if it fails, the transcript is still written and you name the speakers yourself.
- `--language es`: spoken language code. Defaults to Spanish.
- `--force`: transcribe again and replace an existing transcript.
- `--resume JOB_ID`: collect a job submitted by an earlier run instead of uploading again.

## If a run is interrupted

The job id is printed as soon as the recording is submitted. A network error while waiting
is retried, and if the wait is given up the command prints how to continue. The job keeps
running on AssemblyAI, so collecting it does not upload or charge again:

```bash
uv run transcriptor transcribe recordings/weekly.mp4 --resume <job id>
```

The output directory is checked before anything is uploaded, and the engine's response is
saved to `weekly.raw.json` before it is interpreted.

## Where your recording goes

The audio and the transcript are stored on AssemblyAI's servers under your account; this
tool does not delete them. According to AssemblyAI's
[retention policy](https://www.assemblyai.com/docs/data-retention-and-model-training),
uploaded audio is deleted within 24 to 48 hours and transcripts after 30 days unless you
delete them earlier. The same page explains how to opt out of model training.

## Name or correct the speakers

Diarization separates voices into labels (`A`, `B`, `C`). Names are a layer on top of the
labels, so naming a speaker never changes the transcribed text and costs nothing.

List the speakers with their longest quotes to recognise who is who:

```bash
uv run transcriptor speakers recordings/weekly.transcript.json
```

```text
A  Gary - 41 turns, 00:18:22 talking
    [00:03:10] Hoy revisamos el plan de despliegue...
B  (unnamed) - 37 turns, 00:12:05 talking
    [00:05:42] Tengo dudas sobre la migración...
```

Assign or fix names, and the Markdown is regenerated:

```bash
uv run transcriptor speakers recordings/weekly.transcript.json "B=María López" A=Gary
```

If the engine split one person into two labels, give both labels the same name.

## How it works

1. `ffmpeg` extracts the audio track as mono 16 kHz MP3, the format AssemblyAI recommends.
2. The file is uploaded once and transcribed with speaker diarization (Universal-3.5 Pro).
3. The response becomes a `Transcript`, saved as JSON and rendered to Markdown.
4. With `--participants`, a second request matches names to the speaker labels. The labels
   in the transcript never change, so a wrong match is fixed with `speakers`.

The engine sits behind the `TranscriptionEngine` port in `src/transcriptor/ports.py`. Adding
another provider means writing one adapter in `src/transcriptor/engines/`.

## Tests

```bash
uv run pytest
```
