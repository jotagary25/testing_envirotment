import { SQL } from "bun";
import { describe, expect, test } from "bun:test";
import { ALL_MIGRATIONS } from "./migrations.ts";
import { PostgresAccountStore } from "./platform/auth/postgres-accounts.ts";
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
        "known_devices",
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

  test.skipIf(!url)("a database already in use keeps its data and the record of what was applied", async () => {
    const name = `in_use_${crypto.randomUUID().replaceAll("-", "")}`;
    const admin = new SQL(Object.assign(new URL(url!), { pathname: "/postgres" }).toString());
    await admin.unsafe(`CREATE DATABASE "${name}"`);
    const sql = new SQL(Object.assign(new URL(url!), { pathname: `/${name}` }).toString());
    try {
      // The database as the app left it before sign-in and service keys existed.
      await migrate(sql, ALL_MIGRATIONS.slice(0, 2));
      const [recording] = await sql`
        INSERT INTO recordings (filename, media_path, engine, language, participants, status, raw_response)
        VALUES ('reunión.mp4', '/m/reunion.mp4', 'assemblyai', 'es', '["Gary"]'::jsonb, 'completed', '{"id":"job-1"}'::jsonb)
        RETURNING id`;
      await sql`INSERT INTO utterances (recording_id, position, speaker_label, start_ms, end_ms, text) VALUES (${recording.id}, 0, 'A', 0, 900, 'Hola.')`;
      await sql`INSERT INTO speaker_names (recording_id, label, name) VALUES (${recording.id}, 'A', 'Gary')`;
      const snapshot = async () =>
        JSON.stringify([
          await sql`SELECT * FROM recordings ORDER BY seq`,
          await sql`SELECT * FROM utterances ORDER BY recording_id, position`,
          await sql`SELECT * FROM speaker_names ORDER BY recording_id, label`,
          await sql`SELECT * FROM schema_migrations WHERE id IN ('001_recordings', '002_decode_json_text_columns') ORDER BY id`,
        ]);
      const before = await snapshot();

      await migrate(sql, ALL_MIGRATIONS);

      expect(await snapshot()).toBe(before);
      const [applied] = await sql`SELECT count(*)::int AS count FROM schema_migrations`;
      expect(applied).toEqual({ count: ALL_MIGRATIONS.length });
    } finally {
      await sql.close();
      await admin.unsafe(`DROP DATABASE "${name}"`);
      await admin.close();
    }
  });

  test.skipIf(!url)("a database from before browsers were remembered keeps its rows and gains one table", async () => {
    const name = `before_devices_${crypto.randomUUID().replaceAll("-", "")}`;
    const admin = new SQL(Object.assign(new URL(url!), { pathname: "/postgres" }).toString());
    await admin.unsafe(`CREATE DATABASE "${name}"`);
    const sql = new SQL(Object.assign(new URL(url!), { pathname: `/${name}` }).toString());
    try {
      await migrate(sql, ALL_MIGRATIONS.filter(migration => !migration.id.startsWith("platform_004") && !migration.id.startsWith("platform_005")));
      const [user] = await sql`INSERT INTO users (username, role) VALUES ('gary', 'admin') RETURNING id`;
      await sql`INSERT INTO sessions (token_hash, user_id, credential, expires_at) VALUES ('hash', ${user.id}, 'c', now() + interval '1 day')`;
      await sql`INSERT INTO service_keys (service, name, sections, secret) VALUES ('soniox', 'Soniox', '[]'::jsonb, 'v1.a.b')`;
      await sql`INSERT INTO activity_log (action) VALUES ('session.signed_in')`;
      const snapshot = async () =>
        JSON.stringify([
          await sql`SELECT * FROM users`,
          await sql`SELECT * FROM sessions`,
          await sql`SELECT * FROM service_keys`,
          await sql`SELECT * FROM activity_log`,
          await sql`SELECT * FROM schema_migrations WHERE id NOT LIKE 'platform_004%' AND id NOT LIKE 'platform_005%' ORDER BY id`,
        ]);
      const before = await snapshot();

      await migrate(sql, ALL_MIGRATIONS);

      expect(await snapshot()).toBe(before);
      const [devices] = await sql`SELECT count(*)::int AS count FROM known_devices`;
      expect(devices).toEqual({ count: 0 });
    } finally {
      await sql.close();
      await admin.unsafe(`DROP DATABASE "${name}"`);
      await admin.close();
    }
  });

  test.skipIf(!url)("a database that remembered browsers before they were tied to the password gains the column and forgets them", async () => {
    const name = `devices_v1_${crypto.randomUUID().replaceAll("-", "")}`;
    const admin = new SQL(Object.assign(new URL(url!), { pathname: "/postgres" }).toString());
    await admin.unsafe(`CREATE DATABASE "${name}"`);
    const sql = new SQL(Object.assign(new URL(url!), { pathname: `/${name}` }).toString());
    try {
      const upToFirstForm = ALL_MIGRATIONS.slice(0, ALL_MIGRATIONS.findIndex(migration => migration.id === "platform_004_known_devices") + 1);
      await migrate(sql, upToFirstForm);
      const [user] = await sql`INSERT INTO users (username, role) VALUES ('gary', 'admin') RETURNING id`;
      await sql`INSERT INTO known_devices (token_hash, user_id) VALUES ('remembered-before', ${user.id})`;

      await migrate(sql, ALL_MIGRATIONS);

      const store = new PostgresAccountStore(sql);
      expect(await store.isKnownDevice("remembered-before", "any-fingerprint")).toBe(false);
      await store.rememberDevice("remembered-after", user.id, "fingerprint", new Date());
      expect(await store.isKnownDevice("remembered-after", "fingerprint")).toBe(true);
    } finally {
      await sql.close();
      await admin.unsafe(`DROP DATABASE "${name}"`);
      await admin.close();
    }
  });

  test("the migrations already applied keep their ids and their text", () => {
    const first = ALL_MIGRATIONS.find(migration => migration.id === "platform_004_known_devices")!;

    expect(first.statements).not.toContain("credential");
    expect(ALL_MIGRATIONS.at(-1)!.id).toBe("platform_005_known_devices_credential");
  });

  test.skipIf(!url)("several app instances starting together on an empty database all succeed", async () => {
    const name = `race_${crypto.randomUUID().replaceAll("-", "")}`;
    const admin = new SQL(Object.assign(new URL(url!), { pathname: "/postgres" }).toString());
    await admin.unsafe(`CREATE DATABASE "${name}"`);
    const address = Object.assign(new URL(url!), { pathname: `/${name}` }).toString();
    // One connection pool per instance, as separate processes would have.
    const instances = Array.from({ length: 6 }, () => new SQL(address));
    try {
      const outcomes = await Promise.allSettled(instances.map(sql => migrate(sql, ALL_MIGRATIONS)));

      expect(outcomes.map(outcome => (outcome.status === "rejected" ? String(outcome.reason) : "ok"))).toEqual(
        instances.map(() => "ok"),
      );
      const [applied] = await instances[0]!`SELECT count(*)::int AS count FROM schema_migrations`;
      expect(applied).toEqual({ count: ALL_MIGRATIONS.length });
    } finally {
      await Promise.all(instances.map(sql => sql.close()));
      await admin.unsafe(`DROP DATABASE "${name}"`);
      await admin.close();
    }
  });

  test("two migrations cannot share an id", async () => {
    const neverUsed = {} as SQL;

    await expect(migrate(neverUsed, [ALL_MIGRATIONS[0]!, ALL_MIGRATIONS[0]!])).rejects.toThrow(/share the id/);
  });

  test("the ids already applied to databases in use are still there, first and unchanged", () => {
    expect(ALL_MIGRATIONS.slice(0, 2).map(migration => migration.id)).toEqual(["001_recordings", "002_decode_json_text_columns"]);
  });
});
