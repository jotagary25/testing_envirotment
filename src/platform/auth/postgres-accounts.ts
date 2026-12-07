/** Postgres AccountStore: the `users` and `sessions` tables. */

import type { SQL } from "bun";
import type { AccountStore, NewSession, StoredSession, User } from "./accounts.ts";

interface SessionRow {
  token_hash: string;
  credential: string;
  expires_at: Date;
  id: string;
  username: string;
  role: string;
}

export class PostgresAccountStore implements AccountStore {
  readonly #sql: SQL;

  constructor(sql: SQL) {
    this.#sql = sql;
  }

  async ensureUser(username: string, role: User["role"]): Promise<User> {
    const [row] = await this.#sql`
      INSERT INTO users (username, role) VALUES (${username}, ${role})
      ON CONFLICT (username) DO UPDATE SET role = EXCLUDED.role
      RETURNING id, username, role`;
    return row as User;
  }

  async createSession(session: NewSession): Promise<void> {
    await this.#sql`
      INSERT INTO sessions (token_hash, user_id, credential, expires_at)
      VALUES (${session.tokenHash}, ${session.userId}, ${session.credential}, ${session.expiresAt})`;
  }

  async findSession(tokenHash: string): Promise<StoredSession | null> {
    const [row] = await this.#sql`
      SELECT sessions.token_hash, sessions.credential, sessions.expires_at, users.id, users.username, users.role
      FROM sessions JOIN users ON users.id = sessions.user_id
      WHERE sessions.token_hash = ${tokenHash}`;
    if (!row) return null;
    const found = row as SessionRow;
    return {
      tokenHash: found.token_hash,
      credential: found.credential,
      expiresAt: new Date(found.expires_at),
      user: { id: found.id, username: found.username, role: found.role as User["role"] },
    };
  }

  async deleteSession(tokenHash: string): Promise<void> {
    await this.#sql`DELETE FROM sessions WHERE token_hash = ${tokenHash}`;
  }

  async deleteSessionsExpiredBefore(instant: Date): Promise<number> {
    const removed = await this.#sql`DELETE FROM sessions WHERE expires_at < ${instant} RETURNING 1`;
    return removed.length;
  }

  async rememberDevice(tokenHash: string, userId: string, credential: string, at: Date): Promise<void> {
    await this.#sql`
      INSERT INTO known_devices (token_hash, user_id, credential, created_at)
      VALUES (${tokenHash}, ${userId}, ${credential}, ${at})
      ON CONFLICT (token_hash) DO NOTHING`;
  }

  async forgetDevicesRememberedBefore(instant: Date): Promise<number> {
    const forgotten = await this.#sql`DELETE FROM known_devices WHERE created_at < ${instant} RETURNING 1`;
    return forgotten.length;
  }

  async isKnownDevice(tokenHash: string, credential: string): Promise<boolean> {
    const [row] = await this.#sql`
      SELECT 1 FROM known_devices WHERE token_hash = ${tokenHash} AND credential = ${credential}`;
    return row !== undefined;
  }
}
