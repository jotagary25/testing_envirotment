/** Composition root: database, engines, pipeline and the HTTP server. */

import { SQL } from "bun";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { extractAudio, probeDurationMs } from "./sections/transcription/audio/ffmpeg.ts";
import { createEngineRegistry } from "./sections/transcription/engines/registry.ts";
import { createApiRoutes } from "./sections/transcription/http/api.ts";
import { PostgresRecordingStore, migrate } from "./sections/transcription/storage/postgres.ts";
import { processRecording } from "./sections/transcription/domain/process-recording.ts";
import index from "./web/index.html";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set");
const mediaDir = process.env.MEDIA_DIR ?? "./data/media";
const workDir = join(mediaDir, ".work");
await mkdir(workDir, { recursive: true });

const sql = new SQL(databaseUrl);
await migrate(sql);
const store = new PostgresRecordingStore(sql);
const engines = createEngineRegistry(process.env);

const startProcessing = (id: string) =>
  void processRecording(id, { store, engines, extractAudio, removeFile: path => rm(path, { force: true }), workDir });

// Recordings interrupted by a restart continue: one with a submitted job is collected, not submitted again.
for (const recording of await store.listUnfinished()) startProcessing(recording.id);

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  // Recordings are large; the default limit is 128 MB.
  maxRequestBodySize: 8 * 1024 ** 3,
  development: process.env.NODE_ENV !== "production" && { hmr: true },
  routes: {
    "/": index,
    ...createApiRoutes({ store, engines, startProcessing, probeDurationMs, mediaDir }),
  },
  fetch: () => Response.json({ error: "Not found." }, { status: 404 }),
});

const configured = engines.options().filter(option => option.configured).map(option => option.label);
console.log(`transcriptor listening on ${server.url}`);
console.log(configured.length > 0 ? `Engines ready: ${configured.join(", ")}` : "No engine is configured: add an API key to .env");
