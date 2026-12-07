/** In-memory AccountStore for tests. */

import type { AccountStore, NewSession, StoredSession, User } from "./accounts.ts";

export class MemoryAccountStore implements AccountStore {
  readonly #users: User[] = [];
  readonly #sessions = new Map<string, NewSession>();
  readonly #devices = new Set<string>();

  async ensureUser(username: string, role: User["role"]): Promise<User> {
    let user = this.#users.find(candidate => candidate.username === username);
    if (!user) {
      user = { id: crypto.randomUUID(), username, role };
      this.#users.push(user);
    }
    return { ...user };
  }

  async createSession(session: NewSession): Promise<void> {
    this.#sessions.set(session.tokenHash, { ...session });
  }

  async findSession(tokenHash: string): Promise<StoredSession | null> {
    const session = this.#sessions.get(tokenHash);
    const user = session && this.#users.find(candidate => candidate.id === session.userId);
    if (!session || !user) return null;
    return { tokenHash, user: { ...user }, credential: session.credential, expiresAt: new Date(session.expiresAt) };
  }

  async deleteSession(tokenHash: string): Promise<void> {
    this.#sessions.delete(tokenHash);
  }

  async deleteSessionsExpiredBefore(instant: Date): Promise<number> {
    let removed = 0;
    for (const [tokenHash, session] of this.#sessions) {
      if (session.expiresAt < instant) {
        this.#sessions.delete(tokenHash);
        removed += 1;
      }
    }
    return removed;
  }

  async rememberDevice(tokenHash: string, _userId: string): Promise<void> {
    this.#devices.add(tokenHash);
  }

  async isKnownDevice(tokenHash: string): Promise<boolean> {
    return this.#devices.has(tokenHash);
  }

  /** Every stored device hash, for tests that check what is kept. */
  storedDeviceHashes(): string[] {
    return [...this.#devices];
  }

  /** Every stored token hash, for tests that check what is kept. */
  storedTokenHashes(): string[] {
    return [...this.#sessions.keys()];
  }
}
