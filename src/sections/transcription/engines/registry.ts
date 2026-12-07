/** Which engines exist, and which are usable given the keys stored for them. */

import type { EngineOption } from "../http/contract.ts";
import type { EngineId, TranscriptionEngine } from "../domain/engine.ts";
import { AssemblyAIEngine } from "./assemblyai.ts";
import { DemoEngine } from "./demo.ts";
import { ElevenLabsEngine } from "./elevenlabs.ts";
import { GeminiEngine } from "./gemini.ts";
import { SonioxEngine } from "./soniox.ts";

export interface EngineRegistry {
  /** Every engine in display order, with whether it can be used. */
  options(): Promise<EngineOption[]>;
  /** The engine, or undefined when it does not exist or has no key. */
  get(id: EngineId): Promise<TranscriptionEngine | undefined>;
  /** Interprets a stored response of that engine. Needs no key, so it works for engines without one too. */
  parser(id: EngineId): Pick<TranscriptionEngine, "parse"> | undefined;
}

export interface EngineRegistryOptions {
  /** The stored key of an engine's service, or null. Asked whenever an engine is needed, so a changed key applies at once. */
  readKey(service: EngineId): Promise<string | null>;
  /** Adds the engine that returns a canned transcript. */
  demo: boolean;
}

interface Entry {
  /** Describes the engine and interprets its responses; holds no key. */
  keyless: TranscriptionEngine;
  create(apiKey: string): TranscriptionEngine;
}

const PROVIDERS: readonly Entry["create"][] = [
  apiKey => new AssemblyAIEngine({ apiKey }),
  apiKey => new SonioxEngine({ apiKey }),
  apiKey => new ElevenLabsEngine({ apiKey }),
  // Gemini has no job to collect: every retry re-runs and re-bills the transcription, so retry very little.
  apiKey => new GeminiEngine({ apiKey, polling: { maxConsecutiveFailures: 2 } }),
];

export function createEngineRegistry(options: EngineRegistryOptions): EngineRegistry {
  const entries: Entry[] = PROVIDERS.map(create => ({ keyless: create(""), create }));
  const demo = options.demo ? new DemoEngine() : undefined;
  // An engine is rebuilt only when its key changes: some keep what they are waiting for between calls.
  const built = new Map<EngineId, { key: string; engine: TranscriptionEngine }>();

  const entryOf = (id: EngineId) => entries.find(entry => entry.keyless.description.id === id);

  return {
    async options() {
      const providers = await Promise.all(
        entries.map(async ({ keyless }) => ({
          ...keyless.description,
          configured: (await options.readKey(keyless.description.id)) !== null,
        })),
      );
      return demo ? [...providers, { ...demo.description, configured: true }] : providers;
    },

    async get(id) {
      if (id === demo?.description.id) return demo;
      const entry = entryOf(id);
      const key = entry ? await options.readKey(id) : null;
      if (!entry || key === null) {
        built.delete(id);
        return undefined;
      }
      const current = built.get(id);
      if (current?.key === key) return current.engine;
      const engine = entry.create(key);
      built.set(id, { key, engine });
      return engine;
    },

    parser: id => (id === demo?.description.id ? demo : entryOf(id)?.keyless),
  };
}
