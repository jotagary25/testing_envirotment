/**
 * The transcript model: who said what, when, and what each speaker is called.
 *
 * Speaker labels ("A", "B") are stable identifiers assigned by diarization.
 * Names are a separate layer on top of them, so naming or renaming a speaker
 * never touches the transcribed text.
 */

export interface Utterance {
  speaker: string;
  startMs: number;
  endMs: number;
  text: string;
}

export type SpeakerNames = Record<string, string>;

export interface SpeakerSummary {
  label: string;
  name: string | null;
  turns: number;
  talkMs: number;
  samples: Utterance[];
}

/** Raised when a name is assigned to a label that is not in the transcript. */
export class UnknownSpeakerError extends Error {
  override name = "UnknownSpeakerError";
}

/** Speaker labels in order of first appearance. */
export function speakerLabels(utterances: readonly Utterance[]): string[] {
  return [...new Set(utterances.map(utterance => utterance.speaker))];
}

export function displayName(names: SpeakerNames, label: string): string {
  return names[label] || `Speaker ${label}`;
}

/**
 * Merge new names into the current ones. A blank name removes the name.
 * The whole request is rejected when any label is unknown.
 */
export function nameSpeakers(labels: readonly string[], current: SpeakerNames, names: SpeakerNames): SpeakerNames {
  const unknown = Object.keys(names).filter(label => !labels.includes(label));
  if (unknown.length > 0) {
    throw new UnknownSpeakerError(
      `Unknown speaker label(s): ${unknown.join(", ")}. Labels in this transcript: ${labels.join(", ")}.`,
    );
  }
  const merged: SpeakerNames = { ...current };
  for (const [label, name] of Object.entries(names)) {
    const trimmed = name.trim();
    if (trimmed) merged[label] = trimmed;
    else delete merged[label];
  }
  return merged;
}

/**
 * Per speaker: turns, talk time, and their longest quotes in chronological
 * order. The longest quotes are the ones that best reveal who is speaking.
 */
export function summarizeSpeakers(utterances: readonly Utterance[], names: SpeakerNames, samples = 3): SpeakerSummary[] {
  return speakerLabels(utterances).map(label => {
    const turns = utterances.filter(utterance => utterance.speaker === label);
    const longest = [...turns].sort((a, b) => b.text.length - a.text.length).slice(0, samples);
    return {
      label,
      name: names[label] ?? null,
      turns: turns.length,
      talkMs: turns.reduce((total, utterance) => total + (utterance.endMs - utterance.startMs), 0),
      samples: longest.sort((a, b) => a.startMs - b.startMs),
    };
  });
}

export function formatTimestamp(milliseconds: number): string {
  const seconds = Math.floor(milliseconds / 1000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor((seconds % 3600) / 60))}:${pad(seconds % 60)}`;
}

export interface MarkdownInput {
  title: string;
  engine: string;
  language: string;
  durationMs: number | null;
  utterances: readonly Utterance[];
  speakerNames: SpeakerNames;
}

export function renderMarkdown(input: MarkdownInput): string {
  const speakers = speakerLabels(input.utterances).map(label => displayName(input.speakerNames, label));
  const header = [`# ${input.title}`, ""];
  if (input.durationMs !== null) header.push(`- Duration: ${formatTimestamp(input.durationMs)}`);
  header.push(`- Language: ${input.language}`, `- Engine: ${input.engine}`, `- Speakers: ${speakers.join(", ")}`, "");
  const turns = input.utterances.map(
    utterance =>
      `**[${formatTimestamp(utterance.startMs)}] ${displayName(input.speakerNames, utterance.speaker)}:** ${utterance.text}\n`,
  );
  return [...header, ...turns].join("\n");
}
