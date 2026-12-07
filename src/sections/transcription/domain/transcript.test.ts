import { describe, expect, test } from "bun:test";
import {
  UnknownSpeakerError,
  displayName,
  formatTimestamp,
  nameSpeakers,
  renderMarkdown,
  speakerLabels,
  summarizeSpeakers,
  type Utterance,
} from "./transcript.ts";

const utterances: Utterance[] = [
  { speaker: "A", startMs: 0, endMs: 4_000, text: "Buenos días a todos." },
  { speaker: "B", startMs: 4_000, endMs: 5_000, text: "Hola." },
  { speaker: "A", startMs: 5_000, endMs: 15_000, text: "Hoy revisamos el plan de despliegue." },
  { speaker: "B", startMs: 3_661_000, endMs: 3_667_000, text: "Tengo dudas sobre la migración." },
];

describe("speaker naming", () => {
  test("labels are listed in order of first appearance", () => {
    expect(speakerLabels(utterances)).toEqual(["A", "B"]);
  });

  test("an unnamed speaker is shown by its label", () => {
    expect(displayName({}, "A")).toBe("Speaker A");
    expect(displayName({ A: "Gary" }, "A")).toBe("Gary");
  });

  test("naming merges into the existing names and trims them", () => {
    expect(nameSpeakers(["A", "B"], { A: "Gary" }, { B: "  María López " })).toEqual({ A: "Gary", B: "María López" });
  });

  test("a blank name removes the name", () => {
    expect(nameSpeakers(["A", "B"], { A: "Gary", B: "María" }, { A: "  " })).toEqual({ B: "María" });
  });

  test("an unknown label is rejected and names the valid ones", () => {
    expect(() => nameSpeakers(["A", "B"], {}, { A: "Gary", Z: "Nobody" })).toThrow(UnknownSpeakerError);
    expect(() => nameSpeakers(["A", "B"], {}, { Z: "Nobody" })).toThrow("Labels in this transcript: A, B");
  });
});

describe("speaker summaries", () => {
  test("report turns, talk time and the longest quotes in chronological order", () => {
    const [first, second] = summarizeSpeakers(utterances, { B: "María" }, 1);

    expect(first).toEqual({
      label: "A",
      name: null,
      turns: 2,
      talkMs: 14_000,
      samples: [utterances[2]!],
    });
    expect(second).toMatchObject({ label: "B", name: "María", turns: 2, talkMs: 7_000 });
    expect(second!.samples).toEqual([utterances[3]!]);
  });
});

describe("markdown", () => {
  test("timestamps are rendered as hours, minutes and seconds", () => {
    expect(formatTimestamp(3_725_000)).toBe("01:02:05");
  });

  test("lists every utterance in order with time and speaker", () => {
    const markdown = renderMarkdown({
      title: "weekly sync.mp4",
      engine: "AssemblyAI",
      language: "es",
      durationMs: 3_725_000,
      utterances,
      speakerNames: { A: "Gary" },
    });

    expect(markdown.startsWith("# weekly sync.mp4\n")).toBe(true);
    expect(markdown).toContain("- Duration: 01:02:05");
    expect(markdown).toContain("- Speakers: Gary, Speaker B");
    const first = markdown.indexOf("**[00:00:00] Gary:** Buenos días a todos.");
    const last = markdown.indexOf("**[01:01:01] Speaker B:** Tengo dudas sobre la migración.");
    expect(first).toBeGreaterThan(-1);
    expect(last).toBeGreaterThan(first);
  });
});
