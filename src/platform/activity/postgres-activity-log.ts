/** Postgres ActivityLog: the `activity_log` table. */

import type { SQL } from "bun";
import type { ActivityEntry, ActivityLog, StoredActivity } from "./activity-log.ts";

interface ActivityRow {
  at: Date;
  user_id: string | null;
  username: string | null;
  action: string;
  section: string | null;
  target: string | null;
  details: unknown;
  address: string | null;
}

export class PostgresActivityLog implements ActivityLog {
  readonly #sql: SQL;

  constructor(sql: SQL) {
    this.#sql = sql;
  }

  async record(entry: ActivityEntry): Promise<void> {
    // `::text::jsonb`: a bare `::jsonb` cast would store the JSON text as a jsonb string.
    await this.#sql`
      INSERT INTO activity_log (user_id, username, action, section, target, details, address)
      VALUES (${entry.user?.id ?? null}, ${entry.user?.username ?? null}, ${entry.action}, ${entry.section},
              ${entry.target}, ${JSON.stringify(entry.details)}::text::jsonb, ${entry.address})`;
  }

  async recent(limit: number): Promise<StoredActivity[]> {
    const rows = await this.#sql`
      SELECT at, user_id, username, action, section, target, details, address
      FROM activity_log ORDER BY id DESC LIMIT ${limit}`;
    return (rows as ActivityRow[]).map(row => ({
      at: new Date(row.at),
      user: row.user_id && row.username ? { id: row.user_id, username: row.username } : null,
      action: row.action,
      section: row.section,
      target: row.target,
      details: row.details as Record<string, unknown>,
      address: row.address,
    }));
  }
}
