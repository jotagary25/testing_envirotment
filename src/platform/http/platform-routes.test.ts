import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { MemoryActivityLog, type ActivityLog } from "../activity/activity-log.ts";
import { createAuth, DEVICE_COOKIE, SESSION_COOKIE } from "../auth/auth.ts";
import { createGuard } from "../auth/guard.ts";
import { MemoryAccountStore } from "../auth/memory-accounts.ts";
import { createSignInLimiter } from "../auth/sign-in-limit.ts";
import { createCipher } from "../keys/cipher.ts";
import { MemoryKeyStore } from "../keys/memory-key-store.ts";
import { createVault } from "../keys/vault.ts";
import type { ServiceKeyView, SessionView } from "./contract.ts";
import { createPlatformRoutes } from "./platform-routes.ts";
import { HttpError, type SectionRoutes } from "./routes.ts";

const PASSWORD = "correct horse battery";
const SECRET = "0123456789abcdef0123456789abcdef0123456789ab";
const KEY = "sk-live-4f9a1c7e2b8d4f9a1c7e2b8d";
const TRANSCRIPTION = { id: "transcription", label: "Transcription" };

let server: ReturnType<typeof Bun.serve>;
let activity: MemoryActivityLog;
let keyStore: MemoryKeyStore;

/** A section's routes, to prove what the guard does for any section. */
const notesRoutes: SectionRoutes = {
  "/backstage/notes/:id": {
    GET: async (request, context) => Response.json({ id: request.params.id, user: context.user.username }),
    PUT: async (request, context) => {
      await context.log("note_saved", { target: request.params.id as string, details: { words: 3 } });
      return Response.json({ saved: true });
    },
    DELETE: async request => {
      if (request.params.id === "missing") throw new HttpError(404, "Note not found.");
      throw new Error("the disk caught fire at /var/lib/notes");
    },
  },
};

async function start(appUrl: URL | null = null, log: ActivityLog = new MemoryActivityLog()) {
  await server?.stop(true);
  activity = log as MemoryActivityLog;
  keyStore = new MemoryKeyStore();
  const auth = await createAuth({
    accounts: new MemoryAccountStore(),
    username: "gary",
    password: PASSWORD,
    secret: SECRET,
    secureCookies: false,
    limiter: createSignInLimiter({ maxFailures: 3 }),
  });
  const guard = createGuard({ auth, activity, appUrl });
  const vault = await createVault({
    store: keyStore,
    cipher: await createCipher(SECRET),
    services: [
      { id: "assemblyai", name: "AssemblyAI", section: TRANSCRIPTION },
      { id: "soniox", name: "Soniox", section: TRANSCRIPTION },
    ],
  });
  server = Bun.serve({
    port: 0,
    routes: { ...createPlatformRoutes({ auth, guard, vault, activity }), ...guard.protect("notes", notesRoutes) },
    fetch: guard.notFound,
  });
}

beforeEach(() => start());
afterAll(() => server?.stop(true));

const call = (path: string, init?: RequestInit) => fetch(new URL(path, server.url), init);
const json = (body: unknown, extra: RequestInit = {}): RequestInit => ({
  ...extra,
  method: extra.method ?? "POST",
  headers: { "content-type": "application/json", ...(extra.headers as Record<string, string> | undefined) },
  body: JSON.stringify(body),
});
const signIn = (password = PASSWORD, username = "gary") => call("/backstage/session", json({ username, password }));

/** Signs in and returns the header that carries the session on later calls. */
async function signedIn(): Promise<{ cookie: string }> {
  const response = await signIn();
  expect(response.status).toBe(200);
  return { cookie: response.headers.get("set-cookie")!.split(";")[0]! };
}

const actions = async () => (await activity.recent(50)).map(entry => entry.action).reverse();

describe("the session", () => {
  test("nobody is signed in at first", async () => {
    const response = await call("/backstage/session");

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Sign in to continue." });
  });

  test("signing in answers who you are, sets the session cookie and is logged with the address", async () => {
    const response = await signIn();

    expect(response.status).toBe(200);
    expect((await response.json()) as SessionView).toEqual({ username: "gary", role: "admin" });
    const cookie = response.headers.get("set-cookie")!;
    expect(cookie).toContain(`${SESSION_COOKIE}=`);
    expect(cookie).toContain("HttpOnly");
    const again = await call("/backstage/session", { headers: { cookie: cookie.split(";")[0]! } });
    expect((await again.json()) as SessionView).toEqual({ username: "gary", role: "admin" });
    const [entry] = await activity.recent(1);
    expect(entry).toMatchObject({ action: "session.signed_in", user: { username: "gary" }, section: null });
    expect(entry!.address).toMatch(/127\.0\.0\.1|::1/);
  });

  test("a wrong password is refused and logged, without the password or the text that was typed", async () => {
    const response = await signIn("not-the-password-123", "gary-typo");

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Wrong user or password." });
    expect(response.headers.get("set-cookie")).toBeNull();
    const [entry] = await activity.recent(1);
    expect(entry).toMatchObject({ action: "session.sign_in_failed", user: null, details: { usernameMatched: false } });
    expect(JSON.stringify(await activity.recent(50))).not.toContain("not-the-password-123");
    expect(JSON.stringify(await activity.recent(50))).not.toContain("gary-typo");
  });

  test.each([
    ["no body", { method: "POST" }],
    ["text that is not JSON", { method: "POST", body: "gary" }],
    ["a missing password", json({ username: "gary" })],
    ["a password that is not text", json({ username: "gary", password: 12345678901234 })],
    ["an oversized password", json({ username: "gary", password: "x".repeat(2_000) })],
  ] as Array<[string, RequestInit]>)("a sign-in with %s is a bad request and counts as no attempt", async (_case, init) => {
    const response = await call("/backstage/session", init);

    expect(response.status).toBe(400);
    expect(await actions()).toEqual([]);
  });

  test.each([
    ["with its size declared", () => "x".repeat(100_000)],
    ["sent as a stream without a declared size", () => new Response("x".repeat(100_000)).body!],
  ] as Array<[string, () => BodyInit]>)("an oversized sign-in body %s is refused without being taken in", async (_case, body) => {
    const response = await call("/backstage/session", { method: "POST", headers: { "content-type": "application/json" }, body: body() });

    expect(response.status).toBe(413);
    expect(((await response.json()) as { error: string }).error).toContain("too large");
    expect(await actions()).toEqual([]);
  });

  test("a sign-in body is read up to 4096 bytes and refused from 4097, declared or streamed", async () => {
    const credentials = JSON.stringify({ username: "gary", password: PASSWORD });
    const padded = (bytes: number) => credentials + " ".repeat(bytes - credentials.length);
    const post = (body: BodyInit) => call("/backstage/session", { method: "POST", headers: { "content-type": "application/json" }, body });

    const statuses = [
      (await post(padded(4096))).status,
      (await post(new Response(padded(4096)).body!)).status,
      (await post(padded(4097))).status,
      (await post(new Response(padded(4097)).body!)).status,
    ];

    expect(statuses).toEqual([200, 200, 413, 413]);
  });

  test("after repeated failures further attempts must wait, and the hold is logged once", async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) await signIn("wrong-password-000");

    const response = await signIn();
    await signIn();
    await signIn("wrong-password-000");

    expect(response.status).toBe(429);
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(((await response.json()) as { error: string }).error).toContain("Too many failed attempts");
    // Each wrong password is logged; the attempts held back afterwards are logged once, so the log cannot be flooded.
    expect(await actions()).toEqual([
      "session.sign_in_failed",
      "session.sign_in_failed",
      "session.sign_in_failed",
      "session.sign_in_held_back",
    ]);
    const [hold] = await activity.recent(1);
    expect(hold).toMatchObject({ user: null, section: null });
    expect(hold!.address).toMatch(/127\.0\.0\.1|::1/);
    expect(hold!.details.retryAfterSeconds).toBeGreaterThan(0);
  });

  test("a first sign-in also marks the browser as known, with a cookie that is not the session", async () => {
    const response = await signIn();

    const cookies = response.headers.getSetCookie();
    expect(cookies.map(cookie => cookie.split("=")[0])).toEqual([SESSION_COOKIE, DEVICE_COOKIE]);
    expect(cookies[1]).toContain("Path=/backstage/session");
    expect(cookies[1]).toContain("HttpOnly");
    const deviceOnly = { cookie: cookies[1]!.split(";")[0]! };
    expect((await call("/backstage/session", { headers: deviceOnly })).status).toBe(401);
    expect((await call("/backstage/keys", { headers: deviceOnly })).status).toBe(401);
  });

  test("a known browser signs in while everyone else is held back, and is not marked again", async () => {
    const device = { cookie: (await signIn()).headers.getSetCookie()[1]!.split(";")[0]! };
    for (let attempt = 0; attempt < 3; attempt += 1) await signIn("wrong-password-000");
    expect((await signIn()).status).toBe(429);

    const response = await call("/backstage/session", json({ username: "gary", password: PASSWORD }, { headers: device }));

    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie().map(cookie => cookie.split("=")[0])).toEqual([SESSION_COOKIE]);
  });

  test("only a successful sign-in marks a browser as known", async () => {
    const session = await signedIn();
    const marks = (response: Response) => response.headers.getSetCookie().filter(cookie => cookie.startsWith(`${DEVICE_COOKIE}=`));

    const refused = await signIn("wrong-password-000");
    const asked = await call("/backstage/session", { headers: session });
    const signedOut = await call("/backstage/session", { method: "DELETE", headers: session });
    for (let attempt = 0; attempt < 3; attempt += 1) await signIn("wrong-password-000");
    const held = await signIn();

    expect([refused.status, asked.status, signedOut.status, held.status]).toEqual([401, 200, 204, 429]);
    expect([refused, asked, signedOut, held].flatMap(marks)).toEqual([]);
  });

  test("the mark of a known browser, sent as if it were the session, opens nothing", async () => {
    const device = (await signIn()).headers.getSetCookie()[1]!.split(";")[0]!.split("=")[1]!;

    const response = await call("/backstage/keys", { headers: { cookie: `${SESSION_COOKIE}=${device}` } });

    expect(response.status).toBe(401);
  });

  test("signing out keeps the browser known", async () => {
    const signedInResponse = await signIn();
    const [session, device] = signedInResponse.headers.getSetCookie().map(cookie => cookie.split(";")[0]!);

    const response = await call("/backstage/session", { method: "DELETE", headers: { cookie: `${session}; ${device}` } });

    expect(response.headers.getSetCookie().map(cookie => cookie.split("=")[0])).toEqual([SESSION_COOKIE]);
    for (let attempt = 0; attempt < 3; attempt += 1) await signIn("wrong-password-000");
    expect((await call("/backstage/session", json({ username: "gary", password: PASSWORD }, { headers: { cookie: device! } }))).status).toBe(200);
  });

  test("signing out ends the session, clears the cookie and is logged", async () => {
    const session = await signedIn();

    const response = await call("/backstage/session", { method: "DELETE", headers: session });

    expect(response.status).toBe(204);
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await call("/backstage/session", { headers: session })).status).toBe(401);
    expect(await actions()).toEqual(["session.signed_in", "session.signed_out"]);
  });

  test("signing out when nobody is signed in is harmless and not logged", async () => {
    const response = await call("/backstage/session", { method: "DELETE" });

    expect(response.status).toBe(204);
    expect(await actions()).toEqual([]);
  });
});

describe("requests another site makes the browser send", () => {
  test("a change coming from another origin is refused, even with a valid session", async () => {
    const session = await signedIn();
    const fromElsewhere = { ...session, origin: "https://evil.example" };

    const save = await call("/backstage/keys/assemblyai", json({ key: KEY }, { method: "PUT", headers: fromElsewhere }));
    const signOut = await call("/backstage/session", { method: "DELETE", headers: fromElsewhere });
    const attempt = await call("/backstage/session", json({ username: "gary", password: PASSWORD }, { headers: { origin: "https://evil.example" } }));

    expect([save.status, signOut.status, attempt.status]).toEqual([403, 403, 403]);
    expect(((await save.json()) as { error: string }).error).toContain("APP_URL");
    expect((await call("/backstage/session", { headers: session })).status).toBe(200);
    expect((await keyStore.list())[0]!.secret).toBeNull();
  });

  test("the same host under another scheme is another origin", async () => {
    const session = await signedIn();
    const httpsTwin = server.url.origin.replace("http://", "https://");

    const response = await call("/backstage/keys/assemblyai", json({ key: KEY }, { method: "PUT", headers: { ...session, origin: httpsTwin } }));

    expect(response.status).toBe(403);
    expect((await keyStore.list())[0]!.secret).toBeNull();
  });

  test("a change from the app's own origin is accepted", async () => {
    const session = await signedIn();

    const response = await call("/backstage/keys/assemblyai", json({ key: KEY }, { method: "PUT", headers: { ...session, origin: server.url.origin } }));

    expect(response.status).toBe(200);
  });

  test("behind a proxy the configured address of the app is accepted as its origin", async () => {
    await start(new URL("https://lab.example.com"));
    const session = await signedIn();

    const fromPublicAddress = await call("/backstage/keys/assemblyai", json({ key: KEY }, { method: "PUT", headers: { ...session, origin: "https://lab.example.com" } }));
    const fromElsewhere = await call("/backstage/keys/assemblyai", json({ key: KEY }, { method: "PUT", headers: { ...session, origin: "https://lab.example.com.evil.example" } }));

    expect([fromPublicAddress.status, fromElsewhere.status]).toEqual([200, 403]);
  });
});

describe("service keys", () => {
  test("nothing about keys is answered without a session", async () => {
    const responses = await Promise.all([
      call("/backstage/keys"),
      call("/backstage/keys/assemblyai", json({ key: KEY }, { method: "PUT" })),
      call("/backstage/keys/assemblyai", { method: "DELETE" }),
    ]);

    expect(responses.map(response => response.status)).toEqual([401, 401, 401]);
    expect((await keyStore.list())[0]!.secret).toBeNull();
  });

  test("the services are listed with whether they have a key", async () => {
    const session = await signedIn();

    const listed = (await (await call("/backstage/keys", { headers: session })).json()) as ServiceKeyView[];

    expect(listed.map(view => [view.service, view.name, view.configured, view.preview])).toEqual([
      ["assemblyai", "AssemblyAI", false, null],
      ["soniox", "Soniox", false, null],
    ]);
    expect(listed[0]!.sections).toEqual([TRANSCRIPTION]);
  });

  test("a saved key comes back masked and the change is logged without the key", async () => {
    const session = await signedIn();

    const response = await call("/backstage/keys/assemblyai", json({ key: KEY }, { method: "PUT", headers: session }));
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(JSON.parse(body)).toMatchObject({ service: "assemblyai", configured: true, preview: "sk-l…2b8d" });
    expect(body).not.toContain(KEY);
    expect(await (await call("/backstage/keys", { headers: session })).text()).not.toContain(KEY);
    const [entry] = await activity.recent(1);
    expect(entry).toMatchObject({ action: "keys.saved", target: "assemblyai", user: { username: "gary" }, section: null });
    expect(JSON.stringify(await activity.recent(50))).not.toContain(KEY);
    expect(JSON.stringify(await activity.recent(50))).not.toContain("2b8d");
  });

  test("a removed key leaves the service without one, and is logged", async () => {
    const session = await signedIn();
    await call("/backstage/keys/soniox", json({ key: KEY }, { method: "PUT", headers: session }));

    const response = await call("/backstage/keys/soniox", { method: "DELETE", headers: session });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ service: "soniox", configured: false, preview: null });
    expect((await actions()).at(-1)).toBe("keys.removed");
  });

  test.each([
    ["a blank key", "assemblyai", json({ key: "   " }, { method: "PUT" }), 400],
    ["a body without a key", "assemblyai", json({}, { method: "PUT" }), 400],
    ["a key that is not text", "assemblyai", json({ key: 42 }, { method: "PUT" }), 400],
    ["a service that does not exist", "openai", json({ key: KEY }, { method: "PUT" }), 404],
  ] as Array<[string, string, RequestInit, number]>)("%s is refused and not logged as saved", async (_case, service, init, status) => {
    const session = await signedIn();

    const response = await call(`/backstage/keys/${service}`, { ...init, headers: { ...(init.headers as Record<string, string>), ...session } });

    expect(response.status).toBe(status);
    expect(typeof ((await response.json()) as { error: unknown }).error).toBe("string");
    expect(await actions()).toEqual(["session.signed_in"]);
  });

  test("a refused change leaves the stored keys and the log exactly as they were", async () => {
    const session = await signedIn();
    await call("/backstage/keys/assemblyai", json({ key: KEY }, { method: "PUT", headers: session }));
    const stored = JSON.stringify(await keyStore.list());
    const loggedBefore = await actions();
    const put = (service: string, body: unknown, headers: Record<string, string> = session) =>
      call(`/backstage/keys/${service}`, json(body, { method: "PUT", headers }));

    const refused = await Promise.all([
      put("assemblyai", { key: "  " }),
      put("assemblyai", { key: "two words" }),
      put("assemblyai", { key: "x".repeat(513) }),
      put("assemblyai", { key: 42 }),
      put("openai", { key: KEY }),
      put("assemblyai", { key: "another-key-000000000" }, { ...session, origin: "https://evil.example" }),
      put("assemblyai", { key: "another-key-000000000" }, {}),
      call("/backstage/keys/assemblyai", { method: "DELETE" }),
    ]);

    expect(refused.map(response => response.status)).toEqual([400, 400, 400, 400, 404, 403, 401, 401]);
    expect(JSON.stringify(await keyStore.list())).toBe(stored);
    expect(await actions()).toEqual(loggedBefore);
  });

  test("removing the key of a service that does not exist is not found", async () => {
    const session = await signedIn();

    expect((await call("/backstage/keys/openai", { method: "DELETE", headers: session })).status).toBe(404);
  });
});

describe("addresses that do not exist", () => {
  test("under /backstage they say nothing without a session, and are not found with one", async () => {
    const session = await signedIn();

    const signedOut = await Promise.all([call("/backstage/nothing"), call("/backstage/keys/assemblyai/extra", { method: "POST" })]);
    const withSession = await call("/backstage/nothing", { headers: session });

    expect(signedOut.map(response => response.status)).toEqual([401, 401]);
    expect(await signedOut[0]!.json()).toEqual({ error: "Sign in to continue." });
    expect(withSession.status).toBe(404);
    expect(await withSession.json()).toEqual({ error: "Not found." });
  });

  test("outside /backstage they are simply not found", async () => {
    const response = await call("/somewhere-else");

    expect(response.status).toBe(404);
  });
});

describe("when the activity log cannot be written", () => {
  const brokenLog: ActivityLog = {
    record: async () => {
      throw new Error("activity_log is unavailable");
    },
    recent: async () => [],
  };

  test("what the user does still happens: sign-in, a key change, a section's action and sign-out", async () => {
    await start(null, brokenLog);

    const signedInResponse = await signIn();
    const session = { cookie: signedInResponse.headers.get("set-cookie")!.split(";")[0]! };
    const failed = await signIn("wrong-password-000");
    const saved = await call("/backstage/keys/assemblyai", json({ key: KEY }, { method: "PUT", headers: session }));
    const noted = await call("/backstage/notes/n-1", json({}, { method: "PUT", headers: session }));
    const signedOut = await call("/backstage/session", { method: "DELETE", headers: session });

    expect([signedInResponse.status, failed.status, saved.status, noted.status, signedOut.status]).toEqual([200, 401, 200, 200, 204]);
    expect((await keyStore.list())[0]!.secret).not.toBeNull();
  });
});

describe("a section's addresses", () => {
  test("answer nothing without a session", async () => {
    const responses = await Promise.all([
      call("/backstage/notes/n-1"),
      call("/backstage/notes/n-1", json({}, { method: "PUT" })),
      call("/backstage/notes/n-1", { method: "DELETE" }),
    ]);

    expect(responses.map(response => response.status)).toEqual([401, 401, 401]);
    expect(await actions()).toEqual([]);
  });

  test("receive the signed-in user", async () => {
    const session = await signedIn();

    const response = await call("/backstage/notes/n-1", { headers: session });

    expect(await response.json()).toEqual({ id: "n-1", user: "gary" });
  });

  test("log what the user did under the section's name", async () => {
    const session = await signedIn();

    await call("/backstage/notes/n-1", json({}, { method: "PUT", headers: session }));

    const [entry] = await activity.recent(1);
    expect(entry).toMatchObject({
      action: "notes.note_saved",
      section: "notes",
      target: "n-1",
      details: { words: 3 },
      user: { username: "gary" },
    });
    expect(entry!.address).toMatch(/127\.0\.0\.1|::1/);
  });

  test("answer their own errors as text and hide unexpected failures", async () => {
    const session = await signedIn();

    const notFound = await call("/backstage/notes/missing", { method: "DELETE", headers: session });
    const failure = await call("/backstage/notes/n-1", { method: "DELETE", headers: session });

    expect(notFound.status).toBe(404);
    expect(await notFound.json()).toEqual({ error: "Note not found." });
    expect(failure.status).toBe(500);
    expect(await failure.text()).not.toContain("caught fire");
  });
});
