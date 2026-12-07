/**
 * How a section offers addresses to the page. A section writes handlers that
 * receive the signed-in user; the platform decides who may call them, answers
 * errors the same way everywhere, and stores what the user did.
 */

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Extra response headers, e.g. `retry-after`. */
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

export interface SignedInUser {
  id: string;
  username: string;
  role: "admin";
}

export interface ActivityRecord {
  /** What the action was done to, e.g. a recording's id. */
  target?: string;
  /** Facts worth keeping about it. Never a secret. */
  details?: Record<string, unknown>;
}

export interface RouteContext {
  user: SignedInUser;
  /** Stores one thing the user did. It never fails the request. */
  log(action: string, record?: ActivityRecord): Promise<void>;
}

export type Method = "GET" | "POST" | "PUT" | "DELETE";

/** A handler of a section: it only runs for a signed-in user. */
export type SectionHandler = (request: Bun.BunRequest<string>, context: RouteContext) => Promise<Response>;
export type SectionRoutes = Record<string, Partial<Record<Method, SectionHandler>>>;

/** A handler as `Bun.serve` calls it. */
export type ServerHandler = (request: Bun.BunRequest<string>, server: Bun.Server<undefined>) => Promise<Response>;
export type ServerRoutes = Record<string, Partial<Record<Method, ServerHandler>>>;

/** Turns a thrown `HttpError` into an `{ error }` answer and hides any other failure behind a 500. */
export function answering(handler: ServerHandler): ServerHandler {
  return async (request, server) => {
    try {
      return await handler(request, server);
    } catch (error) {
      if (error instanceof HttpError) {
        return Response.json({ error: error.message }, { status: error.status, headers: error.headers });
      }
      console.error(error);
      return Response.json({ error: "Unexpected server error. Check the server log." }, { status: 500 });
    }
  };
}

/**
 * Reads a small JSON body. A body larger than `maxBytes` is refused with 413 as soon
 * as that is known, without taking the rest in: the server accepts very large
 * requests for uploads, and no other address should read one. Returns null for a
 * body that is not JSON.
 */
export async function readSmallJson(request: Request, maxBytes: number): Promise<unknown> {
  const tooLarge = () => new HttpError(413, `The request is too large: this address takes at most ${maxBytes} bytes.`);
  if (Number(request.headers.get("content-length")) > maxBytes) throw tooLarge();
  if (!request.body) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      throw tooLarge();
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

/** The address the request came from, as the server sees it; behind a proxy this is the proxy's address. */
export function clientAddress(request: Request, server: Bun.Server<undefined>): string | null {
  return server.requestIP(request)?.address ?? null;
}
