/** The record of what users did: sign-ins, and every action that changes or takes something out. */

export interface ActivityEntry {
  /** Who did it; null when nobody was signed in (a failed sign-in) or the app did it itself. */
  user: { id: string; username: string } | null;
  /** What was done, e.g. "session.signed_in" or "transcription.recording_uploaded". */
  action: string;
  /** The section it happened in; null for the app itself. */
  section: string | null;
  /** What it was done to, e.g. a recording's id. */
  target: string | null;
  /** Facts worth keeping about it. Never a secret. */
  details: Record<string, unknown>;
  /** The address the request came from, as the server saw it. */
  address: string | null;
}

export interface StoredActivity extends ActivityEntry {
  at: Date;
}

export interface ActivityLog {
  record(entry: ActivityEntry): Promise<void>;
  /** The latest entries, newest first. */
  recent(limit: number): Promise<StoredActivity[]>;
}

export class MemoryActivityLog implements ActivityLog {
  readonly #entries: StoredActivity[] = [];

  async record(entry: ActivityEntry): Promise<void> {
    this.#entries.push({ ...structuredClone(entry), at: new Date() });
  }

  async recent(limit: number): Promise<StoredActivity[]> {
    return limit > 0 ? this.#entries.slice(-limit).reverse() : [];
  }
}

/**
 * A log whose `record` never throws: a failure to write the log is reported on
 * the server and does not undo or block what the user did.
 */
export function neverFailing(log: ActivityLog): ActivityLog {
  return {
    recent: limit => log.recent(limit),
    async record(entry) {
      try {
        await log.record(entry);
      } catch (error) {
        console.error(`Could not store the activity "${entry.action}":`, error);
      }
    },
  };
}
