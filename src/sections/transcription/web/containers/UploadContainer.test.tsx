import { describe, expect, test } from "bun:test";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { EngineOption } from "../../http/contract.ts";
import { createApiClient } from "../api/client.ts";
import type { ReadDuration } from "../media-duration.ts";
import { fakeServer } from "../../../../web/test/fakes.ts";
import { assemblyai, engine, gemini, minutes, soniox, summary } from "../test/fakes.ts";
import { UploadContainer } from "./UploadContainer.tsx";

const recording = new File(["media"], "standup.mp4", { type: "video/mp4" });

function renderUpload(options: {
  engines: EngineOption[];
  readDuration?: ReadDuration;
  create?: { status: number; body: unknown };
}) {
  const server = fakeServer({
    "GET /backstage/transcription/engines": { body: options.engines },
    "POST /backstage/transcription/recordings": options.create ?? { status: 201, body: summary({ id: "rec-9" }) },
  });
  const created: string[] = [];
  render(
    <UploadContainer
      api={createApiClient(server.fetch)}
      readDuration={options.readDuration ?? (async () => null)}
      onRecordingCreated={id => created.push(id)}
    />,
  );
  return { server, created };
}

const engineRadio = (name: RegExp) => screen.findByRole<HTMLInputElement>("radio", { name });

function chooseRecording() {
  fireEvent.change(screen.getByLabelText("Recording"), { target: { files: [recording] } });
}

describe("choosing an engine", () => {
  test("each engine shows its label, price per hour and maximum duration", async () => {
    renderUpload({ engines: [assemblyai, gemini] });

    expect((await engineRadio(/Gemini Transcribe/)).closest("label")?.textContent).toContain(
      "Gemini Transcribe$0.20/hour · up to 30 min",
    );
    expect((await engineRadio(/AssemblyAI/)).closest("label")?.textContent).toContain(
      "AssemblyAI$0.15/hour · up to 10 h",
    );
  });

  test("an engine without its API key cannot be selected and says the key is missing", async () => {
    renderUpload({ engines: [assemblyai, engine({ ...soniox, configured: false })] });

    const radio = await engineRadio(/Soniox/);

    expect(radio.disabled).toBe(true);
    expect(radio.closest("label")?.textContent).toContain("API key missing");
  });

  test("an engine without its API key points to the service keys in Settings; a configured one does not", async () => {
    renderUpload({ engines: [assemblyai, engine({ ...soniox, configured: false })] });

    const unconfigured = (await engineRadio(/Soniox/)).closest("label")!;
    const link = within(unconfigured).getByRole("link", { name: "Add it in Settings → Service keys" });

    expect(link.getAttribute("href")).toBe("#/settings/keys");
    expect(within((await engineRadio(/AssemblyAI/)).closest("label")!).queryByRole("link")).toBeNull();
  });

  test("AssemblyAI is selected by default when it is configured", async () => {
    renderUpload({ engines: [soniox, assemblyai, gemini] });

    expect((await engineRadio(/AssemblyAI/)).checked).toBe(true);
    expect((await engineRadio(/Soniox/)).checked).toBe(false);
  });

  test("the first configured engine is selected by default when AssemblyAI is not configured", async () => {
    renderUpload({
      engines: [engine({ ...assemblyai, configured: false }), engine({ ...soniox, configured: false }), gemini],
    });

    expect((await engineRadio(/Gemini Transcribe/)).checked).toBe(true);
    expect((await engineRadio(/AssemblyAI/)).checked).toBe(false);
  });

  test("an engine whose limit is shorter than the recording cannot be selected and names the limit", async () => {
    renderUpload({ engines: [assemblyai, gemini], readDuration: async () => minutes(47) });
    fireEvent.click(await engineRadio(/Gemini Transcribe/));
    expect((await engineRadio(/Gemini Transcribe/)).checked).toBe(true);

    chooseRecording();

    const radio = await engineRadio(/Gemini Transcribe/);
    await waitFor(() => expect(radio.disabled).toBe(true));
    expect(radio.closest("label")?.textContent).toContain("Limited to 30 min; this recording is 47 min");
    expect(radio.checked).toBe(false);
    expect((await engineRadio(/AssemblyAI/)).checked).toBe(true);
  });

  test("every configured engine stays selectable when the duration cannot be read", async () => {
    renderUpload({ engines: [assemblyai, gemini], readDuration: async () => null });
    await engineRadio(/Gemini Transcribe/);

    chooseRecording();
    await screen.findByText("Duration unknown. The server checks the engine's limit.");

    expect((await engineRadio(/Gemini Transcribe/)).disabled).toBe(false);
    expect((await engineRadio(/AssemblyAI/)).disabled).toBe(false);
  });
});

describe("participants", () => {
  test("can be entered only for an engine that matches names", async () => {
    renderUpload({ engines: [assemblyai, soniox] });
    await engineRadio(/AssemblyAI/);
    const participants = screen.getByLabelText<HTMLInputElement>("Participants");

    expect(participants.disabled).toBe(false);

    fireEvent.click(await engineRadio(/Soniox/));

    expect(participants.disabled).toBe(true);
    expect(screen.getByText("This engine does not match names. Name the speakers after transcription.")).toBeDefined();
  });
});

describe("submitting", () => {
  test("sends the recording as multipart form data and reports the new recording", async () => {
    const { server, created } = renderUpload({ engines: [assemblyai, soniox] });
    await engineRadio(/AssemblyAI/);
    chooseRecording();
    fireEvent.change(screen.getByLabelText("Participants"), { target: { value: "Ana, Bruno" } });

    fireEvent.click(screen.getByRole("button", { name: "Transcribe" }));
    await waitFor(() => expect(created).toEqual(["rec-9"]));

    const [request] = server.sent("POST /backstage/transcription/recordings");
    const form = request?.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect((form.get("file") as File).name).toBe("standup.mp4");
    expect(form.get("engine")).toBe("assemblyai");
    expect(form.get("language")).toBe("es");
    expect(form.get("participants")).toBe("Ana, Bruno");
    expect(request?.headers).toBeUndefined();
  });

  test("shows the server's error and stays on the form", async () => {
    const { created } = renderUpload({
      engines: [assemblyai],
      create: { status: 400, body: { error: "Gemini Transcribe is limited to 30 min; this recording is 47 min." } },
    });
    await engineRadio(/AssemblyAI/);
    chooseRecording();

    fireEvent.click(screen.getByRole("button", { name: "Transcribe" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Gemini Transcribe is limited to 30 min; this recording is 47 min.",
    );
    expect(created).toEqual([]);
  });
});
