/** Postgres KeyStore: the `service_keys` table. */

import type { SQL } from "bun";
import type { SectionTag } from "../http/contract.ts";
import type { CatalogEntry, KeyStore, StoredKey } from "./key-store.ts";

interface KeyRow {
  service: string;
  name: string;
  sections: SectionTag[];
  secret: string | null;
  updated_at: Date | null;
  updated_by: string | null;
}

function toStoredKey(row: KeyRow): StoredKey {
  return {
    service: row.service,
    name: row.name,
    sections: row.sections,
    secret: row.secret,
    updatedAt: row.updated_at ? new Date(row.updated_at) : null,
    updatedBy: row.updated_by,
  };
}

export class PostgresKeyStore implements KeyStore {
  readonly #sql: SQL;

  constructor(sql: SQL) {
    this.#sql = sql;
  }

  async syncCatalog(entries: readonly CatalogEntry[]): Promise<void> {
    await this.#sql.begin(async tx => {
      for (const entry of entries) {
        // `::text::jsonb`: a bare `::jsonb` cast would store the JSON text as a jsonb string.
        await tx`
          INSERT INTO service_keys (service, name, sections, position)
          VALUES (${entry.service}, ${entry.name}, ${JSON.stringify(entry.sections)}::text::jsonb, ${entry.position})
          ON CONFLICT (service) DO UPDATE
          SET name = EXCLUDED.name, sections = EXCLUDED.sections, position = EXCLUDED.position`;
      }
    });
  }

  async list(): Promise<StoredKey[]> {
    const rows = await this.#sql`
      SELECT service, name, sections, secret, updated_at, updated_by FROM service_keys ORDER BY position, service`;
    return (rows as KeyRow[]).map(toStoredKey);
  }

  async setSecret(
    service: string,
    secret: string | null,
    updatedBy: string,
    at: Date,
    options: { onlyIfNeverSet?: boolean } = {},
  ): Promise<StoredKey | null> {
    const anyState = !options.onlyIfNeverSet;
    const [row] = await this.#sql`
      UPDATE service_keys SET secret = ${secret}, updated_by = ${updatedBy}, updated_at = ${at}
      WHERE service = ${service} AND (${anyState} OR updated_at IS NULL)
      RETURNING service, name, sections, secret, updated_at, updated_by`;
    return row ? toStoredKey(row as KeyRow) : null;
  }
}
