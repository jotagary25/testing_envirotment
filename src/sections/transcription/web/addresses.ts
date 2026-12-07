/** The addresses of the Transcription section: its home and one recording. */

export const TRANSCRIPTION_PREFIX = "#/transcription";

export const TRANSCRIPTION_HOME = TRANSCRIPTION_PREFIX;

export function recordingHref(recordingId: string): string {
  return `${TRANSCRIPTION_PREFIX}/recordings/${encodeURIComponent(recordingId)}`;
}

export type TranscriptionScreen = { screen: "home" } | { screen: "recording"; recordingId: string };

const RECORDING_PATH = /^\/recordings\/([^/]+)$/;

/** The screen at a path below the section's prefix; null when the section has no such address. */
export function screenAt(path: string): TranscriptionScreen | null {
  if (path === "") return { screen: "home" };
  const encodedId = RECORDING_PATH.exec(path)?.[1];
  if (!encodedId) return null;
  try {
    return { screen: "recording", recordingId: decodeURIComponent(encodedId) };
  } catch {
    return null;
  }
}
