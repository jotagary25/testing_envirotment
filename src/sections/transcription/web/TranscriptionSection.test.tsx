import { expect, test } from "bun:test";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { fakeServer } from "../../../web/test/fakes.ts";
import { assemblyai, detail, manualScheduler, summary } from "./test/fakes.ts";
import { TranscriptionSection } from "./TranscriptionSection.tsx";

function renderSection(path: string) {
  const server = fakeServer({
    "GET /backstage/transcription/engines": { body: [assemblyai] },
    "GET /backstage/transcription/recordings": { body: [summary({ id: "rec-1" })] },
    "POST /backstage/transcription/recordings": { status: 201, body: summary({ id: "rec-9", filename: "retro.mp3", status: "queued" }) },
    "GET /backstage/transcription/recordings/rec-1": { body: detail() },
  });
  const clock = manualScheduler();
  const unknownPaths: string[] = [];
  const view = render(
    <TranscriptionSection
      path={path}
      fetchFrom={server.fetch}
      onUnknownPath={() => unknownPaths.push(path)}
      readDuration={async () => null}
      schedule={clock.schedule}
    />,
  );
  return { server, clock, view, unknownPaths };
}

test("the section's own address shows the upload form and the recordings", async () => {
  const { unknownPaths } = renderSection("");

  expect(await screen.findByRole("button", { name: "Transcribe" })).toBeDefined();
  expect(await screen.findByRole("link", { name: "standup.mp4" })).toBeDefined();
  expect(unknownPaths).toEqual([]);
});

test("a recording's address shows its detail and the way back to the recordings", async () => {
  renderSection("/recordings/rec-1");

  expect(await screen.findByRole("heading", { name: "standup.mp4" })).toBeDefined();
  expect(screen.queryByRole("button", { name: "Transcribe" })).toBeNull();
  expect(screen.getByRole("link", { name: "← All recordings" }).getAttribute("href")).toBe("#/transcription");
});

test("a successful upload goes to the new recording's address", async () => {
  renderSection("");
  await screen.findByRole("radio", { name: /AssemblyAI/ });
  fireEvent.change(screen.getByLabelText("Recording"), {
    target: { files: [new File(["media"], "retro.mp3", { type: "audio/mpeg" })] },
  });

  fireEvent.click(screen.getByRole("button", { name: "Transcribe" }));

  await waitFor(() => expect(window.location.hash).toBe("#/transcription/recordings/rec-9"));
});

test.each(["/nope", "/recordings", "/recordings/rec-1/extra", "/recordings/%E0%A4%A"])(
  "an address the section does not have (%s) is reported and asks the server for nothing",
  path => {
    const { server, unknownPaths } = renderSection(path);

    expect(unknownPaths).toEqual([path]);
    expect(server.requests).toEqual([]);
    expect(screen.queryByRole("button", { name: "Transcribe" })).toBeNull();
  },
);
