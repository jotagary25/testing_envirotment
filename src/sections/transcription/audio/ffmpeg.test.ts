import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AudioExtractionError, extractAudio, probeDurationMs } from "./ffmpeg.ts";

let dir: string;

async function makeMedia(path: string, withAudio: boolean) {
  const args = ["ffmpeg", "-nostdin", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=duration=2:size=160x120:rate=10"];
  if (withAudio) args.push("-f", "lavfi", "-i", "sine=frequency=440:duration=2:sample_rate=44100", "-ac", "2");
  const exit = await Bun.spawn([...args, path], { stderr: "ignore" }).exited;
  if (exit !== 0) throw new Error("could not generate test media");
}

async function probeStreams(path: string) {
  const probe = Bun.spawn(["ffprobe", "-v", "error", "-show_streams", "-of", "json", path], { stdout: "pipe" });
  return (JSON.parse(await new Response(probe.stdout).text()) as { streams: Array<Record<string, unknown>> }).streams;
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "transcriptor-audio-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("extractAudio", () => {
  test("a video becomes a single mono 16 kHz audio track", async () => {
    const video = join(dir, "meeting.mp4");
    await makeMedia(video, true);

    const audio = await extractAudio(video, join(dir, "meeting.mp3"));

    const streams = await probeStreams(audio);
    expect(streams).toHaveLength(1);
    expect(streams[0]).toMatchObject({ codec_type: "audio", channels: 1, sample_rate: "16000" });
  });

  test("media without an audio track is rejected", async () => {
    const silent = join(dir, "silent.mp4");
    await makeMedia(silent, false);

    await expect(extractAudio(silent, join(dir, "silent.mp3"))).rejects.toThrow(AudioExtractionError);
    await expect(extractAudio(silent, join(dir, "silent.mp3"))).rejects.toThrow("silent.mp4");
  });

  test("a missing media file is rejected", async () => {
    await expect(extractAudio(join(dir, "nope.mp4"), join(dir, "nope.mp3"))).rejects.toThrow("nope.mp4");
  });
});

describe("probeDurationMs", () => {
  test("reports the duration of a recording", async () => {
    const video = join(dir, "timed.mp4");
    await makeMedia(video, true);

    const duration = await probeDurationMs(video);

    expect(duration).toBeGreaterThan(1_800);
    expect(duration).toBeLessThan(2_300);
  });

  test("a file that is not media is rejected", async () => {
    const text = join(dir, "notes.txt");
    await Bun.write(text, "not a recording");

    await expect(probeDurationMs(text)).rejects.toThrow(AudioExtractionError);
  });
});
