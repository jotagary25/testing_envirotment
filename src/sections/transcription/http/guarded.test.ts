import { afterAll, beforeAll, expect, test } from "bun:test";
import { MemoryActivityLog } from "../../../platform/activity/activity-log.ts";
import { createAuth } from "../../../platform/auth/auth.ts";
import { createGuard } from "../../../platform/auth/guard.ts";
import { MemoryAccountStore } from "../../../platform/auth/memory-accounts.ts";
import { createSignInLimiter } from "../../../platform/auth/sign-in-limit.ts";
import type { Method } from "../../../platform/http/routes.ts";
import { MemoryRecordingStore } from "../storage/memory.ts";
import { TRANSCRIPTION_SECTION } from "../section.ts";
import { createApiRoutes } from "./api.ts";

// The section's real routes behind the real guard, as `main.ts` serves them.
const store = new MemoryRecordingStore();
const activity = new MemoryActivityLog();
const started: string[] = [];
const routes = createApiRoutes({
  store,
  engines: { options: async () => [] },
  startProcessing: id => void started.push(id),
  probeDurationMs: async () => 1_000,
  mediaDir: "/nonexistent",
});
let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
  const auth = await createAuth({
    accounts: new MemoryAccountStore(),
    username: "gary",
    password: "correct horse battery",
    secret: "0123456789abcdef0123456789abcdef0123456789ab",
    secureCookies: false,
    limiter: createSignInLimiter(),
  });
  const guard = createGuard({ auth, activity, appUrl: null });
  server = Bun.serve({ port: 0, routes: guard.protect(TRANSCRIPTION_SECTION.id, routes), fetch: () => new Response(null, { status: 404 }) });
});
afterAll(() => server?.stop(true));

test("every address of the section, with every method it offers, answers 401 without a session and does nothing", async () => {
  const { id } = await store.create({ filename: "a.mp4", mediaPath: "/m/a.mp4", engine: "assemblyai", language: "es", participants: [], durationMs: 1 });
  const before = JSON.stringify(await store.list());
  const declared = Object.entries(routes).flatMap(([path, methods]) =>
    (Object.keys(methods) as Method[]).map(method => ({ method, path: path.replace(":id", id) })),
  );
  expect(declared.length).toBeGreaterThanOrEqual(9);

  for (const { method, path } of declared) {
    const response = await fetch(new URL(path, server.url), { method });

    expect([method, path, response.status]).toEqual([method, path, 401]);
    expect(await response.json()).toEqual({ error: "Sign in to continue." });
  }
  expect(JSON.stringify(await store.list())).toBe(before);
  expect(started).toEqual([]);
  expect(await activity.recent(10)).toEqual([]);
});
