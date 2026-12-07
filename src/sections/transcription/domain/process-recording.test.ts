import { describe, expect, test } from "bun:test";
import { MemoryRecordingStore } from "../storage/memory.ts";
import { JobNotReadyError, TranscriptionError, type TranscriptionEngine } from "./engine.ts";
import { processRecording, type PipelineDependencies } from "./process-recording.ts";
import type { NewRecording } from "./recordings.ts";

const RAW = { id: "job-1", ok: true };
const utterances = [
  { speaker: "A", startMs: 0, endMs: 4_000, text: "Buenos días." },
  { speaker: "B", startMs: 4_000, endMs: 9_000, text: "Hola, empecemos." },
];

interface Script {
  submit?: Error;
  fetch?: Error;
  parse?: Error;
  identify?: Error | Record<string, string> | null;
}

function setup(script: Script = {}) {
  const store = new MemoryRecordingStore();
  const events: string[] = [];
  const engine: TranscriptionEngine = {
    description: { id: "assemblyai", label: "AssemblyAI", maxDurationMs: 1, pricePerHourUsd: 0, supportsNameMatching: true },
    async submit(audioPath, options) {
      events.push(`submit:${audioPath.endsWith(".mp3")}:${options.language}`);
      if (script.submit) throw script.submit;
      return "job-1";
    },
    async fetch(jobId) {
      events.push(`fetch:${jobId}`);
      if (script.fetch) throw script.fetch;
      return RAW;
    },
    parse(raw) {
      events.push(`parse:${JSON.stringify(raw) === JSON.stringify(RAW)}`);
      if (script.parse) throw script.parse;
      return { utterances: utterances.map(item => ({ ...item, words: [{ text: item.text, startMs: item.startMs, endMs: item.endMs }] })), durationMs: 9_000 };
    },
  };
  if (script.identify !== null) {
    engine.identifySpeakers = async (jobId, participants) => {
      events.push(`identify:${jobId}:${participants.join("+")}`);
      if (script.identify instanceof Error) throw script.identify;
      return script.identify ?? { A: "Gary", Z: "Ghost" };
    };
  }
  const removed: string[] = [];
  const dependencies: PipelineDependencies = {
    store,
    engines: { get: async id => (id === "assemblyai" ? engine : undefined) },
    extractAudio: async (mediaPath, destination) => {
      events.push(`extract:${mediaPath}`);
      return destination;
    },
    removeFile: async path => void removed.push(path),
    workDir: "/tmp/work",
  };
  const create = (overrides: Partial<NewRecording> = {}) =>
    store.create({
      filename: "weekly.mp4",
      mediaPath: "/media/weekly.mp4",
      engine: "assemblyai",
      language: "es",
      participants: ["Gary", "María"],
      durationMs: 9_500,
      ...overrides,
    });
  return { store, events, removed, dependencies, create };
}

describe("processRecording", () => {
  test("extracts, submits once, stores the raw response, then saves the named transcript", async () => {
    const { store, events, removed, dependencies, create } = setup();
    const { id } = await create();

    await processRecording(id, dependencies);

    expect(events).toEqual([
      "extract:/media/weekly.mp4",
      "submit:true:es",
      "fetch:job-1",
      "parse:true",
      "identify:job-1:Gary+María",
    ]);
    expect(await store.get(id)).toMatchObject({ status: "completed", providerJobId: "job-1", error: null, durationMs: 9_000 });
    expect(await store.getRawResponse(id)).toEqual(RAW);
    expect(await store.getTranscript(id)).toEqual({ utterances, speakerNames: { A: "Gary" } });
    expect(removed).toHaveLength(1);
  });

  test("a recording without participants does not ask for names", async () => {
    const { store, events, dependencies, create } = setup();
    const { id } = await create({ participants: [] });

    await processRecording(id, dependencies);

    expect(events.some(event => event.startsWith("identify"))).toBe(false);
    expect((await store.getTranscript(id)).speakerNames).toEqual({});
  });

  test("an engine that cannot match names still completes", async () => {
    const { store, dependencies, create } = setup({ identify: null });
    const { id } = await create();

    await processRecording(id, dependencies);

    expect(await store.get(id)).toMatchObject({ status: "completed" });
    expect((await store.getTranscript(id)).speakerNames).toEqual({});
  });

  test("failed name matching keeps the transcript", async () => {
    const { store, dependencies, create } = setup({ identify: new TranscriptionError("understanding service down") });
    const { id } = await create();

    await processRecording(id, dependencies);

    expect(await store.get(id)).toMatchObject({ status: "completed", error: null });
    expect(await store.getTranscript(id)).toEqual({ utterances, speakerNames: {} });
  });

  test("an engine that is not configured fails the recording with a clear reason", async () => {
    const { store, events, dependencies, create } = setup();
    const { id } = await create({ engine: "soniox" });

    await processRecording(id, dependencies);

    expect(events).toEqual([]);
    expect(await store.get(id)).toMatchObject({ status: "failed", providerJobId: null });
    expect((await store.get(id))!.error).toContain("soniox");
  });

  test("a failed submission fails the recording without a job to collect", async () => {
    const { store, removed, dependencies, create } = setup({ submit: new TranscriptionError("quota exceeded") });
    const { id } = await create();

    await processRecording(id, dependencies);

    expect(await store.get(id)).toMatchObject({ status: "failed", error: "quota exceeded", providerJobId: null });
    expect(removed).toHaveLength(1);
  });

  test("an interrupted wait keeps the job so it can be collected again", async () => {
    const { store, dependencies, create } = setup({ fetch: new JobNotReadyError("AssemblyAI unreachable", "job-1") });
    const { id } = await create();

    await processRecording(id, dependencies);

    expect(await store.get(id)).toMatchObject({ status: "failed", error: "AssemblyAI unreachable", providerJobId: "job-1" });
  });

  test("a recording that already has a job is collected without uploading again", async () => {
    const { store, events, dependencies, create } = setup();
    const { id } = await create();
    await store.setJob(id, "job-9");
    await store.setStatus(id, "failed", "AssemblyAI unreachable");

    await processRecording(id, dependencies);

    expect(events).toEqual(["fetch:job-9", "parse:true", "identify:job-9:Gary+María"]);
    expect(await store.get(id)).toMatchObject({ status: "completed", error: null });
  });

  test("a response that cannot be parsed fails the recording but keeps the raw response", async () => {
    const { store, dependencies, create } = setup({ parse: new TranscriptionError("unexpected shape") });
    const { id } = await create();

    await processRecording(id, dependencies);

    expect(await store.get(id)).toMatchObject({ status: "failed", error: "unexpected shape", providerJobId: "job-1" });
    expect(await store.getRawResponse(id)).toEqual(RAW);
  });

  test("an unexpected error never escapes and is recorded", async () => {
    const { store, dependencies, create } = setup({ fetch: new RangeError("boom") });
    const { id } = await create();

    await processRecording(id, dependencies);

    expect(await store.get(id)).toMatchObject({ status: "failed" });
    expect((await store.get(id))!.error).toContain("boom");
  });
});
