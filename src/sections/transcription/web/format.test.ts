import { expect, test } from "bun:test";
import { formatDuration, formatPricePerHour } from "./format.ts";

test("a duration is written with the units it needs", () => {
  expect(formatDuration(4_000)).toBe("4 s");
  expect(formatDuration(30 * 60_000)).toBe("30 min");
  expect(formatDuration(47 * 60_000 + 12_000)).toBe("47 min 12 s");
  expect(formatDuration(10 * 3_600_000)).toBe("10 h");
  expect(formatDuration(3_725_000)).toBe("1 h 2 min");
  expect(formatDuration(0)).toBe("0 s");
});

test("a duration just over a whole minute does not read as that minute", () => {
  expect(formatDuration(30 * 60_000 + 400)).toBe("30 min 1 s");
});

test("a price is written per hour in dollars", () => {
  expect(formatPricePerHour(0.15)).toBe("$0.15/hour");
  expect(formatPricePerHour(0)).toBe("$0.00/hour");
});
