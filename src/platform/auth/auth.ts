/**
 * Sign-in for the one admin user.
 *
 * The password lives only in the environment: it is compared at sign-in and
 * never stored. A session is a random token held by the browser in an
 * http-only cookie; the database keeps a hash of it, so reading the database
 * does not yield a usable session.
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { HttpError } from "../http/routes.ts";
import type { AccountStore, User } from "./accounts.ts";
import { createSignInLimiter, type SignInLimiter } from "./sign-in-limit.ts";

export const SESSION_COOKIE = "lab_session";
/** Marks a browser the user has signed in from. It is not a session and opens nothing. */
export const DEVICE_COOKIE = "lab_device";
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const DEVICE_TTL_MS = 365 * 24 * 60 * 60 * 1000;
/** What a device token looks like: 32 random bytes in base64url. */
const DEVICE_TOKEN = /^[A-Za-z0-9_-]{43}$/;
/** The only address the device cookie is sent to. */
const SIGN_IN_PATH = "/backstage/session";

export interface AuthOptions {
  accounts: AccountStore;
  /** The admin user's name. */
  username: string;
  /** The admin user's password, from the environment. */
  password: string;
  /** The app's secret; ties sessions to the current password. */
  secret: string;
  /** True when the app is published on HTTPS: the cookie is then never sent over plain HTTP. */
  secureCookies: boolean;
  /** Limits the attempts of browsers that have never signed in, per address and overall. */
  limiter: SignInLimiter;
  /**
   * Limits the attempts of each browser that has signed in before, on its own. Without it,
   * anyone could keep the user out by failing on purpose until the other limit holds everyone.
   */
  knownDeviceLimiter?: SignInLimiter;
  now?: () => Date;
}

export interface Credentials {
  username: string;
  password: string;
}

export interface Auth {
  /** The admin user's name. */
  readonly username: string;
  /**
   * Opens a session. Throws `HttpError` 401 for wrong credentials and 429 while the attempt is held back.
   * `deviceToken` is the request's device cookie, if any. `deviceCookie` is set when the browser was not
   * known yet: it has to be sent back so the browser is remembered.
   */
  signIn(
    credentials: Credentials,
    address: string | null,
    deviceToken?: string | null,
  ): Promise<{ user: User; cookie: string; deviceCookie: string | null }>;
  /** The user the request's session belongs to, or null. */
  authenticate(request: Request): Promise<User | null>;
  /** Ends the request's session, if it has one. `cookie` clears it in the browser. */
  signOut(request: Request): Promise<{ user: User | null; cookie: string }>;
}

const sha256 = (text: string) => createHash("sha256").update(text).digest();

/** Compares without revealing, through timing, how much of the text matched. */
function sameText(given: string, expected: string): boolean {
  return timingSafeEqual(sha256(given), sha256(expected));
}

function cookieFrom(request: Request, name: string): string | null {
  for (const pair of (request.headers.get("cookie") ?? "").split(";")) {
    const separator = pair.indexOf("=");
    if (separator > 0 && pair.slice(0, separator).trim() === name) return pair.slice(separator + 1).trim() || null;
  }
  return null;
}

/** The request's device cookie, to pass to `signIn`. */
export function deviceTokenFrom(request: Request): string | null {
  return cookieFrom(request, DEVICE_COOKIE);
}

function waitText(milliseconds: number): string {
  const minutes = Math.ceil(milliseconds / 60_000);
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

export async function createAuth(options: AuthOptions): Promise<Auth> {
  for (const [name, value] of [["user name", options.username], ["password", options.password], ["secret", options.secret]] as const) {
    if (!value) throw new Error(`The ${name} of sign-in cannot be empty.`);
  }
  const { accounts, limiter } = options;
  const now = options.now ?? (() => new Date());
  const knownDeviceLimiter =
    options.knownDeviceLimiter ??
    createSignInLimiter({ maxFailuresOverall: Number.POSITIVE_INFINITY, now: () => now().getTime() });
  const admin = await accounts.ensureUser(options.username, "admin");
  // Sessions carry this fingerprint, so changing the password ends every session opened with the old one.
  const credential = createHmac("sha256", options.secret).update(`password:${options.password}`).digest("hex");
  const secure = options.secureCookies ? "; Secure" : "";
  const attributes = `Path=/; HttpOnly; SameSite=Strict${secure}`;
  const deviceAttributes = `Path=${SIGN_IN_PATH}; HttpOnly; SameSite=Strict${secure}`;
  const hashOf = (token: string) => sha256(token).toString("hex");

  async function sessionOf(request: Request) {
    const token = cookieFrom(request, SESSION_COOKIE);
    if (!token) return null;
    const session = await accounts.findSession(hashOf(token));
    if (!session || session.expiresAt <= now() || session.credential !== credential) return null;
    return session;
  }

  return {
    username: options.username,

    async signIn(credentials, address, deviceToken = null) {
      // A browser that signed in before answers to its own limit, so other people's failures cannot hold it back.
      // Only a value shaped like a token this app issued is worth a lookup.
      const deviceHash = deviceToken && DEVICE_TOKEN.test(deviceToken) ? hashOf(deviceToken) : null;
      const known = deviceHash !== null && (await accounts.isKnownDevice(deviceHash, credential));
      const attempts = known ? knownDeviceLimiter : limiter;
      const client = known ? deviceHash : address;

      const waitMs = attempts.retryAfterMs(client);
      if (waitMs > 0) {
        throw new HttpError(429, `Too many failed attempts. Try again in ${waitText(waitMs)}.`, {
          "retry-after": String(Math.ceil(waitMs / 1000)),
        });
      }
      // Both comparisons always run, so a wrong user and a wrong password take the same time.
      const userMatches = sameText(credentials.username, options.username);
      const passwordMatches = sameText(credentials.password, options.password);
      if (!userMatches || !passwordMatches) {
        attempts.recordFailure(client);
        throw new HttpError(401, "Wrong user or password.");
      }
      attempts.recordSuccess(client);

      const token = randomBytes(32).toString("base64url");
      const expiresAt = new Date(now().getTime() + SESSION_TTL_MS);
      await accounts.createSession({ tokenHash: hashOf(token), userId: admin.id, credential, expiresAt });
      // Housekeeping only: failing at it must not undo a sign-in that already succeeded. A device is
      // forgotten when its cookie has expired, so the table does not grow for ever.
      await accounts.deleteSessionsExpiredBefore(now()).catch(error => console.error("Could not clear expired sessions:", error));
      await accounts
        .forgetDevicesRememberedBefore(new Date(now().getTime() - DEVICE_TTL_MS))
        .catch(error => console.error("Could not forget old devices:", error));

      // Remembering the browser is a convenience for next time: failing at it must not fail this sign-in.
      let deviceCookie: string | null = null;
      if (!known) {
        const device = randomBytes(32).toString("base64url");
        try {
          await accounts.rememberDevice(hashOf(device), admin.id, credential, now());
          deviceCookie = `${DEVICE_COOKIE}=${device}; ${deviceAttributes}; Max-Age=${DEVICE_TTL_MS / 1000}`;
        } catch (error) {
          console.error("Could not remember this browser:", error);
        }
      }
      return { user: admin, cookie: `${SESSION_COOKIE}=${token}; ${attributes}; Max-Age=${SESSION_TTL_MS / 1000}`, deviceCookie };
    },

    async authenticate(request) {
      return (await sessionOf(request))?.user ?? null;
    },

    async signOut(request) {
      const session = await sessionOf(request);
      if (session) await accounts.deleteSession(session.tokenHash);
      return { user: session?.user ?? null, cookie: `${SESSION_COOKIE}=; ${attributes}; Max-Age=0` };
    },
  };
}
