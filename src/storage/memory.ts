/** In-memory RecordingStore for tests of the pipeline and the HTTP API. */

import type {
  NewRecording,
  Recording,
  RecordingStatus,
  RecordingStore,
  StoredTranscript,
} from "../transcription/recordings.ts";
import { UNFINISHED_STATUSES } from "../transcription/recordings.ts";
import type { SpeakerNames } from "../transcription/transcript.ts";

interface Entry {
  recording: Recording;
  raw: unknown;
  transcript: StoredTranscript;
}

export class MemoryRecordingStore implements RecordingStore {
  readonly #entries: Entry[] = [];

  #entry(id: string): Entry {
    const entry = this.#entries.find(candidate => candidate.recording.id === id);
    if (!entry) throw new Error(`Unknown recording ${id}`);
    return entry;
  }

  async create(recording: NewRecording): Promise<Recording> {
    const created: Recording = {
      ...recording,
      participants: [...recording.participants],
      id: crypto.randomUUID(),
      status: "queued",
      providerJobId: null,
      error: null,
      createdAt: new Date(),
    };
    this.#entries.push({ recording: created, raw: null, transcript: { utterances: [], speakerNames: {} } });
    return structuredClone(created);
  }

  async get(id: string): Promise<Recording | null> {
    const entry = this.#entries.find(candidate => candidate.recording.id === id);
    return entry ? structuredClone(entry.recording) : null;
  }

  async list(): Promise<Recording[]> {
    return this.#entries.map(entry => structuredClone(entry.recording)).reverse();
  }

  async listUnfinished(): Promise<Recording[]> {
    return (await this.list()).filter(recording => UNFINISHED_STATUSES.includes(recording.status));
  }

  async setStatus(id: string, status: RecordingStatus, error: string | null = null): Promise<void> {
    Object.assign(this.#entry(id).recording, { status, error });
  }

  async setJob(id: string, providerJobId: string): Promise<void> {
    this.#entry(id).recording.providerJobId = providerJobId;
  }

  async saveRawResponse(id: string, raw: unknown): Promise<void> {
    this.#entry(id).raw = structuredClone(raw);
  }

  async getRawResponse(id: string): Promise<unknown> {
    return structuredClone(this.#entry(id).raw);
  }

  async saveTranscript(id: string, transcript: StoredTranscript & { durationMs: number | null }): Promise<void> {
    const entry = this.#entry(id);
    entry.transcript = structuredClone({ utterances: transcript.utterances, speakerNames: transcript.speakerNames });
    Object.assign(entry.recording, { status: "completed", error: null, durationMs: transcript.durationMs });
  }

  async getTranscript(id: string): Promise<StoredTranscript> {
    return structuredClone(this.#entry(id).transcript);
  }

  async saveSpeakerNames(id: string, names: SpeakerNames): Promise<void> {
    this.#entry(id).transcript.speakerNames = { ...names };
  }
}
