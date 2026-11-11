import { expect, test } from "bun:test";
import { readMediaDuration } from "./media-duration.ts";

const recording = new File(["media"], "standup.mp4", { type: "video/mp4" });

/** A media element that never decodes anything; the test fires its events by hand. */
function mediaElement(durationSeconds: number) {
  const element = document.createElement("video");
  Object.defineProperty(element, "duration", { value: durationSeconds });
  return element;
}

test("reads the duration from the file's metadata, in milliseconds", async () => {
  const element = mediaElement(2820.5);

  const reading = readMediaDuration(recording, () => element);
  element.dispatchEvent(new Event("loadedmetadata"));

  expect(await reading).toBe(2_820_500);
});

test("answers null when the browser cannot decode the file", async () => {
  const element = mediaElement(Number.NaN);

  const reading = readMediaDuration(recording, () => element);
  element.dispatchEvent(new Event("error"));

  expect(await reading).toBeNull();
});

test("answers null when the metadata carries no usable duration", async () => {
  const element = mediaElement(Number.POSITIVE_INFINITY);

  const reading = readMediaDuration(recording, () => element);
  element.dispatchEvent(new Event("loadedmetadata"));

  expect(await reading).toBeNull();
});
