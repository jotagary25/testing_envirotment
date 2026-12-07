import { SQL } from "bun";
import { describe, expect, test } from "bun:test";
import { ALL_MIGRATIONS } from "./migrations.ts";
import { migrate } from "./platform/storage/migrations.ts";

// Point TEST_DATABASE_URL at a disposable server: this test creates and drops a database of its own.
const url = process.env.TEST_DATABASE_URL;

describe("preparing a database", () => {
  test.skipIf(!url)("an empty database gets everything the app needs, and starting again changes nothing", async () => {
    const name = `empty_${crypto.randomUUID().replaceAll("-", "")}`;
    const admin = new SQL(Object.assign(new URL(url!), { pathname: "/postgres" }).toString());
    await admin.unsafe(`CREATE DATABASE "${name}"`);
    const sql = new SQL(Object.assign(new URL(url!), { pathname: `/${name}` }).toString());
    try {
      const tables = async () =>
        (await sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`).map(
          (row: { table_name: string }) => row.table_name,
        );
      expect(await tables()).toEqual([]);

      await migrate(sql, ALL_MIGRATIONS);
      // Two instances starting together must not trip over each other.
      await Promise.all([migrate(sql, ALL_MIGRATIONS), migrate(sql, ALL_MIGRATIONS)]);

      expect(await tables()).toEqual([
        "activity_log",
        "recordings",
        "schema_migrations",
        "service_keys",
        "sessions",
        "speaker_names",
        "users",
        "utterances",
      ]);
      const [applied] = await sql`SELECT count(*)::int AS count FROM schema_migrations`;
      expect(applied).toEqual({ count: ALL_MIGRATIONS.length });
    } finally {
      await sql.close();
      await admin.unsafe(`DROP DATABASE "${name}"`);
      await admin.close();
    }
  });

  test("two migrations cannot share an id", async () => {
    const neverUsed = {} as SQL;

    expect(migrate(neverUsed, [ALL_MIGRATIONS[0]!, ALL_MIGRATIONS[0]!])).rejects.toThrow(/share the id/);
  });

  test("the ids already applied to databases in use are still there, first and unchanged", () => {
    expect(ALL_MIGRATIONS.slice(0, 2).map(migration => migration.id)).toEqual(["001_recordings", "002_decode_json_text_columns"]);
  });
});
