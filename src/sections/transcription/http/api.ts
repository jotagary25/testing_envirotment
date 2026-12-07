/** The JSON API described in `contract.ts`, as routes for `Bun.serve`. */

import { rm } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import type { EngineId, EngineResult, EngineUtterance } from "../domain/engine.ts";
import type { Recording, RecordingStore } from "../domain/recordings.ts";
import { buildCues, renderWebVtt } from "../domain/subtitles.ts";
import {
  UnknownSpeakerError,
  nameSpeakers,
  renderMarkdown,
  speakerLabels,
  summarizeSpeakers,
} from "../domain/transcript.ts";
import type { EngineOption, RecordingDetail, RecordingSummary } from "./contract.ts";

export interface ApiDependencies {
  store: RecordingStore;
  engines: {
    options(): EngineOption[];
    /** Interprets a stored provider response, to recover word timings for subtitles. */
    parser?(id: EngineId): { parse(raw: unknown): EngineResult } | undefined;
  };
  /** Starts the transcription pipeline in the background. Must not throw. */
  startProcessing(id: string): void;
  probeDurationMs(mediaPath: string): Promise<number>;
  /** Directory where uploaded recordings are kept. */
  mediaDir: string;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type Handler = (request: Bun.BunRequest<string>) => Promise<Response>;

/** Turns thrown `HttpError`s into `{ error }` answers and hides unexpected failures behind a 500. */
function handle(handler: Handler): Handler {
  return async request => {
    try {
      return await handler(request);
    } catch (error) {
      if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status });
      console.error(error);
      return Response.json({ error: "Unexpected server error. Check the server log." }, { status: 500 });
    }
  };
}

function minutes(milliseconds: number): string {
  return `${Math.round(milliseconds / 60_000)} min`;
}

function toSummary(recording: Recording): RecordingSummary {
  return {
    id: recording.id,
    filename: recording.filename,
    engine: recording.engine,
    language: recording.language,
    status: recording.status,
    durationMs: recording.durationMs,
    error: recording.error,
    resumable: recording.status === "failed" && recording.providerJobId !== null,
    createdAt: recording.createdAt.toISOString(),
  };
}

export function createApiRoutes(dependencies: ApiDependencies) {
  const { store } = dependencies;

  async function find(id: string): Promise<Recording> {
    const recording = await store.get(id);
    if (!recording) throw new HttpError(404, "Recording not found.");
    return recording;
  }

  async function toDetail(recording: Recording): Promise<RecordingDetail> {
    const transcript = await store.getTranscript(recording.id);
    return {
      ...toSummary(recording),
      participants: recording.participants,
      speakers: summarizeSpeakers(transcript.utterances, transcript.speakerNames),
      utterances: transcript.utterances,
    };
  }

  async function upload(request: Request): Promise<Response> {
    const form = await request.formData().catch(() => {
      throw new HttpError(400, "Send the recording as multipart/form-data.");
    });
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) throw new HttpError(400, "Choose a recording to upload.");

    const engineId = String(form.get("engine") || "assemblyai");
    const engine = dependencies.engines.options().find(option => option.id === engineId);
    if (!engine) throw new HttpError(400, `Unknown engine: ${engineId}.`);
    if (!engine.configured) throw new HttpError(400, `${engine.label} is not configured: its API key is missing.`);

    const language = String(form.get("language") || "es").trim() || "es";
    const participants = String(form.get("participants") || "")
      .split(",")
      .map(name => name.trim())
      .filter(Boolean);

    const filename = basename(file.name).replace(/[^\p{L}\p{N} ._()-]/gu, "_") || "recording";
    const mediaPath = join(dependencies.mediaDir, crypto.randomUUID(), filename);
    await Bun.write(mediaPath, file);
    const discard = () => rm(dirname(mediaPath), { recursive: true, force: true });

    let durationMs: number;
    try {
      durationMs = await dependencies.probeDurationMs(mediaPath);
    } catch (error) {
      await discard();
      throw new HttpError(400, error instanceof Error ? error.message : "The file is not a readable recording.");
    }
    if (durationMs > engine.maxDurationMs) {
      await discard();
      throw new HttpError(
        400,
        `${engine.label} takes recordings up to ${minutes(engine.maxDurationMs)} in one request; ` +
          `this recording is ${minutes(durationMs)}. Choose another engine.`,
      );
    }

    const recording = await store.create({ filename, mediaPath, engine: engine.id, language, participants, durationMs });
    dependencies.startProcessing(recording.id);
    return Response.json(toSummary(recording), { status: 201 });
  }

  async function renameSpeakers(request: Bun.BunRequest<"/backstage/transcription/recordings/:id/speakers">): Promise<Response> {
    const recording = await find(request.params.id);
    const body = (await request.json().catch(() => null)) as { names?: unknown } | null;
    const names = body?.names;
    const valid =
      typeof names === "object" && names !== null && !Array.isArray(names) &&
      Object.values(names).every(name => typeof name === "string");
    if (!valid) throw new HttpError(400, 'Send { "names": { "<label>": "<name>" } }.');
    if (recording.status !== "completed") throw new HttpError(409, "Speakers can be named once the transcript is ready.");

    const transcript = await store.getTranscript(recording.id);
    try {
      const merged = nameSpeakers(speakerLabels(transcript.utterances), transcript.speakerNames, names as Record<string, string>);
      await store.saveSpeakerNames(recording.id, merged);
    } catch (error) {
      if (error instanceof UnknownSpeakerError) throw new HttpError(400, error.message);
      throw error;
    }
    return Response.json(await toDetail(recording));
  }

  async function resume(request: Bun.BunRequest<"/backstage/transcription/recordings/:id/resume">): Promise<Response> {
    const recording = await find(request.params.id);
    if (recording.status !== "failed" || recording.providerJobId === null) {
      throw new HttpError(409, "This recording has no submitted job to collect.");
    }
    await store.setStatus(recording.id, "transcribing");
    dependencies.startProcessing(recording.id);
    return Response.json(toSummary(await find(recording.id)));
  }

  async function markdown(request: Bun.BunRequest<"/backstage/transcription/recordings/:id/markdown">): Promise<Response> {
    const recording = await find(request.params.id);
    if (recording.status !== "completed") throw new HttpError(409, "The transcript is not ready yet.");
    const transcript = await store.getTranscript(recording.id);
    const engine = dependencies.engines.options().find(option => option.id === recording.engine);
    const document = renderMarkdown({
      title: recording.filename,
      engine: engine?.label ?? recording.engine,
      language: recording.language,
      durationMs: recording.durationMs,
      utterances: transcript.utterances,
      speakerNames: transcript.speakerNames,
    });
    const name = `${basename(recording.filename, extname(recording.filename)).replace(/["\\]/g, "_")}.md`;
    return new Response(document, {
      headers: {
        "content-type": "text/markdown; charset=utf-8",
        "content-disposition": `attachment; filename="${name}"`,
      },
    });
  }

  /** Serves the uploaded recording. Range requests let the player seek without downloading the whole file. */
  async function media(request: Bun.BunRequest<"/backstage/transcription/recordings/:id/media">): Promise<Response> {
    const recording = await find(request.params.id);
    const file = Bun.file(recording.mediaPath);
    if (!(await file.exists())) throw new HttpError(404, "The recording file is no longer available.");
    const headers = { "accept-ranges": "bytes", "content-type": file.type || "application/octet-stream" };
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
    if (!range || (range[1] === "" && range[2] === "")) return new Response(file, { headers });

    const size = file.size;
    const start = range[1] === "" ? Math.max(size - Number(range[2]), 0) : Number(range[1]);
    const end = range[1] === "" || range[2] === "" ? size - 1 : Math.min(Number(range[2]), size - 1);
    if (start > end || start >= size) {
      return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${size}` } });
    }
    return new Response(file.slice(start, end + 1), {
      status: 206,
      headers: { ...headers, "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(end - start + 1) },
    });
  }

  /** Word timings live in the stored provider response; without them cue times are estimated from the text. */
  async function withWordTimings(recording: Recording, utterances: readonly EngineUtterance[]): Promise<EngineUtterance[]> {
    try {
      const raw = await store.getRawResponse(recording.id);
      const parsed = raw == null ? undefined : dependencies.engines.parser?.(recording.engine)?.parse(raw);
      if (parsed && parsed.utterances.length === utterances.length) {
        return utterances.map((utterance, index) => ({ ...utterance, words: parsed.utterances[index]?.words }));
      }
    } catch {
      // A response that can no longer be interpreted only costs precision, never the subtitles.
    }
    return [...utterances];
  }

  async function subtitles(request: Bun.BunRequest<"/backstage/transcription/recordings/:id/subtitles.vtt">): Promise<Response> {
    const recording = await find(request.params.id);
    if (recording.status !== "completed") throw new HttpError(409, "The transcript is not ready yet.");
    const transcript = await store.getTranscript(recording.id);
    const cues = buildCues(await withWordTimings(recording, transcript.utterances), transcript.speakerNames);
    return new Response(renderWebVtt(cues), {
      headers: { "content-type": "text/vtt; charset=utf-8", "cache-control": "no-store" },
    });
  }

  return {
    "/backstage/transcription/engines": { GET: handle(async () => Response.json(dependencies.engines.options())) },
    "/backstage/transcription/recordings": {
      GET: handle(async () => Response.json((await store.list()).map(toSummary))),
      POST: handle(upload),
    },
    "/backstage/transcription/recordings/:id": {
      GET: handle(async request => Response.json(await toDetail(await find(request.params.id as string)))),
    },
    "/backstage/transcription/recordings/:id/speakers": { PUT: handle(renameSpeakers as Handler) },
    "/backstage/transcription/recordings/:id/resume": { POST: handle(resume as Handler) },
    "/backstage/transcription/recordings/:id/markdown": { GET: handle(markdown as Handler) },
    "/backstage/transcription/recordings/:id/media": { GET: handle(media as Handler) },
    "/backstage/transcription/recordings/:id/subtitles.vtt": { GET: handle(subtitles as Handler) },
  };
}
