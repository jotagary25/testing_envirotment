# meeting-transcriber

Objective: a CLI that turns a meeting recording (video or audio) into a complete transcript with speakers attributed and named.
Branch: `feat/meeting-transcriber`. Delivery: local commits only (no remote, so no PR chain applies). Test runner: `uv run pytest`.

## Specs

- **S1 — Complete transcript from any media file.** "tendre siempre como un input un video o un audio" / "dado el input transcriba la reunión, pero la transcriba integramente".
  Acceptance: the audio track is extracted and sent in ONE request (no client-side chunking); every utterance appears in order with its speaker and start time; output is a Markdown file plus a JSON source of truth.
- **S2 — Transcription through an API key.** "puede ser con AI usando una apikey" / "Estoy deacerudo con el consumo por API".
  Acceptance: AssemblyAI Universal-3.5 Pro behind an engine port; the key is read from `ASSEMBLYAI_API_KEY` and never written to disk or output.
- **S3 — Speakers are not confused.** "confundia las voces o quien hablaba, entonces necesito una mejor solución que esta".
  Acceptance: diarization runs over the whole recording in the same request; each speaker keeps one stable label for the full transcript.
- **S4 — Speakers identified by name.** "que la diarización puede identificar a los hablantes con su nombre, o que yo pueda nombrarlo por ejemplo como un prompt introductorio".
  Acceptance: an optional participant list is passed to the engine, which maps labels to names; the stable labels are preserved alongside the names.
- **S5 — Speakers can be named or corrected afterwards.** "donde pueda decirle por ejemplo hablante A es X persona, modificalo".
  Acceptance: a command lists each speaker with sample quotes, and assigns `LABEL=Name`; the Markdown is regenerated; the transcript text is never altered; an unknown label is rejected.
  Assumption: renaming is deterministic code, not an LLM agent (an LLM rewriting a verbatim transcript could change words).

## Tasks

- [x] T1 — Transcript model, Markdown rendering, JSON storage, speaker naming (S1, S3, S5) — inline — `209cb32`
- [x] T2 — Audio extraction with ffmpeg (S1) — inline — `443a77c`
- [x] T3 — AssemblyAI engine adapter (S1, S2, S3, S4) — inline — `321e156`
- [x] T4 — CLI and README (S1–S5) — inline — `0ecb9c0`

Route evidence: each unit is small and depends on T1's model, so no writer trigger fires.

## Log

- **L1 (2026-11-11, user, verbatim):** "Necesito contruir un sistema, puede ser un script, una app de escritoria, lo que sea, te comento mi problematica, actualmente tengo reuniones de trabajo mediante meet que normalmente grabo o necesito grabar, a veces las personas la graban actiuvan la grbación entonces tengo la grabación, a veces activan las transcripción y a veces no activan nada, porque X, y en muchas veces yo tengo que grabar por mi cuenta con un grabador de pantalla porque la reunión esta en otra plataforma por ejemplo, entonces tendre siempre como un input un video o un audio. Necesito construir una app para que dado el input transcriba la reunión, pero la transcriba integramente, puede ser con AI usando una apikey, esto esta pendiente de definir. Te comento que hice algunas pruebas con una apikey de google studio que según eran buenas, al menos lo son cuando transcribe mediante meet, pero por apikey siento que esta limitada o no funciona igual, por ejemplo solo permite transcribir 10 minutos, y si es más construir un script que dividia el multimedia en cortes de 10 y lo transcribia por partes, demás esta decir que la transcripción es muy mediocre de esta forma, confundia las voces o quien hablaba, entonces necesito una mejor solución que esta. Si necesitas delegar alguna investigación hazlo, pero es importante usar tecnología actualizada y una arquitectura efectiva."
- **L2 (2026-11-11, user, verbatim):** "esta bien. te dejo a cargo como hacer para que la diarización puede identificar a los hablantes con su nombre, o que yo pueda nombrarlo por ejemplo como un prompt introductorio nose, no se como funciona esto, pero me gustaría que la transcripción también pueda identificarlo o quizas una agente para pulir el resultado final con un modelo sencillo donde pueda decirle por ejemplo hablante A es X persona, modificalo, etc... nose. Estoy deacerudo con el consumo por API, pero estas seguro de usar AssemblyAI? nunca habia oido hablar de ello."
- **L3 (2026-11-11, research):** Chunking caused the speaker confusion: diarization labels are per request. Gemini's dedicated model caps diarized requests at 30 min. AssemblyAI verified from its docs: `POST /v2/upload` (raw binary) → `POST /v2/transcript` with `speech_models: ["universal-3-5-pro"]`, `speaker_labels: true`, `language_code: "es"` → poll `GET /v2/transcript/{id}`. Speaker identification: `speech_understanding.request.speaker_identification` with `speaker_type: "name"` and `speakers: [{name}]`; the response `mapping` is `{label: name}` and utterance `speaker` values are replaced by names. Names are inferred from the conversation content, so a name never spoken cannot be assigned.
- **L4 (2026-11-11, decision):** Engine sits behind a port so ElevenLabs Scribe v3 can be added for an A/B test on a real meeting. No independent diarization benchmark exists for current versions.
- **L5 (2026-11-11, evidence):** RED observed before each unit (collection error on the missing module), then GREEN. `uv run pytest`: 21 passed. Smoke run of the installed `transcriptor` command: `--help`, missing key (exit 1), missing media (exit 1), malformed assignment (exit 2). Audio format follows AssemblyAI's downsampling guide: mono 16 kHz MP3 at 128 kbps.
- **L6 (2026-11-11, pending proof):** No request has been made to the real AssemblyAI API: no key is available in this environment. The adapter is verified only against a fake HTTP transport built from the documented request and response shapes. First real run needs the user's `ASSEMBLYAI_API_KEY`.
- **L7 (2026-11-11, review):** `gentle-ai review assess` on the committed range: risk `high`, reason `process_boundary` (ffmpeg subprocess in `src/transcriptor/audio.py`), `review_due: true`. User granted consent ("Revisar este cambio"). Lineage `review-115ca73f09eab6de`, lenses risk, resilience, reliability: **approved**, acknowledged, authority burned. `.atl/` (tooling skill registry) was added to `.git/info/exclude` so the untracked inventory matched the consented candidate.
- **L8 (2026-11-11, review advisories, not yet accepted):** no blocker. Warnings: (a) the poll loop has no retry on transient 429/5xx/transport errors and never reports the transcript id, so a paid job can be orphaned; (b) the output directory is created and the raw response saved only after the paid request, and a parse failure discards the raw response; (c) httpx transport errors and OSError escape the CLI as tracebacks; (d) when identification gives two labels the same name, they collapse into one label. Suggestions: delete the transcript and audio from AssemblyAI after saving, or document the retention; test the poll timeout and non-2xx poll paths. Awaiting the user's decision to fix.
- **Next step:** user creates an AssemblyAI key and runs one real meeting; then add an ElevenLabs Scribe v3 adapter to A/B test diarization on the same recording.
