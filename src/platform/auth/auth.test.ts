import { beforeEach, describe, expect, test } from "bun:test";
import { HttpError } from "../http/routes.ts";
import { createAuth, DEVICE_COOKIE, SESSION_COOKIE, deviceTokenFrom, type Auth } from "./auth.ts";
import { MemoryAccountStore } from "./memory-accounts.ts";
import { createSignInLimiter } from "./sign-in-limit.ts";

const PASSWORD = "correct horse battery";
const SECRET = "0123456789abcdef0123456789abcdef0123456789ab";
const DAY = 24 * 60 * 60 * 1000;

let accounts: MemoryAccountStore;
let now: number;

function authWith(overrides: { password?: string; secureCookies?: boolean } = {}): Promise<Auth> {
  return createAuth({
    accounts,
    username: "gary",
    password: overrides.password ?? PASSWORD,
    secret: SECRET,
    secureCookies: overrides.secureCookies ?? false,
    limiter: createSignInLimiter({ maxFailures: 3, now: () => now }),
    knownDeviceLimiter: createSignInLimiter({ maxFailures: 3, maxFailuresOverall: Number.POSITIVE_INFINITY, now: () => now }),
    now: () => new Date(now),
  });
}

/** A request carrying the cookie a `Set-Cookie` header set. */
function requestWith(setCookie: string): Request {
  return new Request("http://lab.test/backstage/session", { headers: { cookie: setCookie.split(";")[0]! } });
}

const tokenOf = (setCookie: string) => setCookie.split(";")[0]!.split("=")[1]!;
const attributesOf = (setCookie: string) => setCookie.split(";").slice(1).map(attribute => attribute.trim());

async function rejection(attempt: Promise<unknown>): Promise<HttpError> {
  const error = await attempt.catch(caught => caught);
  expect(error).toBeInstanceOf(HttpError);
  return error as HttpError;
}

beforeEach(() => {
  accounts = new MemoryAccountStore();
  now = Date.UTC(2026, 11, 7, 12);
});

describe("signing in", () => {
  test("the admin user signs in with the configured password and is recognised by the cookie", async () => {
    const auth = await authWith();

    const { user, cookie } = await auth.signIn({ username: "gary", password: PASSWORD }, "10.0.0.1");

    expect(user).toMatchObject({ username: "gary", role: "admin" });
    expect(cookie.startsWith(`${SESSION_COOKIE}=`)).toBe(true);
    expect(attributesOf(cookie)).toEqual(["Path=/", "HttpOnly", "SameSite=Strict", `Max-Age=${14 * 24 * 60 * 60}`]);
    expect(await auth.authenticate(requestWith(cookie))).toEqual(user);
  });

  test("the cookie is only sent over HTTPS when the app is published on HTTPS", async () => {
    const auth = await authWith({ secureCookies: true });

    const { cookie } = await auth.signIn({ username: "gary", password: PASSWORD }, null);

    expect(attributesOf(cookie)).toContain("Secure");
  });

  test("the session token is not what is stored: only a hash of it is", async () => {
    const auth = await authWith();

    const { cookie } = await auth.signIn({ username: "gary", password: PASSWORD }, null);

    expect(tokenOf(cookie).length).toBeGreaterThanOrEqual(43);
    expect(accounts.storedTokenHashes()).toHaveLength(1);
    expect(accounts.storedTokenHashes()[0]).not.toBe(tokenOf(cookie));
  });

  test.each([
    ["a wrong password", { username: "gary", password: "correct horse batterx" }],
    ["a wrong user", { username: "root", password: PASSWORD }],
    ["a blank password", { username: "gary", password: "" }],
  ])("%s is refused with the same answer and opens no session", async (_case, credentials) => {
    const auth = await authWith();

    const error = await rejection(auth.signIn(credentials, "10.0.0.1"));

    expect(error.status).toBe(401);
    expect(error.message).toBe("Wrong user or password.");
    expect(accounts.storedTokenHashes()).toHaveLength(0);
  });

  test("after too many failures the address must wait, even with the right password", async () => {
    const auth = await authWith();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await rejection(auth.signIn({ username: "gary", password: "wrong-password" }, "10.0.0.1"));
    }

    const error = await rejection(auth.signIn({ username: "gary", password: PASSWORD }, "10.0.0.1"));

    expect(error.status).toBe(429);
    expect(error.headers["retry-after"]).toBe(String(15 * 60));
    expect(error.message).toContain("15 minutes");
    expect(accounts.storedTokenHashes()).toHaveLength(0);
    // Another address is not held back.
    expect((await auth.signIn({ username: "gary", password: PASSWORD }, "10.0.0.2")).user.username).toBe("gary");
  });
});

describe("recognising a session", () => {
  test("a request without the cookie, or with one nobody issued, is nobody", async () => {
    const auth = await authWith();
    await auth.signIn({ username: "gary", password: PASSWORD }, null);

    expect(await auth.authenticate(new Request("http://lab.test/"))).toBeNull();
    expect(await auth.authenticate(requestWith(`${SESSION_COOKIE}=not-a-real-token`))).toBeNull();
    expect(await auth.authenticate(requestWith(`other=1; ${SESSION_COOKIE}=`))).toBeNull();
  });

  test("a session ends 14 days after it was opened", async () => {
    const auth = await authWith();
    const { cookie } = await auth.signIn({ username: "gary", password: PASSWORD }, null);

    now += 14 * DAY - 1_000;
    expect(await auth.authenticate(requestWith(cookie))).not.toBeNull();
    now += 2_000;
    expect(await auth.authenticate(requestWith(cookie))).toBeNull();
  });

  test("changing the configured password ends the sessions opened with the old one", async () => {
    const { cookie } = await (await authWith()).signIn({ username: "gary", password: PASSWORD }, null);

    const afterChange = await authWith({ password: "a brand new passphrase" });

    expect(await afterChange.authenticate(requestWith(cookie))).toBeNull();
  });

  test("a session opened under another app secret is nobody", async () => {
    const { cookie } = await (await authWith()).signIn({ username: "gary", password: PASSWORD }, null);

    const otherSecret = await createAuth({
      accounts,
      username: "gary",
      password: PASSWORD,
      secret: "another-secret-another-secret-another-secret",
      secureCookies: false,
      limiter: createSignInLimiter(),
      now: () => new Date(now),
    });

    expect(await otherSecret.authenticate(requestWith(cookie))).toBeNull();
  });

  test("signing out ends the session and clears the cookie", async () => {
    const auth = await authWith();
    const { cookie, user } = await auth.signIn({ username: "gary", password: PASSWORD }, null);

    const signedOut = await auth.signOut(requestWith(cookie));

    expect(signedOut.user).toEqual(user);
    expect(signedOut.cookie.startsWith(`${SESSION_COOKIE}=;`)).toBe(true);
    expect(attributesOf(signedOut.cookie)).toContain("Max-Age=0");
    expect(await auth.authenticate(requestWith(cookie))).toBeNull();
    expect(accounts.storedTokenHashes()).toHaveLength(0);
  });

  test("signing out without a session is harmless", async () => {
    const auth = await authWith();

    expect((await auth.signOut(new Request("http://lab.test/"))).user).toBeNull();
  });
});

describe("a browser that has signed in before", () => {
  const wrong = { username: "gary", password: "wrong-password" };
  const right = { username: "gary", password: PASSWORD };

  test("is remembered by a cookie of its own, sent only to the sign-in address, whose token is stored hashed", async () => {
    const auth = await authWith();

    const { deviceCookie } = await auth.signIn(right, "10.0.0.1");

    expect(deviceCookie!.startsWith(`${DEVICE_COOKIE}=`)).toBe(true);
    expect(attributesOf(deviceCookie!)).toEqual(["Path=/backstage/session", "HttpOnly", "SameSite=Strict", `Max-Age=${365 * 24 * 60 * 60}`]);
    expect(tokenOf(deviceCookie!).length).toBeGreaterThanOrEqual(43);
    expect(accounts.storedDeviceHashes()).toHaveLength(1);
    expect(accounts.storedDeviceHashes()[0]).not.toBe(tokenOf(deviceCookie!));
    expect(deviceTokenFrom(requestWith(deviceCookie!))).toBe(tokenOf(deviceCookie!));
  });

  test("is not held back when someone else's failures hold its address", async () => {
    const auth = await authWith();
    const { deviceCookie } = await auth.signIn(right, "10.0.0.1");
    for (let attempt = 0; attempt < 3; attempt += 1) await rejection(auth.signIn(wrong, "10.0.0.1"));
    expect((await rejection(auth.signIn(right, "10.0.0.1"))).status).toBe(429);

    const again = await auth.signIn(right, "10.0.0.1", tokenOf(deviceCookie!));

    expect(again.user.username).toBe("gary");
    // Already known: no second device is stored and no new cookie is issued.
    expect(again.deviceCookie).toBeNull();
    expect(accounts.storedDeviceHashes()).toHaveLength(1);
  });

  test("is not held back when failures from many addresses hold everyone else", async () => {
    const auth = await createAuth({
      accounts,
      username: "gary",
      password: PASSWORD,
      secret: SECRET,
      secureCookies: false,
      limiter: createSignInLimiter({ maxFailures: 3, maxFailuresOverall: 4, now: () => now }),
      now: () => new Date(now),
    });
    const { deviceCookie } = await auth.signIn(right, "10.0.0.1");
    for (let index = 0; index < 4; index += 1) await rejection(auth.signIn(wrong, `10.0.1.${index}`));
    expect((await rejection(auth.signIn(right, "10.0.0.9"))).status).toBe(429);

    expect((await auth.signIn(right, "10.0.0.9", tokenOf(deviceCookie!))).user.username).toBe("gary");
  });

  test("still has a limit of its own, which holds only that browser", async () => {
    const auth = await authWith();
    const first = tokenOf((await auth.signIn(right, "10.0.0.1")).deviceCookie!);
    const second = tokenOf((await auth.signIn(right, "10.0.0.2")).deviceCookie!);
    for (let attempt = 0; attempt < 3; attempt += 1) await rejection(auth.signIn(wrong, "10.0.0.1", first));

    const held = await rejection(auth.signIn(right, "10.0.0.1", first));

    expect(held.status).toBe(429);
    expect(held.headers["retry-after"]).toBe(String(15 * 60));
    expect((await auth.signIn(right, "10.0.0.1", second)).user.username).toBe("gary");
    expect((await auth.signIn(right, "10.0.0.1")).user.username).toBe("gary");
  });

  test("a device cookie nobody issued gives no way around the limit", async () => {
    const auth = await authWith();
    for (let attempt = 0; attempt < 3; attempt += 1) await rejection(auth.signIn(wrong, "10.0.0.1", `forged-${attempt}`));

    expect((await rejection(auth.signIn(right, "10.0.0.1", "forged-again"))).status).toBe(429);
    expect(accounts.storedDeviceHashes()).toHaveLength(0);
  });

  test("is forgotten a year after it was remembered, when its cookie has expired too", async () => {
    const auth = await authWith();
    const old = tokenOf((await auth.signIn(right, "10.0.0.1")).deviceCookie!);
    expect(accounts.storedDeviceHashes()).toHaveLength(1);

    now += 366 * DAY;
    const { deviceCookie } = await auth.signIn(right, "10.0.0.2");

    // Only the browser that just signed in is known now.
    expect(accounts.storedDeviceHashes()).toHaveLength(1);
    for (let attempt = 0; attempt < 3; attempt += 1) await rejection(auth.signIn(wrong, "10.0.0.1"));
    expect((await rejection(auth.signIn(right, "10.0.0.1", old))).status).toBe(429);
    expect((await auth.signIn(right, "10.0.0.1", tokenOf(deviceCookie!))).user.username).toBe("gary");
  });

  test("a failure to forget old devices does not stop a correct sign-in", async () => {
    accounts.forgetDevicesRememberedBefore = async () => {
      throw new Error("lock timeout");
    };
    const auth = await authWith();

    expect((await auth.signIn(right, null)).user.username).toBe("gary");
  });

  test("stops being known when the password changes, so an old mark is no way around the limit", async () => {
    const old = tokenOf((await (await authWith()).signIn(right, "10.0.0.1")).deviceCookie!);
    const changed = { username: "gary", password: "a brand new passphrase" };
    const afterChange = await authWith({ password: changed.password });
    for (let attempt = 0; attempt < 3; attempt += 1) await rejection(afterChange.signIn(wrong, "10.0.0.1"));

    const held = await rejection(afterChange.signIn(changed, "10.0.0.1", old));

    expect(held.status).toBe(429);
  });

  test("a failure to remember the browser does not stop a correct sign-in", async () => {
    accounts.rememberDevice = async () => {
      throw new Error("known_devices is unavailable");
    };
    const auth = await authWith();

    const { user, cookie, deviceCookie } = await auth.signIn(right, null);

    expect(user.username).toBe("gary");
    expect(deviceCookie).toBeNull();
    expect(await auth.authenticate(requestWith(cookie))).toEqual(user);
  });

  test("a device value that cannot be one of ours is not even looked up", async () => {
    const lookups: string[] = [];
    const isKnownDevice = accounts.isKnownDevice.bind(accounts);
    accounts.isKnownDevice = async (tokenHash, credential) => {
      lookups.push(tokenHash);
      return isKnownDevice(tokenHash, credential);
    };
    const auth = await authWith();
    const real = tokenOf((await auth.signIn(right, "10.0.0.1")).deviceCookie!);

    for (const value of ["forged", "x".repeat(43) + "!", "x".repeat(500), ""]) await auth.signIn(right, "10.0.0.2", value);
    await auth.signIn(right, "10.0.0.1", real);

    expect(lookups).toHaveLength(1);
  });

  test("the device cookie is no session: it opens nothing by itself", async () => {
    const auth = await authWith();
    const { deviceCookie } = await auth.signIn(right, "10.0.0.1");

    expect(await auth.authenticate(requestWith(deviceCookie!))).toBeNull();
    expect(await auth.authenticate(requestWith(`${SESSION_COOKIE}=${tokenOf(deviceCookie!)}`))).toBeNull();
  });
});

describe("what sign-in does not depend on", () => {
  test("a failure to clear old sessions does not stop a correct sign-in", async () => {
    accounts.deleteSessionsExpiredBefore = async () => {
      throw new Error("lock timeout");
    };
    const auth = await authWith();

    const { user, cookie } = await auth.signIn({ username: "gary", password: PASSWORD }, null);

    expect(user.username).toBe("gary");
    expect(await auth.authenticate(requestWith(cookie))).toEqual(user);
  });

  test.each([
    ["an empty password", { password: "" }],
    ["an empty user name", { username: "" }],
    ["an empty secret", { secret: "" }],
  ])("sign-in cannot be set up with %s", async (_case, overrides) => {
    const setUp = createAuth({
      accounts,
      username: "gary",
      password: PASSWORD,
      secret: SECRET,
      secureCookies: false,
      limiter: createSignInLimiter(),
      ...overrides,
    });

    await expect(setUp).rejects.toThrow(/cannot be empty/);
  });
});
