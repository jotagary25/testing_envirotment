/**
 * The keys of the services the sections use.
 *
 * Which services exist is decided by the app: each section declares the ones it
 * uses. The user only sets, replaces or removes a key. A key is stored sealed
 * and is never shown whole again: the page gets its first and last characters.
 */

import type { SectionTag, ServiceKeyView } from "../http/contract.ts";
import { UnreadableSecretError, type Cipher } from "./cipher.ts";
import type { CatalogEntry, KeyStore, StoredKey } from "./key-store.ts";

export interface ServiceDefinition {
  /** Stable identifier, e.g. "assemblyai". Two sections that use the same service declare the same id. */
  id: string;
  name: string;
  /** The section declaring it. */
  section: SectionTag;
  /** The environment variable that held this key before keys were managed in the app. */
  legacyVariable?: string;
}

export class UnknownServiceError extends Error {
  override name = "UnknownServiceError";
}

export class InvalidKeyError extends Error {
  override name = "InvalidKeyError";
}

export interface Vault {
  list(): Promise<ServiceKeyView[]>;
  /** Sets or replaces a key. Throws `UnknownServiceError` or `InvalidKeyError`. */
  save(service: string, key: string, by: string): Promise<ServiceKeyView>;
  /** Removes a key. Throws `UnknownServiceError`. */
  remove(service: string, by: string): Promise<ServiceKeyView>;
  /** The key itself, for the code that calls the service. Null when there is none or it cannot be opened. */
  read(service: string): Promise<string | null>;
  /**
   * Stores the keys still present in the environment, for services whose key was
   * never set or removed in the app. Returns the services imported.
   */
  importFromEnvironment(environment: Record<string, string | undefined>): Promise<string[]>;
}

export interface VaultOptions {
  store: KeyStore;
  cipher: Cipher;
  /** Every service of every section, in display order. */
  services: readonly ServiceDefinition[];
  now?: () => Date;
}

const MAX_KEY_LENGTH = 512;
/** Recorded as the author of a key imported from the environment. */
export const ENVIRONMENT_AUTHOR = "environment";

/** One entry per service, tagged with every section that declares it. */
function catalogOf(services: readonly ServiceDefinition[]): CatalogEntry[] {
  const entries = new Map<string, CatalogEntry>();
  for (const service of services) {
    const entry = entries.get(service.id) ?? { service: service.id, name: service.name, sections: [], position: entries.size };
    if (!entry.sections.some(section => section.id === service.section.id)) entry.sections.push({ ...service.section });
    entries.set(service.id, entry);
  }
  return [...entries.values()];
}

/** The first and last characters only; a short key shows fewer, so most of it always stays hidden. */
function previewOf(key: string): string {
  const shown = key.length >= 12 ? 4 : key.length >= 8 ? 2 : 0;
  return shown === 0 ? "…" : `${key.slice(0, shown)}…${key.slice(-shown)}`;
}

export async function createVault(options: VaultOptions): Promise<Vault> {
  const { store, cipher } = options;
  const now = options.now ?? (() => new Date());
  const catalog = catalogOf(options.services);
  const known = new Set(catalog.map(entry => entry.service));
  await store.syncCatalog(catalog);

  const storedKeys = async () => (await store.list()).filter(row => known.has(row.service));

  async function open(row: StoredKey): Promise<string | null> {
    if (row.secret === null) return null;
    try {
      return await cipher.open(row.secret, row.service);
    } catch (error) {
      if (error instanceof UnreadableSecretError) return null;
      throw error;
    }
  }

  async function view(row: StoredKey): Promise<ServiceKeyView> {
    const key = await open(row);
    return {
      service: row.service,
      name: row.name,
      sections: row.sections,
      configured: row.secret !== null,
      preview: key === null ? null : previewOf(key),
      updatedAt: row.updatedAt?.toISOString() ?? null,
    };
  }

  async function setKey(service: string, key: string | null, by: string): Promise<StoredKey> {
    if (!known.has(service)) throw new UnknownServiceError(`There is no service called "${service}".`);
    const secret = key === null ? null : await cipher.seal(key, service);
    const row = await store.setSecret(service, secret, by, now());
    if (!row) throw new UnknownServiceError(`There is no service called "${service}".`);
    return row;
  }

  function checked(key: string): string {
    const trimmed = key.trim();
    if (!trimmed) throw new InvalidKeyError("Write the key to save.");
    if (/\s/.test(trimmed)) throw new InvalidKeyError("A key cannot contain spaces.");
    if (trimmed.length > MAX_KEY_LENGTH) throw new InvalidKeyError(`A key cannot be longer than ${MAX_KEY_LENGTH} characters.`);
    return trimmed;
  }

  return {
    list: async () => Promise.all((await storedKeys()).map(view)),

    async save(service, key, by) {
      if (!known.has(service)) throw new UnknownServiceError(`There is no service called "${service}".`);
      return view(await setKey(service, checked(key), by));
    },

    remove: async (service, by) => view(await setKey(service, null, by)),

    async read(service) {
      const row = (await storedKeys()).find(candidate => candidate.service === service);
      return row ? open(row) : null;
    },

    async importFromEnvironment(environment) {
      const untouched = new Set((await storedKeys()).filter(row => row.updatedAt === null).map(row => row.service));
      const imported: string[] = [];
      for (const service of options.services) {
        const key = service.legacyVariable ? environment[service.legacyVariable]?.trim() : undefined;
        if (!key || !untouched.has(service.id)) continue;
        try {
          await setKey(service.id, checked(key), ENVIRONMENT_AUTHOR);
        } catch (error) {
          if (!(error instanceof InvalidKeyError)) throw error;
          continue;
        }
        untouched.delete(service.id);
        imported.push(service.id);
      }
      return imported;
    },
  };
}
