import { SQL } from "bun";
import { afterAll, describe, expect, test } from "bun:test";
import { migrate } from "../../../platform/storage/migrations.ts";
import { DECODE_JSON_TEXT_COLUMNS, PostgresRecordingStore, TRANSCRIPTION_MIGRATIONS } from "./postgres.ts";
import { describeRecordingStore } from "./store-contract.ts";

// Point TEST_DATABASE_URL at a disposable database: every test empties its tables.
const url = process.env.TEST_DATABASE_URL;

if (!url) {
  describe("PostgresRecordingStore", () => {
    test.skip("needs TEST_DATABASE_URL (a disposable database)", () => {});
  });
} else {
  const database = new URL(url).pathname.slice(1);
  const admin = new SQL(Object.assign(new URL(url), { pathname: "/postgres" }).toString());
  const [existing] = await admin`SELECT 1 FROM pg_database WHERE datname = ${database}`;
  if (!existing) await admin.unsafe(`CREATE DATABASE "${database}"`);
  await admin.close();

  const sql = new SQL(url);
  await migrate(sql, TRANSCRIPTION_MIGRATIONS);
  afterAll(() => sql.close());

  describe("PostgresRecordingStore JSON columns", () => {
    const sample = { filename: "a.mp4", mediaPath: "/m/a.mp4", engine: "assemblyai" as const, language: "es", participants: ["Gary"], durationMs: 1 };

    test("participants and the raw response are stored as real JSON, not as JSON text", async () => {
      await sql`TRUNCATE recordings CASCADE`;
      const store = new PostgresRecordingStore(sql);
      const { id } = await store.create(sample);
      await store.saveRawResponse(id, { utterances: [{ text: "hola" }] });

      const [row] = await sql`
        SELECT jsonb_typeof(participants) AS participants, jsonb_typeof(raw_response) AS raw,
               raw_response -> 'utterances' -> 0 ->> 'text' AS first_text
        FROM recordings WHERE id = ${id}`;

      expect(row).toEqual({ participants: "array", raw: "object", first_text: "hola" });
    });

    test("a transcript with a NUL character, which Postgres text cannot hold, is saved without it", async () => {
      await sql`TRUNCATE recordings CASCADE`;
      const store = new PostgresRecordingStore(sql);
      const { id } = await store.create(sample);

      await store.saveTranscript(id, {
        utterances: [{ speaker: "A\u0000", startMs: 0, endMs: 1_000, text: "Buenos\u0000 días." }],
        speakerNames: { "A\u0000": "Ga\u0000ry" },
        durationMs: 1_000,
      });

      expect(await store.getTranscript(id)).toEqual({
        utterances: [{ speaker: "A", startMs: 0, endMs: 1_000, text: "Buenos días." }],
        speakerNames: { A: "Gary" },
      });
      expect((await store.get(id))!.status).toBe("completed");
    });

    test("rows written as JSON text by the first version are decoded without losing anything", async () => {
      await sql`TRUNCATE recordings CASCADE`;
      const raw = { id: "job-1", utterances: [{ text: "¿qué tal?", words: [{ text: "¿qué", start: 1 }] }] };
      await sql`
        INSERT INTO recordings (filename, media_path, engine, language, participants, raw_response)
        VALUES ('old.mp4', '/m/old.mp4', 'assemblyai', 'es', to_jsonb(${JSON.stringify(["Gary", "María"])}::text), to_jsonb(${JSON.stringify(raw)}::text))`;
      await sql`
        INSERT INTO recordings (filename, media_path, engine, language)
        VALUES ('pending.mp4', '/m/pending.mp4', 'soniox', 'es')`;

      // Text that JSON accepts but jsonb rejects (a NUL escape) must not abort the migration, and so the start-up.
      const undecodable = { text: "a\u0000b" };
      await sql`
        INSERT INTO recordings (filename, media_path, engine, language, raw_response)
        VALUES ('nul.mp4', '/m/nul.mp4', 'assemblyai', 'es', to_jsonb(${JSON.stringify(undecodable)}::text))`;

      await sql.unsafe(DECODE_JSON_TEXT_COLUMNS);
      await sql.unsafe(DECODE_JSON_TEXT_COLUMNS);

      const store = new PostgresRecordingStore(sql);
      const [kept, pending, old] = await store.list();
      expect(await store.getRawResponse(kept!.id)).toEqual(undecodable);
      expect(old!.participants).toEqual(["Gary", "María"]);
      expect(await store.getRawResponse(old!.id)).toEqual(raw);
      expect(pending!.participants).toEqual([]);
      expect(await store.getRawResponse(pending!.id)).toBeNull();
      const types = await sql`SELECT jsonb_typeof(participants) AS p, jsonb_typeof(raw_response) AS r FROM recordings ORDER BY seq`;
      expect(types).toEqual([{ p: "array", r: "object" }, { p: "array", r: null }, { p: "array", r: "string" }]);
    });
  });

  describeRecordingStore("PostgresRecordingStore", async () => {
    await sql`TRUNCATE recordings CASCADE`;
    return new PostgresRecordingStore(sql);
  });
}
