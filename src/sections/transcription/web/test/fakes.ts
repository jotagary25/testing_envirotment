/**
 * Test doubles for the things the Transcription section reaches outside itself
 * for, besides the server (`src/web/test/fakes.ts`): the polling clock and the
 * browser's text tracks. Also the section's sample data.
 */

import type { EngineOption, RecordingDetail, RecordingSummary } from "../../http/contract.ts";
import type { Scheduler } from "../containers/usePolledResource.ts";
import type { ReadTextTrack, SubtitleTrack } from "../text-track.ts";

/**
 * A polling clock the test advances by hand. `running()` lists the interval
 * of every poll still scheduled, so a test can prove nothing is left behind.
 */
export function manualScheduler() {
  const polls = new Map<() => void, number>();

  const schedule: Scheduler = (callback, intervalMs) => {
    polls.set(callback, intervalMs);
    return () => polls.delete(callback);
  };

  return {
    schedule,
    running: () => [...polls.values()],
    tick: () => [...polls.keys()].forEach(poll => poll()),
  };
}

/**
 * Text tracks that keep the mode they are given, one per `<track>` element.
 * A track starts as the browser would start it: showing when it is the default.
 */
export function fakeTextTracks() {
  const tracks = new Map<HTMLTrackElement, SubtitleTrack>();

  const textTrackOf: ReadTextTrack = element => {
    let track = tracks.get(element);
    if (!track) {
      track = { mode: element.hasAttribute("default") ? "showing" : "disabled" };
      tracks.set(element, track);
    }
    return track;
  };

  return { textTrackOf, modeOf: (element: HTMLTrackElement) => textTrackOf(element).mode };
}

const MINUTE_MS = 60_000;
export const minutes = (count: number) => count * MINUTE_MS;

export function engine(overrides: Partial<EngineOption> = {}): EngineOption {
  return {
    id: "assemblyai",
    label: "AssemblyAI",
    maxDurationMs: minutes(600),
    pricePerHourUsd: 0.15,
    supportsNameMatching: true,
    configured: true,
    ...overrides,
  };
}

export const assemblyai = engine();
export const soniox = engine({ id: "soniox", label: "Soniox", pricePerHourUsd: 0.1, supportsNameMatching: false });
export const gemini = engine({
  id: "gemini",
  label: "Gemini Transcribe",
  maxDurationMs: minutes(30),
  pricePerHourUsd: 0.2,
  supportsNameMatching: false,
});

export function summary(overrides: Partial<RecordingSummary> = {}): RecordingSummary {
  return {
    id: "rec-1",
    filename: "standup.mp4",
    engine: "assemblyai",
    language: "es",
    status: "completed",
    durationMs: minutes(47),
    error: null,
    resumable: false,
    createdAt: "2026-11-11T15:00:00.000Z",
    ...overrides,
  };
}

export function detail(overrides: Partial<RecordingDetail> = {}): RecordingDetail {
  return {
    ...summary(),
    participants: [],
    speakers: [
      {
        label: "A",
        name: "Ana",
        turns: 2,
        talkMs: 9_000,
        samples: [{ speaker: "A", startMs: 5_000, endMs: 9_000, text: "Good morning everyone." }],
      },
      {
        label: "B",
        name: null,
        turns: 1,
        talkMs: 4_000,
        samples: [{ speaker: "B", startMs: 9_000, endMs: 13_000, text: "Morning, shall we start?" }],
      },
    ],
    utterances: [
      { speaker: "A", startMs: 5_000, endMs: 9_000, text: "Good morning everyone." },
      { speaker: "B", startMs: 9_000, endMs: 13_000, text: "Morning, shall we start?" },
      { speaker: "A", startMs: 3_725_000, endMs: 3_730_000, text: "That is all." },
    ],
    ...overrides,
  };
}
