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

- **S8 — Play the recording with subtitles.** "Me gustaría que si subo el video, una vez subido y transcrito, pueda reproducirlo en la webapp y quede con subitulos, pueda activar/desactivarlos".
  Acceptance: a completed recording plays in the page from the stored upload; subtitles come from the transcript with the current speaker names, in short cues timed from the provider's word timings when available; one control turns them on and off.
- **S9 — Collapsible transcript and a download button.** "importante un desplegable para leer la transcripci'on y un botón para descargarlo en markdown".
  Acceptance: the transcript sits in a collapsible section; a visible button downloads the Markdown without expanding anything.
- **S10 — Compact speakers panel.** User's observation on the speakers panel: "para que esa devisión de transcripción por nombre? que utilidad tiene?".
  Assumption (mine): the panel stays, because it is where speakers are named, but it becomes a collapsible section, says what the quotes are for, and clips each quote to 200 characters.

Assumptions (stated to the user on 2026-11-11, not objected): React served by Bun with no extra framework; the Python CLI is removed; no login while local; API keys in an untracked `.env`.
Assumption (mine): a `demo` engine, enabled only with `ENABLE_DEMO_ENGINE=1`, returns a canned transcript so the whole flow can be verified in Docker without spending API credit.

## Tasks

- [x] T1 — Scaffold, transcript domain, engine port, shared engine support, API contract (S1, S2, S7) — inline — RED then GREEN, 17 tests, typecheck clean
- [x] T2 — Soniox engine (S5, S7) — delegated (parallel writer) — `59ee52a`, 8 tests
- [x] T3 — Gemini Transcribe engine (S5, S6, S7) — delegated (parallel writer) — `59ee52a`, 12 tests
- [x] T4 — React UI (S1, S5, S6, S7) — delegated (parallel writer) — `840c8ee`, 36 tests
- [x] T5 — ffmpeg audio, AssemblyAI engine, demo engine, engine registry (S5, S6, S7) — inline — `15b9261`, `59ee52a`
- [x] T6 — Postgres storage and the transcription pipeline (S3, S7) — inline — `15b9261`
- [x] T7 — HTTP server, Docker, README (S1, S4) — inline — `59ee52a`
- [x] T8 — Integration: full suite, typecheck, end-to-end run in Docker (S1–S7) — inline — evidence in L6

- [x] T9 — Subtitles, media playback endpoint, word timings from engines, JSON columns stored as real JSON (S3, S8) — inline — `b0609d9` (storage fix, own commit: high-risk item 1), `e3c724f`
- [x] T10 — Player with subtitle toggle, collapsible transcript and speakers, download button (S8, S9, S10) — delegated (parallel writer) — `dd7dfcd`, 45 UI tests

Route evidence: T2, T3 and T4 are independent units with disjoint edit surfaces (`src/engines/soniox*`, `src/engines/gemini*`, `src/web/**`), each needing provider-doc reading or 100+ lines, launched together after T1 fixes the port and the API contract. T5–T7 share types and are written inline in order.

## Log

- **L1 (2026-11-11, user, verbatim):** "añade gemini-transcribe como alternativa adicional, averigua el precio también. construiras una webapp, que probaremos primero de forma local, será sobre bun, las dirarizaciones se guardarán en una database postgres, todo en docker, usarás typescript con el compilador de Go y última versión estable, alguna duda?"
- **L2 (2026-11-11, user, verbatim):** "Limitar a 30 min"
- **L3 (2026-11-11, verified facts):** npm `typescript` latest 7.0.2; Bun 1.4.4; `postgres:18.6-alpine`; Gemini 3.5 Transcribe $2.00/1M input tokens (25 audio tokens/s) and $12.00/1M output tokens, about $0.30/h, 30 min cap with diarization, 8 speakers, 3+ speaker attribution experimental; Soniox $0.10/h async with diarization bundled, 300 min, 15 speakers, `enable_speaker_diarization`; AssemblyAI $0.21/h + $0.02/h diarization, 10 h.
- **L4 (2026-11-11, evidence):** `bun run test:server` with `TEST_DATABASE_URL` set: 99 pass, 0 fail, across 11 files; the storage contract runs against both the in-memory store and Postgres 18.6. RED was observed before the domain, engine support, AssemblyAI, storage, pipeline, HTTP API and registry; the ffmpeg module and its tests were written together (ported from the Python version), so no RED was observed for it.
- **L5 (2026-11-11, writer reports, unverified against real APIs):** Soniox: `POST /v1/files`, `POST /v1/transcriptions` (`stt-async-v6`, `enable_speaker_diarization`, `language_hints`), poll, then `/transcript`; uploaded files are never deleted by the app. Gemini: Interactions API `POST /v1beta/interactions` with `models/gemini-3.5-transcribe`, resumable Files API upload, `x-goog-api-key` header; no job to collect, so each retry re-bills (registry limits it to 2 consecutive failures); the docs contradict themselves on the file reference form (`type: "audio"` with `uri` was used); bare `es` is mapped to `es-419` because only regional codes are listed.
- **L6 (2026-11-11, integration evidence):** `bun run test` with `TEST_DATABASE_URL`: 99 server tests and 36 UI tests pass, 0 fail. `bun run typecheck` (TypeScript 7.0.2): clean. `docker compose up --build` with the demo engine and a dummy Gemini key: app and Postgres 18.6 start; S1 upload through the API and through the UI in a browser reaches `completed` and shows the transcript; S3 rows present in `recordings`, `utterances`, `speaker_names`, raw response stored; S5 engines without a key are listed as not configured and rejected (400); S6 a 31-minute recording is rejected for Gemini with "takes recordings up to 30 min ... this recording is 31 min" before anything is sent; S7 naming from the UI and the API keeps the text, a blank name returns to the label, an unknown label is a 400; a non-media file is a 400 and is not kept; data survives an app restart; Markdown downloads with the names. A 301 MB upload peaked at about 34 MB of container memory, so uploads are not held in memory. Test volumes were removed afterwards with `docker compose down -v`.
- **L7 (2026-11-11, user, verbatim):** "funciona bien, de hecho tengo un apikey ya de assemblyai, estare probando con otros, pero tengo varias observaciones: * Captura 1, para que esa devisión de transcripción por nombre? que utilidad tiene? * Me gustaría que si subo el video, una vez subido y transcrito, pueda reproducirlo en la webapp y quede con subitulos, pueda activar/desactivarlos, importante un desplegable para leer la transcripci'on y un botón para descargarlo en markdown * la transcripción se guarda en la database?" — the user ran a real 82-minute meeting through AssemblyAI: 393 utterances, 3 speakers named. This closes the pending proof for the AssemblyAI adapter's submit, fetch and parse.
- **L8 (2026-11-11, defect found):** `raw_response` and `participants` were written as JSON strings inside `jsonb` (`jsonb_typeof` = `string`) because the value was stringified before a `::jsonb` cast. The app reads them back correctly, but they cannot be queried as JSON. Fix in T9: write real JSON and decode the existing rows in a migration.
- **L9 (2026-11-11, evidence for T9/T10):** RED observed first for subtitles, word timings, media, JSON storage and the pause rule. `bun run test` with `TEST_DATABASE_URL`: 114 server + 45 UI tests pass; `bun run typecheck` clean. Migration rehearsed on a copy of the user's real database (`pg_dump` into a scratch database, then dropped): `jsonb_typeof` went from `string` to `object`/`array`, the md5 of the decoded raw response was identical before and after (`6987de83…`), utterance and name counts unchanged (393 / 3), second run a no-op; the real database was not modified. On that real 82-minute meeting all 393 turns carry word timings and yield 1,213 cues, median 3.6 s. End to end in an isolated Compose project (other ports and volumes, no `.env`): media answers 200 with `Accept-Ranges`, `206` for `bytes=0-1023` and suffix ranges, `416` beyond the end; subtitles are `text/vtt`; in a browser the video plays and seeks, the cue for the current time is shown on the video with the speaker's name, the Subtitles button switches the track between `showing` and `hidden`, Speakers is open while a speaker is unnamed and Transcript starts closed.
- **L10 (2026-11-11, verification and review of T9/T10):** Independent verifier on `b0609d9` (high-risk item 1): PASS WITH ADVISORIES, no blocker. Its advisory that a `\u0000` or lone-surrogate escape in an old row aborted migration 002, and with it the start-up, was fixed in `8f101f5` (the decode is guarded by `pg_input_is_valid`; RED observed as `unsupported Unicode escape sequence`); a read-only pre-flight on the user's real database found 0 such rows. Native review (user consent: "Revisar este cambio"), lineage `review-bc97da57e4a7f588`, lenses risk, resilience, reliability over `e1b6bb2..8f101f5`: **approved**, acknowledged, authority burned.
- **L11 (2026-11-11, review advisories, not yet accepted):** (a) `saveRawResponse` now rejects a response containing an escape jsonb cannot hold, so a paid response of that kind would not be stored and every resume would fail the same way; (b) the Range handling's suffix, open-ended, inverted and 416 branches have no automated test; (c) the subtitle fallback for a turn-count mismatch or a parser failure has no test; (d) a whitespace-only Soniox token makes the next word fuse with the previous one in subtitles (stored transcript text unaffected); suggestion: any video `error` permanently replaces the player with the "cannot play this format" message, including a transient network error. Remaining verifier advisories: concurrent first start on an empty database can fail one of two `migrate` calls (present at baseline); a raw response that is itself a JSON string would be misread (unreachable today).
- **Decision:** word timings are not stored a second time; the subtitles endpoint re-reads them from the stored raw response, which is why existing recordings get precise subtitles without paying again. If a raw response cannot be interpreted, cue times are estimated from the text.
- **Not done:** a recording in a format the browser cannot decode is not converted for playback; a missing media file shows the same "cannot play" message; turning captions off from the browser's own menu does not update the Subtitles button.
- **Pending proof:** no request has been made to the real AssemblyAI, Soniox or Gemini APIs (no keys). The three adapters are verified only against fake transports built from each provider's documentation.
- **Not done:** the recordings list and detail show the engine id (`assemblyai`) rather than its label; there is no way to delete a recording from the UI.
- **Next step:** the user adds API keys to `.env` and runs one real meeting per engine.
