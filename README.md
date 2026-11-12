# transcriptor

A local web app that turns a meeting recording (video or audio) into a complete transcript
with named speakers. You upload a recording, choose a transcription engine, and read,
correct and download the result. Transcripts are stored in Postgres.

The whole recording is sent to the engine in **one request**. Splitting a recording into
pieces is what makes speakers get mixed up: speaker labels are assigned per request, so
each piece numbers its speakers on its own. A recording longer than an engine's limit is
rejected for that engine instead of being split.

## Run it

Requirements: Docker with Compose.

```bash
cp .env.example .env
```

Add the API key of each engine you want to use to `.env`, then:

```bash
docker compose up --build
```

Open <http://127.0.0.1:3000>. The app and the database only listen on `127.0.0.1`.

To try the whole flow without spending API credit, set `ENABLE_DEMO_ENGINE=1` in `.env`:
it adds an engine that returns a canned transcript and contacts no provider.

## Engines

| Engine | Price per hour | Longest recording | Matches participant names |
| --- | --- | --- | --- |
| AssemblyAI (Universal-3.5 Pro) | $0.23 | 10 h | Yes |
| Soniox (stt-async-v6) | $0.10 | 5 h | No |
| ElevenLabs (Scribe v3) | $0.20 | 15 h | No |
| Gemini Transcribe (gemini-3.5-transcribe) | $0.30 | 30 min | No |

Prices and limits were read from each provider's documentation on 2026-11-11. An engine
without its API key shows as not configured and cannot be selected.

## Watching a recording

A completed recording plays in its page from the file you uploaded, with subtitles built
from the transcript. The **Subtitles** button turns them on and off, the transcript sits
in a collapsible section, and **Download Markdown** saves it as a file.

- Subtitles are cut into short cues and timed from the engine's word timings, so they
  follow the speech inside long turns. They show the current speaker names and update
  when you rename a speaker.
- Playback depends on what your browser can decode. MP4 (H.264/AAC), WebM and common
  audio formats play; a format the browser cannot play (often MKV) still gets its
  transcript, and the page says so.
- If the uploaded file is no longer on disk, the page says that instead. If loading the
  recording is cut short, it offers **Try again**.

## Naming speakers

Diarization separates voices into labels (`A`, `B`, `spk_1`). Names are a layer on top of
the labels, so naming a speaker never changes the transcribed text and costs nothing.

- With AssemblyAI you can list the participants when uploading. It matches names to voices
  from what is said in the meeting ("thanks, María"); a name nobody says cannot be matched.
  Matching is best effort: if it fails, the transcript is still saved.
- For any engine, the recording page shows each speaker with their longest quotes so you
  can recognise who is who, and lets you type or correct the names. If an engine split one
  person into two labels, give both labels the same name.

## If something is interrupted

The provider's job id is stored as soon as a recording is submitted, and the provider's
raw response is stored before it is interpreted.

- A network error while waiting is retried.
- If the wait is given up, the recording is marked failed and offers **Collect again**,
  which fetches the finished job without uploading or paying again.
- If the app restarts, unfinished recordings continue on start.

Two engines differ, because they answer in the same request instead of running a job:

- Gemini has no job to collect, so collecting again re-runs and re-bills that transcription
  (at most 30 minutes of audio).
- ElevenLabs returns the transcript when the request ends. Once it has arrived, collecting
  again reads the stored transcript and costs nothing. If the connection drops while
  ElevenLabs is still transcribing, that transcription is billed and cannot be collected:
  the recording has to be uploaded again.

## Where your recording goes

Uploaded recordings stay in the `media` Docker volume. The extracted audio is sent to the
engine you choose and is stored on that provider's servers under your account; this app
does not delete it there.

- AssemblyAI deletes uploaded audio within 24 to 48 hours and transcripts after 30 days
  ([retention policy](https://www.assemblyai.com/docs/data-retention-and-model-training)).
- Soniox keeps uploaded files until you delete them, or for 30 days.
- ElevenLabs stores the transcript under your account; its zero-retention mode is only
  available on enterprise plans.
- Use Gemini's paid tier for work meetings: on the free tier Google may use the content to
  improve its products.

## Development

Requirements: [Bun](https://bun.sh) 1.4 and `ffmpeg`.

```bash
bun install
docker compose up -d db
DATABASE_URL=postgres://transcriptor:transcriptor@127.0.0.1:5433/transcriptor bun run dev
```

Checks:

```bash
bun run typecheck
TEST_DATABASE_URL=postgres://transcriptor:transcriptor@127.0.0.1:5433/transcriptor_test bun run test
```

`TEST_DATABASE_URL` must point to a disposable database: the storage tests empty its
tables. Without it, the Postgres tests are skipped.

## How it is built

- `src/transcription/` — the domain: the transcript model, the engine port, the storage
  port and the pipeline that processes one recording.
- `src/engines/` — one adapter per provider, sharing `support.ts` for provider calls and
  for waiting on a paid job. Adding a provider means writing one adapter and registering it.
- `src/audio/` — `ffmpeg` extracts mono 16 kHz MP3; `ffprobe` reads the duration.
- `src/storage/` — the Postgres store and its migrations.
- `src/http/` — the JSON API; `contract.ts` is shared with the UI.
- `src/web/` — the React UI, served and bundled by Bun.

TypeScript 7 (the Go-based compiler) checks the types; Bun runs the code directly.
