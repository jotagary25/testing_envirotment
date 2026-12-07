/** The persistence port: where recordings, their jobs and their diarized transcripts live. */

import type { EngineId } from "./engine.ts";
import type { SpeakerNames, Utterance } from "./transcript.ts";

/** `queued` -> `extracting` -> `transcribing` -> `completed`, or `failed` from any step. */
export type RecordingStatus = "queued" | "extracting" | "transcribing" | "completed" | "failed";

export const UNFINISHED_STATUSES: readonly RecordingStatus[] = ["queued", "extracting", "transcribing"];

export interface NewRecording {
  filename: string;
  mediaPath: string;
  engine: EngineId;
  language: string;
  participants: string[];
  durationMs: number | null;
}

export interface Recording extends NewRecording {
  id: string;
  status: RecordingStatus;
  /** The provider's job id, stored as soon as the recording is submitted so the job can be collected again. */
  providerJobId: string | null;
  error: string | null;
  createdAt: Date;
}

export interface StoredTranscript {
  utterances: Utterance[];
  speakerNames: SpeakerNames;
}

export interface RecordingStore {
  create(recording: NewRecording): Promise<Recording>;
  /** Returns null for an unknown or malformed id. */
  get(id: string): Promise<Recording | null>;
  /** Newest first. */
  list(): Promise<Recording[]>;
  listUnfinished(): Promise<Recording[]>;
  setStatus(id: string, status: RecordingStatus, error?: string | null): Promise<void>;
  setJob(id: string, providerJobId: string): Promise<void>;
  saveRawResponse(id: string, raw: unknown): Promise<void>;
  getRawResponse(id: string): Promise<unknown>;
  /** Replaces the transcript of a recording and marks it completed. */
  saveTranscript(id: string, transcript: StoredTranscript & { durationMs: number | null }): Promise<void>;
  getTranscript(id: string): Promise<StoredTranscript>;
  /** Replaces the names of a recording. Utterances are never touched. */
  saveSpeakerNames(id: string, names: SpeakerNames): Promise<void>;
}
