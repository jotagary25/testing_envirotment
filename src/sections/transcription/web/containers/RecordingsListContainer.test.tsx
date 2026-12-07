import { expect, test } from "bun:test";
import { render, screen, waitFor, within } from "@testing-library/react";
import type { RecordingSummary } from "../../http/contract.ts";
import { createApiClient } from "../api/client.ts";
import { fakeServer } from "../../../../web/test/fakes.ts";
import { manualScheduler, minutes, summary } from "../test/fakes.ts";
import { RecordingsListContainer } from "./RecordingsListContainer.tsx";

function renderList(initial: RecordingSummary[]) {
  const state = { recordings: initial };
  const server = fakeServer({ "GET /backstage/transcription/recordings": () => ({ body: state.recordings }) });
  const clock = manualScheduler();
  const view = render(<RecordingsListContainer api={createApiClient(server.fetch)} schedule={clock.schedule} />);
  return { state, server, clock, view };
}

const rowOf = async (filename: string) => (await screen.findByRole("link", { name: filename })).closest("tr")!;

test("lists every recording with its engine, status, duration and a link to its detail", async () => {
  renderList([
    summary({ id: "rec-2", filename: "retro.mp3", engine: "gemini", status: "failed", durationMs: null }),
    summary({ id: "rec-1", filename: "standup.mp4", engine: "assemblyai", status: "completed", durationMs: minutes(47) }),
  ]);

  const standup = await rowOf("standup.mp4");
  expect(within(standup).getByRole("link", { name: "standup.mp4" }).getAttribute("href")).toBe(
    "#/transcription/recordings/rec-1",
  );
  expect(within(standup).getByText("assemblyai")).toBeDefined();
  expect(within(standup).getByText("Completed")).toBeDefined();
  expect(within(standup).getByText("47 min")).toBeDefined();
  expect(within(standup).getByText(new Date("2026-11-11T15:00:00.000Z").toLocaleString())).toBeDefined();

  const retro = await rowOf("retro.mp3");
  expect(within(retro).getByText("gemini")).toBeDefined();
  expect(within(retro).getByText("Failed")).toBeDefined();
});

test("says so when there are no recordings yet", async () => {
  renderList([]);

  expect(await screen.findByText("No recordings yet.")).toBeDefined();
});

test("refreshes every 3 seconds while a recording is in progress, and stops once none is", async () => {
  const { state, clock } = renderList([summary({ status: "transcribing" })]);
  expect(within(await rowOf("standup.mp4")).getByText("Transcribing")).toBeDefined();
  expect(clock.running()).toEqual([3000]);

  state.recordings = [summary({ status: "completed" })];
  clock.tick();

  await waitFor(async () => expect(within(await rowOf("standup.mp4")).getByText("Completed")).toBeDefined());
  expect(clock.running()).toEqual([]);
});

test("does not poll when nothing is in progress", async () => {
  const { clock } = renderList([summary({ status: "completed" }), summary({ id: "rec-2", status: "failed" })]);
  await screen.findAllByRole("link", { name: "standup.mp4" });

  expect(clock.running()).toEqual([]);
});

test("stops polling when it leaves the screen", async () => {
  const { clock, view } = renderList([summary({ status: "queued" })]);
  await rowOf("standup.mp4");
  expect(clock.running()).toEqual([3000]);

  view.unmount();

  expect(clock.running()).toEqual([]);
});
