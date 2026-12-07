/** In-memory KeyStore for tests. */

import type { CatalogEntry, KeyStore, StoredKey } from "./key-store.ts";

type Row = StoredKey & { position: number };

export class MemoryKeyStore implements KeyStore {
  readonly #rows = new Map<string, Row>();

  async syncCatalog(entries: readonly CatalogEntry[]): Promise<void> {
    for (const entry of entries) {
      const existing = this.#rows.get(entry.service);
      this.#rows.set(entry.service, {
        secret: null,
        updatedAt: null,
        updatedBy: null,
        ...existing,
        ...structuredClone(entry),
      });
    }
  }

  async list(): Promise<StoredKey[]> {
    return [...this.#rows.values()]
      .sort((first, second) => first.position - second.position)
      .map(({ position: _position, ...row }) => structuredClone(row));
  }

  async setSecret(
    service: string,
    secret: string | null,
    updatedBy: string,
    at: Date,
    options: { onlyIfNeverSet?: boolean } = {},
  ): Promise<StoredKey | null> {
    const row = this.#rows.get(service);
    if (!row || (options.onlyIfNeverSet && row.updatedAt !== null)) return null;
    Object.assign(row, { secret, updatedBy, updatedAt: new Date(at) });
    const { position: _position, ...stored } = row;
    return structuredClone(stored);
  }

  /** Everything stored, for tests that check what is kept. */
  rows(): StoredKey[] {
    return [...this.#rows.values()].map(({ position: _position, ...row }) => structuredClone(row));
  }
}
