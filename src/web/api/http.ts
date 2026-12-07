/**
 * How every client of the page talks to the server: one injectable `fetch`
 * and one way to read an answer, so a test can pass a fake.
 */

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export const browserFetch: Fetch = (url, init) => fetch(url, init);

/** The status that means "nobody is signed in", from any address under `/backstage`. */
const SIGNED_OUT = 401;

/**
 * The one place that notices the session has ended: every client of the page
 * sends its requests through the `fetch` this returns, and any 401 among the
 * answers is reported. The answer still reaches whoever asked.
 */
export function watchForSessionEnd(fetchFrom: Fetch, onSessionEnded: () => void): Fetch {
  return async (url, init) => {
    const response = await fetchFrom(url, init);
    if (response.status === SIGNED_OUT) onSessionEnded();
    return response;
  };
}

/** What a request rejects with when the server answers with an error; the message is the server's own text. */
export class HttpError extends Error {
  readonly status: number;
  /** The `Retry-After` header in seconds, or null when the answer has none. */
  readonly retryAfterSeconds: number | null;

  constructor(message: string, status: number, retryAfterSeconds: number | null) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }

  get signedOut(): boolean {
    return this.status === SIGNED_OUT;
  }
}

/** Sends one request and reads its JSON answer; rejects with an `HttpError` when the server answers with an error. */
export async function requestJson<Answer>(fetchFrom: Fetch, url: string, init?: RequestInit): Promise<Answer> {
  const response = await fetchFrom(url, init);
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = isApiError(body) ? body.error : `The server answered ${response.status}.`;
    throw new HttpError(message, response.status, retryAfterSeconds(response));
  }
  return body as Answer;
}

function retryAfterSeconds(response: Response): number | null {
  const header = response.headers.get("Retry-After");
  return header !== null && /^\d+$/.test(header.trim()) ? Number(header) : null;
}

function isApiError(body: unknown): body is { error: string } {
  return typeof body === "object" && body !== null && typeof (body as { error: unknown }).error === "string";
}

/** The text to show the user for anything a request rejected with. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
