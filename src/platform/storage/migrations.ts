/**
 * Brings a database up to date. On an empty database this creates everything
 * the app needs; on one that is already in use it applies only what is missing.
 */

import type { SQL } from "bun";

export interface Migration {
  /** Unique across the whole app and never changed once released. */
  id: string;
  statements: string;
}

/** An arbitrary number that only this app's migrations lock on. */
const MIGRATION_LOCK = 727274;

/** Apply every migration that has not run yet, in order, each in its own transaction. */
export async function migrate(sql: SQL, migrations: readonly Migration[]): Promise<void> {
  const ids = migrations.map(migration => migration.id);
  const repeated = ids.find((id, index) => ids.indexOf(id) !== index);
  if (repeated) throw new Error(`Two migrations share the id "${repeated}".`);

  // One app instance migrates at a time; a second one waits at the lock and then finds the work done.
  // The lock is taken before anything is created: two instances creating the same table at once collide,
  // even with IF NOT EXISTS.
  await sql.begin(async tx => {
    await tx`SELECT pg_advisory_xact_lock(${MIGRATION_LOCK})`;
    await tx`CREATE TABLE IF NOT EXISTS schema_migrations (id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
  });
  for (const migration of migrations) {
    await sql.begin(async tx => {
      await tx`SELECT pg_advisory_xact_lock(${MIGRATION_LOCK})`;
      const [applied] = await tx`SELECT 1 FROM schema_migrations WHERE id = ${migration.id}`;
      if (applied) return;
      await tx.unsafe(migration.statements);
      await tx`INSERT INTO schema_migrations (id) VALUES (${migration.id})`;
    });
  }
}
