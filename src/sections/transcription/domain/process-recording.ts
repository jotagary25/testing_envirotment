/**
 * The transcription pipeline for one recording.
 *
 * Order matters because the provider request is paid: the job id is stored as
 * soon as it exists, and the provider's response is stored before it is
 * interpreted. A recording that already has a job id is collected, never
 * submitted again.
 */

import { join } from "node:path";
import type { EngineId, TranscriptionEngine } from "./engine.ts";
import type { Recording, RecordingStore } from "./recordings.ts";
import { speakerLabels, type SpeakerNames, type Utterance } from "./transcript.ts";

export interface PipelineDependencies {
  store: RecordingStore;
  engines: { get(id: EngineId): Promise<TranscriptionEngine | undefined> };
  extractAudio(mediaPath: string, destination: string): Promise<string>;
  removeFile(path: string): Promise<void>;
  /** Directory for the temporary audio extracted from a recording. */
  workDir: string;
}

/** Runs to completion and records the outcome on the recording. Never throws. */
export async function processRecording(id: string, dependencies: PipelineDependencies): Promise<void> {
  const { store } = dependencies;
  try {
    const recording = await store.get(id);
    if (!recording) return;
    const engine = await dependencies.engines.get(recording.engine);
    if (!engine) {
      await store.setStatus(id, "failed", `The ${recording.engine} engine is not configured: its key is missing or can no longer be read. Set it in Settings.`);
      return;
    }

    const jobId = recording.providerJobId ?? (await submit(recording, engine, dependencies));
    await store.setStatus(id, "transcribing");
    const raw = await engine.fetch(jobId);
    await store.saveRawResponse(id, raw);

    const result = engine.parse(raw);
    const speakerNames = await matchParticipants(engine, jobId, recording.participants, result.utterances);
    // Word timings stay in the raw response; the stored transcript holds only the turns.
    const utterances = result.utterances.map(({ speaker, startMs, endMs, text }) => ({ speaker, startMs, endMs, text }));
    await store.saveTranscript(id, { utterances, speakerNames, durationMs: result.durationMs });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    await store.setStatus(id, "failed", reason).catch(() => {});
  }
}

async function submit(recording: Recording, engine: TranscriptionEngine, dependencies: PipelineDependencies): Promise<string> {
  const { store } = dependencies;
  const audioPath = join(dependencies.workDir, `${recording.id}.mp3`);
  await store.setStatus(recording.id, "extracting");
  try {
    await dependencies.extractAudio(recording.mediaPath, audioPath);
    const jobId = await engine.submit(audioPath, { language: recording.language });
    await store.setJob(recording.id, jobId);
    return jobId;
  } finally {
    await dependencies.removeFile(audioPath).catch(() => {});
  }
}

/** Best effort: a failure here must never cost the transcript that is already paid for. */
async function matchParticipants(
  engine: TranscriptionEngine,
  jobId: string,
  participants: readonly string[],
  utterances: readonly Utterance[],
): Promise<SpeakerNames> {
  if (participants.length === 0 || !engine.identifySpeakers) return {};
  try {
    const names = await engine.identifySpeakers(jobId, participants);
    const labels = speakerLabels(utterances);
    return Object.fromEntries(Object.entries(names).filter(([label]) => labels.includes(label)));
  } catch {
    return {};
  }
}
