import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JobNotReadyError, TranscriptionError } from "../transcription/engine.ts";
import { SonioxEngine } from "./soniox.ts";

const API_KEY = "sk-soniox-secret-key";
const AUDIO_BYTES = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4, 5, 6, 7, 8]);

interface RecordedCall {
  method: string;
  url: string;
  headers: Headers;
  body: unknown;
}

/** A fake `fetch` that answers the scripted responses in order and records every request. */
function scriptedFetch(responses: Response[]) {
  const calls: RecordedCall[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      method: init?.method ?? "GET",
      url: String(input),
      headers: new Headers(init?.headers),
      body: init?.body,
    });
    const response = responses.shift();
    if (!response) throw new Error(`Unscripted request to ${String(input)}`);
    return response;
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}

function countingSleep() {
  let sleeps = 0;
  return { sleep: async () => void (sleeps += 1), sleeps: () => sleeps };
}

const transcription = (status: string, extra: Record<string, unknown> = {}) => ({
  id: "tr-1",
  status,
  model: "stt-async-v6",
  filename: "meeting.wav",
  audio_duration_ms: status === "completed" ? 4_200 : null,
  error_type: null,
  error_message: null,
  ...extra,
});

const token = (text: string, start_ms: number, end_ms: number, speaker: string) => ({
  text,
  start_ms,
  end_ms,
  confidence: 0.97,
  speaker,
});

const engineWithoutNetwork = () => new SonioxEngine({ apiKey: API_KEY, fetch: scriptedFetch([]).fetchFn });

let scratchDir: string;
let audioPath: string;

beforeAll(async () => {
  scratchDir = await mkdtemp(join(tmpdir(), "soniox-engine-test-"));
  audioPath = join(scratchDir, "meeting.wav");
  await Bun.write(audioPath, AUDIO_BYTES);
});

afterAll(async () => {
  await rm(scratchDir, { recursive: true, force: true });
});

describe("SonioxEngine", () => {
  test("describes itself as a 300-minute engine without name matching", () => {
    const engine = engineWithoutNetwork();

    expect(engine.description).toEqual({
      id: "soniox",
      label: "Soniox",
      maxDurationMs: 300 * 60 * 1000,
      pricePerHourUsd: 0.1,
      supportsNameMatching: false,
    });
    expect("identifySpeakers" in engine).toBe(false);
  });

  test("submit uploads the whole file once and creates one diarized transcription with the language hint", async () => {
    const soniox = scriptedFetch([
      Response.json({ id: "file-1", filename: "meeting.wav", size: AUDIO_BYTES.length }, { status: 201 }),
      Response.json(transcription("queued"), { status: 201 }),
    ]);
    const engine = new SonioxEngine({ apiKey: API_KEY, fetch: soniox.fetchFn });

    const jobId = await engine.submit(audioPath, { language: "es" });

    expect(jobId).toBe("tr-1");
    expect(soniox.calls.map(call => `${call.method} ${call.url}`)).toEqual([
      "POST https://api.soniox.com/v1/files",
      "POST https://api.soniox.com/v1/transcriptions",
    ]);

    const [upload, create] = soniox.calls as [RecordedCall, RecordedCall];
    expect(upload.headers.get("authorization")).toBe(`Bearer ${API_KEY}`);
    expect(upload.body).toBeInstanceOf(FormData);
    const form = upload.body as FormData;
    expect([...form.keys()]).toEqual(["file"]);
    expect(new Uint8Array(await (form.get("file") as File).arrayBuffer())).toEqual(AUDIO_BYTES);
    const multipart = await new Response(form).text();
    expect(multipart).toContain('name="file"; filename="meeting.wav"');
    expect(multipart).not.toContain(scratchDir);

    expect(create.headers.get("authorization")).toBe(`Bearer ${API_KEY}`);
    expect(create.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(create.body as string)).toEqual({
      model: "stt-async-v6",
      file_id: "file-1",
      language_hints: ["es"],
      enable_speaker_diarization: true,
    });
  });

  test("fetch waits through pending statuses and returns the untouched status and transcript", async () => {
    const completed = transcription("completed");
    const transcript = { id: "tr-1", text: "Hola.", tokens: [token("Hola.", 100, 480, "1")] };
    const soniox = scriptedFetch([
      Response.json(transcription("queued")),
      Response.json(transcription("processing")),
      Response.json(completed),
      Response.json(transcript),
    ]);
    const clock = countingSleep();
    const engine = new SonioxEngine({ apiKey: API_KEY, fetch: soniox.fetchFn, polling: { sleep: clock.sleep } });

    const raw = await engine.fetch("tr-1");

    expect(raw).toEqual({ transcription: completed, transcript });
    expect(clock.sleeps()).toBe(2);
    expect(soniox.calls.map(call => `${call.method} ${call.url}`)).toEqual([
      "GET https://api.soniox.com/v1/transcriptions/tr-1",
      "GET https://api.soniox.com/v1/transcriptions/tr-1",
      "GET https://api.soniox.com/v1/transcriptions/tr-1",
      "GET https://api.soniox.com/v1/transcriptions/tr-1/transcript",
    ]);
    expect(soniox.calls.every(call => call.headers.get("authorization") === `Bearer ${API_KEY}`)).toBe(true);
  });

  test("a failure reported by Soniox is definitive and carries the provider's reason", async () => {
    const soniox = scriptedFetch([
      Response.json(transcription("processing")),
      Response.json(
        transcription("error", { error_type: "invalid_audio_file", error_message: "Audio file could not be decoded." }),
      ),
    ]);
    const clock = countingSleep();
    const engine = new SonioxEngine({ apiKey: API_KEY, fetch: soniox.fetchFn, polling: { sleep: clock.sleep } });

    const error = (await engine.fetch("tr-1").catch(e => e)) as TranscriptionError;

    expect(error).toBeInstanceOf(TranscriptionError);
    expect(error).not.toBeInstanceOf(JobNotReadyError);
    expect(error.message).toContain("Audio file could not be decoded.");
    expect(error.message).toContain("invalid_audio_file");
    expect(soniox.calls).toHaveLength(2);
    expect(clock.sleeps()).toBe(1);
  });

  test("parse groups consecutive tokens of one speaker into utterances with labels and times", () => {
    const raw = {
      transcription: transcription("completed"),
      transcript: {
        id: "tr-1",
        text: "Buenos días a todos. Hola, ¿qué tal? Empecemos.",
        tokens: [
          token("Buenos", 120, 400, "1"),
          token(" días", 400, 700, "1"),
          token(" a", 700, 760, "1"),
          token(" todos", 760, 1_100, "1"),
          token(".", 1_100, 1_150, "1"),
          token(" Ho", 1_600, 1_700, "2"),
          token("la", 1_700, 1_820, "2"),
          token(",", 1_820, 1_850, "2"),
          token(" ¿qué", 1_900, 2_100, "2"),
          token(" tal?", 2_100, 2_400, "2"),
          token(" Empecemos", 3_000, 3_900, "1"),
          token(".", 3_900, 4_000, "1"),
        ],
      },
    };

    const result = engineWithoutNetwork().parse(raw);

    expect(result).toEqual({
      utterances: [
        {
          speaker: "1", startMs: 120, endMs: 1_150, text: "Buenos días a todos.",
          // Word pieces are merged into whole words with their own timings, for subtitles.
          words: [
            { text: "Buenos", startMs: 120, endMs: 400 },
            { text: "días", startMs: 400, endMs: 700 },
            { text: "a", startMs: 700, endMs: 760 },
            { text: "todos.", startMs: 760, endMs: 1_150 },
          ],
        },
        {
          speaker: "2", startMs: 1_600, endMs: 2_400, text: "Hola, ¿qué tal?",
          words: [
            { text: "Hola,", startMs: 1_600, endMs: 1_850 },
            { text: "¿qué", startMs: 1_900, endMs: 2_100 },
            { text: "tal?", startMs: 2_100, endMs: 2_400 },
          ],
        },
        { speaker: "1", startMs: 3_000, endMs: 4_000, text: "Empecemos.", words: [{ text: "Empecemos.", startMs: 3_000, endMs: 4_000 }] },
      ],
      durationMs: 4_200,
    });
  });

  test("parse keeps words apart when the space between them is its own token or ends the previous one", () => {
    const raw = {
      transcription: transcription("completed"),
      transcript: {
        id: "tr-1",
        text: "Buenos días a todos.",
        tokens: [
          token("Buenos", 120, 400, "1"),
          token(" ", 400, 410, "1"),
          token("días ", 410, 700, "1"),
          token("a", 700, 760, "1"),
          token(" todos", 760, 1_100, "1"),
          token(". ", 1_100, 1_150, "1"),
        ],
      },
    };

    const [utterance] = engineWithoutNetwork().parse(raw).utterances;

    expect(utterance!.text).toBe("Buenos días a todos.");
    expect(utterance!.words).toEqual([
      { text: "Buenos", startMs: 120, endMs: 400 },
      { text: "días", startMs: 410, endMs: 700 },
      { text: "a", startMs: 700, endMs: 760 },
      { text: "todos.", startMs: 760, endMs: 1_150 },
    ]);
  });

  test("parse reports a transcript without tokens as no speech found", () => {
    const raw = { transcription: transcription("completed"), transcript: { id: "tr-1", text: "", tokens: [] } };

    const parse = () => engineWithoutNetwork().parse(raw);

    expect(parse).toThrow(TranscriptionError);
    expect(parse).toThrow(/no speech/i);
  });

  test("parse rejects a response with an unexpected shape", () => {
    const engine = engineWithoutNetwork();
    const unexpected: unknown[] = [
      null,
      "completed",
      { transcription: transcription("completed") },
      { transcription: transcription("completed"), transcript: { id: "tr-1", text: "Hola" } },
      { transcription: transcription("completed"), transcript: { tokens: [{ text: "Hola", start_ms: 0 }] } },
      { transcription: transcription("completed"), transcript: { tokens: [{ text: "Hola", start_ms: 0, end_ms: 300 }] } },
    ];

    for (const raw of unexpected) {
      const parse = () => engine.parse(raw);

      expect(parse).toThrow(TranscriptionError);
      expect(parse).toThrow(/unexpected/);
    }
  });

  test("a rejected API key is reported without leaking the key", async () => {
    const soniox = scriptedFetch([
      Response.json(
        { status_code: 401, error_type: "unauthenticated", message: "Incorrect API key provided." },
        { status: 401 },
      ),
    ]);
    const engine = new SonioxEngine({ apiKey: API_KEY, fetch: soniox.fetchFn });

    const error = (await engine.submit(audioPath, { language: "es" }).catch(e => e)) as TranscriptionError;

    expect(error).toBeInstanceOf(TranscriptionError);
    expect(error.message).toContain("Soniox answered 401");
    expect(error.message).toContain("Check the Soniox API key");
    expect(soniox.calls).toHaveLength(1);
    expect(`${error.message} ${error.stack} ${JSON.stringify(error)} ${Bun.inspect(error)}`).not.toContain(API_KEY);
  });
});
