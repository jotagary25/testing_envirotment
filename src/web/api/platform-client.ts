/**
 * The only module that makes the calls of `src/platform/http/contract.ts`:
 * what the page asks the server outside any section.
 */

import type { SaveKeyRequest, ServiceKeyView, SessionView, SignInRequest } from "../../platform/http/contract.ts";
import { HttpError, browserFetch, requestJson, type Fetch } from "./http.ts";

export interface PlatformClient {
  /** Who is signed in, or null when nobody is. */
  currentSession(): Promise<SessionView | null>;
  signIn(credentials: SignInRequest): Promise<SessionView>;
  signOut(): Promise<void>;
  /** Every service of every section, in display order. */
  listKeys(): Promise<ServiceKeyView[]>;
  /** Sets or replaces the key of a service. */
  saveKey(service: string, key: string): Promise<ServiceKeyView>;
  removeKey(service: string): Promise<ServiceKeyView>;
}

const SESSION_URL = "/backstage/session";

export function createPlatformClient(fetchFrom: Fetch = browserFetch): PlatformClient {
  const request = <Answer>(url: string, init?: RequestInit) => requestJson<Answer>(fetchFrom, url, init);

  const keyUrl = (service: string) => `/backstage/keys/${encodeURIComponent(service)}`;

  return {
    async currentSession() {
      try {
        return await request<SessionView>(SESSION_URL);
      } catch (failure) {
        if (failure instanceof HttpError && failure.signedOut) return null;
        throw failure;
      }
    },

    signIn: credentials =>
      request(SESSION_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(credentials),
      }),

    signOut: () => request(SESSION_URL, { method: "DELETE" }),

    listKeys: () => request("/backstage/keys"),

    saveKey(service, key) {
      const body: SaveKeyRequest = { key };
      return request(keyUrl(service), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    },

    removeKey: service => request(keyUrl(service), { method: "DELETE" }),
  };
}
