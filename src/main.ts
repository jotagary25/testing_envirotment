/** Composition root: configuration, database, sign-in, service keys, the sections and the HTTP server. */

import { SQL } from "bun";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { ALL_MIGRATIONS } from "./migrations.ts";
import { neverFailing } from "./platform/activity/activity-log.ts";
import { PostgresActivityLog } from "./platform/activity/postgres-activity-log.ts";
import { createAuth } from "./platform/auth/auth.ts";
import { createGuard } from "./platform/auth/guard.ts";
import { PostgresAccountStore } from "./platform/auth/postgres-accounts.ts";
import { createSignInLimiter } from "./platform/auth/sign-in-limit.ts";
import { ConfigError, readConfig } from "./platform/config.ts";
import { createPlatformRoutes } from "./platform/http/platform-routes.ts";
import { createCipher } from "./platform/keys/cipher.ts";
import { PostgresKeyStore } from "./platform/keys/postgres-key-store.ts";
import { createVault } from "./platform/keys/vault.ts";
import { migrate } from "./platform/storage/migrations.ts";
import { extractAudio, probeDurationMs } from "./sections/transcription/audio/ffmpeg.ts";
import { processRecording } from "./sections/transcription/domain/process-recording.ts";
import { createEngineRegistry } from "./sections/transcription/engines/registry.ts";
import { createApiRoutes } from "./sections/transcription/http/api.ts";
import { TRANSCRIPTION_SECTION, TRANSCRIPTION_SERVICES } from "./sections/transcription/section.ts";
import { PostgresRecordingStore } from "./sections/transcription/storage/postgres.ts";
import index from "./web/index.html";

/** The one user of the app. */
const ADMIN_USERNAME = "gary";

function configOrExit() {
  try {
    return readConfig(process.env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}

const config = configOrExit();
const workDir = join(config.mediaDir, ".work");
await mkdir(workDir, { recursive: true });

const sql = new SQL(config.databaseUrl);
await migrate(sql, ALL_MIGRATIONS);

// What every section shares: who is signed in, what was done, and the service keys.
const activity = neverFailing(new PostgresActivityLog(sql));
const auth = await createAuth({
  accounts: new PostgresAccountStore(sql),
  username: ADMIN_USERNAME,
  password: config.adminPassword,
  secret: config.appSecret,
  secureCookies: config.appUrl?.protocol === "https:",
  limiter: createSignInLimiter(),
});
const guard = createGuard({ auth, activity, appUrl: config.appUrl });
const vault = await createVault({
  store: new PostgresKeyStore(sql),
  cipher: await createCipher(config.appSecret),
  services: [...TRANSCRIPTION_SERVICES],
});
const fromEnvironment = await vault.importFromEnvironment(process.env);
for (const service of fromEnvironment.imported) {
  await activity.record({ user: null, action: "keys.imported_from_environment", section: null, target: service, details: {}, address: null });
  console.log(`Imported the ${service} key from the environment; it is now managed in Settings.`);
}
for (const variable of fromEnvironment.skipped) {
  console.warn(`${variable} was not imported: its value cannot be a key (it has spaces or is too long). Set the key in Settings.`);
}
// Asking for every key once tells, at start, about any that the current APP_SECRET cannot open.
await vault.list();

// The Transcription section.
const store = new PostgresRecordingStore(sql);
const engines = createEngineRegistry({ readKey: service => vault.read(service), demo: config.demoEngine });
const startProcessing = (id: string) =>
  void processRecording(id, { store, engines, extractAudio, removeFile: path => rm(path, { force: true }), workDir });

// Recordings interrupted by a restart continue: one with a submitted job is collected, not submitted again.
for (const recording of await store.listUnfinished()) startProcessing(recording.id);

const server = Bun.serve({
  port: config.port,
  // Recordings are large; the default limit is 128 MB.
  maxRequestBodySize: 8 * 1024 ** 3,
  development: process.env.NODE_ENV !== "production" && { hmr: true },
  routes: {
    "/": index,
    ...createPlatformRoutes({ auth, guard, vault, activity }),
    ...guard.protect(
      TRANSCRIPTION_SECTION.id,
      createApiRoutes({ store, engines, startProcessing, probeDurationMs, mediaDir: config.mediaDir }),
    ),
  },
  fetch: guard.notFound,
});

const ready = (await engines.options()).filter(option => option.configured).map(option => option.label);
console.log(`Listening on ${server.url}`);
console.log(ready.length > 0 ? `Engines ready: ${ready.join(", ")}` : "No engine has a key yet: add one in Settings.");
