/**
 * Holds back sign-in attempts after repeated failures, so a password cannot be
 * guessed by trying many. Counts are kept in memory: they start again when the
 * app restarts, and they are per app instance.
 *
 * Two limits apply: one per client address, and one over all addresses, which
 * still works when guesses come from many addresses or when every request
 * arrives from the same address because the app sits behind a proxy.
 */

export interface SignInLimiterOptions {
  /** Failures one address may have inside the window before it is held back. */
  maxFailures?: number;
  /** Failures all addresses together may have inside the window before everyone is held back. */
  maxFailuresOverall?: number;
  windowMs?: number;
  now?: () => number;
}

export interface SignInLimiter {
  /** Milliseconds this address must wait before trying again; 0 when it may try now. */
  retryAfterMs(address: string | null): number;
  recordFailure(address: string | null): void;
  recordSuccess(address: string | null): void;
}

/** Addresses remembered at most; beyond this the overall limit is what protects. */
const MAX_TRACKED_ADDRESSES = 10_000;
const UNKNOWN_ADDRESS = "(unknown)";

export function createSignInLimiter(options: SignInLimiterOptions = {}): SignInLimiter {
  const maxFailures = options.maxFailures ?? 5;
  const maxFailuresOverall = options.maxFailuresOverall ?? 50;
  const windowMs = options.windowMs ?? 15 * 60 * 1000;
  const now = options.now ?? Date.now;

  const byAddress = new Map<string, number[]>();
  let overall: number[] = [];

  const recent = (failures: readonly number[]) => failures.filter(at => at > now() - windowMs);

  /** With the limit reached, the wait ends when the oldest counted failure leaves the window. */
  function waitFor(failures: readonly number[], limit: number): number {
    if (failures.length < limit) return 0;
    const oldestCounted = failures[failures.length - limit]!;
    return Math.max(oldestCounted + windowMs - now(), 0);
  }

  function prune(): void {
    overall = recent(overall);
    for (const [address, failures] of byAddress) {
      const kept = recent(failures);
      if (kept.length === 0) byAddress.delete(address);
      else byAddress.set(address, kept);
    }
  }

  return {
    retryAfterMs(address) {
      prune();
      const own = byAddress.get(address ?? UNKNOWN_ADDRESS) ?? [];
      return Math.max(waitFor(own, maxFailures), waitFor(overall, maxFailuresOverall));
    },

    recordFailure(address) {
      prune();
      overall.push(now());
      const key = address ?? UNKNOWN_ADDRESS;
      if (!byAddress.has(key) && byAddress.size >= MAX_TRACKED_ADDRESSES) return;
      byAddress.set(key, [...(byAddress.get(key) ?? []), now()]);
    },

    recordSuccess(address) {
      byAddress.delete(address ?? UNKNOWN_ADDRESS);
    },
  };
}
