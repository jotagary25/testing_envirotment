import { describe, expect, test } from "bun:test";
import { createSignInLimiter } from "./sign-in-limit.ts";

const MINUTE = 60_000;

function limiterAt(start = 0) {
  let now = start;
  const limiter = createSignInLimiter({ maxFailures: 3, maxFailuresOverall: 5, windowMs: 15 * MINUTE, now: () => now });
  return { limiter, advance: (ms: number) => void (now += ms) };
}

describe("limiting failed sign-ins", () => {
  test("an address is held back once it reaches the limit, until its oldest failure leaves the window", () => {
    const { limiter, advance } = limiterAt();
    limiter.recordFailure("10.0.0.1");
    advance(MINUTE);
    limiter.recordFailure("10.0.0.1");
    expect(limiter.retryAfterMs("10.0.0.1")).toBe(0);

    limiter.recordFailure("10.0.0.1");

    expect(limiter.retryAfterMs("10.0.0.1")).toBe(14 * MINUTE);
    advance(14 * MINUTE);
    expect(limiter.retryAfterMs("10.0.0.1")).toBe(0);
  });

  test("other addresses are not held back by one address's failures", () => {
    const { limiter } = limiterAt();
    for (let attempt = 0; attempt < 3; attempt += 1) limiter.recordFailure("10.0.0.1");

    expect(limiter.retryAfterMs("10.0.0.2")).toBe(0);
  });

  test("a successful sign-in clears that address's failures", () => {
    const { limiter } = limiterAt();
    limiter.recordFailure("10.0.0.1");
    limiter.recordFailure("10.0.0.1");

    limiter.recordSuccess("10.0.0.1");
    limiter.recordFailure("10.0.0.1");

    expect(limiter.retryAfterMs("10.0.0.1")).toBe(0);
  });

  test("failures spread over many addresses hold everyone back once the overall limit is reached", () => {
    const { limiter, advance } = limiterAt();
    for (let index = 0; index < 5; index += 1) limiter.recordFailure(`10.0.0.${index}`);

    expect(limiter.retryAfterMs("192.168.1.9")).toBe(15 * MINUTE);
    advance(15 * MINUTE);
    expect(limiter.retryAfterMs("192.168.1.9")).toBe(0);
  });

  test("requests without a known address share one bucket", () => {
    const { limiter } = limiterAt();
    for (let attempt = 0; attempt < 3; attempt += 1) limiter.recordFailure(null);

    expect(limiter.retryAfterMs(null)).toBeGreaterThan(0);
    expect(limiter.retryAfterMs("10.0.0.1")).toBe(0);
  });
});
