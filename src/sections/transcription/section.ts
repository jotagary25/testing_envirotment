/** What the Transcription section declares to the rest of the app: its name and the services whose keys it uses. */

import type { SectionTag } from "../../platform/http/contract.ts";
import type { ServiceDefinition } from "../../platform/keys/vault.ts";
import type { EngineId } from "./domain/engine.ts";

export const TRANSCRIPTION_SECTION: SectionTag = { id: "transcription", label: "Transcription" };

/** One service per engine; the service id is the engine id. */
export const TRANSCRIPTION_SERVICES: ReadonlyArray<ServiceDefinition & { id: EngineId }> = [
  { id: "assemblyai", name: "AssemblyAI", section: TRANSCRIPTION_SECTION, legacyVariable: "ASSEMBLYAI_API_KEY" },
  { id: "soniox", name: "Soniox", section: TRANSCRIPTION_SECTION, legacyVariable: "SONIOX_API_KEY" },
  { id: "elevenlabs", name: "ElevenLabs", section: TRANSCRIPTION_SECTION, legacyVariable: "ELEVENLABS_API_KEY" },
  { id: "gemini", name: "Gemini", section: TRANSCRIPTION_SECTION, legacyVariable: "GEMINI_API_KEY" },
];
