/**
 * ElevenLabs adapter of the transcription port (Speech to Text API, model scribe_v3).
 *
 * ElevenLabs answers a transcription in the same request that sends the audio:
 * there is no job to wait for. `submit` therefore sends the whole recording,
 * waits for the transcript and keeps it, and `fetch` hands it over. The answer
 * carries a transcript id, which is the job id: after a restart `fetch` reads
 * the stored transcript back from ElevenLabs instead of transcribing again.
 *
 * The asynchronous mode (`webhook=true`) is not used: it delivers the result to
 * a webhook URL, which a local app does not have.
 *
 * Verified against the ElevenLabs docs on 2026-11-11:
 * - https://elevenlabs.io/docs/api-reference/speech-to-text/convert (POST /v1/speech-to-text,
 *   multipart, header xi-api-key; model_id, file, language_code, diarize, timestamps_granularity,
 *   tag_audio_events; response text, words[] with type/start/end/speaker_id, transcription_id,
 *   audio_duration_secs)
 * - https://elevenlabs.io/docs/api-reference/speech-to-text/get (GET /v1/speech-to-text/transcripts/{id})
 * - https://elevenlabs.io/docs/overview/models (scribe_v3 is the current model for recorded audio)
 * - https://elevenlabs.io/docs/overview/capabilities/speech-to-text (files under 5 GB, up to 15 hours,
 *   up to 32 speakers)
 * - https://elevenlabs.io/pricing/api ($0.20 per hour for Scribe v3)
 */

import { basename } from "node:path";
import {
  TranscriptionError,
  type EngineDescription,
  type EngineResult,
  type EngineUtterance,
  type TranscriptionEngine,
  type Word,
} from "../transcription/engine.ts";
import { providerJson, waitForJob, type PollingOptions } from "./support.ts";

const PROVIDER = "ElevenLabs";
const BASE_URL = "https://api.elevenlabs.io/v1";
const MODEL = "scribe_v3";
/** The longest one request may take as a whole; ElevenLabs transcribes far faster than real time. */
const MAX_REQUEST_MS = 3 * 60 * 60 * 1000;
/** Marks a job id made up here because ElevenLabs returned a transcript without one. */
const LOCAL_ID_PREFIX = "local-";

export interface ElevenLabsEngineOptions {
  apiKey: string;
  fetch?: typeof fetch;
  polling?: PollingOptions;
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unexpected(what: string): TranscriptionError {
  return new TranscriptionError(`${PROVIDER} answered with an unexpected ${what}`);
}

const milliseconds = (seconds: number) => Math.round(seconds * 1000);

export class ElevenLabsEngine implements TranscriptionEngine {
  readonly description: EngineDescription = {
    id: "elevenlabs",
    label: "ElevenLabs",
    maxDurationMs: 15 * 60 * 60 * 1000,
    pricePerHourUsd: 0.2,
    supportsNameMatching: false,
  };

  readonly #apiKey: string;
  readonly #fetch: typeof fetch;
  readonly #polling: PollingOptions;
  /** Transcripts received by `submit`, until `fetch` hands them over. */
  readonly #received = new Map<string, unknown>();

  constructor(options: ElevenLabsEngineOptions) {
    this.#apiKey = options.apiKey;
    this.#fetch = options.fetch ?? fetch;
    this.#polling = options.polling ?? {};
  }

  async submit(audioPath: string, options: { language: string }): Promise<string> {
    const form = new FormData();
    form.append("model_id", MODEL);
    form.append("file", Bun.file(audioPath), basename(audioPath));
    form.append("language_code", options.language);
    form.append("diarize", "true");
    form.append("timestamps_granularity", "word");
    form.append("tag_audio_events", "false");

    // The connection is silent while ElevenLabs transcribes. Bun drops a connection that is
    // idle for five minutes unless told otherwise, which would lose a transcript already paid for.
    const request: BunFetchRequestInit = {
      method: "POST",
      body: form,
      timeout: false,
      signal: AbortSignal.timeout(MAX_REQUEST_MS),
    };
    const transcript = await this.#call("/speech-to-text", request);

    // Kept as it arrived, even if its shape is unexpected: it is paid for, and `parse` decides later.
    const id = isObject(transcript) && typeof transcript.transcription_id === "string" ? transcript.transcription_id : "";
    const jobId = id || `${LOCAL_ID_PREFIX}${crypto.randomUUID()}`;
    this.#received.set(jobId, transcript);
    return jobId;
  }

  async fetch(jobId: string): Promise<unknown> {
    const stored = !jobId.startsWith(LOCAL_ID_PREFIX);
    if (this.#received.has(jobId)) {
      const transcript = this.#received.get(jobId);
      // A transcript ElevenLabs keeps can be read again from there; one it does not keep stays here.
      if (stored) this.#received.delete(jobId);
      return transcript;
    }
    if (!stored) {
      throw new TranscriptionError(
        `${PROVIDER} returned this transcript without an id, so it cannot be collected again. Upload the recording again.`,
      );
    }
    const path = `/speech-to-text/transcripts/${encodeURIComponent(jobId)}`;
    return waitForJob(jobId, PROVIDER, () => this.#call(path, { method: "GET" }), this.#polling);
  }

  parse(raw: unknown): EngineResult {
    if (!isObject(raw) || !Array.isArray(raw.words)) throw unexpected("transcript");

    const utterances: Array<EngineUtterance & { words: Word[] }> = [];
    let current: (EngineUtterance & { words: Word[] }) | undefined;
    for (const item of raw.words as unknown[]) {
      if (!isObject(item) || typeof item.text !== "string" || typeof item.type !== "string") {
        throw unexpected("transcript word");
      }
      // Spacing belongs to the turn it follows; tagged sounds ("(laughter)") are not speech.
      if (item.type === "spacing") {
        if (current) current.text += item.text;
        continue;
      }
      if (item.type !== "word") continue;
      if (typeof item.start !== "number" || typeof item.end !== "number" || typeof item.speaker_id !== "string") {
        throw unexpected("transcript word");
      }

      const speaker = item.speaker_id.replace(/^speaker_/, "");
      const word: Word = { text: item.text, startMs: milliseconds(item.start), endMs: milliseconds(item.end) };
      if (current?.speaker === speaker) {
        current.text += item.text;
        current.endMs = word.endMs;
        current.words.push(word);
      } else {
        current = { speaker, startMs: word.startMs, endMs: word.endMs, text: item.text, words: [word] };
        utterances.push(current);
      }
    }
    if (utterances.length === 0) throw new TranscriptionError(`${PROVIDER} found no speech in the audio`);
    for (const utterance of utterances) utterance.text = utterance.text.replace(/\s+/g, " ").trim();

    const duration = raw.audio_duration_secs;
    return { utterances, durationMs: typeof duration === "number" ? milliseconds(duration) : null };
  }

  #call(path: string, init: RequestInit): Promise<unknown> {
    return providerJson(this.#fetch, PROVIDER, `${BASE_URL}${path}`, {
      ...init,
      headers: { ...(init.headers as Record<string, string> | undefined), "xi-api-key": this.#apiKey },
    });
  }
}
