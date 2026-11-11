import { SQL } from "bun";
import { afterAll, describe, test } from "bun:test";
import { PostgresRecordingStore, migrate } from "./postgres.ts";
import { describeRecordingStore } from "./store-contract.ts";

// Point TEST_DATABASE_URL at a disposable database: every test empties its tables.
const url = process.env.TEST_DATABASE_URL;

if (!url) {
  describe("PostgresRecordingStore", () => {
    test.skip("needs TEST_DATABASE_URL (a disposable database)", () => {});
  });
} else {
  const database = new URL(url).pathname.slice(1);
  const admin = new SQL(Object.assign(new URL(url), { pathname: "/postgres" }).toString());
  const [existing] = await admin`SELECT 1 FROM pg_database WHERE datname = ${database}`;
  if (!existing) await admin.unsafe(`CREATE DATABASE "${database}"`);
  await admin.close();

  const sql = new SQL(url);
  await migrate(sql);
  afterAll(() => sql.close());

  describeRecordingStore("PostgresRecordingStore", async () => {
    await sql`TRUNCATE recordings CASCADE`;
    return new PostgresRecordingStore(sql);
  });
}
