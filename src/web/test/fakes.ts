/**
 * Test doubles any screen can use: the HTTP server and a browser storage,
 * plus sample data for what the server says outside any section.
 */

import type { ServiceKeyView, SessionView } from "../../platform/http/contract.ts";
import type { Fetch } from "../api/http.ts";
import type { FlagStorage } from "../stored-flag.ts";

export interface RecordedRequest {
  method: string;
  url: string;
  headers: HeadersInit | undefined;
  body: BodyInit | null | undefined;
}

export interface FakeAnswer {
  status?: number;
  /** Sent as JSON; leave it out for an answer without a body, such as a 204. */
  body?: unknown;
  headers?: Record<string, string>;
}

export type FakeRoute = FakeAnswer | (() => FakeAnswer);

/**
 * A `fetch` that answers from a table keyed by "METHOD /path" and records
 * every request, so a test can assert exactly what the UI sent.
 */
export function fakeServer(routes: Record<string, FakeRoute>) {
  const requests: RecordedRequest[] = [];

  const fetch: Fetch = async (url, init) => {
    const method = init?.method ?? "GET";
    requests.push({ method, url, headers: init?.headers, body: init?.body });
    const route = routes[`${method} ${url}`];
    if (!route) throw new Error(`Unexpected request: ${method} ${url}`);
    const answer = typeof route === "function" ? route() : route;
    return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), {
      status: answer.status ?? 200,
      headers: { "Content-Type": "application/json", ...answer.headers },
    });
  };

  return {
    fetch,
    requests,
    /** The requests sent to one route, in order. */
    sent: (key: string) => requests.filter(request => `${request.method} ${request.url}` === key),
  };
}

/** A storage that lives as long as the test keeps it, to stand for the browser's across a reload. */
export function memoryStorage(): FlagStorage {
  const items = new Map<string, string>();
  return {
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
  };
}

/** A storage the browser refuses to read or write, as with site data blocked. */
export const blockedStorage: FlagStorage = {
  getItem() {
    throw new Error("Storage is blocked.");
  },
  setItem() {
    throw new Error("Storage is blocked.");
  },
};

export const gary: SessionView = { username: "gary", role: "admin" };

const transcriptionTag = { id: "transcription", label: "Transcription" };

export function serviceKey(overrides: Partial<ServiceKeyView> = {}): ServiceKeyView {
  return {
    service: "assemblyai",
    name: "AssemblyAI",
    sections: [transcriptionTag],
    configured: true,
    preview: "aai-…9f3c",
    updatedAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

export function withoutKey(overrides: Partial<ServiceKeyView> = {}): ServiceKeyView {
  return serviceKey({ configured: false, preview: null, updatedAt: null, ...overrides });
}
