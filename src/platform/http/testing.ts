/** Test support: serves a section's routes as if a user were signed in. */

import { answering, type ActivityRecord, type SectionRoutes, type ServerRoutes, type SignedInUser } from "./routes.ts";

export interface LoggedAction extends ActivityRecord {
  action: string;
}

export const TEST_USER: SignedInUser = { id: "00000000-0000-4000-8000-000000000001", username: "gary", role: "admin" };

/**
 * A section's routes without the guard: every request is answered as
 * `TEST_USER`, and what the handlers log is collected in `logged`.
 */
export function signedInRoutes(routes: SectionRoutes, logged: LoggedAction[] = []): ServerRoutes {
  const served: ServerRoutes = {};
  for (const [path, methods] of Object.entries(routes)) {
    const handlers: ServerRoutes[string] = {};
    for (const [method, handler] of Object.entries(methods)) {
      handlers[method as keyof typeof handlers] = answering(request =>
        handler(request, { user: TEST_USER, log: async (action, record = {}) => void logged.push({ action, ...record }) }),
      );
    }
    served[path] = handlers;
  }
  return served;
}
