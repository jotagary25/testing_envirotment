/**
 * AssemblyAI engine: upload the whole file once, transcribe with diarization, poll.
 *
 * API reference: https://www.assemblyai.com/docs/api-reference/transcripts/submit
 * Speaker identification: https://www.assemblyai.com/docs/speech-understanding/speaker-identification
 */

import {
  TranscriptionError,
  type EngineDescription,
  type EngineResult,
  type TranscriptionEngine,
  type Word,
} from "../transcription/engine.ts";
import { providerJson, waitForJob, type PollingOptions } from "./support.ts";

const PROVIDER = "AssemblyAI";
const BASE_URL = "https://api.assemblyai.com";
const UNDERSTANDING_URL = "https://llm-gateway.assemblyai.com/v1/understanding";
const SPEECH_MODEL = "universal-3-5-pro";

export interface AssemblyAIOptions {
  apiKey: string;
  fetch?: typeof fetch;
  polling?: PollingOptions;
}

type Json = Record<string, unknown>;

function asRecord(value: unknown): Json {
  return typeof value === "object" && value !== null ? (value as Json) : {};
}

/** Word timings of an utterance, or undefined when the response has none or they are malformed. */
function wordTimings(value: unknown): Word[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const words: Word[] = [];
  for (const item of value) {
    const { text, start, end } = asRecord(item);
    if (typeof text !== "string" || typeof start !== "number" || typeof end !== "number") return undefined;
    words.push({ text, startMs: start, endMs: end });
  }
  return words;
}

export class AssemblyAIEngine implements TranscriptionEngine {
  readonly description: EngineDescription = {
    id: "assemblyai",
    label: "AssemblyAI",
    maxDurationMs: 10 * 60 * 60 * 1000,
    pricePerHourUsd: 0.23,
    supportsNameMatching: true,
  };

  readonly #apiKey: string;
  readonly #fetch: typeof fetch;
  readonly #polling: PollingOptions;

  constructor(options: AssemblyAIOptions) {
    this.#apiKey = options.apiKey;
    this.#fetch = options.fetch ?? fetch;
    this.#polling = options.polling ?? {};
  }

  async submit(audioPath: string, options: { language: string }): Promise<string> {
    const upload = asRecord(
      await this.#call(`${BASE_URL}/v2/upload`, {
        method: "POST",
        headers: { authorization: this.#apiKey, "content-type": "application/octet-stream" },
        body: Bun.file(audioPath),
      }),
    );
    const job = asRecord(
      await this.#postJson(`${BASE_URL}/v2/transcript`, {
        audio_url: upload.upload_url,
        speech_models: [SPEECH_MODEL],
        language_code: options.language,
        speaker_labels: true,
      }),
    );
    if (typeof job.id !== "string") throw new TranscriptionError(`${PROVIDER} did not return a transcript id`);
    return job.id;
  }

  fetch(jobId: string): Promise<unknown> {
    return waitForJob(
      jobId,
      PROVIDER,
      async () => {
        const transcript = asRecord(
          await this.#call(`${BASE_URL}/v2/transcript/${jobId}`, { headers: { authorization: this.#apiKey } }),
        );
        if (transcript.status === "completed") return transcript;
        if (transcript.status === "error") {
          throw new TranscriptionError(`${PROVIDER} could not transcribe the file: ${String(transcript.error)}`);
        }
        return undefined;
      },
      this.#polling,
    );
  }

  parse(raw: unknown): EngineResult {
    const response = asRecord(raw);
    const items = Array.isArray(response.utterances) ? response.utterances : [];
    const utterances = items.map(item => {
      const { speaker, start, end, text } = asRecord(item);
      if (typeof speaker !== "string" || typeof start !== "number" || typeof end !== "number" || typeof text !== "string") {
        throw new TranscriptionError(`${PROVIDER} returned an utterance in an unexpected shape`);
      }
      const words = wordTimings(asRecord(item).words);
      return words ? { speaker, startMs: start, endMs: end, text, words } : { speaker, startMs: start, endMs: end, text };
    });
    if (utterances.length === 0) throw new TranscriptionError(`${PROVIDER} found no speech in the recording`);
    const duration = response.audio_duration;
    return { utterances, durationMs: typeof duration === "number" ? Math.round(duration * 1000) : null };
  }

  /**
   * Runs on the finished transcript and only its `mapping` ({label: name}) is
   * used, so utterances keep their original labels even when two labels get
   * the same name.
   */
  async identifySpeakers(jobId: string, participants: readonly string[]): Promise<Record<string, string>> {
    const result = asRecord(
      await this.#postJson(UNDERSTANDING_URL, {
        transcript_id: jobId,
        speech_understanding: {
          request: {
            speaker_identification: {
              speaker_type: "name",
              speakers: participants.map(name => ({ name })),
              // "medium" is the documented setting for meetings with unclear turns.
              effort: "medium",
            },
          },
        },
      }),
    );
    const identification = asRecord(asRecord(asRecord(result.speech_understanding).response).speaker_identification);
    const names: Record<string, string> = {};
    for (const [label, name] of Object.entries(asRecord(identification.mapping))) {
      if (typeof name === "string" && name && name !== label) names[label] = name;
    }
    return names;
  }

  #postJson(url: string, body: unknown): Promise<unknown> {
    return this.#call(url, {
      method: "POST",
      headers: { authorization: this.#apiKey, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  #call(url: string, init: RequestInit): Promise<unknown> {
    return providerJson(this.#fetch, PROVIDER, url, init);
  }
}
