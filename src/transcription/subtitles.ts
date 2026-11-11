/**
 * Subtitles for playing a recording: short cues built from the transcript.
 *
 * A diarized turn can last a minute, which is unreadable as one subtitle, so
 * each turn is cut into cues of at most two lines. Cue times come from the
 * provider's word timings when they exist; otherwise they are estimated in
 * proportion to the text, which stays correct at the turn's start and end.
 */

import type { EngineUtterance, Word } from "./engine.ts";
import { displayName, type SpeakerNames } from "./transcript.ts";

export interface Cue {
  startMs: number;
  endMs: number;
  text: string;
}

/** Two lines of 42 characters, the usual limit for readable subtitles. */
const MAX_CUE_CHARS = 84;
/** A sentence end closes a cue only once the cue is at least one full line. */
const MIN_SENTENCE_CUE_CHARS = 42;
const MIN_CUE_MS = 500;
/** A silence longer than this ends the cue, so a subtitle does not stay on screen while nobody speaks. */
const MAX_PAUSE_MS = 2_000;

/** Cues for the whole transcript. The first cue of each turn starts with the speaker's current name. */
export function buildCues(utterances: readonly EngineUtterance[], names: SpeakerNames): Cue[] {
  const cues: Cue[] = [];
  for (const utterance of utterances) {
    const words = utterance.words && utterance.words.length > 0 ? utterance.words : estimateWords(utterance);
    const turn = groupIntoCues(words);
    const first = turn[0];
    if (!first) continue;
    first.text = `${displayName(names, utterance.speaker)}: ${first.text}`;
    cues.push(...turn);
  }
  return cues;
}

function groupIntoCues(words: readonly Word[]): Cue[] {
  const cues: Cue[] = [];
  let current: Word[] = [];
  let length = 0;
  const flush = () => {
    const first = current[0];
    const last = current.at(-1);
    if (first && last) {
      cues.push({ startMs: first.startMs, endMs: last.endMs, text: current.map(word => word.text.trim()).join(" ") });
    }
    current = [];
    length = 0;
  };
  for (const word of words) {
    const text = word.text.trim();
    if (!text) continue;
    const previous = current.at(-1);
    if (previous && (length + 1 + text.length > MAX_CUE_CHARS || word.startMs - previous.endMs > MAX_PAUSE_MS)) flush();
    length += (current.length > 0 ? 1 : 0) + text.length;
    current.push(word);
    if (/[.?!…]$/.test(text) && length >= MIN_SENTENCE_CUE_CHARS) flush();
  }
  flush();
  return cues;
}

/** Without word timings, give each word a share of the turn in proportion to where it sits in the text. */
function estimateWords(utterance: EngineUtterance): Word[] {
  const span = utterance.endMs - utterance.startMs;
  const total = utterance.text.length || 1;
  const pieces = [...utterance.text.matchAll(/\S+/g)];
  const startOf = (index: number) => {
    const piece = pieces[index];
    return piece ? Math.round(utterance.startMs + (span * piece.index) / total) : utterance.endMs;
  };
  return pieces.map((piece, index) => ({ text: piece[0], startMs: startOf(index), endMs: startOf(index + 1) }));
}

function timestamp(milliseconds: number): string {
  const pad = (value: number, size = 2) => String(value).padStart(size, "0");
  const seconds = Math.floor(milliseconds / 1000);
  return `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor((seconds % 3600) / 60))}:${pad(seconds % 60)}.${pad(milliseconds % 1000, 3)}`;
}

function escapeCueText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function renderWebVtt(cues: readonly Cue[]): string {
  const blocks = cues.map(cue => {
    const endMs = Math.max(cue.endMs, cue.startMs + MIN_CUE_MS);
    return `${timestamp(cue.startMs)} --> ${timestamp(endMs)}\n${escapeCueText(cue.text)}\n`;
  });
  return `WEBVTT\n\n${blocks.join("\n")}`;
}
