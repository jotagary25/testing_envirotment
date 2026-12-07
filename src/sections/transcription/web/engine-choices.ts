/**
 * Which engines can take a given recording, and which one is picked when the
 * user has not chosen. An engine is ruled out when its API key is missing or
 * when its limit is shorter than the recording; recordings are never split.
 */

import type { EngineId, EngineOption } from "../http/contract.ts";
import { formatDuration } from "./format.ts";

const PREFERRED_ENGINE: EngineId = "assemblyai";

export interface EngineChoice {
  engine: EngineOption;
  /** Why the engine cannot be selected, or null when it can. */
  unavailableReason: string | null;
}

/** `recordingDurationMs` is null when no file is chosen or its duration could not be read. */
export function engineChoices(engines: readonly EngineOption[], recordingDurationMs: number | null): EngineChoice[] {
  return engines.map(engine => ({ engine, unavailableReason: unavailableReason(engine, recordingDurationMs) }));
}

function unavailableReason(engine: EngineOption, recordingDurationMs: number | null): string | null {
  if (!engine.configured) return "API key missing";
  if (recordingDurationMs !== null && recordingDurationMs > engine.maxDurationMs) {
    return `Limited to ${formatDuration(engine.maxDurationMs)}; this recording is ${formatDuration(recordingDurationMs)}`;
  }
  return null;
}

/**
 * The user's engine while it can still be selected; otherwise AssemblyAI,
 * otherwise the first engine that can be selected.
 */
export function selectedEngine(choices: readonly EngineChoice[], chosen: EngineId | null): EngineOption | null {
  const selectable = choices.filter(choice => choice.unavailableReason === null).map(choice => choice.engine);
  return (
    selectable.find(engine => engine.id === chosen) ??
    selectable.find(engine => engine.id === PREFERRED_ENGINE) ??
    selectable[0] ??
    null
  );
}
