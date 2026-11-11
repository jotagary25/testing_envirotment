import { expect, test } from "bun:test";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App } from "./App.tsx";
import { createApiClient } from "./api/client.ts";
import { assemblyai, detail, fakeServer, manualScheduler, summary } from "./test/fakes.ts";

function renderApp() {
  const server = fakeServer({
    "GET /api/engines": { body: [assemblyai] },
    "GET /api/recordings": { body: [summary({ id: "rec-1" })] },
    "POST /api/recordings": { status: 201, body: summary({ id: "rec-9", filename: "retro.mp3", status: "queued" }) },
    "GET /api/recordings/rec-1": { body: detail() },
    "GET /api/recordings/rec-9": {
      body: detail({ id: "rec-9", filename: "retro.mp3", status: "queued", speakers: [], utterances: [] }),
    },
  });
  const clock = manualScheduler();
  const view = render(
    <App api={createApiClient(server.fetch)} readDuration={async () => null} schedule={clock.schedule} />,
  );
  return { server, clock, view };
}

test("the home screen shows the upload form and the recordings", async () => {
  renderApp();

  expect(await screen.findByRole("button", { name: "Transcribe" })).toBeDefined();
  expect(await screen.findByRole("link", { name: "standup.mp4" })).toBeDefined();
});

test("a recording's address shows its detail", async () => {
  window.location.hash = "#/recordings/rec-1";

  renderApp();

  expect(await screen.findByRole("heading", { name: "standup.mp4" })).toBeDefined();
  expect(screen.queryByRole("button", { name: "Transcribe" })).toBeNull();
});

test("a successful upload goes to the new recording's detail", async () => {
  const { clock, view } = renderApp();
  await screen.findByRole("radio", { name: /AssemblyAI/ });
  fireEvent.change(screen.getByLabelText("Recording"), {
    target: { files: [new File(["media"], "retro.mp3", { type: "audio/mpeg" })] },
  });

  fireEvent.click(screen.getByRole("button", { name: "Transcribe" }));

  expect(await screen.findByRole("heading", { name: "retro.mp3" })).toBeDefined();
  expect(window.location.hash).toBe("#/recordings/rec-9");

  view.unmount();
  await waitFor(() => expect(clock.running()).toEqual([]));
});
