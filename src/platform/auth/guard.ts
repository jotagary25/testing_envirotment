/**
 * Decides who may call an address. Every section's routes pass through here:
 * they answer only to a signed-in user, and never to a change another site
 * made the browser send.
 */

import { neverFailing, type ActivityLog } from "../activity/activity-log.ts";
import {
  HttpError,
  answering,
  clientAddress,
  type RouteContext,
  type SectionRoutes,
  type ServerHandler,
  type ServerRoutes,
} from "../http/routes.ts";
import type { Auth } from "./auth.ts";

export interface GuardOptions {
  auth: Auth;
  activity: ActivityLog;
  /** The address the app is published at, when it sits behind a proxy that changes the Host header. */
  appUrl: URL | null;
}

export interface Guard {
  /** Turns a section's routes into routes only a signed-in user reaches. `section` names it in the activity log. */
  protect(section: string | null, routes: SectionRoutes): ServerRoutes;
  /** Throws 403 for a change that did not come from the app's own page. */
  assertSameOrigin(request: Request): void;
  /**
   * The answer for an address nothing serves, for `Bun.serve`'s `fetch`: under `/backstage`
   * it says nothing without a session, like every address there.
   */
  notFound(request: Request): Promise<Response>;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** The address the request was sent to; null when it cannot be read (a malformed Host header). */
function addressOf(request: Request): URL | null {
  try {
    return new URL(request.url);
  } catch {
    return null;
  }
}

export function createGuard(options: GuardOptions): Guard {
  const { auth, appUrl } = options;
  // Writing the log never fails what the user did, whatever log this guard was given.
  const activity = neverFailing(options.activity);

  /**
   * A browser states the origin of the page behind every change it sends. The
   * session cookie is already withheld from other sites; this also refuses the
   * request itself. The origin has to be the address this request was sent to
   * (scheme, host and port), or the address the app is published at. A request
   * without the header does not come from a page.
   */
  function assertSameOrigin(request: Request): void {
    if (SAFE_METHODS.has(request.method)) return;
    const origin = request.headers.get("origin");
    if (origin === null) return;
    if (origin === addressOf(request)?.origin || origin === appUrl?.origin) return;
    throw new HttpError(
      403,
      "This request did not come from the app's own page. If the app is behind a proxy, set APP_URL to the address you open it at.",
    );
  }

  function protect(section: string | null, routes: SectionRoutes): ServerRoutes {
    const guarded: ServerRoutes = {};
    for (const [path, methods] of Object.entries(routes)) {
      const handlers: ServerRoutes[string] = {};
      for (const [method, handler] of Object.entries(methods)) {
        const guardedHandler: ServerHandler = async (request, server) => {
          assertSameOrigin(request);
          const user = await auth.authenticate(request);
          if (!user) throw new HttpError(401, "Sign in to continue.");
          const context: RouteContext = {
            user,
            log: (action, record = {}) =>
              activity.record({
                user: { id: user.id, username: user.username },
                action: section ? `${section}.${action}` : action,
                section,
                target: record.target ?? null,
                details: record.details ?? {},
                address: clientAddress(request, server),
              }),
          };
          return handler(request, context);
        };
        handlers[method as keyof typeof handlers] = answering(guardedHandler);
      }
      guarded[path] = handlers;
    }
    return guarded;
  }

  // Wrapped like every route, so a failure while checking the session is answered in the app's own shape.
  const answerNotFound = answering(async request => {
    const path = addressOf(request)?.pathname ?? "";
    const underBackstage = path === "/backstage" || path.startsWith("/backstage/");
    if (underBackstage && !(await auth.authenticate(request))) throw new HttpError(401, "Sign in to continue.");
    throw new HttpError(404, "Not found.");
  });
  const notFound = (request: Request) => answerNotFound(request as Bun.BunRequest<string>, undefined as never);

  return { protect, assertSameOrigin, notFound };
}
