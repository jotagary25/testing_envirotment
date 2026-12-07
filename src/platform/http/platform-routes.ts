/** The addresses described in `contract.ts`: the session and the service keys. */

import { neverFailing, type ActivityLog } from "../activity/activity-log.ts";
import { deviceTokenFrom, type Auth, type Credentials } from "../auth/auth.ts";
import type { Guard } from "../auth/guard.ts";
import { InvalidKeyError, UnknownServiceError, type Vault } from "../keys/vault.ts";
import type { SessionView } from "./contract.ts";
import { HttpError, answering, clientAddress, readSmallJson, type ServerRoutes } from "./routes.ts";

export interface PlatformDependencies {
  auth: Auth;
  guard: Guard;
  vault: Vault;
  activity: ActivityLog;
}

/** Longer than any real user name or password; anything beyond is not a sign-in attempt. */
const MAX_CREDENTIAL_LENGTH = 256;
/** Room for a user name and a password, or for one service key, and little else. */
const MAX_BODY_BYTES = 4 * 1024;

const isText = (value: unknown): value is string => typeof value === "string";

async function credentialsFrom(request: Request): Promise<Credentials> {
  const body = (await readSmallJson(request, MAX_BODY_BYTES)) as { username?: unknown; password?: unknown } | null;
  const username = body?.username;
  const password = body?.password;
  if (!isText(username) || !isText(password) || username.length > MAX_CREDENTIAL_LENGTH || password.length > MAX_CREDENTIAL_LENGTH) {
    throw new HttpError(400, 'Send { "username": "<user>", "password": "<password>" }.');
  }
  return { username, password };
}

/** Maps what the vault refuses to the answer the page shows. */
async function answeringVault<Result>(action: () => Promise<Result>): Promise<Result> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof UnknownServiceError) throw new HttpError(404, error.message);
    if (error instanceof InvalidKeyError) throw new HttpError(400, error.message);
    throw error;
  }
}

export function createPlatformRoutes(dependencies: PlatformDependencies): ServerRoutes {
  const { auth, guard, vault } = dependencies;
  // Writing the log never fails what the user did, whatever log these routes were given.
  const activity = neverFailing(dependencies.activity);
  const viewOf = (user: SessionView): SessionView => ({ username: user.username, role: user.role });

  /** Until when the hold of each address is already in the log. */
  const loggedHolds = new Map<string, number>();

  /**
   * Attempts held back by the sign-in limit are logged once per address and hold,
   * not one by one: whoever causes the hold must not also be able to fill the log.
   */
  async function recordHold(address: string | null, refusal: HttpError): Promise<void> {
    const key = address ?? "";
    const now = Date.now();
    if ((loggedHolds.get(key) ?? 0) > now) return;
    for (const [held, until] of loggedHolds) if (until <= now) loggedHolds.delete(held);
    const retryAfterSeconds = Number(refusal.headers["retry-after"]) || 0;
    loggedHolds.set(key, now + retryAfterSeconds * 1000);
    await activity.record({
      user: null,
      action: "session.sign_in_held_back",
      section: null,
      target: null,
      details: { retryAfterSeconds },
      address,
    });
  }

  const session: ServerRoutes = {
    "/backstage/session": {
      GET: answering(async request => {
        const user = await auth.authenticate(request);
        if (!user) throw new HttpError(401, "Sign in to continue.");
        return Response.json(viewOf(user));
      }),

      POST: answering(async (request, server) => {
        guard.assertSameOrigin(request);
        const credentials = await credentialsFrom(request);
        const address = clientAddress(request, server);
        try {
          const { user, cookie, deviceCookie } = await auth.signIn(credentials, address, deviceTokenFrom(request));
          await activity.record({ user, action: "session.signed_in", section: null, target: null, details: {}, address });
          const headers = new Headers({ "set-cookie": cookie });
          if (deviceCookie) headers.append("set-cookie", deviceCookie);
          return Response.json(viewOf(user), { headers });
        } catch (error) {
          if (error instanceof HttpError && error.status === 429) await recordHold(address, error);
          // What was typed is not logged, since a password is sometimes typed as the user.
          if (error instanceof HttpError && error.status === 401) {
            await activity.record({
              user: null,
              action: "session.sign_in_failed",
              section: null,
              target: null,
              details: { usernameMatched: credentials.username === auth.username },
              address,
            });
          }
          throw error;
        }
      }),

      DELETE: answering(async (request, server) => {
        guard.assertSameOrigin(request);
        const { user, cookie } = await auth.signOut(request);
        if (user) {
          await activity.record({
            user,
            action: "session.signed_out",
            section: null,
            target: null,
            details: {},
            address: clientAddress(request, server),
          });
        }
        return new Response(null, { status: 204, headers: { "set-cookie": cookie } });
      }),
    },
  };

  const keys = guard.protect(null, {
    "/backstage/keys": {
      GET: async () => Response.json(await vault.list()),
    },
    "/backstage/keys/:service": {
      PUT: async (request, context) => {
        const service = request.params.service as string;
        const body = (await readSmallJson(request, MAX_BODY_BYTES)) as { key?: unknown } | null;
        if (!isText(body?.key)) throw new HttpError(400, 'Send { "key": "<the key>" }.');
        const key = body.key;
        const view = await answeringVault(() => vault.save(service, key, context.user.username));
        await context.log("keys.saved", { target: service });
        return Response.json(view);
      },
      DELETE: async (request, context) => {
        const service = request.params.service as string;
        const { view, removed } = await answeringVault(() => vault.remove(service, context.user.username));
        if (removed) await context.log("keys.removed", { target: service });
        return Response.json(view);
      },
    },
  });

  return { ...session, ...keys };
}
