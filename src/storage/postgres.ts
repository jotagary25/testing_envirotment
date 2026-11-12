/** Postgres RecordingStore: recordings, their utterances and speaker names. */

import type { SQL } from "bun";
import type { EngineId } from "../transcription/engine.ts";
import type {
  NewRecording,
  Recording,
  RecordingStatus,
  RecordingStore,
  StoredTranscript,
} from "../transcription/recordings.ts";
import { UNFINISHED_STATUSES } from "../transcription/recordings.ts";
import type { SpeakerNames } from "../transcription/transcript.ts";

const MIGRATIONS = (): ReadonlyArray<{ id: string; statements: string }> => [
  {
    id: "001_recordings",
    statements: `
      CREATE TABLE recordings (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        seq bigint GENERATED ALWAYS AS IDENTITY,
        filename text NOT NULL,
        media_path text NOT NULL,
        engine text NOT NULL,
        language text NOT NULL,
        participants jsonb NOT NULL DEFAULT '[]',
        status text NOT NULL DEFAULT 'queued',
        duration_ms integer,
        provider_job_id text,
        error text,
        raw_response jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE utterances (
        recording_id uuid NOT NULL REFERENCES recordings (id) ON DELETE CASCADE,
        position integer NOT NULL,
        speaker_label text NOT NULL,
        start_ms integer NOT NULL,
        end_ms integer NOT NULL,
        text text NOT NULL,
        PRIMARY KEY (recording_id, position)
      );
      CREATE TABLE speaker_names (
        recording_id uuid NOT NULL REFERENCES recordings (id) ON DELETE CASCADE,
        label text NOT NULL,
        name text NOT NULL,
        PRIMARY KEY (recording_id, label)
      );
    `,
  },
  { id: "002_decode_json_text_columns", statements: DECODE_JSON_TEXT_COLUMNS },
];

/**
 * The first version wrote JSON columns as JSON text inside jsonb (a jsonb string holding
 * the document). This turns such values into the document itself; other rows are left alone.
 *
 * Text that JSON accepts but jsonb rejects (a NUL or lone-surrogate escape) is skipped
 * instead of aborting the migration: that row stays as text, which the store still reads.
 */
export const DECODE_JSON_TEXT_COLUMNS = `
  UPDATE recordings SET participants = (participants #>> '{}')::jsonb
  WHERE jsonb_typeof(participants) = 'string' AND pg_input_is_valid(participants #>> '{}', 'jsonb');
  UPDATE recordings SET raw_response = (raw_response #>> '{}')::jsonb
  WHERE jsonb_typeof(raw_response) = 'string' AND pg_input_is_valid(raw_response #>> '{}', 'jsonb');
`;

/** Apply every migration that has not run yet, each in its own transaction. */
export async function migrate(sql: SQL): Promise<void> {
  await sql`CREATE TABLE IF NOT EXISTS schema_migrations (id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
  for (const migration of MIGRATIONS()) {
    await sql.begin(async tx => {
      await tx`SELECT pg_advisory_xact_lock(727274)`;
      const [applied] = await tx`SELECT 1 FROM schema_migrations WHERE id = ${migration.id}`;
      if (applied) return;
      await tx.unsafe(migration.statements);
      await tx`INSERT INTO schema_migrations (id) VALUES (${migration.id})`;
    });
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INSERT_CHUNK = 500;

interface RecordingRow {
  id: string;
  filename: string;
  media_path: string;
  engine: string;
  language: string;
  participants: unknown;
  status: string;
  duration_ms: number | null;
  provider_job_id: string | null;
  error: string | null;
  created_at: Date;
}

function fromJson(value: unknown): unknown {
  return typeof value === "string" ? JSON.parse(value) : value;
}

/** True for SQLSTATE class 22: Postgres refused the value itself, not the statement or the connection. */
function isDataException(error: unknown): boolean {
  const state = (error as { errno?: unknown } | null)?.errno;
  return typeof state === "string" && state.startsWith("22");
}

/** Postgres text cannot hold a NUL character; it carries no speech, so it is dropped. */
function withoutNul(text: string): string {
  return text.replaceAll("\u0000", "");
}

function speakerNameRows(id: string, names: SpeakerNames) {
  return Object.entries(names).map(([label, name]) => ({ recording_id: id, label: withoutNul(label), name: withoutNul(name) }));
}

function toRecording(row: RecordingRow): Recording {
  return {
    id: row.id,
    filename: row.filename,
    mediaPath: row.media_path,
    engine: row.engine as EngineId,
    language: row.language,
    participants: fromJson(row.participants) as string[],
    status: row.status as RecordingStatus,
    durationMs: row.duration_ms,
    providerJobId: row.provider_job_id,
    error: row.error,
    createdAt: new Date(row.created_at),
  };
}

export class PostgresRecordingStore implements RecordingStore {
  readonly #sql: SQL;

  constructor(sql: SQL) {
    this.#sql = sql;
  }

  async create(recording: NewRecording): Promise<Recording> {
    const [row] = await this.#sql`
      INSERT INTO recordings (filename, media_path, engine, language, participants, duration_ms)
      VALUES (${recording.filename}, ${recording.mediaPath}, ${recording.engine}, ${recording.language},
              ${JSON.stringify(recording.participants)}::text::jsonb, ${recording.durationMs})
      RETURNING *`;
    return toRecording(row as RecordingRow);
  }

  async get(id: string): Promise<Recording | null> {
    if (!UUID.test(id)) return null;
    const [row] = await this.#sql`SELECT * FROM recordings WHERE id = ${id}`;
    return row ? toRecording(row as RecordingRow) : null;
  }

  async list(): Promise<Recording[]> {
    const rows = await this.#sql`SELECT * FROM recordings ORDER BY seq DESC`;
    return (rows as RecordingRow[]).map(toRecording);
  }

  async listUnfinished(): Promise<Recording[]> {
    return (await this.list()).filter(recording => UNFINISHED_STATUSES.includes(recording.status));
  }

  async setStatus(id: string, status: RecordingStatus, error: string | null = null): Promise<void> {
    await this.#sql`UPDATE recordings SET status = ${status}, error = ${error}, updated_at = now() WHERE id = ${id}`;
  }

  async setJob(id: string, providerJobId: string): Promise<void> {
    await this.#sql`UPDATE recordings SET provider_job_id = ${providerJobId}, updated_at = now() WHERE id = ${id}`;
  }

  /**
   * A paid response must never be lost to a storage rule. JSON that jsonb rejects (a NUL
   * or lone-surrogate escape) is kept as its text instead, which `getRawResponse` reads back.
   */
  async saveRawResponse(id: string, raw: unknown): Promise<void> {
    const document = JSON.stringify(raw);
    try {
      await this.#sql`UPDATE recordings SET raw_response = ${document}::text::jsonb, updated_at = now() WHERE id = ${id}`;
    } catch (error) {
      if (!isDataException(error)) throw error;
      await this.#sql`UPDATE recordings SET raw_response = to_jsonb(${document}::text), updated_at = now() WHERE id = ${id}`;
    }
  }

  async getRawResponse(id: string): Promise<unknown> {
    const [row] = await this.#sql`SELECT raw_response FROM recordings WHERE id = ${id}`;
    return fromJson((row as { raw_response: unknown } | undefined)?.raw_response ?? null);
  }

  async saveTranscript(id: string, transcript: StoredTranscript & { durationMs: number | null }): Promise<void> {
    const utterances = transcript.utterances.map((utterance, position) => ({
      recording_id: id,
      position,
      speaker_label: withoutNul(utterance.speaker),
      start_ms: utterance.startMs,
      end_ms: utterance.endMs,
      text: withoutNul(utterance.text),
    }));
    const names = speakerNameRows(id, transcript.speakerNames);
    await this.#sql.begin(async tx => {
      await tx`DELETE FROM utterances WHERE recording_id = ${id}`;
      await tx`DELETE FROM speaker_names WHERE recording_id = ${id}`;
      for (let start = 0; start < utterances.length; start += INSERT_CHUNK) {
        await tx`INSERT INTO utterances ${tx(utterances.slice(start, start + INSERT_CHUNK))}`;
      }
      if (names.length > 0) await tx`INSERT INTO speaker_names ${tx(names)}`;
      await tx`
        UPDATE recordings
        SET status = 'completed', error = NULL, duration_ms = ${transcript.durationMs}, updated_at = now()
        WHERE id = ${id}`;
    });
  }

  async getTranscript(id: string): Promise<StoredTranscript> {
    const utterances = await this.#sql`
      SELECT speaker_label, start_ms, end_ms, text FROM utterances WHERE recording_id = ${id} ORDER BY position`;
    const names = await this.#sql`SELECT label, name FROM speaker_names WHERE recording_id = ${id}`;
    return {
      utterances: (utterances as Array<{ speaker_label: string; start_ms: number; end_ms: number; text: string }>).map(
        row => ({ speaker: row.speaker_label, startMs: row.start_ms, endMs: row.end_ms, text: row.text }),
      ),
      speakerNames: Object.fromEntries((names as Array<{ label: string; name: string }>).map(row => [row.label, row.name])),
    };
  }

  async saveSpeakerNames(id: string, names: SpeakerNames): Promise<void> {
    const rows = speakerNameRows(id, names);
    await this.#sql.begin(async tx => {
      await tx`DELETE FROM speaker_names WHERE recording_id = ${id}`;
      if (rows.length > 0) await tx`INSERT INTO speaker_names ${tx(rows)}`;
    });
  }
}
