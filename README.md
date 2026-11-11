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
  said in the meeting ("thanks, María"). A name nobody says cannot be matched.
- `--language es`: spoken language code. Defaults to Spanish.
- `--force`: transcribe again and replace an existing transcript.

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

The engine sits behind the `TranscriptionEngine` port in `src/transcriptor/ports.py`. Adding
another provider means writing one adapter in `src/transcriptor/engines/`.

## Tests

```bash
uv run pytest
```
