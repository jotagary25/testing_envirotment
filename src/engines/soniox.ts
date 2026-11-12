/**
 * Soniox adapter of the transcription port (async REST API, model stt-async-v6).
 *
 * The whole recording is uploaded once to the Files API and transcribed by one
 * async transcription with speaker diarization. Soniox answers the status and
 * the transcript from two endpoints, so the raw response kept by the
 * application is `{ transcription, transcript }`, both untouched.
 *
 * Verified against the Soniox docs on 2026-11-11:
 * - https://docs.soniox.com/openapi.yaml (paths /v1/files, /v1/transcriptions,
 *   /v1/transcriptions/{id}, /v1/transcriptions/{id}/transcript; bearer auth;
 *   schemas Transcription, TranscriptionStatus, CreateTranscriptionPayload,
 *   TranscriptionTranscript, TranscriptionTranscriptToken)
 * - https://docs.soniox.com/api-reference (REST base URL https://api.soniox.com/v1)
 * - https://docs.soniox.com/stt/async/async-transcription (upload, create, poll, transcript flow)
 * - https://docs.soniox.com/stt/async/limits-and-quotas (file duration fixed at 300 minutes)
 * - https://docs.soniox.com/stt/async/error-handling
 * - https://docs.soniox.com/stt/models (stt-async-v6 is the active async model)
 * - https://docs.soniox.com/stt/concepts/speaker-diarization (enable_speaker_diarization, token `speaker`)
 * - https://docs.soniox.com/stt/concepts/language-hints (language_hints, ISO codes)
 * - https://docs.soniox.com/stt/concepts/timestamps (token text, start_ms, end_ms)
 * - https://soniox.com/pricing (about $0.10 per hour for async transcription)
 */

import { basename } from "node:path";
import {
  TranscriptionError,
  type EngineDescription,
  type EngineResult,
  type TranscriptionEngine,
  type EngineUtterance,
  type Word,
} from "../transcription/engine.ts";
import type { Utterance } from "../transcription/transcript.ts";
import { providerJson, waitForJob, type PollingOptions } from "./support.ts";

const PROVIDER = "Soniox";
const BASE_URL = "https://api.soniox.com/v1";
const MODEL = "stt-async-v6";

export interface SonioxEngineOptions {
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

/** The `id` of a created resource (uploaded file or transcription). */
function createdId(body: unknown, what: string): string {
  if (!isObject(body) || typeof body.id !== "string" || body.id === "") throw unexpected(what);
  return body.id;
}

export class SonioxEngine implements TranscriptionEngine {
  readonly description: EngineDescription = {
    id: "soniox",
    label: "Soniox",
    maxDurationMs: 300 * 60 * 1000,
    pricePerHourUsd: 0.1,
    supportsNameMatching: false,
  };

  readonly #apiKey: string;
  readonly #fetch: typeof fetch;
  readonly #polling: PollingOptions;

  constructor(options: SonioxEngineOptions) {
    this.#apiKey = options.apiKey;
    this.#fetch = options.fetch ?? fetch;
    this.#polling = options.polling ?? {};
  }

  async submit(audioPath: string, options: { language: string }): Promise<string> {
    const form = new FormData();
    form.append("file", Bun.file(audioPath), basename(audioPath));
    const file = await this.#call("/files", { method: "POST", body: form });

    const transcription = await this.#call("/transcriptions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        file_id: createdId(file, "file upload"),
        language_hints: [options.language],
        enable_speaker_diarization: true,
      }),
    });
    return createdId(transcription, "transcription");
  }

  async fetch(jobId: string): Promise<unknown> {
    const path = `/transcriptions/${encodeURIComponent(jobId)}`;
    return waitForJob(
      jobId,
      PROVIDER,
      async () => {
        const transcription = await this.#call(path, { method: "GET" });
        if (!isObject(transcription) || typeof transcription.status !== "string") {
          throw unexpected("transcription status");
        }
        if (transcription.status === "error") {
          const reason = typeof transcription.error_message === "string" ? transcription.error_message : "no reason given";
          const type = typeof transcription.error_type === "string" ? ` (${transcription.error_type})` : "";
          throw new TranscriptionError(`${PROVIDER} could not transcribe the audio: ${reason}${type}`);
        }
        // "queued" and "processing" are the documented pending statuses.
        if (transcription.status !== "completed") return undefined;
        const transcript = await this.#call(`${path}/transcript`, { method: "GET" });
        return { transcription, transcript };
      },
      this.#polling,
    );
  }

  parse(raw: unknown): EngineResult {
    if (!isObject(raw) || !isObject(raw.transcript) || !Array.isArray(raw.transcript.tokens)) {
      throw unexpected("transcript");
    }

    const utterances: Array<EngineUtterance & { words: Word[] }> = [];
    let current: (EngineUtterance & { words: Word[] }) | undefined;
    let afterSpace = false;
    for (const token of raw.transcript.tokens as unknown[]) {
      if (
        !isObject(token) ||
        typeof token.text !== "string" ||
        typeof token.start_ms !== "number" ||
        typeof token.end_ms !== "number" ||
        typeof token.speaker !== "string"
      ) {
        throw unexpected("transcript token");
      }
      const sameTurn = current?.speaker === token.speaker;
      if (current && sameTurn) {
        current.text += token.text;
        current.endMs = token.end_ms;
      } else {
        current = { speaker: token.speaker, startMs: token.start_ms, endMs: token.end_ms, text: token.text, words: [] };
        utterances.push(current);
      }
      // Tokens are word pieces: one begins a new word when it opens a turn or a space separates
      // it from the previous piece, whichever token carries that space (even a token of its own).
      const piece = token.text.trim();
      const lastWord = current.words.at(-1);
      const continuesWord = lastWord && sameTurn && !afterSpace && !/^\s/.test(token.text);
      if (piece && continuesWord) {
        lastWord.text += piece;
        lastWord.endMs = token.end_ms;
      } else if (piece) {
        current.words.push({ text: piece, startMs: token.start_ms, endMs: token.end_ms });
      }
      afterSpace = /\s$/.test(token.text);
    }
    if (utterances.length === 0) throw new TranscriptionError(`${PROVIDER} found no speech in the audio`);
    for (const utterance of utterances) utterance.text = utterance.text.trim();

    const duration = isObject(raw.transcription) ? raw.transcription.audio_duration_ms : null;
    return { utterances, durationMs: typeof duration === "number" ? duration : null };
  }

  #call(path: string, init: RequestInit): Promise<unknown> {
    return providerJson(this.#fetch, PROVIDER, `${BASE_URL}${path}`, {
      ...init,
      headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${this.#apiKey}` },
    });
  }
}
