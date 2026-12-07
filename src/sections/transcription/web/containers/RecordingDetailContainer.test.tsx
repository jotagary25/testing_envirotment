import { describe, expect, test } from "bun:test";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { RecordingDetail } from "../../http/contract.ts";
import { createApiClient } from "../api/client.ts";
import { fakeServer } from "../../../../web/test/fakes.ts";
import { detail, fakeTextTracks, manualScheduler } from "../test/fakes.ts";
import { RecordingDetailContainer } from "./RecordingDetailContainer.tsx";

type Answer = { status?: number; body: unknown };

function renderDetail(initial: RecordingDetail, routes: Record<string, Answer | (() => Answer)> = {}) {
  const state = { detail: initial };
  const server = fakeServer({ "GET /backstage/transcription/recordings/rec-1": () => ({ body: state.detail }), ...routes });
  const clock = manualScheduler();
  const subtitles = fakeTextTracks();
  const view = render(
    <RecordingDetailContainer
      api={createApiClient(server.fetch)}
      recordingId="rec-1"
      schedule={clock.schedule}
      textTrackOf={subtitles.textTrackOf}
    />,
  );
  return { state, server, clock, subtitles, view };
}

/** The player's elements as they are now; the subtitle track is looked up again because it may be replaced. */
async function findPlayer() {
  const region = await screen.findByRole("region", { name: "Player" });
  const video = region.querySelector("video");
  const track = region.querySelector("track");
  if (!video || !track) throw new Error("The player has no video with a subtitle track.");
  return { video, track };
}

const subtitlesButton = () => screen.getByRole("button", { name: "Subtitles" });

/** The collapsible section under a heading. */
async function findSection(title: string) {
  const section = (await screen.findByRole("heading", { name: title })).closest("details");
  if (!section) throw new Error(`"${title}" is not a collapsible section.`);
  return section;
}

const allNamed = () => {
  const recording = detail();
  recording.speakers = recording.speakers.map(speaker => ({ ...speaker, name: speaker.name ?? "Bruno" }));
  return recording;
};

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

  test("offers no player, download, speakers or transcript yet", async () => {
    const { view } = renderDetail(inProgress("transcribing"));
    await screen.findByText("Transcribing");

    expect(view.container.querySelector("video")).toBeNull();
    expect(view.container.querySelector("details")).toBeNull();
    expect(screen.queryByRole("link", { name: "Download Markdown" })).toBeNull();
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
      "POST /backstage/transcription/recordings/rec-1/resume": () => {
        state.detail = detail();
        return { body: detail({ status: "transcribing" }) };
      },
    });

    fireEvent.click(await screen.findByRole("button", { name: "Collect the transcript again" }));

    await screen.findByText("Completed");
    expect(server.sent("POST /backstage/transcription/recordings/rec-1/resume")).toHaveLength(1);
    expect(server.sent("GET /backstage/transcription/recordings/rec-1")).toHaveLength(2);
  });

  test("shows why resuming failed", async () => {
    renderDetail(failed(true), {
      "POST /backstage/transcription/recordings/rec-1/resume": { status: 502, body: { error: "The job is still not ready." } },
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

  test("offers the Markdown download in the overview, without expanding anything", async () => {
    renderDetail(detail());

    const overview = (await screen.findByRole("heading", { name: "standup.mp4" })).closest("section");
    if (!overview) throw new Error("The overview is not a section.");
    const link = await within(overview).findByRole("link", { name: "Download Markdown" });
    expect(link.getAttribute("href")).toBe("/backstage/transcription/recordings/rec-1/markdown");
    expect(link.hasAttribute("download")).toBe(true);
    expect(link.closest("details")).toBeNull();
  });

  test("plays the stored recording with subtitles in the recording's language, shown by default", async () => {
    renderDetail(detail());

    const { video, track } = await findPlayer();
    expect(video.getAttribute("src")).toBe("/backstage/transcription/recordings/rec-1/media");
    expect(video.hasAttribute("controls")).toBe(true);
    expect(video.getAttribute("preload")).toBe("metadata");
    expect(track.getAttribute("kind")).toBe("subtitles");
    expect(track.getAttribute("srclang")).toBe("es");
    expect(track.hasAttribute("default")).toBe(true);
    expect(track.getAttribute("src")).toStartWith("/backstage/transcription/recordings/rec-1/subtitles.vtt?v=");
  });

  test("the Subtitles button hides the subtitles and shows them again", async () => {
    const { subtitles } = renderDetail(detail());
    const { track } = await findPlayer();
    expect(subtitlesButton().getAttribute("aria-pressed")).toBe("true");
    expect(subtitlesButton().textContent).toBe("Subtitles on");
    expect(subtitles.modeOf(track)).toBe("showing");

    fireEvent.click(subtitlesButton());

    expect(subtitlesButton().getAttribute("aria-pressed")).toBe("false");
    expect(subtitlesButton().textContent).toBe("Subtitles off");
    expect(subtitles.modeOf(track)).toBe("hidden");

    fireEvent.click(subtitlesButton());

    expect(subtitlesButton().getAttribute("aria-pressed")).toBe("true");
    expect(subtitles.modeOf(track)).toBe("showing");
  });

  test("reloads the subtitles when names are saved and keeps them turned off", async () => {
    const { subtitles } = renderDetail(detail(), { "PUT /backstage/transcription/recordings/rec-1/speakers": { body: allNamed() } });
    const before = (await findPlayer()).track.getAttribute("src");
    fireEvent.click(subtitlesButton());

    const speaker = within(screen.getByRole("group", { name: "Speaker B" }));
    fireEvent.change(speaker.getByLabelText("Name"), { target: { value: "Bruno" } });
    fireEvent.click(screen.getByRole("button", { name: "Save names" }));

    await waitFor(async () => expect((await findPlayer()).track.getAttribute("src")).not.toBe(before));
    const { track } = await findPlayer();
    expect(track.getAttribute("src")).toStartWith("/backstage/transcription/recordings/rec-1/subtitles.vtt?v=");
    expect(subtitles.modeOf(track)).toBe("hidden");
    expect(subtitlesButton().getAttribute("aria-pressed")).toBe("false");
  });

  const MEDIA = "GET /backstage/transcription/recordings/rec-1/media";

  test("says so when the browser cannot play the file and hides the Subtitles button", async () => {
    renderDetail(detail(), { [MEDIA]: { status: 206, body: "" } });
    const { video } = await findPlayer();

    fireEvent.error(video);

    expect(
      await screen.findByText("This browser cannot play this file format. The transcript is still available below."),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Subtitles" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  test("says the file is gone, not that the format is wrong, when the server no longer has it", async () => {
    renderDetail(detail(), { [MEDIA]: { status: 404, body: { error: "The recording file is no longer available." } } });
    const { video } = await findPlayer();

    fireEvent.error(video);

    expect(
      await screen.findByText("The recording file is no longer available. The transcript is still available below."),
    ).toBeDefined();
    expect(screen.queryByText(/cannot play this file format/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  test("offers to try again when the connection dropped during playback, and brings the player back", async () => {
    const { server, subtitles } = renderDetail(detail());
    const { video } = await findPlayer();
    fireEvent.click(subtitlesButton());
    Object.defineProperty(video, "error", { value: { code: 2 }, configurable: true });

    fireEvent.error(video);

    expect(await screen.findByText("Playback was interrupted. The transcript is still available below.")).toBeDefined();
    expect(screen.queryByText(/cannot play this file format/)).toBeNull();
    expect(server.sent(MEDIA)).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    const player = await findPlayer();
    expect(player.video.getAttribute("src")).toBe("/backstage/transcription/recordings/rec-1/media");
    // The subtitles were off before the interruption and stay off.
    expect(subtitlesButton().getAttribute("aria-pressed")).toBe("false");
    expect(subtitles.modeOf(player.track)).toBe("hidden");
  });

  test("offers to try again when the server cannot be asked why playback failed", async () => {
    renderDetail(detail(), { [MEDIA]: { status: 500, body: { error: "Unexpected server error." } } });
    const { video } = await findPlayer();

    fireEvent.error(video);

    expect(await screen.findByText("Playback was interrupted. The transcript is still available below.")).toBeDefined();
    expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
  });

  test("opens the speakers section while a speaker has no name, and says what the quotes are", async () => {
    renderDetail(detail());

    const speakers = await findSection("Speakers");
    expect(speakers.open).toBe(true);
    expect(speakers.querySelector("summary")?.textContent).toContain("2 detected");
    expect(
      screen.getByText("The quotes are each speaker's longest lines, shown to help you recognise the voice.", {
        exact: false,
      }),
    ).toBeDefined();
  });

  test("closes the speakers section when every speaker is named", async () => {
    renderDetail(allNamed());

    expect((await findSection("Speakers")).open).toBe(false);
  });

  test("clips a long sample quote to 200 characters and an ellipsis, never the transcript", async () => {
    const long = "We agreed to move the release to Thursday. ".repeat(6).trim();
    const recording = detail();
    recording.speakers = recording.speakers.map(speaker =>
      speaker.label === "B" ? { ...speaker, samples: [{ speaker: "B", startMs: 9_000, endMs: 13_000, text: long }] } : speaker,
    );
    recording.utterances = [{ speaker: "B", startMs: 9_000, endMs: 13_000, text: long }];
    renderDetail(recording);

    const speaker = within(await screen.findByRole("group", { name: "Speaker B" }));
    expect(long.length).toBeGreaterThan(200);
    expect(speaker.getByRole("listitem").textContent).toBe(`[00:00:09] ${long.slice(0, 200)}…`);
    expect(await transcriptLines()).toEqual([`[00:00:09] Speaker B: ${long}`]);
  });

  test("keeps the transcript collapsed and shows how many turns it has", async () => {
    renderDetail(detail());

    const transcript = await findSection("Transcript");
    expect(transcript.open).toBe(false);
    expect(transcript.querySelector("summary")?.textContent).toContain("3 turns");
  });

  test("saves all edited names in one request and re-renders from the answer", async () => {
    const renamed = detail();
    renamed.speakers = renamed.speakers.map(speaker => ({ ...speaker, name: speaker.label === "A" ? "Anabel" : "Bruno" }));
    const { server } = renderDetail(detail(), { "PUT /backstage/transcription/recordings/rec-1/speakers": { body: renamed } });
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
    const requests = server.sent("PUT /backstage/transcription/recordings/rec-1/speakers");
    expect(requests).toHaveLength(1);
    expect(JSON.parse(requests[0]?.body as string)).toEqual({ names: { A: "Anabel", B: "Bruno" } });
    expect(requests[0]?.headers).toEqual({ "Content-Type": "application/json" });
  });

  test("clearing a name sends it blank, which removes the name", async () => {
    const unnamed = detail();
    unnamed.speakers = unnamed.speakers.map(speaker => ({ ...speaker, name: null }));
    const { server } = renderDetail(detail(), { "PUT /backstage/transcription/recordings/rec-1/speakers": { body: unnamed } });
    const speaker = within(await screen.findByRole("group", { name: "Speaker A" }));

    fireEvent.change(speaker.getByLabelText("Name"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save names" }));

    await waitFor(async () => expect((await transcriptLines())[0]).toBe("[00:00:05] Speaker A: Good morning everyone."));
    expect(JSON.parse(server.sent("PUT /backstage/transcription/recordings/rec-1/speakers")[0]?.body as string)).toEqual({ names: { A: "" } });
  });

  test("shows the server's error when the names are rejected and keeps what was typed", async () => {
    renderDetail(detail(), {
      "PUT /backstage/transcription/recordings/rec-1/speakers": {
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
  const server = fakeServer({ "GET /backstage/transcription/recordings/rec-1": { status: 404, body: { error: "Recording not found." } } });
  render(
    <RecordingDetailContainer
      api={createApiClient(server.fetch)}
      recordingId="rec-1"
      schedule={manualScheduler().schedule}
    />,
  );

  expect((await screen.findByRole("alert")).textContent).toBe("Recording not found.");
});
