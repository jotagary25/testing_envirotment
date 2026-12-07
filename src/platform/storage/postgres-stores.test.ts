import { SQL } from "bun";
import { afterAll, describe, test } from "bun:test";
import { PostgresActivityLog } from "../activity/postgres-activity-log.ts";
import { PostgresAccountStore } from "../auth/postgres-accounts.ts";
import { PostgresKeyStore } from "../keys/postgres-key-store.ts";
import { migrate } from "./migrations.ts";
import { PLATFORM_MIGRATIONS } from "./schema.ts";
import { describeAccountStore, describeActivityLog, describeKeyStore } from "./store-contracts.ts";

// Point TEST_DATABASE_URL at a disposable database: every test empties the platform's tables.
const url = process.env.TEST_DATABASE_URL;

if (!url) {
  describe("the platform's Postgres stores", () => {
    test.skip("need TEST_DATABASE_URL (a disposable database)", () => {});
  });
} else {
  const database = new URL(url).pathname.slice(1);
  const admin = new SQL(Object.assign(new URL(url), { pathname: "/postgres" }).toString());
  const [existing] = await admin`SELECT 1 FROM pg_database WHERE datname = ${database}`;
  if (!existing) await admin.unsafe(`CREATE DATABASE "${database}"`);
  await admin.close();

  const sql = new SQL(url);
  await migrate(sql, PLATFORM_MIGRATIONS);
  afterAll(() => sql.close());

  const emptied = async () => {
    await sql`TRUNCATE users, sessions, known_devices, activity_log, service_keys CASCADE`;
  };

  describeAccountStore("PostgresAccountStore", async () => {
    await emptied();
    return new PostgresAccountStore(sql);
  });

  describeActivityLog("PostgresActivityLog", async () => {
    await emptied();
    const user = await new PostgresAccountStore(sql).ensureUser("gary", "admin");
    return { log: new PostgresActivityLog(sql), userId: user.id };
  });

  describeKeyStore("PostgresKeyStore", async () => {
    await emptied();
    return new PostgresKeyStore(sql);
  });
}
