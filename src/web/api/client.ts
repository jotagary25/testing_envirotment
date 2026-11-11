/**
 * The only module that talks to the server. Every call maps to one endpoint
 * of `src/http/contract.ts` and rejects with the server's own error text.
 */

import type {
  ApiError,
  EngineId,
  EngineOption,
  RecordingDetail,
  RecordingSummary,
  RenameSpeakersRequest,
} from "../../http/contract.ts";

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface NewRecording {
  file: File;
  engine: EngineId;
  language: string;
  /** Comma separated names; blank when the engine does not match names. */
  participants: string;
}

export interface ApiClient {
  listEngines(): Promise<EngineOption[]>;
  listRecordings(): Promise<RecordingSummary[]>;
  createRecording(recording: NewRecording): Promise<RecordingSummary>;
  getRecording(id: string): Promise<RecordingDetail>;
  renameSpeakers(id: string, names: RenameSpeakersRequest["names"]): Promise<RecordingDetail>;
  resumeRecording(id: string): Promise<RecordingSummary>;
  markdownUrl(id: string): string;
}

export function createApiClient(fetchFrom: Fetch = (url, init) => fetch(url, init)): ApiClient {
  async function request<Answer>(url: string, init?: RequestInit): Promise<Answer> {
    const response = await fetchFrom(url, init);
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(isApiError(body) ? body.error : `The server answered ${response.status}.`);
    }
    return body as Answer;
  }

  const recordingUrl = (id: string) => `/api/recordings/${encodeURIComponent(id)}`;

  return {
    listEngines: () => request("/api/engines"),

    listRecordings: () => request("/api/recordings"),

    createRecording({ file, engine, language, participants }) {
      // No Content-Type header: the browser adds the multipart boundary itself.
      const form = new FormData();
      form.append("file", file);
      form.append("engine", engine);
      form.append("language", language);
      form.append("participants", participants);
      return request("/api/recordings", { method: "POST", body: form });
    },

    getRecording: id => request(recordingUrl(id)),

    renameSpeakers(id, names) {
      const body: RenameSpeakersRequest = { names };
      return request(`${recordingUrl(id)}/speakers`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    },

    resumeRecording: id => request(`${recordingUrl(id)}/resume`, { method: "POST" }),

    markdownUrl: id => `${recordingUrl(id)}/markdown`,
  };
}

function isApiError(body: unknown): body is ApiError {
  return typeof body === "object" && body !== null && typeof (body as ApiError).error === "string";
}

/** The text to show the user for anything a request rejected with. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
