/** In-memory AccountStore for tests. */

import type { AccountStore, NewSession, StoredSession, User } from "./accounts.ts";

export class MemoryAccountStore implements AccountStore {
  readonly #users: User[] = [];
  readonly #sessions = new Map<string, NewSession>();
  readonly #devices = new Map<string, { credential: string; at: Date }>();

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

  async rememberDevice(tokenHash: string, _userId: string, credential: string, at: Date): Promise<void> {
    if (!this.#devices.has(tokenHash)) this.#devices.set(tokenHash, { credential, at: new Date(at) });
  }

  async forgetDevicesRememberedBefore(instant: Date): Promise<number> {
    let forgotten = 0;
    for (const [tokenHash, device] of this.#devices) {
      if (device.at < instant) {
        this.#devices.delete(tokenHash);
        forgotten += 1;
      }
    }
    return forgotten;
  }

  async isKnownDevice(tokenHash: string, credential: string): Promise<boolean> {
    return this.#devices.get(tokenHash)?.credential === credential;
  }

  /** Every stored device hash, for tests that check what is kept. */
  storedDeviceHashes(): string[] {
    return [...this.#devices.keys()];
  }

  /** Every stored token hash, for tests that check what is kept. */
  storedTokenHashes(): string[] {
    return [...this.#sessions.keys()];
  }
}
