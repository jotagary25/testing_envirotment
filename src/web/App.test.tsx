import { describe, expect, test } from "bun:test";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { TranscriptionSection } from "../sections/transcription/web/TranscriptionSection.tsx";
import { assemblyai, detail, manualScheduler, summary } from "../sections/transcription/web/test/fakes.ts";
import { App } from "./App.tsx";
import type { Section } from "./section.ts";
import { SECTIONS } from "./sections.tsx";
import { fakeServer, gary, memoryStorage, serviceKey, type FakeRoute } from "./test/fakes.ts";

const PASSWORD = "correct horse battery staple";

const signedOut: FakeRoute = { status: 401, body: { error: "Sign in first." } };

/** The real sections; Transcription only gets a clock and a media decoder the test controls. */
function sectionsWith(clock: ReturnType<typeof manualScheduler>): [Section, ...Section[]] {
  const [first, ...rest] = SECTIONS.map(section =>
    section.id === "transcription"
      ? {
          ...section,
          render: (props: Parameters<Section["render"]>[0]) => (
            <TranscriptionSection {...props} readDuration={async () => null} schedule={clock.schedule} />
          ),
        }
      : section,
  );
  return [first!, ...rest];
}

function renderApp(routes: Record<string, FakeRoute> = {}) {
  const server = fakeServer({
    "GET /backstage/session": { body: gary },
    "GET /backstage/transcription/engines": { body: [assemblyai] },
    "GET /backstage/transcription/recordings": { body: [summary({ id: "rec-1" })] },
    "GET /backstage/keys": { body: [serviceKey()] },
    ...routes,
  });
  const clock = manualScheduler();
  const view = render(<App fetchFrom={server.fetch} sections={sectionsWith(clock)} storage={memoryStorage()} />);
  return { server, clock, view };
}

const usernameField = () => screen.findByLabelText<HTMLInputElement>("Username");
const passwordField = () => screen.getByLabelText<HTMLInputElement>("Password");

async function signIn(username: string, password: string) {
  fireEvent.change(await usernameField(), { target: { value: username } });
  fireEvent.change(passwordField(), { target: { value: password } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

describe("without a session", () => {
  test("shows the sign-in screen and nothing behind it", async () => {
    const { server } = renderApp({ "GET /backstage/session": signedOut });

    expect((await usernameField()).type).toBe("text");
    expect(passwordField().type).toBe("password");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeDefined();
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(server.requests.map(request => `${request.method} ${request.url}`)).toEqual(["GET /backstage/session"]);
  });

  test("shows neither the sign-in screen nor the app until the server has said who is signed in", () => {
    renderApp();

    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    expect(screen.queryByRole("complementary")).toBeNull();
  });

  test("shows the server's text, and neither the app nor the sign-in screen, when the session cannot be checked", async () => {
    renderApp({ "GET /backstage/session": { status: 500, body: { error: "The database is not answering." } } });

    expect((await screen.findByRole("alert")).textContent).toBe("The database is not answering.");
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    expect(screen.queryByRole("complementary")).toBeNull();
  });
});

describe("signing in", () => {
  test("sends the username and the password, opens the app and leaves the password nowhere in the page", async () => {
    const { server } = renderApp({ "GET /backstage/session": signedOut, "POST /backstage/session": { body: gary } });

    await signIn("gary", PASSWORD);

    const sidebar = within(await screen.findByRole("complementary"));
    expect(sidebar.getByText("gary")).toBeDefined();
    expect(await screen.findByRole("button", { name: "Transcribe" })).toBeDefined();
    const [request] = server.sent("POST /backstage/session");
    expect(JSON.parse(request?.body as string)).toEqual({ username: "gary", password: PASSWORD });
    expect(request?.headers).toEqual({ "Content-Type": "application/json" });
    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(document.body.innerHTML).not.toContain(PASSWORD);
  });

  test("a wrong password shows the server's text, stays on the sign-in screen and does not keep the password", async () => {
    renderApp({
      "GET /backstage/session": signedOut,
      "POST /backstage/session": { status: 401, body: { error: "The user or the password is wrong." } },
    });

    await signIn("gary", "not the password");

    expect((await screen.findByRole("alert")).textContent).toBe("The user or the password is wrong.");
    expect(passwordField().value).toBe("");
    expect((await usernameField()).value).toBe("gary");
    expect(document.body.innerHTML).not.toContain("not the password");
    expect(screen.queryByRole("complementary")).toBeNull();
  });

  test.each([
    ["1", "1 second"],
    ["45", "45 seconds"],
    ["60", "1 minute"],
    ["90", "2 minutes"],
    ["900", "15 minutes"],
  ])("after too many attempts, Retry-After: %s says to wait %s", async (retryAfter, wait) => {
    renderApp({
      "GET /backstage/session": signedOut,
      "POST /backstage/session": {
        status: 429,
        body: { error: "Too many attempts." },
        headers: { "Retry-After": retryAfter },
      },
    });

    await signIn("gary", "not the password");

    expect((await screen.findByRole("alert")).textContent).toBe(`Too many failed attempts. Try again in ${wait}.`);
    expect(passwordField().value).toBe("");
  });
});

describe("with a session", () => {
  test("shows the app without asking to sign in, with Transcription and Settings in the sidebar", async () => {
    window.location.hash = "#/transcription";
    renderApp();

    const sections = within(await screen.findByRole("navigation", { name: "Sections" })).getAllByRole("link");
    expect(sections.map(link => [link.textContent, link.getAttribute("href"), link.getAttribute("aria-current")])).toEqual([
      ["TTranscription", "#/transcription", "page"],
      ["SSettings", "#/settings/keys", null],
    ]);
    expect(within(screen.getByRole("complementary")).getByText("Lab")).toBeDefined();
    expect(await screen.findByRole("link", { name: "standup.mp4" })).toBeDefined();
    expect(screen.queryByLabelText("Password")).toBeNull();
  });

  test("signing out tells the server and returns to the sign-in screen", async () => {
    const { server } = renderApp({ "DELETE /backstage/session": { status: 204 } });

    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));

    expect(await usernameField()).toBeDefined();
    expect(server.sent("DELETE /backstage/session")).toHaveLength(1);
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(screen.queryByRole("button", { name: "Transcribe" })).toBeNull();
  });

  test("a sign-out the server refuses says so and stays in the app", async () => {
    renderApp({ "DELETE /backstage/session": { status: 500, body: { error: "The database is not answering." } } });

    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));

    expect((await screen.findByRole("alert")).textContent).toBe("The database is not answering.");
    expect(screen.getByRole("complementary")).toBeDefined();
  });

  test.each([
    ["a section", "#/transcription", "GET /backstage/transcription/recordings"],
    ["Settings", "#/settings/keys", "GET /backstage/keys"],
  ])("returns to the sign-in screen when a call of %s answers that the session has ended", async (_who, hash, call) => {
    window.location.hash = hash;
    renderApp({ [call]: signedOut });

    expect(await usernameField()).toBeDefined();
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(screen.queryByRole("heading", { name: /Transcription|Settings/ })).toBeNull();
  });

  test("the session ending in the middle of the work returns to the sign-in screen, and signing in again returns to the work", async () => {
    window.location.hash = "#/settings/keys";
    let ended = false;
    renderApp({
      "PUT /backstage/keys/assemblyai": () => {
        ended = true;
        return signedOut;
      },
      "GET /backstage/keys": () => (ended ? signedOut : { body: [serviceKey()] }),
      "POST /backstage/session": () => {
        ended = false;
        return { body: gary };
      },
    });
    fireEvent.change(await screen.findByLabelText("New key for AssemblyAI"), { target: { value: "aai-whole-secret" } });

    fireEvent.click(screen.getByRole("button", { name: "Replace key" }));
    await signIn("gary", PASSWORD);

    expect(await screen.findByLabelText("New key for AssemblyAI")).toBeDefined();
    expect(window.location.hash).toBe("#/settings/keys");
  });
});

describe("addresses", () => {
  test("#/settings/keys shows the service keys", async () => {
    window.location.hash = "#/settings/keys";
    renderApp();

    expect(await screen.findByRole("heading", { name: "Service keys" })).toBeDefined();
    expect(await screen.findByLabelText("New key for AssemblyAI")).toBeDefined();
    expect(screen.getByRole("link", { name: "Settings" }).getAttribute("aria-current")).toBe("page");
    expect(screen.queryByRole("button", { name: "Transcribe" })).toBeNull();
  });

  test("#/transcription/recordings/<id> shows that recording", async () => {
    window.location.hash = "#/transcription/recordings/rec-1";
    renderApp({ "GET /backstage/transcription/recordings/rec-1": { body: detail() } });

    expect(await screen.findByRole("heading", { name: "standup.mp4" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Transcribe" })).toBeNull();
  });

  test.each(["", "#/", "#/recordings/rec-1", "#/settings", "#/settings/nope", "#/transcription/nope", "#/transcription/recordings/%E0%A4%A"])(
    'an empty, unknown or malformed address ("%s") goes to #/transcription',
    async hash => {
      window.location.hash = hash;
      renderApp();

      expect(await screen.findByRole("button", { name: "Transcribe" })).toBeDefined();
      expect(window.location.hash).toBe("#/transcription");
    },
  );

  test("a successful upload goes to the new recording's detail", async () => {
    window.location.hash = "#/transcription";
    const { clock, view } = renderApp({
      "POST /backstage/transcription/recordings": { status: 201, body: summary({ id: "rec-9", filename: "retro.mp3", status: "queued" }) },
      "GET /backstage/transcription/recordings/rec-9": {
        body: detail({ id: "rec-9", filename: "retro.mp3", status: "queued", speakers: [], utterances: [] }),
      },
    });
    await screen.findByRole("radio", { name: /AssemblyAI/ });
    fireEvent.change(screen.getByLabelText("Recording"), {
      target: { files: [new File(["media"], "retro.mp3", { type: "audio/mpeg" })] },
    });

    fireEvent.click(screen.getByRole("button", { name: "Transcribe" }));

    expect(await screen.findByRole("heading", { name: "retro.mp3" })).toBeDefined();
    expect(window.location.hash).toBe("#/transcription/recordings/rec-9");

    view.unmount();
    await waitFor(() => expect(clock.running()).toEqual([]));
  });

  test("no address the page asks the server for contains /api", async () => {
    window.location.hash = "#/settings/keys";
    const { server } = renderApp();
    await screen.findByLabelText("New key for AssemblyAI");
    window.location.hash = "#/transcription";
    await screen.findByRole("link", { name: "standup.mp4" });

    expect(server.requests.length).toBeGreaterThan(3);
    expect(server.requests.filter(request => !request.url.startsWith("/backstage/") || request.url.includes("/api"))).toEqual([]);
    expect([...document.querySelectorAll("a")].map(link => link.getAttribute("href")).filter(href => href?.includes("/api"))).toEqual([]);
  });
});
