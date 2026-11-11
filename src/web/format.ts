/** How the UI writes durations, prices, dates and statuses. */

import type { RecordingStatus } from "../http/contract.ts";

/**
 * "47 min", "1 h 2 min", "4 s". Seconds are rounded up, so a recording a
 * fraction over an engine's limit never reads as exactly that limit, and are
 * dropped once the duration reaches an hour.
 */
export function formatDuration(milliseconds: number): string {
  const totalSeconds = Math.ceil(milliseconds / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours} h`);
  if (minutes > 0) parts.push(`${minutes} min`);
  if (seconds > 0 && hours === 0) parts.push(`${seconds} s`);
  return parts.join(" ") || "0 s";
}

export function formatPricePerHour(usd: number): string {
  return `$${usd.toFixed(2)}/hour`;
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString();
}

export const STATUS_LABELS: Record<RecordingStatus, string> = {
  queued: "Queued",
  extracting: "Extracting audio",
  transcribing: "Transcribing",
  completed: "Completed",
  failed: "Failed",
};

/** True while the server is still working on a recording, which is when the UI keeps refreshing it. */
export function isInProgress(status: RecordingStatus): boolean {
  return status !== "completed" && status !== "failed";
}
