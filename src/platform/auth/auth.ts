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
import type { SignInLimiter } from "./sign-in-limit.ts";

export const SESSION_COOKIE = "lab_session";
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;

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
  limiter: SignInLimiter;
  now?: () => Date;
}

export interface Credentials {
  username: string;
  password: string;
}

export interface Auth {
  /** The admin user's name. */
  readonly username: string;
  /** Opens a session. Throws `HttpError` 401 for wrong credentials and 429 while the address is held back. */
  signIn(credentials: Credentials, address: string | null): Promise<{ user: User; cookie: string }>;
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

function tokenFrom(request: Request): string | null {
  for (const pair of (request.headers.get("cookie") ?? "").split(";")) {
    const separator = pair.indexOf("=");
    if (separator > 0 && pair.slice(0, separator).trim() === SESSION_COOKIE) return pair.slice(separator + 1).trim() || null;
  }
  return null;
}

function waitText(milliseconds: number): string {
  const minutes = Math.ceil(milliseconds / 60_000);
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

export async function createAuth(options: AuthOptions): Promise<Auth> {
  const { accounts, limiter } = options;
  const now = options.now ?? (() => new Date());
  const admin = await accounts.ensureUser(options.username, "admin");
  // Sessions carry this fingerprint, so changing the password ends every session opened with the old one.
  const credential = createHmac("sha256", options.secret).update(`password:${options.password}`).digest("hex");
  const attributes = `Path=/; HttpOnly; SameSite=Strict${options.secureCookies ? "; Secure" : ""}`;
  const hashOf = (token: string) => sha256(token).toString("hex");

  async function sessionOf(request: Request) {
    const token = tokenFrom(request);
    if (!token) return null;
    const session = await accounts.findSession(hashOf(token));
    if (!session || session.expiresAt <= now() || session.credential !== credential) return null;
    return session;
  }

  return {
    username: options.username,

    async signIn(credentials, address) {
      const waitMs = limiter.retryAfterMs(address);
      if (waitMs > 0) {
        throw new HttpError(429, `Too many failed attempts. Try again in ${waitText(waitMs)}.`, {
          "retry-after": String(Math.ceil(waitMs / 1000)),
        });
      }
      // Both comparisons always run, so a wrong user and a wrong password take the same time.
      const userMatches = sameText(credentials.username, options.username);
      const passwordMatches = sameText(credentials.password, options.password);
      if (!userMatches || !passwordMatches) {
        limiter.recordFailure(address);
        throw new HttpError(401, "Wrong user or password.");
      }
      limiter.recordSuccess(address);

      const token = randomBytes(32).toString("base64url");
      const expiresAt = new Date(now().getTime() + SESSION_TTL_MS);
      await accounts.deleteSessionsExpiredBefore(now());
      await accounts.createSession({ tokenHash: hashOf(token), userId: admin.id, credential, expiresAt });
      return { user: admin, cookie: `${SESSION_COOKIE}=${token}; ${attributes}; Max-Age=${SESSION_TTL_MS / 1000}` };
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
