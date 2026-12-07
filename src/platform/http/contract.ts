/**
 * What the page and the server share outside any section: who is signed in and
 * the keys of the services the sections use.
 *
 * Every error answer is `{ "error": string }` with a 4xx or 5xx status. Every
 * address under `/backstage`, in any section, answers 401 without a valid
 * session, except the three session calls below.
 *
 *   GET    /backstage/session        -> SessionView            401 when nobody is signed in
 *   POST   /backstage/session        -> SessionView            body: SignInRequest
 *          401 when the user or the password is wrong
 *          429 after too many failed attempts; the `Retry-After` header says how many seconds to wait
 *   DELETE /backstage/session        -> 204                    signs out; also 204 when nobody was signed in
 *
 *   GET    /backstage/keys           -> ServiceKeyView[]       every service of every section, in display order
 *   PUT    /backstage/keys/:service  -> ServiceKeyView         body: SaveKeyRequest; sets or replaces the key
 *          400 when the key is blank; 404 for a service that does not exist
 *   DELETE /backstage/keys/:service  -> ServiceKeyView         removes the key; 404 for a service that does not exist
 */

export interface ApiError {
  error: string;
}

export interface SessionView {
  username: string;
  role: "admin";
}

export interface SignInRequest {
  username: string;
  password: string;
}

/** A section of the app, as a tag on the services it uses. */
export interface SectionTag {
  /** Stable identifier, e.g. "transcription". */
  id: string;
  /** Name shown to the user, e.g. "Transcription". */
  label: string;
}

export interface ServiceKeyView {
  /** Stable identifier of the service, e.g. "assemblyai". */
  service: string;
  /** Name shown to the user, e.g. "AssemblyAI". */
  name: string;
  /** The sections that use this service; never empty. */
  sections: SectionTag[];
  /** True when a key is stored. */
  configured: boolean;
  /**
   * The first and last characters of the stored key, e.g. "sk-a…9f3c". The whole
   * key is never sent. Null without a key, and also for a stored key that can no
   * longer be read (the app's secret changed): it has to be saved again.
   */
  preview: string | null;
  /** When the key was last set or removed (ISO 8601); null when it never was. */
  updatedAt: string | null;
}

export interface SaveKeyRequest {
  key: string;
}
