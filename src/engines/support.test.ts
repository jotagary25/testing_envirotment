import { describe, expect, test } from "bun:test";
import { JobNotReadyError, TranscriptionError } from "../transcription/engine.ts";
import { TransientError, providerJson, waitForJob } from "./support.ts";

const noSleep = async () => {};

function scripted<T>(steps: Array<T | undefined | Error>) {
  let calls = 0;
  const attempt = async () => {
    const step = steps[calls++];
    if (step instanceof Error) throw step;
    return step;
  };
  return { attempt, calls: () => calls };
}

describe("waitForJob", () => {
  test("keeps polling until the job is ready", async () => {
    const job = scripted([undefined, undefined, { done: true }]);

    expect(await waitForJob("j-1", "Acme", job.attempt, { sleep: noSleep })).toEqual({ done: true });
    expect(job.calls()).toBe(3);
  });

  test("survives transient failures as long as they are not consecutive enough", async () => {
    const job = scripted([new TransientError("503"), new TransientError("timeout"), undefined, new TransientError("429"), "ready"]);

    expect(await waitForJob("j-1", "Acme", job.attempt, { sleep: noSleep, maxConsecutiveFailures: 3 })).toBe("ready");
  });

  test("gives up after repeated failures and names the job", async () => {
    const job = scripted([new TransientError("503"), new TransientError("offline"), new TransientError("503")]);

    const error = await waitForJob("j-1", "Acme", job.attempt, { sleep: noSleep, maxConsecutiveFailures: 3 }).catch(e => e);

    expect(error).toBeInstanceOf(JobNotReadyError);
    expect(error.jobId).toBe("j-1");
    expect(error.message).toContain("j-1");
    expect(job.calls()).toBe(3);
  });

  test("stops at the maximum wait and names the job", async () => {
    const job = scripted([undefined, undefined, undefined, undefined]);

    const error = await waitForJob("j-1", "Acme", job.attempt, { sleep: noSleep, pollMs: 5_000, maxWaitMs: 10_000 }).catch(e => e);

    expect(error).toBeInstanceOf(JobNotReadyError);
    expect(job.calls()).toBe(3);
  });

  test("a definitive failure is not retried", async () => {
    const job = scripted([new TranscriptionError("Audio is too short")]);

    const error = await waitForJob("j-1", "Acme", job.attempt, { sleep: noSleep }).catch(e => e);

    expect(error).not.toBeInstanceOf(JobNotReadyError);
    expect(error.message).toBe("Audio is too short");
    expect(job.calls()).toBe(1);
  });
});

describe("providerJson", () => {
  const respond = (response: Response | Error) => (async () => {
    if (response instanceof Error) throw response;
    return response;
  }) as unknown as typeof fetch;

  test("returns the parsed body of a successful answer", async () => {
    const body = await providerJson(respond(Response.json({ id: "j-1" })), "Acme", "https://api.acme.test/v1/jobs", {});

    expect(body).toEqual({ id: "j-1" });
  });

  test("a rejected key is reported with a hint and without the key", async () => {
    const call = providerJson(respond(new Response("Unauthorized", { status: 401 })), "Acme", "https://api.acme.test/v1/jobs", {
      headers: { authorization: "secret-key" },
    });

    const error = (await call.catch(e => e)) as TranscriptionError;
    expect(error).toBeInstanceOf(TranscriptionError);
    expect(error).not.toBeInstanceOf(TransientError);
    expect(error.message).toContain("401");
    expect(error.message).toContain("API key");
    expect(error.message).not.toContain("secret-key");
  });

  test("rate limits, server errors and network failures are transient", async () => {
    for (const response of [new Response("slow down", { status: 429 }), new Response("boom", { status: 503 }), new Error("offline")]) {
      const error = await providerJson(respond(response), "Acme", "https://api.acme.test/v1/jobs", {}).catch(e => e);
      expect(error).toBeInstanceOf(TransientError);
    }
  });

  test("an answer that is not JSON is a definitive failure", async () => {
    const error = await providerJson(respond(new Response("<html>")), "Acme", "https://api.acme.test/v1/jobs", {}).catch(e => e);

    expect(error).toBeInstanceOf(TranscriptionError);
    expect(error).not.toBeInstanceOf(TransientError);
  });
});
