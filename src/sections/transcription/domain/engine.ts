/**
 * The boundary between the application and any transcription provider.
 *
 * A transcription is a paid, long-running job, so the port exposes its steps
 * separately: the application can store the job id as soon as it exists, store
 * the provider's response before interpreting it, and collect a job that an
 * earlier run already submitted.
 */

import type { Utterance } from "./transcript.ts";

export type EngineId = "assemblyai" | "soniox" | "elevenlabs" | "gemini" | "demo";

/** Raised when a provider cannot produce a transcript. */
export class TranscriptionError extends Error {
  override name = "TranscriptionError";
}

/** Raised when waiting for a job was given up; the job may still finish and can be collected later. */
export class JobNotReadyError extends TranscriptionError {
  override name = "JobNotReadyError";

  constructor(
    message: string,
    readonly jobId: string,
  ) {
    super(message);
  }
}

export interface EngineDescription {
  id: EngineId;
  label: string;
  /** Longest recording the engine takes in ONE request with diarization. Longer recordings are rejected, never split. */
  maxDurationMs: number;
  pricePerHourUsd: number;
  /** Whether the engine can match a participant list to speaker labels. */
  supportsNameMatching: boolean;
}

/** One spoken word with its own timing, used to time subtitles precisely. */
export interface Word {
  text: string;
  startMs: number;
  endMs: number;
}

/** An utterance as an engine returns it. Word timings are optional and are not stored with the transcript. */
export interface EngineUtterance extends Utterance {
  words?: Word[];
}

export interface EngineResult {
  utterances: EngineUtterance[];
  durationMs: number | null;
}

export interface TranscriptionEngine {
  readonly description: EngineDescription;

  /** Send one whole audio file for diarized transcription and return the provider's job id. */
  submit(audioPath: string, options: { language: string }): Promise<string>;

  /** Wait for a job and return the provider's untouched response. */
  fetch(jobId: string): Promise<unknown>;

  /** Interpret a provider response as utterances with stable speaker labels. */
  parse(raw: unknown): EngineResult;

  /** Match participant names to speaker labels. Returns {label: name} for the matches found. */
  identifySpeakers?(jobId: string, participants: readonly string[]): Promise<Record<string, string>>;
}
