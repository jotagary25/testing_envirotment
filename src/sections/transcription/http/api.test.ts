import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signedInRoutes, type LoggedAction } from "../../../platform/http/testing.ts";
import { MemoryRecordingStore } from "../storage/memory.ts";
import { createApiRoutes } from "./api.ts";
import type { EngineOption, RecordingDetail, RecordingSummary } from "./contract.ts";

const HOUR = 60 * 60 * 1000;
const ENGINES: EngineOption[] = [
  { id: "assemblyai", label: "AssemblyAI", maxDurationMs: 10 * HOUR, pricePerHourUsd: 0.23, supportsNameMatching: true, configured: true },
  { id: "soniox", label: "Soniox", maxDurationMs: 5 * HOUR, pricePerHourUsd: 0.1, supportsNameMatching: false, configured: false },
  { id: "gemini", label: "Gemini Transcribe", maxDurationMs: HOUR / 2, pricePerHourUsd: 0.3, supportsNameMatching: false, configured: true },
];
const utterances = [
  { speaker: "A", startMs: 0, endMs: 4_000, text: "Buenos días." },
  { speaker: "B", startMs: 4_000, endMs: 9_000, text: "Hola, empecemos." },
];

let mediaDir: string;
let server: ReturnType<typeof Bun.serve>;
let store: MemoryRecordingStore;
let started: string[];
let probe: (path: string) => Promise<number>;
let wordTimings: Array<Array<{ text: string; startMs: number; endMs: number }>> | null;
let logged: LoggedAction[];

beforeAll(async () => {
  mediaDir = await mkdtemp(join(tmpdir(), "transcriptor-api-"));
});
afterAll(async () => {
  await server?.stop(true);
  await rm(mediaDir, { recursive: true, force: true });
});
beforeEach(async () => {
  await server?.stop(true);
  await rm(mediaDir, { recursive: true, force: true });
  store = new MemoryRecordingStore();
  started = [];
  probe = async () => 47 * 60 * 1000;
  wordTimings = null;
  logged = [];
  const routes = createApiRoutes({
      store,
      engines: {
        options: async () => ENGINES,
        parser: () => ({
          parse: raw => {
            if (!wordTimings || !raw) throw new Error("no stored response");
            // One parsed turn per entry of `wordTimings`, as a provider response would have.
            return { utterances: wordTimings.map((words, index) => ({ ...utterances[index]!, words })), durationMs: null };
          },
        }),
      },
      startProcessing: id => void started.push(id),
      probeDurationMs: path => probe(path),
      mediaDir,
  });
  server = Bun.serve({
    port: 0,
    routes: signedInRoutes(routes, logged),
    fetch: () => new Response("Not found", { status: 404 }),
  });
});

const api = (path: string, init?: RequestInit) => fetch(new URL(path, server.url), init);

function upload(fields: Record<string, string> = {}, file: File | null = new File(["media-bytes"], "Weekly sync (1).mp4")) {
  const form = new FormData();
  if (file) form.set("file", file);
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return api("/backstage/transcription/recordings", { method: "POST", body: form });
}

async function completedRecording() {
  const { id } = await store.create({
    filename: "weekly.mp4",
    mediaPath: "/media/weekly.mp4",
    engine: "assemblyai",
    language: "es",
    participants: ["Gary"],
    durationMs: 9_000,
  });
  await store.saveTranscript(id, { utterances, speakerNames: { A: "Gary" }, durationMs: 9_000 });
  return id;
}

const storedFiles = async () => (await readdir(mediaDir, { recursive: true }).catch(() => [])).filter(name => name.includes("."));

describe("engines", () => {
  test("lists every engine with its limits and whether it is configured", async () => {
    expect(await (await api("/backstage/transcription/engines")).json()).toEqual(ENGINES);
  });
});

describe("uploading a recording", () => {
  test("stores the file, queues the recording and starts processing it", async () => {
    const response = await upload({ engine: "assemblyai", language: "en", participants: " Gary , María ,, " });
    const summary = (await response.json()) as RecordingSummary;

    expect(response.status).toBe(201);
    expect(summary).toMatchObject({ filename: "Weekly sync (1).mp4", engine: "assemblyai", language: "en", status: "queued", durationMs: 47 * 60 * 1000, resumable: false });
    expect(started).toEqual([summary.id]);
    const recording = await store.get(summary.id);
    expect(recording!.participants).toEqual(["Gary", "María"]);
    expect(await Bun.file(recording!.mediaPath).text()).toBe("media-bytes");
    expect(recording!.mediaPath.startsWith(mediaDir)).toBe(true);
  });

  test("defaults to AssemblyAI in Spanish", async () => {
    const summary = (await (await upload()).json()) as RecordingSummary;

    expect(summary).toMatchObject({ engine: "assemblyai", language: "es" });
  });

  test("a request without a file is rejected", async () => {
    const response = await upload({}, null);

    expect(response.status).toBe(400);
    expect(await store.list()).toEqual([]);
  });

  test("an engine without its key is rejected, pointing to where the key is set", async () => {
    const response = await upload({ engine: "soniox" });

    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toBe("Soniox is not configured: its key is missing or can no longer be read. Set it in Settings.");
    expect(started).toEqual([]);
  });

  test("an unknown engine is rejected", async () => {
    expect((await upload({ engine: "whisper" })).status).toBe(400);
  });

  test("a recording longer than the engine's limit is rejected before anything is sent", async () => {
    const response = await upload({ engine: "gemini" });
    const { error } = (await response.json()) as { error: string };

    expect(response.status).toBe(400);
    expect(error).toContain("Gemini Transcribe");
    expect(error).toContain("30 min");
    expect(error).toContain("47 min");
    expect(await store.list()).toEqual([]);
    expect(started).toEqual([]);
    expect(await storedFiles()).toEqual([]);
  });

  test("a file that is not a recording is rejected and not kept", async () => {
    probe = async () => {
      throw new Error("notes.txt is not a readable audio or video file");
    };

    const response = await upload();

    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toContain("not a readable audio or video file");
    expect(await storedFiles()).toEqual([]);
  });
});

describe("reading recordings", () => {
  test("lists recordings newest first", async () => {
    await upload();
    const second = (await (await upload()).json()) as RecordingSummary;

    const list = (await (await api("/backstage/transcription/recordings")).json()) as RecordingSummary[];

    expect(list).toHaveLength(2);
    expect(list[0]!.id).toBe(second.id);
  });

  test("a completed recording comes with its speakers and utterances", async () => {
    const id = await completedRecording();

    const detail = (await (await api(`/backstage/transcription/recordings/${id}`)).json()) as RecordingDetail;

    expect(detail).toMatchObject({ id, status: "completed", participants: ["Gary"], utterances });
    expect(detail.speakers).toEqual([
      { label: "A", name: "Gary", turns: 1, talkMs: 4_000, samples: [utterances[0]!] },
      { label: "B", name: null, turns: 1, talkMs: 5_000, samples: [utterances[1]!] },
    ]);
  });

  test("an unknown recording is not found", async () => {
    expect((await api("/backstage/transcription/recordings/nope")).status).toBe(404);
  });

  test("the transcript downloads as Markdown", async () => {
    const id = await completedRecording();

    const response = await api(`/backstage/transcription/recordings/${id}/markdown`);

    expect(response.headers.get("content-type")).toContain("text/markdown");
    expect(response.headers.get("content-disposition")).toContain('filename="weekly.md"');
    expect(await response.text()).toContain("**[00:00:00] Gary:** Buenos días.");
  });
});

describe("playing a recording", () => {
  async function recordingWithMedia() {
    const summary = (await (await upload()).json()) as RecordingSummary;
    await store.saveTranscript(summary.id, { utterances, speakerNames: { A: "Gary" }, durationMs: 9_000 });
    return summary.id;
  }

  test("the uploaded recording is served for playback, including partial requests", async () => {
    const id = await recordingWithMedia();

    const whole = await api(`/backstage/transcription/recordings/${id}/media`);
    const part = await api(`/backstage/transcription/recordings/${id}/media`, { headers: { range: "bytes=6-10" } });

    expect(await whole.text()).toBe("media-bytes");
    expect(part.status).toBe(206);
    expect(await part.text()).toBe("bytes");
  });

  // The file holds the 11 bytes "media-bytes".
  test.each([
    ["the last bytes", "bytes=-5", "bytes", "bytes 6-10/11"],
    ["from a position to the end", "bytes=6-", "bytes", "bytes 6-10/11"],
    ["an end beyond the file", "bytes=6-999", "bytes", "bytes 6-10/11"],
    ["more last bytes than the file has", "bytes=-100", "media-bytes", "bytes 0-10/11"],
    ["a single byte", "bytes=0-0", "m", "bytes 0-0/11"],
  ])("a partial request for %s is answered with that part", async (_case, range, body, contentRange) => {
    const id = await recordingWithMedia();

    const part = await api(`/backstage/transcription/recordings/${id}/media`, { headers: { range } });

    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe(contentRange);
    expect(part.headers.get("accept-ranges")).toBe("bytes");
    expect(await part.text()).toBe(body);
  });

  test.each([
    ["starts after the end of the file", "bytes=11-"],
    ["ends before it starts", "bytes=8-2"],
    ["asks for the last zero bytes", "bytes=-0"],
  ])("a partial request that %s cannot be satisfied", async (_case, range) => {
    const id = await recordingWithMedia();

    const refused = await api(`/backstage/transcription/recordings/${id}/media`, { headers: { range } });

    expect(refused.status).toBe(416);
    expect(refused.headers.get("content-range")).toBe("bytes */11");
    expect(await refused.text()).toBe("");
  });

  test.each([["bytes=-"], ["bytes=0-1,4-5"], ["items=0-1"], ["bytes=a-b"]])(
    "a range the server does not understand (%s) gets the whole recording",
    async range => {
      const id = await recordingWithMedia();

      const whole = await api(`/backstage/transcription/recordings/${id}/media`, { headers: { range } });

      expect(whole.status).toBe(200);
      expect(await whole.text()).toBe("media-bytes");
    },
  );

  test("a recording whose file is gone is not found", async () => {
    const id = await completedRecording();

    expect((await api(`/backstage/transcription/recordings/${id}/media`)).status).toBe(404);
  });

  test("subtitles carry the current speaker names", async () => {
    const id = await completedRecording();

    const response = await api(`/backstage/transcription/recordings/${id}/subtitles.vtt`);
    const vtt = await response.text();

    expect(response.headers.get("content-type")).toContain("text/vtt");
    expect(vtt.startsWith("WEBVTT")).toBe(true);
    expect(vtt).toContain("00:00:00.000 --> 00:00:04.000\nGary: Buenos días.");
    expect(vtt).toContain("Speaker B: Hola, empecemos.");
  });

  test("subtitles use the provider's word timings when the stored response has them", async () => {
    const id = await completedRecording();
    await store.saveRawResponse(id, { stored: true });
    wordTimings = [
      [{ text: "Buenos", startMs: 100, endMs: 900 }, { text: "días.", startMs: 1_000, endMs: 3_500 }],
      [{ text: "Hola,", startMs: 4_200, endMs: 4_800 }, { text: "empecemos.", startMs: 5_000, endMs: 8_700 }],
    ];

    const vtt = await (await api(`/backstage/transcription/recordings/${id}/subtitles.vtt`)).text();

    expect(vtt).toContain("00:00:00.100 --> 00:00:03.500\nGary: Buenos días.");
    expect(vtt).toContain("00:00:04.200 --> 00:00:08.700\nSpeaker B: Hola, empecemos.");
  });

  test("subtitles are estimated from the text when the stored response can no longer be interpreted", async () => {
    const id = await completedRecording();
    await store.saveRawResponse(id, { stored: true });
    // `wordTimings` stays null, so the parser throws.

    const response = await api(`/backstage/transcription/recordings/${id}/subtitles.vtt`);
    const vtt = await response.text();

    expect(response.status).toBe(200);
    expect(vtt).toContain("00:00:00.000 --> 00:00:04.000\nGary: Buenos días.");
    expect(vtt).toContain("00:00:04.000 --> 00:00:09.000\nSpeaker B: Hola, empecemos.");
  });

  test("subtitles are estimated from the text when the stored response has other turns than the transcript", async () => {
    const id = await completedRecording();
    await store.saveRawResponse(id, { stored: true });
    // One turn of word timings for a transcript of two: they cannot be matched turn by turn.
    wordTimings = [[{ text: "Buenos", startMs: 100, endMs: 900 }, { text: "días.", startMs: 1_000, endMs: 3_500 }]];

    const vtt = await (await api(`/backstage/transcription/recordings/${id}/subtitles.vtt`)).text();

    expect(vtt).toContain("00:00:00.000 --> 00:00:04.000\nGary: Buenos días.");
    expect(vtt).toContain("00:00:04.000 --> 00:00:09.000\nSpeaker B: Hola, empecemos.");
    expect(vtt).not.toContain("00:00:00.100");
  });

  test("subtitles are refused until the transcript is ready", async () => {
    const summary = (await (await upload()).json()) as RecordingSummary;

    expect((await api(`/backstage/transcription/recordings/${summary.id}/subtitles.vtt`)).status).toBe(409);
  });
});

describe("naming speakers", () => {
  const rename = (id: string, names: unknown) =>
    api(`/backstage/transcription/recordings/${id}/speakers`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ names }) });

  test("names are saved and the text is untouched", async () => {
    const id = await completedRecording();

    const detail = (await (await rename(id, { B: "María López", A: "" })).json()) as RecordingDetail;

    expect(detail.speakers.map(speaker => [speaker.label, speaker.name])).toEqual([["A", null], ["B", "María López"]]);
    expect(detail.utterances).toEqual(utterances);
    expect(await store.getTranscript(id)).toEqual({ utterances, speakerNames: { B: "María López" } });
  });

  test("an unknown label is rejected and nothing changes", async () => {
    const id = await completedRecording();

    const response = await rename(id, { Z: "Nobody" });

    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toContain("Labels in this transcript: A, B");
    expect((await store.getTranscript(id)).speakerNames).toEqual({ A: "Gary" });
  });

  test("a malformed request is rejected", async () => {
    const id = await completedRecording();

    expect((await rename(id, { A: 42 })).status).toBe(400);
    expect((await rename(id, "Gary")).status).toBe(400);
  });

  test("a recording that is not completed cannot be named yet", async () => {
    const summary = (await (await upload()).json()) as RecordingSummary;

    expect((await rename(summary.id, { A: "Gary" })).status).toBe(409);
  });
});

describe("collecting a job again", () => {
  test("a failed recording with a submitted job is processed again", async () => {
    const summary = (await (await upload()).json()) as RecordingSummary;
    await store.setJob(summary.id, "job-1");
    await store.setStatus(summary.id, "failed", "AssemblyAI unreachable");
    started.length = 0;
    expect(((await (await api(`/backstage/transcription/recordings/${summary.id}`)).json()) as RecordingDetail).resumable).toBe(true);

    const response = await api(`/backstage/transcription/recordings/${summary.id}/resume`, { method: "POST" });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "transcribing", error: null, resumable: false });
    expect(started).toEqual([summary.id]);
  });

  test("a recording without a job to collect is refused", async () => {
    const summary = (await (await upload()).json()) as RecordingSummary;
    started.length = 0;

    expect((await api(`/backstage/transcription/recordings/${summary.id}/resume`, { method: "POST" })).status).toBe(409);
    expect(started).toEqual([]);
  });
});

describe("what the user did is logged", () => {
  test("an upload is logged with the recording, its file, engine and duration", async () => {
    const summary = (await (await upload({ engine: "assemblyai" })).json()) as RecordingSummary;

    expect(logged).toEqual([
      {
        action: "recording_uploaded",
        target: summary.id,
        details: { filename: "Weekly sync (1).mp4", engine: "assemblyai", durationMs: 47 * 60 * 1000 },
      },
    ]);
  });

  test("a rejected upload is not logged", async () => {
    await upload({ engine: "soniox" });
    await upload({}, null);

    expect(logged).toEqual([]);
  });

  test("renaming speakers is logged with the labels that changed, not the names", async () => {
    const id = await completedRecording();

    await api(`/backstage/transcription/recordings/${id}/speakers`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ names: { B: "María" } }),
    });
    await api(`/backstage/transcription/recordings/${id}/speakers`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ names: { Z: "Nobody" } }),
    });

    expect(logged).toEqual([{ action: "speakers_renamed", target: id, details: { labels: ["B"] } }]);
  });

  test("collecting a job again and downloading the Markdown are logged", async () => {
    const id = await completedRecording();
    const failed = await store.create({ filename: "f.mp4", mediaPath: "/media/f.mp4", engine: "assemblyai", language: "es", participants: [], durationMs: 1 });
    await store.setJob(failed.id, "job-1");
    await store.setStatus(failed.id, "failed", "gave up waiting");

    await api(`/backstage/transcription/recordings/${failed.id}/resume`, { method: "POST" });
    await api(`/backstage/transcription/recordings/${id}/markdown`);

    expect(logged).toEqual([
      { action: "job_collected_again", target: failed.id },
      { action: "markdown_downloaded", target: id },
    ]);
  });

  test("reading, playing and subtitles are not logged", async () => {
    const id = await completedRecording();

    await api("/backstage/transcription/engines");
    await api("/backstage/transcription/recordings");
    await api(`/backstage/transcription/recordings/${id}`);
    await api(`/backstage/transcription/recordings/${id}/media`);
    await api(`/backstage/transcription/recordings/${id}/subtitles.vtt`);

    expect(logged).toEqual([]);
  });
});
