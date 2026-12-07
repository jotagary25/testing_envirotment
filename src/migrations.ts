/** Every table of the app, in the order it is created: each section's, then what all sections share. */

import type { Migration } from "./platform/storage/migrations.ts";
import { PLATFORM_MIGRATIONS } from "./platform/storage/schema.ts";
import { TRANSCRIPTION_MIGRATIONS } from "./sections/transcription/storage/postgres.ts";

export const ALL_MIGRATIONS: readonly Migration[] = [...TRANSCRIPTION_MIGRATIONS, ...PLATFORM_MIGRATIONS];
