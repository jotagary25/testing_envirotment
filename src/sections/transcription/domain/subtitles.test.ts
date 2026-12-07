import { describe, expect, test } from "bun:test";
import { buildCues, renderWebVtt } from "./subtitles.ts";

const word = (text: string, startMs: number, endMs: number) => ({ text, startMs, endMs });

describe("buildCues", () => {
  test("word timings split a long turn into short cues that start and end on real words", () => {
    const words = "uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciséis diecisiete dieciocho"
      .split(" ")
      .map((text, index) => word(text, index * 1_000, index * 1_000 + 800));
    const cues = buildCues(
      [{ speaker: "A", startMs: 0, endMs: 17_800, text: words.map(w => w.text).join(" "), words }],
      { A: "Gary" },
    );

    expect(cues.length).toBeGreaterThan(1);
    expect(cues.every(cue => cue.text.length <= 84 + "Gary: ".length)).toBe(true);
    expect(cues[0]!.startMs).toBe(0);
    expect(cues[0]!.text.startsWith("Gary: uno dos")).toBe(true);
    expect(cues[1]!.text.startsWith("Gary:")).toBe(false);
    expect(cues[1]!.startMs).toBe(words.find(w => cues[1]!.text.startsWith(w.text))!.startMs);
    expect(cues.at(-1)!.endMs).toBe(17_800);
    expect(cues.map(cue => cue.text.replace("Gary: ", "")).join(" ")).toBe(words.map(w => w.text).join(" "));
  });

  test("a sentence end closes the cue once it is long enough to read", () => {
    const text = "Primero revisamos el plan de despliegue con todo el equipo. Luego vemos la migración.";
    const words = text.split(" ").map((piece, index) => word(piece, index * 500, index * 500 + 400));

    const cues = buildCues([{ speaker: "B", startMs: 0, endMs: 7_000, text, words }], {});

    expect(cues.map(cue => cue.text)).toEqual([
      "Speaker B: Primero revisamos el plan de despliegue con todo el equipo.",
      "Luego vemos la migración.",
    ]);
  });

  test("a long pause inside a turn starts a new cue, so a subtitle does not linger over silence", () => {
    const words = [word("Hola", 0, 400), word("a", 450, 500), word("todos.", 500, 1_500), word("Seguimos", 6_500, 7_000), word("ya.", 7_000, 7_400)];

    const cues = buildCues([{ speaker: "A", startMs: 0, endMs: 7_400, text: "Hola a todos. Seguimos ya.", words }], { A: "Gary" });

    expect(cues).toEqual([
      { startMs: 0, endMs: 1_500, text: "Gary: Hola a todos." },
      { startMs: 6_500, endMs: 7_400, text: "Seguimos ya." },
    ]);
  });

  test("without word timings the turn is split by length and timed in proportion to the text", () => {
    const text = `${"palabra ".repeat(30).trim()}.`;

    const cues = buildCues([{ speaker: "A", startMs: 10_000, endMs: 40_000, text }], { A: "Gary" });

    expect(cues.length).toBeGreaterThan(2);
    expect(cues[0]!.startMs).toBe(10_000);
    expect(cues.at(-1)!.endMs).toBe(40_000);
    for (let index = 1; index < cues.length; index++) {
      expect(cues[index]!.startMs).toBe(cues[index - 1]!.endMs);
      expect(cues[index]!.endMs).toBeGreaterThan(cues[index]!.startMs);
    }
    expect(cues.map(cue => cue.text.replace("Gary: ", "")).join(" ")).toBe(text);
  });

  test("each new turn is announced with the speaker's current name", () => {
    const cues = buildCues(
      [
        { speaker: "A", startMs: 0, endMs: 2_000, text: "Buenos días." },
        { speaker: "B", startMs: 2_000, endMs: 4_000, text: "Hola." },
      ],
      { A: "Gary" },
    );

    expect(cues.map(cue => cue.text)).toEqual(["Gary: Buenos días.", "Speaker B: Hola."]);
  });
});

describe("renderWebVtt", () => {
  test("writes a WebVTT file with escaped text and well-formed timings", () => {
    const vtt = renderWebVtt([
      { startMs: 5_000, endMs: 9_500, text: "Gary: a < b & c --> d" },
      { startMs: 3_661_250, endMs: 3_661_250, text: "Fin." },
    ]);

    expect(vtt.startsWith("WEBVTT\n\n")).toBe(true);
    expect(vtt).toContain("00:00:05.000 --> 00:00:09.500\nGary: a &lt; b &amp; c --&gt; d\n");
    expect(vtt).toContain("01:01:01.250 --> 01:01:01.750\nFin.\n");
  });
});
