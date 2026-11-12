/** One behaviour contract, run against every RecordingStore implementation. */

import { beforeEach, describe, expect, test } from "bun:test";
import type { NewRecording, RecordingStore } from "../transcription/recordings.ts";

const recording: NewRecording = {
  filename: "weekly.mp4",
  mediaPath: "/data/media/weekly.mp4",
  engine: "assemblyai",
  language: "es",
  participants: ["Gary", "María"],
  durationMs: 9_000,
};

const utterances = [
  { speaker: "A", startMs: 0, endMs: 4_000, text: "Buenos días." },
  { speaker: "B", startMs: 4_000, endMs: 9_000, text: "Hola, empecemos." },
];

export function describeRecordingStore(name: string, makeStore: () => Promise<RecordingStore>) {
  describe(name, () => {
    let store: RecordingStore;
    beforeEach(async () => {
      store = await makeStore();
    });

    test("a new recording is queued and can be read back", async () => {
      const created = await store.create(recording);

      expect(created).toMatchObject({ ...recording, status: "queued", providerJobId: null, error: null });
      expect(created.createdAt).toBeInstanceOf(Date);
      expect(await store.get(created.id)).toEqual(created);
    });

    test("an unknown or malformed id reads as null", async () => {
      expect(await store.get("00000000-0000-4000-8000-000000000000")).toBeNull();
      expect(await store.get("not-an-id")).toBeNull();
    });

    test("recordings are listed newest first", async () => {
      const first = await store.create({ ...recording, filename: "first.mp4" });
      const second = await store.create({ ...recording, filename: "second.mp4" });

      expect((await store.list()).map(item => item.id)).toEqual([second.id, first.id]);
    });

    test("job id, status and error are recorded", async () => {
      const { id } = await store.create(recording);

      await store.setJob(id, "job-1");
      await store.setStatus(id, "failed", "provider unreachable");

      expect(await store.get(id)).toMatchObject({ providerJobId: "job-1", status: "failed", error: "provider unreachable" });
    });

    test("only unfinished recordings are listed as unfinished", async () => {
      const queued = await store.create(recording);
      const transcribing = await store.create(recording);
      const failed = await store.create(recording);
      await store.setStatus(transcribing.id, "transcribing");
      await store.setStatus(failed.id, "failed", "boom");

      const ids = (await store.listUnfinished()).map(item => item.id).sort();

      expect(ids).toEqual([queued.id, transcribing.id].sort());
    });

    test("the provider's raw response is stored untouched", async () => {
      const { id } = await store.create(recording);
      const raw = { id: "job-1", nested: { words: ["hola", "¿qué tal?"] } };

      await store.saveRawResponse(id, raw);

      expect(await store.getRawResponse(id)).toEqual(raw);
    });

    test("a raw response with characters a database may refuse is still stored", async () => {
      const { id } = await store.create(recording);
      // A NUL and a lone surrogate are valid in JSON; Postgres jsonb rejects both.
      const raw = { id: "job-1", utterances: [{ text: "a\u0000b" }, { text: "c\ud83dd" }] };

      await store.saveRawResponse(id, raw);

      expect(await store.getRawResponse(id)).toEqual(raw);
    });

    test("saving a transcript completes the recording and replaces any previous transcript", async () => {
      const { id } = await store.create(recording);
      await store.setStatus(id, "failed", "old error");
      await store.saveTranscript(id, { utterances: [utterances[0]!], speakerNames: { A: "Old" }, durationMs: 1 });

      await store.saveTranscript(id, { utterances, speakerNames: { A: "Gary" }, durationMs: 9_500 });

      expect(await store.getTranscript(id)).toEqual({ utterances, speakerNames: { A: "Gary" } });
      expect(await store.get(id)).toMatchObject({ status: "completed", error: null, durationMs: 9_500 });
    });

    test("renaming speakers replaces the names and leaves the text alone", async () => {
      const { id } = await store.create(recording);
      await store.saveTranscript(id, { utterances, speakerNames: { A: "Gary", B: "María" }, durationMs: null });

      await store.saveSpeakerNames(id, { B: "María López" });

      expect(await store.getTranscript(id)).toEqual({ utterances, speakerNames: { B: "María López" } });
    });
  });
}
