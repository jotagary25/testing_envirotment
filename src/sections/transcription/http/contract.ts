/**
 * The JSON API shared by the server and the UI. Every error answer is
 * `{ "error": string }` with a 4xx or 5xx status.
 *
 *   GET  /backstage/transcription/engines                      -> EngineOption[]
 *   GET  /backstage/transcription/recordings                   -> RecordingSummary[]   (newest first)
 *   POST /backstage/transcription/recordings                   -> 201 RecordingSummary
 *        multipart/form-data: file (required), engine (EngineId), language (default "es"),
 *        participants (comma separated, optional)
 *        400 when the recording is longer than the engine's limit or the engine is not configured
 *   GET  /backstage/transcription/recordings/:id               -> RecordingDetail
 *   PUT  /backstage/transcription/recordings/:id/speakers      -> RecordingDetail      body: RenameSpeakersRequest
 *        400 when a label is not in the transcript
 *   POST /backstage/transcription/recordings/:id/resume        -> RecordingSummary     collect a submitted job again
 *   GET  /backstage/transcription/recordings/:id/markdown      -> text/markdown download
 *   GET  /backstage/transcription/recordings/:id/media         -> the uploaded recording, for playback (supports Range requests)
 *        404 when the file is no longer on disk
 *   GET  /backstage/transcription/recordings/:id/subtitles.vtt -> text/vtt subtitles built from the transcript with the current
 *        speaker names; 409 until the recording is completed
 */

import type { EngineId } from "../domain/engine.ts";

export type { EngineId };

export interface EngineOption {
  id: EngineId;
  label: string;
  maxDurationMs: number;
  pricePerHourUsd: number;
  supportsNameMatching: boolean;
  /** False when the engine's API key is missing; such an engine cannot be selected. */
  configured: boolean;
}

/** `queued` -> `extracting` -> `transcribing` -> `completed`, or `failed` from any step. */
export type RecordingStatus = "queued" | "extracting" | "transcribing" | "completed" | "failed";

export interface RecordingSummary {
  id: string;
  filename: string;
  engine: EngineId;
  language: string;
  status: RecordingStatus;
  durationMs: number | null;
  error: string | null;
  /** True when a failed recording has a submitted job that can be collected without paying again. */
  resumable: boolean;
  createdAt: string;
}

export interface UtteranceView {
  speaker: string;
  startMs: number;
  endMs: number;
  text: string;
}

export interface SpeakerView {
  label: string;
  name: string | null;
  turns: number;
  talkMs: number;
  /** The speaker's longest quotes, in chronological order, to recognise who is who. */
  samples: UtteranceView[];
}

export interface RecordingDetail extends RecordingSummary {
  participants: string[];
  speakers: SpeakerView[];
  utterances: UtteranceView[];
}

export interface RenameSpeakersRequest {
  /** Speaker label -> name. A blank name removes the name. */
  names: Record<string, string>;
}

export interface ApiError {
  error: string;
}
