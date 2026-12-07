# Lab

A personal web app for trying out services and features, one section at a time. It has one
user, who signs in; everything that user does is logged; and the keys of the services the
sections call are managed inside the app.

The first section is **Transcription**: it turns a meeting recording (video or audio) into
a complete transcript with named speakers.

## Run it

Requirements: Docker with Compose, and a PostgreSQL 18 database (your own server, or the
local one this project can start).

1. Copy `.env.example` to `.env` and fill in the three required variables (see
   [Variables](#variables)).
2. Start the app:

   ```bash
   docker compose up --build
   ```

   To also start a local database instead of using your own, leave `DATABASE_URL` unset and
   run `docker compose --profile local-db up --build`.
3. Open <http://127.0.0.1:3000> and sign in as `gary` with the password you set.
4. Open **Settings → Service keys** and add the key of each service you want to use.

On start the app creates every table it needs in the database, so an empty database is
enough. Use a database of its own: the app creates a `schema_migrations` table, a name other
applications also use.

With Docker the app is published on `127.0.0.1` only. To open it to the internet, put a
reverse proxy with HTTPS in front of it and set `APP_URL`. (Run directly with Bun, outside
Docker, it listens on every network interface of the machine.)

## Variables

Everything the app takes from the environment. With Docker they go in the `.env` file next
to `compose.yaml`.

| Variable | Required | What it is |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Where the PostgreSQL database is, in one line: user, password, server, port and database name. Example: `postgres://lab:the-password@db.example.com:5432/lab`. A password with special characters (`@`, `:`, `/`, `#`, `?`, `%`) has to be percent-encoded, for example `@` as `%40`. With Docker it may be left unset to use the local database of the `local-db` profile. |
| `ADMIN_PASSWORD` | Yes | The password of the user `gary`. At least 12 characters. Changing it signs out every open session. |
| `APP_SECRET` | Yes | A random text, at least 32 characters, that encrypts the service keys before they are stored in the database. Without it, anyone who can read the database or a backup of it could read your keys. Generate it once with `openssl rand -base64 48` and keep it. It can be changed, but then the stored keys can no longer be read and have to be typed again in Settings (the app says so on start and on the keys screen), and every open session ends. |
| `APP_URL` | When published | The address you open the app at, for example `https://lab.example.com`. With an `https` address the session cookie is only ever sent over HTTPS. Behind a proxy that serves HTTPS it is required: without it the app refuses every change (saving, uploading, signing in), because it cannot tell that the page it came from is its own. Leave it unset while you only use the app on your machine. |
| `PORT` | No | The port the app is reached at. Default `3000`, which is why the local address is `http://127.0.0.1:3000`. Change it when another program already uses that port. |
| `MEDIA_DIR` | No | The folder where uploaded recordings are kept; they can be large. With Docker, set it to a folder of the machine (an absolute path) to keep the recordings there; unset, Docker keeps them in a volume. Without Docker the default is `./data/media`. |
| `ENABLE_DEMO_ENGINE` | No | Set to `1` to add a "Demo" transcription engine that returns a made-up transcript and contacts no provider. It lets you try the whole flow without a key and without spending credit. Leave it unset on a published app. |

The app refuses to start when a required variable is missing or invalid, and says which one.

The keys of the transcription services are **not** environment variables any more: they are
set in **Settings → Service keys**. If `ASSEMBLYAI_API_KEY`, `SONIOX_API_KEY`,
`ELEVENLABS_API_KEY` or `GEMINI_API_KEY` are still in the environment, each is imported once,
the first time the app starts; after that the line can be deleted from `.env`.

## Signing in and the activity log

There is one user, `gary`, with the role `admin`. The password lives only in the
environment; it is never stored.

- A session lasts 14 days and lives in a cookie that scripts cannot read.
- After 5 wrong passwords from one address in 15 minutes, that address has to wait; so does
  everyone once there are 50 from all addresses together. Behind a proxy every request
  arrives from the proxy's address, so there the first limit already applies to everyone.
- A browser you have signed in from before is remembered (a cookie that is not a session
  and opens nothing). It has a limit of its own, 5 wrong passwords in 15 minutes, and is not
  held back by anyone else's attempts: nobody can keep you out by failing on purpose. A
  browser you have never signed in from is held back like any other while that goes on.
- Nothing answers without a session: not the transcripts, not the recordings, not the keys.

What the user does is stored in the `activity_log` table: signing in, each wrong password
(and, once per address, that further attempts were held back), signing out, uploading a recording, renaming speakers, collecting a job again,
downloading a transcript, and setting or removing a service key. Reading and playing are
not logged. A key or a password is never written to the log.

```sql
SELECT at, username, action, target, details, address FROM activity_log ORDER BY id DESC LIMIT 50;
```

## Service keys

**Settings → Service keys** lists every service the sections use, as `name → key`: the
stored key, or "No key". A stored key only ever shows its first and last characters, never
more than half of it. Each
service is tagged with the sections that use it, and the list can be filtered by section.

Which services exist is decided by the app: each section declares the ones it uses. A key
you set, replace or remove applies at once, without a restart. Keys are stored encrypted in
the `service_keys` table.

## Sections

Sections are chosen from the sidebar on the left, which one button collapses and expands.
Today there are two entries: **Transcription** and **Settings**.

### Transcription

You upload a recording, choose a transcription engine, and read, correct and download the
result. Transcripts are stored in Postgres; the uploaded recordings stay on the server's
disk (`MEDIA_DIR`).

The whole recording is sent to the engine in **one request**. Splitting a recording into
pieces is what makes speakers get mixed up: speaker labels are assigned per request, so
each piece numbers its speakers on its own. A recording longer than an engine's limit is
rejected for that engine instead of being split.

#### Engines

| Engine | Price per hour | Longest recording | Matches participant names |
| --- | --- | --- | --- |
| AssemblyAI (Universal-3.5 Pro) | $0.23 | 10 h | Yes |
| Soniox (stt-async-v6) | $0.10 | 5 h | No |
| ElevenLabs (Scribe v3) | $0.20 | 15 h | No |
| Gemini Transcribe (gemini-3.5-transcribe) | $0.30 | 30 min | No |

Prices and limits were read from each provider's documentation on 2026-11-11. An engine
without its key shows as not configured and cannot be selected.

#### Watching a recording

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

#### Naming speakers

Diarization separates voices into labels (`A`, `B`, `spk_1`). Names are a layer on top of
the labels, so naming a speaker never changes the transcribed text and costs nothing.

- With AssemblyAI you can list the participants when uploading. It matches names to voices
  from what is said in the meeting ("thanks, María"); a name nobody says cannot be matched.
  Matching is best effort: if it fails, the transcript is still saved.
- For any engine, the recording page shows each speaker with their longest quotes so you
  can recognise who is who, and lets you type or correct the names. If an engine split one
  person into two labels, give both labels the same name.

#### If something is interrupted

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

#### Where your recording goes

Uploaded recordings stay on the server's disk. The extracted audio is sent to the engine
you choose and is stored on that provider's servers under your account; this app does not
delete it there.

- AssemblyAI deletes uploaded audio within 24 to 48 hours and transcripts after 30 days
  ([retention policy](https://www.assemblyai.com/docs/data-retention-and-model-training)).
- Soniox keeps uploaded files until you delete them, or for 30 days.
- ElevenLabs stores the transcript under your account; its zero-retention mode is only
  available on enterprise plans.
- Use Gemini's paid tier for work meetings: on the free tier Google may use the content to
  improve its products.

## Development

Requirements: [Bun](https://bun.sh) 1.4, `ffmpeg` and a PostgreSQL 18 database.

```bash
bun install
docker compose --profile local-db up -d db
```

Run the app with the three required variables set (Bun reads them from `.env`); for the
local database, `DATABASE_URL` is `postgres://transcriptor:transcriptor@127.0.0.1:5433/transcriptor`:

```bash
bun run dev
```

Checks:

```bash
bun run typecheck
TEST_DATABASE_URL=postgres://transcriptor:transcriptor@127.0.0.1:5433/transcriptor_test bun run test
```

`TEST_DATABASE_URL` must point to a disposable database on a server where the tests may
also create and drop databases: the storage tests empty its tables. Without it, the
Postgres tests are skipped.

## How it is built

The page talks to the server under `/backstage/...`; nothing there answers without a session.

- `src/platform/` — what every section shares: the configuration read from the environment
  (`config.ts`), sign-in, sessions and the guard every route passes through (`auth/`), the
  activity log (`activity/`), the service keys and their encryption (`keys/`), the migration
  runner (`storage/`) and the shared route types and contract (`http/`).
- `src/sections/<section>/` — one folder per section. A section declares its name, its
  services (`section.ts`), its tables and its routes; it never checks who is signed in
  itself.
- `src/sections/transcription/` — the first section: `domain/` (the transcript model, the
  engine port, the storage port and the pipeline that processes one recording), `engines/`
  (one adapter per provider, sharing `support.ts`), `audio/` (`ffmpeg` extracts mono 16 kHz
  MP3; `ffprobe` reads the duration), `storage/`, `http/` and `web/`.
- `src/web/` — the page frame: sign-in, the sidebar, Settings, and the pieces of interface
  any section can use.
- `src/main.ts` — puts it all together.

Adding a section means adding a folder under `src/sections`, declaring its services, tables
and routes in `src/main.ts` and `src/migrations.ts`, and adding its entry to the sidebar.

TypeScript 7 (the Go-based compiler) checks the types; Bun runs the code directly.
