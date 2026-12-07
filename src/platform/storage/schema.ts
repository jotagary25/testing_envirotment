/** The tables every section shares: users and sessions, the activity log and the service keys. */

import type { Migration } from "./migrations.ts";

export const PLATFORM_MIGRATIONS: readonly Migration[] = [
  {
    id: "platform_001_users_and_sessions",
    statements: `
      CREATE TABLE users (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        username text NOT NULL UNIQUE,
        role text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE sessions (
        token_hash text PRIMARY KEY,
        user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        credential text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL
      );
      CREATE INDEX sessions_expires_at ON sessions (expires_at);
    `,
  },
  {
    id: "platform_002_activity_log",
    statements: `
      CREATE TABLE activity_log (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        at timestamptz NOT NULL DEFAULT now(),
        user_id uuid REFERENCES users (id) ON DELETE SET NULL,
        username text,
        action text NOT NULL,
        section text,
        target text,
        details jsonb NOT NULL DEFAULT '{}',
        address text
      );
      CREATE INDEX activity_log_at ON activity_log (at);
    `,
  },
  {
    id: "platform_003_service_keys",
    statements: `
      CREATE TABLE service_keys (
        service text PRIMARY KEY,
        name text NOT NULL,
        sections jsonb NOT NULL,
        position integer NOT NULL DEFAULT 0,
        secret text,
        updated_at timestamptz,
        updated_by text
      );
    `,
  },
  {
    id: "platform_004_known_devices",
    statements: `
      CREATE TABLE known_devices (
        token_hash text PRIMARY KEY,
        user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        created_at timestamptz NOT NULL DEFAULT now()
      );
    `,
  },
  {
    // A browser only counts as known under the password it signed in with. Rows from before
    // this column get an empty value, which no password matches: those browsers are forgotten.
    id: "platform_005_known_devices_credential",
    statements: `
      ALTER TABLE known_devices ADD COLUMN credential text NOT NULL DEFAULT '';
    `,
  },
];
