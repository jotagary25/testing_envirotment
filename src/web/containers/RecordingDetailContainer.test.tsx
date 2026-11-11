import { describe, expect, test } from "bun:test";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { RecordingDetail } from "../../http/contract.ts";
import { createApiClient } from "../api/client.ts";
import { detail, fakeServer, manualScheduler } from "../test/fakes.ts";
import { RecordingDetailContainer } from "./RecordingDetailContainer.tsx";

type Answer = { status?: number; body: unknown };

function renderDetail(initial: RecordingDetail, routes: Record<string, Answer | (() => Answer)> = {}) {
  const state = { detail: initial };
  const server = fakeServer({ "GET /api/recordings/rec-1": () => ({ body: state.detail }), ...routes });
  const clock = manualScheduler();
  const view = render(
    <RecordingDetailContainer api={createApiClient(server.fetch)} recordingId="rec-1" schedule={clock.schedule} />,
  );
  return { state, server, clock, view };
}

const transcriptLines = async () =>
  within(await screen.findByRole("list", { name: "Transcript" }))
    .getAllByRole("listitem")
    .map(line => line.textContent);

const inProgress = (status: RecordingDetail["status"]) => detail({ status, speakers: [], utterances: [] });

describe("a recording in progress", () => {
  test("shows its filename, engine and status", async () => {
    renderDetail(inProgress("extracting"));

    expect(await screen.findByRole("heading", { name: "standup.mp4" })).toBeDefined();
    expect(screen.getByText("assemblyai")).toBeDefined();
    expect(screen.getByText("Extracting audio")).toBeDefined();
  });

  test("refreshes every 3 seconds until it is completed", async () => {
    const { state, clock } = renderDetail(inProgress("transcribing"));
    await screen.findByText("Transcribing");
    expect(clock.running()).toEqual([3000]);

    state.detail = detail();
    clock.tick();

    await screen.findByText("Completed");
    expect(clock.running()).toEqual([]);
  });

  test("stops polling when it leaves the screen", async () => {
    const { clock, view } = renderDetail(inProgress("queued"));
    await screen.findByText("Queued");

    view.unmount();

    expect(clock.running()).toEqual([]);
  });
});

describe("a failed recording", () => {
  const failed = (resumable: boolean) =>
    detail({ status: "failed", error: "The provider timed out.", resumable, speakers: [], utterances: [] });

  test("shows the error and does not poll", async () => {
    const { clock } = renderDetail(failed(false));

    expect((await screen.findByRole("alert")).textContent).toBe("The provider timed out.");
    expect(screen.queryByRole("button", { name: "Collect the transcript again" })).toBeNull();
    expect(clock.running()).toEqual([]);
  });

  test("offers to collect a resumable job again, calls resume and refreshes", async () => {
    const { state, server } = renderDetail(failed(true), {
      "POST /api/recordings/rec-1/resume": () => {
        state.detail = detail();
        return { body: detail({ status: "transcribing" }) };
      },
    });

    fireEvent.click(await screen.findByRole("button", { name: "Collect the transcript again" }));

    await screen.findByText("Completed");
    expect(server.sent("POST /api/recordings/rec-1/resume")).toHaveLength(1);
    expect(server.sent("GET /api/recordings/rec-1")).toHaveLength(2);
  });

  test("shows why resuming failed", async () => {
    renderDetail(failed(true), {
      "POST /api/recordings/rec-1/resume": { status: 502, body: { error: "The job is still not ready." } },
    });

    fireEvent.click(await screen.findByRole("button", { name: "Collect the transcript again" }));

    await waitFor(() =>
      expect(screen.getAllByRole("alert").map(alert => alert.textContent)).toContain("The job is still not ready."),
    );
  });
});

describe("a completed recording", () => {
  test("renders every utterance in order with the current speaker names", async () => {
    renderDetail(detail());

    expect(await transcriptLines()).toEqual([
      "[00:00:05] Ana: Good morning everyone.",
      "[00:00:09] Speaker B: Morning, shall we start?",
      "[01:02:05] Ana: That is all.",
    ]);
  });

  test("shows each speaker's label, turns, talk time and sample quotes with timestamps", async () => {
    renderDetail(detail());

    const speaker = within(await screen.findByRole("group", { name: "Speaker B" }));
    expect(speaker.getByText("1 turn · 4 s")).toBeDefined();
    expect(speaker.getByRole("listitem").textContent).toBe("[00:00:09] Morning, shall we start?");
    expect(speaker.getByLabelText<HTMLInputElement>("Name").value).toBe("");

    const named = within(screen.getByRole("group", { name: "Speaker A" }));
    expect(named.getByText("2 turns · 9 s")).toBeDefined();
    expect(named.getByLabelText<HTMLInputElement>("Name").value).toBe("Ana");
  });

  test("links to the Markdown download", async () => {
    renderDetail(detail());

    const link = await screen.findByRole("link", { name: "Download Markdown" });
    expect(link.getAttribute("href")).toBe("/api/recordings/rec-1/markdown");
  });

  test("saves all edited names in one request and re-renders from the answer", async () => {
    const renamed = detail();
    renamed.speakers = renamed.speakers.map(speaker => ({ ...speaker, name: speaker.label === "A" ? "Anabel" : "Bruno" }));
    const { server } = renderDetail(detail(), { "PUT /api/recordings/rec-1/speakers": { body: renamed } });
    const nameOf = (label: string) => within(screen.getByRole("group", { name: `Speaker ${label}` })).getByLabelText("Name");
    await screen.findByRole("group", { name: "Speaker A" });

    fireEvent.change(nameOf("A"), { target: { value: "Anabel" } });
    fireEvent.change(nameOf("B"), { target: { value: "Bruno" } });
    fireEvent.click(screen.getByRole("button", { name: "Save names" }));

    await waitFor(async () =>
      expect(await transcriptLines()).toEqual([
        "[00:00:05] Anabel: Good morning everyone.",
        "[00:00:09] Bruno: Morning, shall we start?",
        "[01:02:05] Anabel: That is all.",
      ]),
    );
    const requests = server.sent("PUT /api/recordings/rec-1/speakers");
    expect(requests).toHaveLength(1);
    expect(JSON.parse(requests[0]?.body as string)).toEqual({ names: { A: "Anabel", B: "Bruno" } });
    expect(requests[0]?.headers).toEqual({ "Content-Type": "application/json" });
  });

  test("clearing a name sends it blank, which removes the name", async () => {
    const unnamed = detail();
    unnamed.speakers = unnamed.speakers.map(speaker => ({ ...speaker, name: null }));
    const { server } = renderDetail(detail(), { "PUT /api/recordings/rec-1/speakers": { body: unnamed } });
    const speaker = within(await screen.findByRole("group", { name: "Speaker A" }));

    fireEvent.change(speaker.getByLabelText("Name"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save names" }));

    await waitFor(async () => expect((await transcriptLines())[0]).toBe("[00:00:05] Speaker A: Good morning everyone."));
    expect(JSON.parse(server.sent("PUT /api/recordings/rec-1/speakers")[0]?.body as string)).toEqual({ names: { A: "" } });
  });

  test("shows the server's error when the names are rejected and keeps what was typed", async () => {
    renderDetail(detail(), {
      "PUT /api/recordings/rec-1/speakers": {
        status: 400,
        body: { error: "Unknown speaker label(s): B. Labels in this transcript: A." },
      },
    });
    const speaker = within(await screen.findByRole("group", { name: "Speaker B" }));

    fireEvent.change(speaker.getByLabelText("Name"), { target: { value: "Bruno" } });
    fireEvent.click(screen.getByRole("button", { name: "Save names" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Unknown speaker label(s): B. Labels in this transcript: A.",
    );
    expect(speaker.getByLabelText<HTMLInputElement>("Name").value).toBe("Bruno");
    expect((await transcriptLines())[1]).toBe("[00:00:09] Speaker B: Morning, shall we start?");
  });
});

test("shows the server's error when the recording cannot be loaded", async () => {
  const server = fakeServer({ "GET /api/recordings/rec-1": { status: 404, body: { error: "Recording not found." } } });
  render(
    <RecordingDetailContainer
      api={createApiClient(server.fetch)}
      recordingId="rec-1"
      schedule={manualScheduler().schedule}
    />,
  );

  expect((await screen.findByRole("alert")).textContent).toBe("Recording not found.");
});
