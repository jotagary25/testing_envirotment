# webapp

Objective: a local web app that transcribes meeting recordings with a selectable engine, stores the diarized transcripts in Postgres, and lets the user name the speakers.
Branch: `feat/webapp`. Delivery: local commits only (no remote). Test runner: `bun run test` (server: `bun run test:server`, UI: `bun run test:web`); types: `bun run typecheck`.

## Specs

- **S1 — Web app on Bun, tested locally first.** "construiras una webapp, que probaremos primero de forma local, será sobre bun".
  Acceptance: `Bun.serve` serves the UI and a JSON API from one process; the user uploads a recording, follows its status, reads the transcript and downloads it as Markdown.
- **S2 — TypeScript on the Go compiler, latest stable.** "usarás typescript con el compilador de Go y última versión estable".
  Acceptance: `typescript@7.0.2` (npm `latest` on 2026-11-11); `bun run typecheck` passes with `strict`.
- **S3 — Diarizations stored in Postgres.** "las dirarizaciones se guardarán en una database postgres".
  Acceptance: recordings, utterances with their speaker labels, speaker names and the provider's raw response live in Postgres 18; media files stay on a Docker volume.
- **S4 — Everything in Docker.** "todo en docker".
  Acceptance: `docker compose up --build` starts the app and the database; no other local install is needed to use it.
- **S5 — Selectable engines.** "quedaremos con assembly ai y soniox como alternativa, será elegible en la webapp" / "añade gemini-transcribe como alternativa adicional".
  Acceptance: AssemblyAI (default), Soniox and Gemini Transcribe are selectable per recording; an engine without its API key is shown as not configured.
- **S6 — Gemini is limited to 30 minutes.** User's answer to "¿Qué hago con Gemini cuando la reunión dura más de 30 minutos?": "Limitar a 30 min".
  Acceptance: a recording longer than an engine's limit is rejected before anything is sent, with a message naming the limit; the UI disables that engine for the selected file. No client-side chunking anywhere.
- **S7 — Rules carried over from the CLI** (see `odd/tasks/meeting-transcriber.md` S1–S5).
  Acceptance: the whole recording goes in one request; speaker labels are stable and names are a layer on top; naming a speaker never alters the text and rejects unknown labels; a participant list is matched to labels when the engine supports it, best effort; the raw response is stored before it is interpreted; a submitted job can be collected again without paying twice.

Assumptions (stated to the user on 2026-11-11, not objected): React served by Bun with no extra framework; the Python CLI is removed; no login while local; API keys in an untracked `.env`.
Assumption (mine): a `demo` engine, enabled only with `ENABLE_DEMO_ENGINE=1`, returns a canned transcript so the whole flow can be verified in Docker without spending API credit.

## Tasks

- [x] T1 — Scaffold, transcript domain, engine port, shared engine support, API contract (S1, S2, S7) — inline — RED then GREEN, 17 tests, typecheck clean
- [x] T2 — Soniox engine (S5, S7) — delegated (parallel writer) — `59ee52a`, 8 tests
- [x] T3 — Gemini Transcribe engine (S5, S6, S7) — delegated (parallel writer) — `59ee52a`, 12 tests
- [ ] T4 — React UI (S1, S5, S6, S7) — delegated (parallel writer) — in progress
- [x] T5 — ffmpeg audio, AssemblyAI engine, demo engine, engine registry (S5, S6, S7) — inline — `15b9261`, `59ee52a`
- [x] T6 — Postgres storage and the transcription pipeline (S3, S7) — inline — `15b9261`
- [x] T7 — HTTP server, Docker, README (S1, S4) — inline — `59ee52a`
- [ ] T8 — Integration: full suite, typecheck, end-to-end run in Docker (S1–S7) — inline

Route evidence: T2, T3 and T4 are independent units with disjoint edit surfaces (`src/engines/soniox*`, `src/engines/gemini*`, `src/web/**`), each needing provider-doc reading or 100+ lines, launched together after T1 fixes the port and the API contract. T5–T7 share types and are written inline in order.

## Log

- **L1 (2026-11-11, user, verbatim):** "añade gemini-transcribe como alternativa adicional, averigua el precio también. construiras una webapp, que probaremos primero de forma local, será sobre bun, las dirarizaciones se guardarán en una database postgres, todo en docker, usarás typescript con el compilador de Go y última versión estable, alguna duda?"
- **L2 (2026-11-11, user, verbatim):** "Limitar a 30 min"
- **L3 (2026-11-11, verified facts):** npm `typescript` latest 7.0.2; Bun 1.4.4; `postgres:18.6-alpine`; Gemini 3.5 Transcribe $2.00/1M input tokens (25 audio tokens/s) and $12.00/1M output tokens, about $0.30/h, 30 min cap with diarization, 8 speakers, 3+ speaker attribution experimental; Soniox $0.10/h async with diarization bundled, 300 min, 15 speakers, `enable_speaker_diarization`; AssemblyAI $0.21/h + $0.02/h diarization, 10 h.
- **L4 (2026-11-11, evidence):** `bun run test:server` with `TEST_DATABASE_URL` set: 99 pass, 0 fail, across 11 files; the storage contract runs against both the in-memory store and Postgres 18.6. RED was observed before the domain, engine support, AssemblyAI, storage, pipeline, HTTP API and registry; the ffmpeg module and its tests were written together (ported from the Python version), so no RED was observed for it.
- **L5 (2026-11-11, writer reports, unverified against real APIs):** Soniox: `POST /v1/files`, `POST /v1/transcriptions` (`stt-async-v6`, `enable_speaker_diarization`, `language_hints`), poll, then `/transcript`; uploaded files are never deleted by the app. Gemini: Interactions API `POST /v1beta/interactions` with `models/gemini-3.5-transcribe`, resumable Files API upload, `x-goog-api-key` header; no job to collect, so each retry re-bills (registry limits it to 2 consecutive failures); the docs contradict themselves on the file reference form (`type: "audio"` with `uri` was used); bare `es` is mapped to `es-419` because only regional codes are listed.
- **Known limit:** uploads go through `request.formData()`, which holds the file in memory; very large recordings may need a streaming upload.
