/** Which engines exist, and which are usable given the configured API keys. */

import type { EngineOption } from "../http/contract.ts";
import type { EngineId, TranscriptionEngine } from "../transcription/engine.ts";
import { AssemblyAIEngine } from "./assemblyai.ts";
import { DemoEngine } from "./demo.ts";
import { ElevenLabsEngine } from "./elevenlabs.ts";
import { GeminiEngine } from "./gemini.ts";
import { SonioxEngine } from "./soniox.ts";

export interface EngineRegistry {
  /** Every engine in display order, with whether it can be used. */
  options(): EngineOption[];
  /** The engine, or undefined when it does not exist or is not configured. */
  get(id: EngineId): TranscriptionEngine | undefined;
  /** Interprets a stored response of that engine. Needs no API key, so it works for unconfigured engines too. */
  parser(id: EngineId): Pick<TranscriptionEngine, "parse"> | undefined;
}

type Environment = Record<string, string | undefined>;

export function createEngineRegistry(environment: Environment): EngineRegistry {
  const key = (name: string) => environment[name]?.trim() ?? "";
  const entries: Array<{ engine: TranscriptionEngine; configured: boolean }> = [
    { engine: new AssemblyAIEngine({ apiKey: key("ASSEMBLYAI_API_KEY") }), configured: key("ASSEMBLYAI_API_KEY") !== "" },
    { engine: new SonioxEngine({ apiKey: key("SONIOX_API_KEY") }), configured: key("SONIOX_API_KEY") !== "" },
    { engine: new ElevenLabsEngine({ apiKey: key("ELEVENLABS_API_KEY") }), configured: key("ELEVENLABS_API_KEY") !== "" },
    {
      // Gemini has no job to collect: every retry re-runs and re-bills the transcription, so retry very little.
      engine: new GeminiEngine({ apiKey: key("GEMINI_API_KEY"), polling: { maxConsecutiveFailures: 2 } }),
      configured: key("GEMINI_API_KEY") !== "",
    },
  ];
  if (environment.ENABLE_DEMO_ENGINE === "1") entries.push({ engine: new DemoEngine(), configured: true });

  return {
    options: () => entries.map(({ engine, configured }) => ({ ...engine.description, configured })),
    get: id => entries.find(({ engine, configured }) => configured && engine.description.id === id)?.engine,
    parser: id => entries.find(({ engine }) => engine.description.id === id)?.engine,
  };
}
