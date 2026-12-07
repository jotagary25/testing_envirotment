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
  SpeakerView,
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
  /** The uploaded recording, for playback. */
  mediaUrl(id: string): string;
  /**
   * Whether the server still has the uploaded recording: false when it is gone.
   * Rejects when the server cannot be reached or fails, which says nothing about the file.
   */
  mediaAvailable(id: string): Promise<boolean>;
  /**
   * The subtitles, which carry the speaker names. The address changes whenever
   * a name changes, so the browser loads them again instead of reusing the old ones.
   */
  subtitlesUrl(id: string, speakers: readonly SpeakerView[]): string;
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

  const recordingUrl = (id: string) => `/backstage/transcription/recordings/${encodeURIComponent(id)}`;

  return {
    listEngines: () => request("/backstage/transcription/engines"),

    listRecordings: () => request("/backstage/transcription/recordings"),

    createRecording({ file, engine, language, participants }) {
      // No Content-Type header: the browser adds the multipart boundary itself.
      const form = new FormData();
      form.append("file", file);
      form.append("engine", engine);
      form.append("language", language);
      form.append("participants", participants);
      return request("/backstage/transcription/recordings", { method: "POST", body: form });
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

    mediaUrl: id => `${recordingUrl(id)}/media`,

    async mediaAvailable(id) {
      // One byte is enough to learn whether the file is there.
      const response = await fetchFrom(`${recordingUrl(id)}/media`, { headers: { Range: "bytes=0-0" } });
      void response.body?.cancel().catch(() => undefined);
      if (response.status === 404) return false;
      if (!response.ok) throw new Error(`The server answered ${response.status}.`);
      return true;
    },

    subtitlesUrl: (id, speakers) => `${recordingUrl(id)}/subtitles.vtt?v=${namesVersion(speakers)}`,
  };
}

/**
 * A short fingerprint of the current speaker names (32-bit FNV-1a, in hex).
 * It only has to differ when a name differs; the names themselves stay out of the address.
 */
function namesVersion(speakers: readonly SpeakerView[]): string {
  const names = JSON.stringify(speakers.map(speaker => [speaker.label, speaker.name ?? ""]));
  let hash = 0x811c9dc5;
  for (let index = 0; index < names.length; index++) {
    hash = Math.imul(hash ^ names.charCodeAt(index), 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

function isApiError(body: unknown): body is ApiError {
  return typeof body === "object" && body !== null && typeof (body as ApiError).error === "string";
}

/** The text to show the user for anything a request rejected with. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
