/**
 * A stand-in engine for verifying the whole flow without spending API credit.
 * It is only registered when ENABLE_DEMO_ENGINE=1 and never contacts a provider.
 */

import type { EngineDescription, EngineResult, TranscriptionEngine } from "../transcription/engine.ts";

const CANNED = {
  duration_ms: 21_000,
  utterances: [
    { speaker: "A", start_ms: 0, end_ms: 4_000, text: "Buenos días a todos, empezamos la reunión." },
    { speaker: "B", start_ms: 4_000, end_ms: 9_000, text: "Hola, tengo dudas sobre la migración de la base de datos." },
    { speaker: "A", start_ms: 9_000, end_ms: 15_000, text: "Las revisamos al final, primero el plan de despliegue." },
    { speaker: "C", start_ms: 15_000, end_ms: 21_000, text: "De acuerdo, yo presento el estado de las pruebas." },
  ],
};

export class DemoEngine implements TranscriptionEngine {
  readonly description: EngineDescription = {
    id: "demo",
    label: "Demo (canned transcript)",
    maxDurationMs: 10 * 60 * 60 * 1000,
    pricePerHourUsd: 0,
    supportsNameMatching: true,
  };

  readonly #delayMs: number;

  constructor(options: { delayMs?: number } = {}) {
    this.#delayMs = options.delayMs ?? 2_000;
  }

  async submit(): Promise<string> {
    return `demo-${crypto.randomUUID()}`;
  }

  async fetch(): Promise<unknown> {
    await Bun.sleep(this.#delayMs);
    return CANNED;
  }

  parse(raw: unknown): EngineResult {
    const response = raw as typeof CANNED;
    return {
      utterances: response.utterances.map(item => ({
        speaker: item.speaker,
        startMs: item.start_ms,
        endMs: item.end_ms,
        text: item.text,
      })),
      durationMs: response.duration_ms,
    };
  }

  /** Assigns the participants to the labels in order, so the naming flow can be exercised. */
  async identifySpeakers(_jobId: string, participants: readonly string[]): Promise<Record<string, string>> {
    const labels = [...new Set(CANNED.utterances.map(item => item.speaker))];
    return Object.fromEntries(participants.slice(0, labels.length).map((name, index) => [labels[index]!, name]));
  }
}
