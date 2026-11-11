/**
 * Shared behaviour for every engine adapter: one way to call a provider and
 * one way to wait for a paid job. Adapters must use these instead of writing
 * their own retry loop, so all engines fail and recover the same way.
 */

import { JobNotReadyError, TranscriptionError } from "../transcription/engine.ts";

/** A failure worth retrying: network error, rate limit or provider-side error. */
export class TransientError extends TranscriptionError {
  override name = "TransientError";
}

export interface PollingOptions {
  pollMs?: number;
  maxWaitMs?: number;
  maxConsecutiveFailures?: number;
  sleep?: (milliseconds: number) => Promise<void>;
}

const DEFAULT_POLL_MS = 5_000;
const DEFAULT_MAX_WAIT_MS = 3 * 60 * 60 * 1000;
const DEFAULT_MAX_CONSECUTIVE_FAILURES = 60;

/**
 * Poll until `attempt` returns the finished job.
 *
 * `attempt` returns `undefined` while the job is still running, throws
 * `TransientError` for a failure worth retrying, and throws any other error
 * for a definitive failure. A transient failure counts as "not ready yet": the
 * job is already paid for, so one bad poll must not throw it away.
 */
export async function waitForJob<T>(
  jobId: string,
  provider: string,
  attempt: () => Promise<T | undefined>,
  options: PollingOptions = {},
): Promise<T> {
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  const maxWaitMs = options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
  const maxConsecutiveFailures = options.maxConsecutiveFailures ?? DEFAULT_MAX_CONSECUTIVE_FAILURES;
  const sleep = options.sleep ?? ((milliseconds: number) => Bun.sleep(milliseconds));

  let waitedMs = 0;
  let failures = 0;
  for (;;) {
    try {
      const result = await attempt();
      if (result !== undefined) return result;
      failures = 0;
    } catch (error) {
      if (!(error instanceof TransientError)) throw error;
      failures += 1;
      if (failures >= maxConsecutiveFailures) {
        throw new JobNotReadyError(
          `${provider} could not be reached ${failures} times in a row while waiting for job ${jobId} (last: ${error.message})`,
          jobId,
        );
      }
    }
    if (waitedMs >= maxWaitMs) {
      throw new JobNotReadyError(
        `${provider} job ${jobId} was still not ready after ${Math.round(waitedMs / 1000)} seconds`,
        jobId,
      );
    }
    await sleep(pollMs);
    waitedMs += pollMs;
  }
}

/**
 * Call a provider and return its JSON body.
 *
 * Network failures, 429 and 5xx become `TransientError`; any other non-2xx
 * answer becomes a `TranscriptionError`. Request headers are never included in
 * an error message, so an API key cannot leak through it.
 */
export async function providerJson(
  fetchFn: typeof fetch,
  provider: string,
  url: string,
  init: RequestInit,
): Promise<unknown> {
  const path = new URL(url).pathname;
  let response: Response;
  try {
    response = await fetchFn(url, init);
  } catch (error) {
    throw new TransientError(`Could not reach ${provider}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (response.status === 429 || response.status >= 500) {
    throw new TransientError(`${provider} answered ${response.status} for ${path}`);
  }
  if (!response.ok) {
    const body = (await response.text()).slice(0, 300);
    const hint = response.status === 401 || response.status === 403 ? ` Check the ${provider} API key.` : "";
    throw new TranscriptionError(`${provider} answered ${response.status} for ${path}: ${body}.${hint}`);
  }
  try {
    return await response.json();
  } catch {
    throw new TranscriptionError(`${provider} answered ${path} with something that is not JSON`);
  }
}
