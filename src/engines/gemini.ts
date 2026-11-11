/**
 * Gemini Transcribe (`gemini-3.5-transcribe`) as a transcription engine.
 *
 * Documentation this adapter was written against (read on 2026-11-11):
 *   - Transcription guide: request fields, word annotations, limits
 *     https://aistudio.google.com/docs/transcribe.md.txt
 *   - Model page: 30 minute limit with diarization or word timestamps
 *     https://aistudio.google.com/docs/models/gemini-3.5-transcribe
 *   - Files API: resumable upload protocol and the returned `file.uri`
 *     https://aistudio.google.com/docs/files.md.txt
 *   - Audio guide: how an uploaded file is referenced (`type: "audio"`, `uri`, `mime_type`)
 *     https://aistudio.google.com/docs/audio
 *   - Interactions API reference: `AudioContent`, `WordInfo`, interaction `status`
 *     https://aistudio.google.com/api-reference/interactions-api.md
 *   - Error codes and pricing (~$0.005 per minute)
 *     https://aistudio.google.com/docs/api-errors.md
 *     https://aistudio.google.com/docs/pricing.md
 *
 * Gemini has no transcription job to poll: the transcript is the answer to one
 * request. So `submit` only uploads the audio (the Files API is free and keeps
 * a file for 48 hours) and `fetch` runs the transcription on that file.
 * Unlike a job-based API, calling `fetch` again RE-RUNS AND RE-BILLS the
 * transcription; that includes every retry after a transient failure. Store
 * the response `fetch` returns instead of fetching twice.
 *
 * Diarized requests are limited to 30 minutes of audio. The application
 * rejects longer recordings before `submit`; this adapter never splits audio,
 * because speaker labels are only consistent within one request.
 */

import { basename } from "node:path";
import {
  TranscriptionError,
  type EngineDescription,
  type EngineResult,
  type TranscriptionEngine,
  type EngineUtterance,
} from "../transcription/engine.ts";
import type { Utterance } from "../transcription/transcript.ts";
import { providerJson, waitForJob, type PollingOptions } from "./support.ts";

const PROVIDER = "Gemini";
const MODEL = "models/gemini-3.5-transcribe";
const BASE_URL = "https://generativelanguage.googleapis.com";
const UPLOAD_URL = `${BASE_URL}/upload/v1beta/files`;
const INTERACTIONS_URL = `${BASE_URL}/v1beta/interactions`;
const UPLOAD_URL_HEADER = "x-goog-upload-url";
/** The application always hands engines mono 16 kHz MP3. */
const AUDIO_MIME_TYPE = "audio/mp3";

/**
 * Job id format: `<file URI>#lang=<language>`, for example
 * `https://generativelanguage.googleapis.com/v1beta/files/abc-123#lang=es`.
 *
 * The port gives `fetch` nothing but the job id, and the transcription request
 * needs both the uploaded file and the language, so the language travels as a
 * fragment of the file URI.
 */
const LANGUAGE_MARKER = "#lang=";

export interface GeminiEngineOptions {
  apiKey: string;
  fetch?: typeof fetch;
  polling?: PollingOptions;
}

interface Word {
  speaker: string;
  startMs: number;
  endMs: number;
  text: string;
}

export class GeminiEngine implements TranscriptionEngine {
  readonly description: EngineDescription = {
    id: "gemini",
    label: "Gemini Transcribe",
    maxDurationMs: 30 * 60 * 1000,
    pricePerHourUsd: 0.3,
    supportsNameMatching: false,
  };

  readonly #apiKey: string;
  readonly #fetch: typeof fetch;
  readonly #polling: PollingOptions;

  constructor(options: GeminiEngineOptions) {
    this.#apiKey = options.apiKey;
    this.#fetch = options.fetch ?? fetch;
    this.#polling = options.polling ?? {};
  }

  /** Upload the whole audio file once and return `<file URI>#lang=<language>`. */
  async submit(audioPath: string, options: { language: string }): Promise<string> {
    const audio = Bun.file(audioPath);
    const uploadUrl = await this.#startUpload(audio.size, basename(audioPath));

    // The upload URL identifies the upload session by itself, so the API key is not sent again.
    const uploaded = await providerJson(this.#fetch, PROVIDER, uploadUrl, {
      method: "POST",
      headers: { "X-Goog-Upload-Offset": "0", "X-Goog-Upload-Command": "upload, finalize" },
      body: audio,
    });

    const file = isRecord(uploaded) ? uploaded.file : undefined;
    const fileUri = isRecord(file) ? file.uri : undefined;
    if (typeof fileUri !== "string" || fileUri === "") {
      throw new TranscriptionError(`${PROVIDER} answered the upload with an unexpected response: no file URI`);
    }
    return `${fileUri}${LANGUAGE_MARKER}${options.language}`;
  }

  /**
   * Transcribe the uploaded file and return the provider's untouched response.
   *
   * Every call, and every retry inside it, runs the transcription again and is billed again.
   */
  async fetch(jobId: string): Promise<unknown> {
    const { fileUri, language } = decodeJobId(jobId);
    const body = JSON.stringify({
      model: MODEL,
      input: [{ type: "audio", uri: fileUri, mime_type: AUDIO_MIME_TYPE }],
      generation_config: {
        transcription_config: {
          language_codes: [regionalLanguageCode(language)],
          // Diarization and timestamps only exist in verbatim mode.
          mode: { type: "verbatim", diarization_mode: "speaker", timestamp_granularities: ["word"] },
        },
      },
    });

    return waitForJob(
      jobId,
      PROVIDER,
      () =>
        providerJson(this.#fetch, PROVIDER, INTERACTIONS_URL, {
          method: "POST",
          headers: { "x-goog-api-key": this.#apiKey, "Content-Type": "application/json" },
          body,
        }),
      this.#polling,
    );
  }

  /** Group the response's word annotations into one utterance per speaker turn. */
  parse(raw: unknown): EngineResult {
    if (!isRecord(raw)) throw unexpected("it is not an object");
    if (typeof raw.status === "string" && raw.status !== "completed") {
      throw new TranscriptionError(`${PROVIDER} did not complete the transcription: its status is "${raw.status}"`);
    }
    if (!Array.isArray(raw.steps)) throw unexpected("it has no steps");

    const words: Word[] = [];
    let unannotatedText = false;
    for (const step of raw.steps) {
      if (!isRecord(step) || !Array.isArray(step.content)) continue;
      for (const content of step.content) {
        if (!isRecord(content)) continue;
        const annotations = Array.isArray(content.annotations) ? content.annotations : [];
        const found = annotations.filter(isWordInfo).map(toWord);
        if (found.length === 0 && typeof content.text === "string" && content.text.trim() !== "") unannotatedText = true;
        words.push(...found);
      }
    }

    if (words.length === 0) {
      if (unannotatedText) throw unexpected("the transcript has no word annotations");
      throw new TranscriptionError(`${PROVIDER} found no speech in the recording`);
    }
    // The response reports token usage but not the length of the audio.
    return { utterances: groupBySpeakerTurn(words), durationMs: null };
  }

  /**
   * First step of the resumable upload: announce the file and get the URL its bytes go to.
   *
   * That URL comes back in a response header, which `providerJson` does not
   * expose. Rather than repeating its error mapping, a successful answer is
   * handed to it as a JSON body carrying the header; failures pass through
   * untouched and are mapped by `providerJson` like any other call.
   */
  async #startUpload(sizeBytes: number, displayName: string): Promise<string> {
    const exposeUploadUrl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const response = await this.#fetch(input, init);
      return response.ok ? Response.json({ uploadUrl: response.headers.get(UPLOAD_URL_HEADER) }) : response;
    }) as typeof fetch;

    const started = await providerJson(exposeUploadUrl, PROVIDER, UPLOAD_URL, {
      method: "POST",
      headers: {
        "x-goog-api-key": this.#apiKey,
        "X-Goog-Upload-Protocol": "resumable",
        "X-Goog-Upload-Command": "start",
        "X-Goog-Upload-Header-Content-Length": String(sizeBytes),
        "X-Goog-Upload-Header-Content-Type": AUDIO_MIME_TYPE,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ file: { display_name: displayName } }),
    });

    const uploadUrl = isRecord(started) ? started.uploadUrl : undefined;
    if (typeof uploadUrl !== "string" || !URL.canParse(uploadUrl)) {
      throw new TranscriptionError(`${PROVIDER} answered the upload request with an unexpected response: no upload URL`);
    }
    return uploadUrl;
  }
}

/**
 * Gemini Transcribe lists regional codes only (for example `es-419`, `en-US`),
 * so a bare language code is mapped to its most common region. A code that
 * already names a region, or one that is not in the table, is sent as given.
 */
const REGIONAL_LANGUAGE_CODES: Record<string, string> = {
  es: "es-419",
  en: "en-US",
  pt: "pt-BR",
  fr: "fr-FR",
  de: "de-DE",
  it: "it-IT",
};

function regionalLanguageCode(language: string): string {
  return REGIONAL_LANGUAGE_CODES[language.toLowerCase()] ?? language;
}

function decodeJobId(jobId: string): { fileUri: string; language: string } {
  const marker = jobId.lastIndexOf(LANGUAGE_MARKER);
  const fileUri = marker < 0 ? "" : jobId.slice(0, marker);
  const language = marker < 0 ? "" : jobId.slice(marker + LANGUAGE_MARKER.length);
  if (fileUri === "" || language === "") {
    throw new TranscriptionError(
      `"${jobId}" is not a ${PROVIDER} job id; expected <file URI>${LANGUAGE_MARKER}<language>`,
    );
  }
  return { fileUri, language };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isWordInfo(annotation: unknown): annotation is Record<string, unknown> {
  return isRecord(annotation) && annotation.type === "word_info";
}

function toWord(annotation: Record<string, unknown>): Word {
  const { text, speaker, start_offset: start, end_offset: end } = annotation;
  if (typeof text !== "string") throw unexpected("a word has no text");
  // Both are always requested, so a word without them means the request was not honoured.
  if (typeof speaker !== "string" || speaker === "") throw unexpected(`the word "${text}" has no speaker label`);
  return { speaker, startMs: offsetToMs(start, text), endMs: offsetToMs(end, text), text };
}

/** Offsets are decimal seconds with an "s" suffix, such as "0.100s". */
function offsetToMs(offset: unknown, word: string): number {
  const seconds = typeof offset === "string" ? /^(\d+(?:\.\d+)?)s$/.exec(offset)?.[1] : undefined;
  if (seconds === undefined) throw unexpected(`the word "${word}" has no valid time offset`);
  return Math.round(Number(seconds) * 1000);
}

function groupBySpeakerTurn(words: readonly Word[]): EngineUtterance[] {
  const utterances: Array<EngineUtterance & { words: NonNullable<EngineUtterance["words"]> }> = [];
  for (const word of words) {
    const timing = { text: word.text.trim(), startMs: word.startMs, endMs: word.endMs };
    const current = utterances.at(-1);
    if (current && current.speaker === word.speaker) {
      current.endMs = word.endMs;
      current.text = `${current.text} ${timing.text}`.trim();
      current.words.push(timing);
    } else {
      utterances.push({ speaker: word.speaker, startMs: word.startMs, endMs: word.endMs, text: timing.text, words: [timing] });
    }
  }
  return utterances;
}

function unexpected(detail: string): TranscriptionError {
  return new TranscriptionError(`${PROVIDER} answered with an unexpected response: ${detail}`);
}
