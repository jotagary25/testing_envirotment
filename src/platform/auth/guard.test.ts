import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { MemoryActivityLog } from "../activity/activity-log.ts";
import { HttpError } from "../http/routes.ts";
import { createAuth } from "./auth.ts";
import { createGuard, type Guard } from "./guard.ts";
import { MemoryAccountStore } from "./memory-accounts.ts";
import { createSignInLimiter } from "./sign-in-limit.ts";

let guard: Guard;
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
  guard = createGuard({ auth, activity: new MemoryActivityLog(), appUrl: null });
  server = Bun.serve({ port: 0, routes: {}, fetch: guard.notFound });
});
afterAll(() => server?.stop(true));

/** A request whose address cannot be read, as a malformed Host header produces. */
function unreadable(method: string, headers: Record<string, string> = {}): Request {
  return { method, url: "http://a b/backstage/keys/gemini", headers: new Headers(headers) } as Request;
}

describe("a request whose own address cannot be read", () => {
  test("is refused as a change from elsewhere, not answered with a server error", () => {
    const attempt = () => guard.assertSameOrigin(unreadable("DELETE", { origin: "http://127.0.0.1:3000" }));

    expect(attempt).toThrow(HttpError);
    expect(attempt).toThrow(/did not come from the app's own page/);
  });

  test("is simply not found when nothing serves it", async () => {
    const response = await guard.notFound(unreadable("GET"));

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Not found." });
  });
});

describe("when the session cannot be checked", () => {
  test("an unknown address answers the app's own error, not the server's default one", async () => {
    const failing = createGuard({
      auth: {
        username: "gary",
        signIn: async () => {
          throw new Error("unused");
        },
        signOut: async () => {
          throw new Error("unused");
        },
        authenticate: async () => {
          throw new Error("the database is unavailable");
        },
      },
      activity: new MemoryActivityLog(),
      appUrl: null,
    });

    const response = await failing.notFound(new Request("http://lab.test/backstage/nothing", { headers: { cookie: "lab_session=x" } }));

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Unexpected server error. Check the server log." });
  });
});

describe("the root of the app's addresses", () => {
  test.each([["/backstage"], ["/backstage/"], ["/backstage/anything"]])("%s says nothing without a session", async path => {
    const response = await fetch(new URL(path, server.url));

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Sign in to continue." });
  });

  test.each([["/backstagex"], ["/"], ["/other"]])("%s is outside them and simply not found", async path => {
    expect((await fetch(new URL(path, server.url))).status).toBe(404);
  });
});
