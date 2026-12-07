/** Where the services and their sealed keys are kept: the storage boundary of the vault. */

import type { SectionTag } from "../http/contract.ts";

export interface CatalogEntry {
  service: string;
  name: string;
  sections: SectionTag[];
  /** Display order. */
  position: number;
}

export interface StoredKey {
  service: string;
  name: string;
  sections: SectionTag[];
  /** The sealed key; null without one. */
  secret: string | null;
  /** When the key was last set or removed; null when it never was. */
  updatedAt: Date | null;
  updatedBy: string | null;
}

export interface KeyStore {
  /** Adds the services that are new and refreshes name, sections and order of the rest. Keys are left alone. */
  syncCatalog(entries: readonly CatalogEntry[]): Promise<void>;
  /** Every stored service, in display order. */
  list(): Promise<StoredKey[]>;
  /**
   * Sets (or, with null, removes) a service's sealed key. Returns null for a service that is not stored.
   * With `onlyIfNeverSet`, it also changes nothing and returns null when a key was ever set or removed
   * before; the check and the change are one step, so of two callers only one succeeds.
   */
  setSecret(
    service: string,
    secret: string | null,
    updatedBy: string,
    at: Date,
    options?: { onlyIfNeverSet?: boolean },
  ): Promise<StoredKey | null>;
}
