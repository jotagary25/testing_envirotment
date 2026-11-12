import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TranscriptionError } from "../transcription/engine.ts";
import { ElevenLabsEngine } from "./elevenlabs.ts";
import { TransientError } from "./support.ts";

const API_KEY = "sk-elevenlabs-secret-key";
const AUDIO_BYTES = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4, 5, 6, 7, 8]);
const CREATE = "POST https://api.elevenlabs.io/v1/speech-to-text";

interface RecordedCall {
  method: string;
  url: string;
  headers: Headers;
  init: RequestInit | undefined;
}

/** A fake `fetch` that answers the scripted responses in order and records every request. */
function scriptedFetch(responses: Array<Response | Error>) {
  const calls: RecordedCall[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ method: init?.method ?? "GET", url: String(input), headers: new Headers(init?.headers), init });
    const response = responses.shift();
    if (!response) throw new Error(`Unscripted request to ${String(input)}`);
    if (response instanceof Error) throw response;
    return response;
  }) as unknown as typeof fetch;
  return { fetchFn, calls, sent: () => calls.map(call => `${call.method} ${call.url}`) };
}

const word = (text: string, start: number, end: number, speaker_id: string) => ({
  text,
  type: "word",
  start,
  end,
  speaker_id,
  logprob: -0.01,
});
const space = (start: number, end: number, speaker_id: string) => ({
  text: " ",
  type: "spacing",
  start,
  end,
  speaker_id,
  logprob: 0,
});

const transcript = (extra: Record<string, unknown> = {}) => ({
  language_code: "spa",
  language_probability: 0.99,
  text: "Buenos días. Hola.",
  words: [
    word("Buenos", 0.12, 0.4, "speaker_0"),
    space(0.4, 0.41, "speaker_0"),
    word("días.", 0.41, 0.7, "speaker_0"),
    space(0.7, 1.6, "speaker_0"),
    word("Hola.", 1.6, 1.85, "speaker_1"),
  ],
  transcription_id: "tr-1",
  audio_duration_secs: 4.2,
  ...extra,
});

const engineWithoutNetwork = () => new ElevenLabsEngine({ apiKey: API_KEY, fetch: scriptedFetch([]).fetchFn });
const noWaiting = { sleep: async () => {} };

let scratchDir: string;
let audioPath: string;

beforeAll(async () => {
  scratchDir = await mkdtemp(join(tmpdir(), "elevenlabs-engine-test-"));
  audioPath = join(scratchDir, "meeting.mp3");
  await Bun.write(audioPath, AUDIO_BYTES);
});

afterAll(async () => {
  await rm(scratchDir, { recursive: true, force: true });
});

describe("ElevenLabsEngine", () => {
  test("describes itself as a 15-hour engine without name matching", () => {
    const engine = engineWithoutNetwork();

    expect(engine.description).toEqual({
      id: "elevenlabs",
      label: "ElevenLabs",
      maxDurationMs: 15 * 60 * 60 * 1000,
      pricePerHourUsd: 0.2,
      supportsNameMatching: false,
    });
    expect("identifySpeakers" in engine).toBe(false);
  });

  test("submit sends the whole file once, diarized, with the language, and returns the transcript's id", async () => {
    const elevenlabs = scriptedFetch([Response.json(transcript())]);
    const engine = new ElevenLabsEngine({ apiKey: API_KEY, fetch: elevenlabs.fetchFn });

    const jobId = await engine.submit(audioPath, { language: "es" });

    expect(jobId).toBe("tr-1");
    expect(elevenlabs.sent()).toEqual([CREATE]);
    const [create] = elevenlabs.calls as [RecordedCall];
    expect(create.headers.get("xi-api-key")).toBe(API_KEY);
    const form = create.init!.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(Object.fromEntries([...form.entries()].filter(([name]) => name !== "file"))).toEqual({
      model_id: "scribe_v3",
      language_code: "es",
      diarize: "true",
      timestamps_granularity: "word",
      tag_audio_events: "false",
    });
    expect(new Uint8Array(await (form.get("file") as File).arrayBuffer())).toEqual(AUDIO_BYTES);
    const multipart = await new Response(form).text();
    expect(multipart).toContain('name="file"; filename="meeting.mp3"');
    expect(multipart).not.toContain(scratchDir);
  });

  test("submit lets the request stay silent while ElevenLabs transcribes, instead of dropping it after five idle minutes", async () => {
    const elevenlabs = scriptedFetch([Response.json(transcript())]);
    const engine = new ElevenLabsEngine({ apiKey: API_KEY, fetch: elevenlabs.fetchFn });

    await engine.submit(audioPath, { language: "es" });

    expect((elevenlabs.calls[0]!.init as { timeout?: unknown }).timeout).toBe(false);
  });

  test("fetch hands over the transcript that submit already received, without asking or paying again", async () => {
    const answer = transcript();
    const elevenlabs = scriptedFetch([Response.json(answer)]);
    const engine = new ElevenLabsEngine({ apiKey: API_KEY, fetch: elevenlabs.fetchFn });

    const raw = await engine.fetch(await engine.submit(audioPath, { language: "es" }));

    expect(raw).toEqual(answer);
    expect(elevenlabs.sent()).toEqual([CREATE]);
  });

  test("fetch collects a stored transcript by its id after a restart, retrying a failed attempt", async () => {
    const answer = transcript();
    const elevenlabs = scriptedFetch([new Error("socket hang up"), Response.json(answer)]);
    const engine = new ElevenLabsEngine({ apiKey: API_KEY, fetch: elevenlabs.fetchFn, polling: noWaiting });

    const raw = await engine.fetch("tr-1");

    expect(raw).toEqual(answer);
    expect(elevenlabs.sent()).toEqual([
      "GET https://api.elevenlabs.io/v1/speech-to-text/transcripts/tr-1",
      "GET https://api.elevenlabs.io/v1/speech-to-text/transcripts/tr-1",
    ]);
    expect(elevenlabs.calls.every(call => call.headers.get("xi-api-key") === API_KEY)).toBe(true);
  });

  test("a transcript ElevenLabs returned without an id is kept for this run and cannot be collected after a restart", async () => {
    const answer = transcript({ transcription_id: null });
    const elevenlabs = scriptedFetch([Response.json(answer)]);
    const engine = new ElevenLabsEngine({ apiKey: API_KEY, fetch: elevenlabs.fetchFn });

    const jobId = await engine.submit(audioPath, { language: "es" });

    expect(await engine.fetch(jobId)).toEqual(answer);
    // The same job on an engine that never saw the answer, as after a restart.
    const restarted = new ElevenLabsEngine({ apiKey: API_KEY, fetch: scriptedFetch([]).fetchFn });
    const error = (await restarted.fetch(jobId).catch(e => e)) as TranscriptionError;
    expect(error).toBeInstanceOf(TranscriptionError);
    expect(error.message).toContain("Upload the recording again");
  });

  test("a connection lost while ElevenLabs transcribes is reported as such, and nothing is sent twice", async () => {
    const elevenlabs = scriptedFetch([new Error("socket hang up")]);
    const engine = new ElevenLabsEngine({ apiKey: API_KEY, fetch: elevenlabs.fetchFn });

    const error = (await engine.submit(audioPath, { language: "es" }).catch(e => e)) as TranscriptionError;

    expect(error).toBeInstanceOf(TransientError);
    expect(error.message).toContain("Could not reach ElevenLabs");
    expect(elevenlabs.calls).toHaveLength(1);
  });

  test("parse groups consecutive words of one speaker into utterances with labels, times and word timings", () => {
    const result = engineWithoutNetwork().parse(transcript());

    expect(result).toEqual({
      utterances: [
        {
          speaker: "0", startMs: 120, endMs: 700, text: "Buenos días.",
          words: [
            { text: "Buenos", startMs: 120, endMs: 400 },
            { text: "días.", startMs: 410, endMs: 700 },
          ],
        },
        { speaker: "1", startMs: 1_600, endMs: 1_850, text: "Hola.", words: [{ text: "Hola.", startMs: 1_600, endMs: 1_850 }] },
      ],
      durationMs: 4_200,
    });
  });

  test("parse leaves tagged sounds out of the transcript", () => {
    const raw = transcript({
      audio_duration_secs: null,
      words: [
        word("Hola.", 0.1, 0.5, "speaker_0"),
        space(0.5, 0.6, "speaker_0"),
        { text: "(risas)", type: "audio_event", start: 0.6, end: 1.4, speaker_id: "speaker_0", logprob: -0.2 },
        space(1.4, 1.5, "speaker_0"),
        word("Sigamos.", 1.5, 2, "speaker_0"),
      ],
    });

    const result = engineWithoutNetwork().parse(raw);

    expect(result.durationMs).toBeNull();
    expect(result.utterances).toHaveLength(1);
    expect(result.utterances[0]).toMatchObject({ speaker: "0", startMs: 100, endMs: 2_000, text: "Hola. Sigamos." });
  });

  test("parse reports a transcript without words as no speech found", () => {
    const parse = () => engineWithoutNetwork().parse(transcript({ text: "", words: [] }));

    expect(parse).toThrow(TranscriptionError);
    expect(parse).toThrow(/no speech/);
  });

  test("parse rejects a response with an unexpected shape", () => {
    const engine = engineWithoutNetwork();
    const unexpected: unknown[] = [
      null,
      "text",
      {},
      { words: "none" },
      { transcripts: [transcript()] },
      transcript({ words: [{ text: "Hola.", type: "word", start: 0.1, end: 0.5, speaker_id: null }] }),
      transcript({ words: [{ text: "Hola.", type: "word", start: null, end: 0.5, speaker_id: "speaker_0" }] }),
      transcript({ words: [{ type: "word", start: 0.1, end: 0.5, speaker_id: "speaker_0" }] }),
    ];

    for (const raw of unexpected) {
      const parse = () => engine.parse(raw);

      expect(parse).toThrow(TranscriptionError);
      expect(parse).toThrow(/unexpected/);
    }
  });

  test("a rejected API key is reported without leaking the key", async () => {
    const elevenlabs = scriptedFetch([
      Response.json({ detail: { status: "invalid_api_key", message: "Invalid API key" } }, { status: 401 }),
    ]);
    const engine = new ElevenLabsEngine({ apiKey: API_KEY, fetch: elevenlabs.fetchFn });

    const error = (await engine.submit(audioPath, { language: "es" }).catch(e => e)) as TranscriptionError;

    expect(error).toBeInstanceOf(TranscriptionError);
    expect(error.message).toContain("ElevenLabs answered 401");
    expect(error.message).toContain("Check the ElevenLabs API key");
    expect(elevenlabs.calls).toHaveLength(1);
    expect(`${error.message} ${error.stack} ${JSON.stringify(error)} ${Bun.inspect(error)}`).not.toContain(API_KEY);
  });
});
