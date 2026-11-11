import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JobNotReadyError, TranscriptionError } from "../transcription/engine.ts";
import { AssemblyAIEngine } from "./assemblyai.ts";

const API_KEY = "secret-test-key";
const UPLOAD_URL = "https://cdn.assemblyai.test/upload/abc";
const COMPLETED = {
  id: "t-1",
  status: "completed",
  audio_duration: 125,
  utterances: [
    { speaker: "A", text: "Buenos días.", start: 240, end: 1500 },
    { speaker: "B", text: "Hola, ¿empezamos?", start: 1600, end: 3200 },
  ],
};

interface Call {
  method: string;
  url: URL;
  headers: Headers;
  body: string;
}

/** A scripted poll is an object (200 with that JSON) or a number (that HTTP status). */
function fakeApi(script: { polls?: Array<object | number>; upload?: number; understanding?: object } = {}) {
  const calls: Call[] = [];
  const polls = [...(script.polls ?? [])];
  const fetchFn = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const body = init.body instanceof Blob ? await init.body.text() : String(init.body ?? "");
    calls.push({ method: init.method ?? "GET", url, headers: new Headers(init.headers), body });
    if (url.pathname === "/v2/upload") {
      return script.upload && script.upload !== 200
        ? new Response("provider said no", { status: script.upload })
        : Response.json({ upload_url: UPLOAD_URL });
    }
    if (url.hostname === "llm-gateway.assemblyai.com") return Response.json(script.understanding ?? {});
    if (init.method === "POST") return Response.json({ id: "t-1", status: "queued" });
    const next = polls.shift();
    return typeof next === "number" ? new Response("provider said no", { status: next }) : Response.json(next);
  }) as unknown as typeof fetch;
  const sent = (path: string) => calls.filter(call => call.method === "POST" && call.url.pathname === path);
  return { fetchFn, calls, sent, pollCount: () => calls.filter(call => call.method === "GET").length };
}

const engineFor = (api: ReturnType<typeof fakeApi>, polling = {}) =>
  new AssemblyAIEngine({ apiKey: API_KEY, fetch: api.fetchFn, polling: { sleep: async () => {}, ...polling } });

let dir: string;
let audio: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "transcriptor-assemblyai-"));
  audio = join(dir, "meeting.mp3");
  await Bun.write(audio, "fake-audio-bytes");
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("AssemblyAIEngine", () => {
  test("describes itself for the engine picker", () => {
    expect(engineFor(fakeApi()).description).toEqual({
      id: "assemblyai",
      label: "AssemblyAI",
      maxDurationMs: 10 * 60 * 60 * 1000,
      pricePerHourUsd: 0.23,
      supportsNameMatching: true,
    });
  });

  test("the whole file is submitted in one diarized request", async () => {
    const api = fakeApi();

    const jobId = await engineFor(api).submit(audio, { language: "es" });

    const [upload] = api.sent("/v2/upload");
    expect(jobId).toBe("t-1");
    expect(api.sent("/v2/upload")).toHaveLength(1);
    expect(upload!.body).toBe("fake-audio-bytes");
    expect(upload!.headers.get("authorization")).toBe(API_KEY);
    expect(JSON.parse(api.sent("/v2/transcript")[0]!.body)).toEqual({
      audio_url: UPLOAD_URL,
      speech_models: ["universal-3-5-pro"],
      language_code: "es",
      speaker_labels: true,
    });
  });

  test("fetch waits until the transcript is completed", async () => {
    const api = fakeApi({ polls: [{ status: "queued" }, 503, { status: "processing" }, COMPLETED] });

    expect(await engineFor(api).fetch("t-1")).toEqual(COMPLETED);
    expect(api.pollCount()).toBe(4);
  });

  test("an unreachable provider ends in a resumable error that names the job", async () => {
    const api = fakeApi({ polls: [503, 503, 503] });

    const error = await engineFor(api, { maxConsecutiveFailures: 3 }).fetch("t-1").catch(e => e);

    expect(error).toBeInstanceOf(JobNotReadyError);
    expect((error as JobNotReadyError).jobId).toBe("t-1");
  });

  test("a failed transcription reports the provider's reason and is not resumable", async () => {
    const api = fakeApi({ polls: [{ status: "error", error: "Audio duration is too short." }] });

    const error = await engineFor(api).fetch("t-1").catch(e => e);

    expect(error).toBeInstanceOf(TranscriptionError);
    expect(error).not.toBeInstanceOf(JobNotReadyError);
    expect((error as Error).message).toContain("Audio duration is too short.");
  });

  test("a rejected API key is reported without leaking it", async () => {
    const api = fakeApi({ upload: 401 });

    const error = (await engineFor(api).submit(audio, { language: "es" }).catch(e => e)) as Error;

    expect(error).toBeInstanceOf(TranscriptionError);
    expect(error.message).toContain("401");
    expect(error.message).not.toContain(API_KEY);
  });

  test("a completed response becomes utterances with their labels", () => {
    expect(engineFor(fakeApi()).parse(COMPLETED)).toEqual({
      utterances: [
        { speaker: "A", startMs: 240, endMs: 1500, text: "Buenos días." },
        { speaker: "B", startMs: 1600, endMs: 3200, text: "Hola, ¿empezamos?" },
      ],
      durationMs: 125_000,
    });
  });

  test("word timings are kept for subtitles when the provider sends them", () => {
    const withWords = {
      utterances: [
        {
          speaker: "A", text: "Buenos días.", start: 240, end: 1500,
          words: [
            { text: "Buenos", start: 240, end: 700, confidence: 0.9, speaker: "A" },
            { text: "días.", start: 760, end: 1500, confidence: 0.9, speaker: "A" },
          ],
        },
      ],
    };

    expect(engineFor(fakeApi()).parse(withWords).utterances[0]!.words).toEqual([
      { text: "Buenos", startMs: 240, endMs: 700 },
      { text: "días.", startMs: 760, endMs: 1500 },
    ]);
  });

  test("a recording without detected speech is reported", () => {
    expect(() => engineFor(fakeApi()).parse({ status: "completed", utterances: null })).toThrow(/no speech/i);
  });

  test("a response in an unexpected shape is reported", () => {
    expect(() => engineFor(fakeApi()).parse({ utterances: [{ speaker: "A", start: 0, end: 10 }] })).toThrow(/unexpected/i);
    expect(() => engineFor(fakeApi()).parse("nonsense")).toThrow(TranscriptionError);
  });

  test("participants are matched to labels and shared names keep both labels", async () => {
    const api = fakeApi({
      understanding: {
        speech_understanding: {
          response: { speaker_identification: { mapping: { A: "Gary", B: "B", C: "Gary" }, status: "success" } },
        },
      },
    });

    const names = await engineFor(api).identifySpeakers("t-1", ["Gary", "María"]);

    expect(names).toEqual({ A: "Gary", C: "Gary" });
    expect(JSON.parse(api.sent("/v1/understanding")[0]!.body)).toEqual({
      transcript_id: "t-1",
      speech_understanding: {
        request: {
          speaker_identification: {
            speaker_type: "name",
            speakers: [{ name: "Gary" }, { name: "María" }],
            effort: "medium",
          },
        },
      },
    });
  });
});
