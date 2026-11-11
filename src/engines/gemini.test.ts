import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JobNotReadyError, TranscriptionError } from "../transcription/engine.ts";
import { GeminiEngine } from "./gemini.ts";
import { TransientError } from "./support.ts";

const API_KEY = "test-key-that-must-never-leak";
const UPLOAD_URL = "https://generativelanguage.googleapis.com/upload/v1beta/files?upload_id=u-1&upload_protocol=resumable";
const FILE_URI = "https://generativelanguage.googleapis.com/v1beta/files/abc-123";
const JOB_ID = `${FILE_URI}#lang=es`;
const AUDIO_BYTES = new Uint8Array([0xff, 0xfb, 0x90, 0x64, 1, 2, 3, 4, 5, 6, 7, 8]);

const noSleep = async () => {};

interface Call {
  url: string;
  method: string | undefined;
  headers: Headers;
  body: RequestInit["body"];
}

/** A fetch that answers from a script and records every request it receives. */
function scriptedFetch(answers: Array<Response | Error>) {
  const calls: Call[] = [];
  const fetchFn = (async (input: unknown, init: RequestInit = {}) => {
    calls.push({ url: String(input), method: init.method, headers: new Headers(init.headers), body: init.body });
    const answer = answers[calls.length - 1];
    if (answer === undefined) throw new Error(`Unexpected request number ${calls.length} to ${String(input)}`);
    if (answer instanceof Error) throw answer;
    return answer;
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}

const uploadStarted = () => new Response(null, { headers: { "x-goog-upload-url": UPLOAD_URL } });
const uploadFinished = () => Response.json({ file: { name: "files/abc-123", uri: FILE_URI, mimeType: "audio/mp3" } });

const word = (text: string, speaker: string, start: string, end: string) => ({
  type: "word_info",
  text,
  speaker,
  start_offset: start,
  end_offset: end,
});

const interaction = (annotations: unknown[], text = "transcript") => ({
  id: "interactions/abc123xyz",
  status: "completed",
  steps: [{ id: "step_001", type: "model_output", content: [{ type: "text", text, annotations }] }],
});

function engineWith(answers: Array<Response | Error>) {
  const { fetchFn, calls } = scriptedFetch(answers);
  const engine = new GeminiEngine({ apiKey: API_KEY, fetch: fetchFn, polling: { sleep: noSleep } });
  return { engine, calls };
}

let scratch: string;
let audioPath: string;

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "gemini-engine-test-"));
  audioPath = join(scratch, "meeting.mp3");
  await Bun.write(audioPath, AUDIO_BYTES);
});

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

describe("GeminiEngine", () => {
  test("describes a 30 minute engine without name matching", () => {
    const { engine } = engineWith([]);

    expect(engine.description).toEqual({
      id: "gemini",
      label: "Gemini Transcribe",
      maxDurationMs: 30 * 60 * 1000,
      pricePerHourUsd: 0.3,
      supportsNameMatching: false,
    });
    expect("identifySpeakers" in engine).toBe(false);
  });

  describe("submit", () => {
    test("uploads the whole file once and returns the file URI with the language as the job id", async () => {
      const { engine, calls } = engineWith([uploadStarted(), uploadFinished()]);

      const jobId = await engine.submit(audioPath, { language: "es" });

      expect(jobId).toBe(JOB_ID);
      expect(calls).toHaveLength(2);

      const [start, upload] = calls as [Call, Call];
      expect(start.url).toBe("https://generativelanguage.googleapis.com/upload/v1beta/files");
      expect(start.method).toBe("POST");
      expect(start.headers.get("x-goog-api-key")).toBe(API_KEY);
      expect(start.headers.get("x-goog-upload-protocol")).toBe("resumable");
      expect(start.headers.get("x-goog-upload-command")).toBe("start");
      expect(start.headers.get("x-goog-upload-header-content-length")).toBe(String(AUDIO_BYTES.length));
      expect(start.headers.get("x-goog-upload-header-content-type")).toBe("audio/mp3");
      expect(JSON.parse(String(start.body))).toEqual({ file: { display_name: "meeting.mp3" } });

      expect(upload.url).toBe(UPLOAD_URL);
      expect(upload.method).toBe("POST");
      expect(upload.headers.get("x-goog-upload-command")).toBe("upload, finalize");
      expect(upload.headers.get("x-goog-upload-offset")).toBe("0");
      expect(upload.headers.has("x-goog-api-key")).toBe(false);
      expect(new Uint8Array(await new Response(upload.body).arrayBuffer())).toEqual(AUDIO_BYTES);
    });

    test("an upload answer without an upload URL or a file URI is reported as unexpected", async () => {
      const noUploadUrl = engineWith([new Response(null)]);
      const noFileUri = engineWith([uploadStarted(), Response.json({ file: { name: "files/abc-123" } })]);

      for (const { engine } of [noUploadUrl, noFileUri]) {
        const error = await rejection(engine.submit(audioPath, { language: "es" }));

        expect(error).toBeInstanceOf(TranscriptionError);
        expect(error.message).toContain("unexpected");
      }
      expect(noUploadUrl.calls).toHaveLength(1);
    });
  });

  describe("fetch", () => {
    test("asks the transcription model for a diarized, timestamped transcript of the uploaded file in the job's language", async () => {
      const answer = interaction([word("Hola", "spk_1", "0.100s", "0.400s")]);
      const { engine, calls } = engineWith([Response.json(answer)]);

      const raw = await engine.fetch(JOB_ID);

      expect(raw).toEqual(answer);
      expect(calls).toHaveLength(1);
      const [request] = calls as [Call];
      expect(request.url).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
      expect(request.method).toBe("POST");
      expect(request.headers.get("x-goog-api-key")).toBe(API_KEY);
      expect(request.headers.get("content-type")).toBe("application/json");
      expect(JSON.parse(String(request.body))).toEqual({
        model: "models/gemini-3.5-transcribe",
        input: [{ type: "audio", uri: FILE_URI, mime_type: "audio/mp3" }],
        generation_config: {
          transcription_config: {
            language_codes: ["es-419"],
            mode: { type: "verbatim", diarization_mode: "speaker", timestamp_granularities: ["word"] },
          },
        },
      });
    });

    test("retries a transient failure instead of losing the job", async () => {
      const answer = interaction([word("Hola", "spk_1", "0.100s", "0.400s")]);
      const { engine, calls } = engineWith([
        new Response("overloaded", { status: 503 }),
        new Error("socket hang up"),
        new Response("slow down", { status: 429 }),
        Response.json(answer),
      ]);

      expect(await engine.fetch(JOB_ID)).toEqual(answer);
      expect(calls).toHaveLength(4);
    });

    test("a definitive provider failure is reported once and is not a job that may still finish", async () => {
      const { engine, calls } = engineWith([
        Response.json({ error: { code: "invalid_request", message: "Audio is longer than 30 minutes" } }, { status: 400 }),
      ]);

      const error = await rejection(engine.fetch(JOB_ID));

      expect(error).toBeInstanceOf(TranscriptionError);
      expect(error).not.toBeInstanceOf(JobNotReadyError);
      expect(error).not.toBeInstanceOf(TransientError);
      expect(error.message).toContain("400");
      expect(error.message).toContain("Audio is longer than 30 minutes");
      expect(calls).toHaveLength(1);
    });

    test("rejects a job id it did not issue without calling the provider", async () => {
      const { engine, calls } = engineWith([]);

      const error = await rejection(engine.fetch("files/abc-123"));

      expect(error).toBeInstanceOf(TranscriptionError);
      expect(error).not.toBeInstanceOf(JobNotReadyError);
      expect(error.message).toContain("files/abc-123");
      expect(calls).toHaveLength(0);
    });
  });

  test("a rejected API key is reported with a hint and without the key", async () => {
    const uploading = engineWith([new Response("API key not valid", { status: 401 })]);
    const transcribing = engineWith([new Response("Permission denied", { status: 403 })]);

    const errors = [
      await rejection(uploading.engine.submit(audioPath, { language: "es" })),
      await rejection(transcribing.engine.fetch(JOB_ID)),
    ];

    for (const error of errors) {
      expect(error).toBeInstanceOf(TranscriptionError);
      expect(error).not.toBeInstanceOf(JobNotReadyError);
      expect(error.message).toContain("Check the Gemini API key");
      expect(`${error.message} ${error.stack} ${JSON.stringify(error)}`).not.toContain(API_KEY);
    }
    expect(uploading.calls).toHaveLength(1);
    expect(transcribing.calls).toHaveLength(1);
  });

  describe("parse", () => {
    const { engine } = engineWith([]);

    test("groups the words of each speaker turn into utterances with labels and millisecond times", () => {
      const raw = interaction([
        word("Hola", "spk_1", "0.100s", "0.400s"),
        word("a", "spk_1", "0.450s", "0.500s"),
        word("todos.", "spk_1", "0.500s", "0.900s"),
        word("Buenos", "spk_2", "1.2s", "1.5s"),
        word("días.", "spk_2", "1.5s", "2s"),
        word("Empezamos.", "spk_1", "62.250s", "63.000s"),
      ]);

      expect(engine.parse(raw)).toEqual({
        utterances: [
          {
            speaker: "spk_1", startMs: 100, endMs: 900, text: "Hola a todos.",
            // Word timings are kept with each turn, for subtitles.
            words: [
              { text: "Hola", startMs: 100, endMs: 400 },
              { text: "a", startMs: 450, endMs: 500 },
              { text: "todos.", startMs: 500, endMs: 900 },
            ],
          },
          {
            speaker: "spk_2", startMs: 1200, endMs: 2000, text: "Buenos días.",
            words: [{ text: "Buenos", startMs: 1200, endMs: 1500 }, { text: "días.", startMs: 1500, endMs: 2000 }],
          },
          { speaker: "spk_1", startMs: 62250, endMs: 63000, text: "Empezamos.", words: [{ text: "Empezamos.", startMs: 62250, endMs: 63000 }] },
        ],
        durationMs: null,
      });
    });

    test("a response without any word is reported as no speech found", () => {
      for (const raw of [interaction([], ""), { id: "interactions/abc123xyz", status: "completed", steps: [] }]) {
        const error = captured(() => engine.parse(raw));

        expect(error).toBeInstanceOf(TranscriptionError);
        expect(error.message).toContain("no speech");
      }
    });

    test("a response with an unexpected shape is reported as unexpected", () => {
      const shapes: unknown[] = [
        null,
        "transcript",
        { status: "completed" },
        { status: "completed", steps: "none" },
        interaction([{ type: "word_info", text: "Hola", start_offset: "0.100s", end_offset: "0.400s" }]),
        interaction([{ type: "word_info", text: "Hola", speaker: "spk_1" }]),
        interaction([word("Hola", "spk_1", "100ms", "0.400s")]),
        interaction([], "Hola a todos."),
      ];

      for (const raw of shapes) {
        const error = captured(() => engine.parse(raw));

        expect(error).toBeInstanceOf(TranscriptionError);
        expect(error.message).toContain("unexpected");
      }
    });

    test("an interaction that did not complete is reported with its status instead of as no speech", () => {
      const error = captured(() => engine.parse({ id: "interactions/abc123xyz", status: "failed", steps: [] }));

      expect(error).toBeInstanceOf(TranscriptionError);
      expect(error.message).toContain("failed");
      expect(error.message).not.toContain("no speech");
    });
  });
});

async function rejection(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Error) return error;
    throw error;
  }
  throw new Error("Expected the promise to reject");
}

function captured(action: () => unknown): Error {
  try {
    action();
  } catch (error) {
    if (error instanceof Error) return error;
    throw error;
  }
  throw new Error("Expected the action to throw");
}
