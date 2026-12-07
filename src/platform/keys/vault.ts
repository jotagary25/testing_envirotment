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

export interface EnvironmentImport {
  /** The services whose key was taken from the environment. */
  imported: string[];
  /** The environment variables whose value cannot be a key and was left out. */
  skipped: string[];
}

export interface Vault {
  list(): Promise<ServiceKeyView[]>;
  /** Sets or replaces a key. Throws `UnknownServiceError` or `InvalidKeyError`. */
  save(service: string, key: string, by: string): Promise<ServiceKeyView>;
  /** Removes a key; `removed` is false when the service had none, and then nothing changes. Throws `UnknownServiceError`. */
  remove(service: string, by: string): Promise<{ view: ServiceKeyView; removed: boolean }>;
  /** The key itself, for the code that calls the service. Null when there is none or it cannot be opened. */
  read(service: string): Promise<string | null>;
  /**
   * Stores the keys still present in the environment, for services whose key was
   * never set or removed in the app. Safe to run from several app instances at once.
   */
  importFromEnvironment(environment: Record<string, string | undefined>): Promise<EnvironmentImport>;
}

export interface VaultOptions {
  store: KeyStore;
  cipher: Cipher;
  /** Every service of every section, in display order. */
  services: readonly ServiceDefinition[];
  now?: () => Date;
  /**
   * Told once per service when its stored key cannot be opened (the app's secret
   * changed): to the app that key looks missing, and only this says why.
   */
  onUnreadable?: (service: string) => void;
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

/** The first and last characters only, and never more than half of the key. */
function previewOf(key: string): string {
  const shown = key.length >= 16 ? 4 : key.length >= 8 ? 2 : 0;
  return shown === 0 ? "…" : `${key.slice(0, shown)}…${key.slice(-shown)}`;
}

function warnUnreadable(service: string): void {
  console.warn(
    `The stored key of "${service}" cannot be opened with the current APP_SECRET, so it counts as missing. Save it again in Settings.`,
  );
}

export async function createVault(options: VaultOptions): Promise<Vault> {
  const { store, cipher } = options;
  const now = options.now ?? (() => new Date());
  const onUnreadable = options.onUnreadable ?? warnUnreadable;
  const catalog = catalogOf(options.services);
  const known = new Set(catalog.map(entry => entry.service));
  const reportedUnreadable = new Set<string>();
  await store.syncCatalog(catalog);

  const unknown = (service: string) => new UnknownServiceError(`There is no service called "${service}".`);
  const storedKeys = async () => (await store.list()).filter(row => known.has(row.service));

  async function open(row: StoredKey): Promise<string | null> {
    if (row.secret === null) return null;
    try {
      return await cipher.open(row.secret, row.service);
    } catch (error) {
      if (!(error instanceof UnreadableSecretError)) throw error;
      if (!reportedUnreadable.has(row.service)) {
        reportedUnreadable.add(row.service);
        onUnreadable(row.service);
      }
      return null;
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
      if (!known.has(service)) throw unknown(service);
      const row = await store.setSecret(service, await cipher.seal(checked(key), service), by, now());
      if (!row) throw unknown(service);
      reportedUnreadable.delete(service);
      return view(row);
    },

    async remove(service, by) {
      const current = known.has(service) ? (await storedKeys()).find(row => row.service === service) : undefined;
      if (!current) throw unknown(service);
      if (current.secret === null) return { view: await view(current), removed: false };
      const row = await store.setSecret(service, null, by, now());
      if (!row) throw unknown(service);
      reportedUnreadable.delete(service);
      return { view: await view(row), removed: true };
    },

    async read(service) {
      const row = (await storedKeys()).find(candidate => candidate.service === service);
      return row ? open(row) : null;
    },

    async importFromEnvironment(environment) {
      const result: EnvironmentImport = { imported: [], skipped: [] };
      // Only services never set or removed in the app are candidates; the rest are left out without a word.
      const untouched = new Set((await storedKeys()).filter(row => row.updatedAt === null).map(row => row.service));
      for (const service of options.services) {
        const value = service.legacyVariable ? environment[service.legacyVariable]?.trim() : undefined;
        if (!value || !untouched.has(service.id)) continue;
        untouched.delete(service.id);
        let key: string;
        try {
          key = checked(value);
        } catch (error) {
          if (!(error instanceof InvalidKeyError)) throw error;
          result.skipped.push(service.legacyVariable!);
          continue;
        }
        // The store sets it only if no key was ever set or removed, so two instances cannot both import it.
        const row = await store.setSecret(service.id, await cipher.seal(key, service.id), ENVIRONMENT_AUTHOR, now(), {
          onlyIfNeverSet: true,
        });
        if (row) result.imported.push(service.id);
      }
      return result;
    },
  };
}
