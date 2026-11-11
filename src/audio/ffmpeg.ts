/**
 * Extract the audio track of a recording into the shape the engines work best
 * with: mono 16 kHz MP3 at 128 kbps (AssemblyAI's documented recommendation).
 * The whole track is kept in one file: splitting it is what breaks speaker
 * attribution.
 */

import { basename } from "node:path";

/** Raised when a recording cannot be read or its audio cannot be extracted. */
export class AudioExtractionError extends Error {
  override name = "AudioExtractionError";
}

async function run(command: string[]): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  try {
    const process = Bun.spawn(command, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(process.stdout).text(),
      new Response(process.stderr).text(),
      process.exited,
    ]);
    return { exitCode, stdout, stderr };
  } catch (error) {
    throw new AudioExtractionError(`${command[0]} is not installed or not on PATH`, { cause: error });
  }
}

function lastLine(text: string): string {
  return text.trim().split("\n").at(-1) || "unknown error";
}

export async function extractAudio(mediaPath: string, destination: string): Promise<string> {
  if (!(await Bun.file(mediaPath).exists())) {
    throw new AudioExtractionError(`Media file not found: ${basename(mediaPath)}`);
  }
  const result = await run([
    "ffmpeg", "-nostdin", "-y", "-loglevel", "error",
    "-i", mediaPath,
    "-vn",
    // Keeps timestamps aligned when a screen recording has gaps in its audio.
    "-af", "aresample=async=1",
    "-ac", "1",
    "-ar", "16000",
    "-c:a", "libmp3lame",
    "-b:a", "128k",
    destination,
  ]);
  if (result.exitCode !== 0) {
    throw new AudioExtractionError(`ffmpeg could not extract audio from ${basename(mediaPath)}: ${lastLine(result.stderr)}`);
  }
  return destination;
}

export async function probeDurationMs(mediaPath: string): Promise<number> {
  const result = await run([
    "ffprobe", "-v", "error",
    "-show_entries", "format=duration",
    "-of", "csv=p=0",
    mediaPath,
  ]);
  const seconds = Number.parseFloat(result.stdout.trim());
  if (result.exitCode !== 0 || !Number.isFinite(seconds) || seconds <= 0) {
    throw new AudioExtractionError(`${basename(mediaPath)} is not a readable audio or video file`);
  }
  return Math.round(seconds * 1000);
}
