import { expect, test } from "bun:test";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Fetch } from "../api/http.ts";
import type { Section, SectionProps } from "../section.ts";
import type { FlagStorage } from "../stored-flag.ts";
import { blockedStorage, gary, memoryStorage } from "../test/fakes.ts";
import { FrameContainer } from "./FrameContainer.tsx";

/** A section with one address below its own, `/things/<n>`; anything else is unknown to it. */
function ProbeSection({ name, path, onUnknownPath }: SectionProps & { name: string }) {
  const known = path === "" || /^\/things\/\d+$/.test(path);
  if (!known) queueMicrotask(onUnknownPath);
  return known ? <p>{`${name} at "${path}"`}</p> : null;
}

function renderFrame(options: { storage?: FlagStorage | null } = {}) {
  const fetchFrom: Fetch = async () => new Response(null);
  const received: SectionProps[] = [];
  const probe = (name: string) => (props: SectionProps) => {
    received.push(props);
    return <ProbeSection {...props} name={name} />;
  };
  const sections: [Section, ...Section[]] = [
    { id: "alpha", label: "Alpha", marker: "A", prefix: "#/alpha", home: "#/alpha", render: probe("Alpha") },
    { id: "beta", label: "Beta", marker: "B", prefix: "#/beta", home: "#/beta/things/1", render: probe("Beta") },
  ];
  let signOuts = 0;
  const view = render(
    <FrameContainer
      sections={sections}
      session={gary}
      fetchFrom={fetchFrom}
      storage={options.storage === undefined ? memoryStorage() : options.storage}
      signOutError={null}
      onSignOut={() => signOuts++}
    />,
  );
  return { view, fetchFrom, received, signOuts: () => signOuts };
}

const sectionLinks = () => within(screen.getByRole("navigation", { name: "Sections" })).getAllByRole("link");
const toggle = () => screen.getByRole("button", { name: "Sidebar" });

test("the sidebar shows the app name, one entry per section, who is signed in and the way out", () => {
  window.location.hash = "#/alpha";
  const { signOuts } = renderFrame();
  const sidebar = within(screen.getByRole("complementary"));

  expect(sidebar.getByText("Lab")).toBeDefined();
  expect(sectionLinks().map(link => [link.textContent, link.getAttribute("href")])).toEqual([
    ["AAlpha", "#/alpha"],
    ["BBeta", "#/beta/things/1"],
  ]);
  expect(sidebar.getByRole("link", { name: "Alpha" })).toBeDefined();
  expect(sidebar.getByText("gary")).toBeDefined();

  fireEvent.click(sidebar.getByRole("button", { name: "Sign out" }));

  expect(signOuts()).toBe(1);
});

test("the address chooses the section, marks it in the sidebar and hands it the rest of the address", async () => {
  window.location.hash = "#/beta/things/7";
  const { fetchFrom, received } = renderFrame();

  expect(within(screen.getByRole("main")).getByText('Beta at "/things/7"')).toBeDefined();
  expect(sectionLinks().map(link => link.getAttribute("aria-current"))).toEqual([null, "page"]);
  expect(received.at(-1)?.fetchFrom).toBe(fetchFrom);

  window.location.hash = "#/alpha";

  expect(await screen.findByText('Alpha at ""')).toBeDefined();
  expect(screen.queryByText(/^Beta at/)).toBeNull();
  expect(sectionLinks().map(link => link.getAttribute("aria-current"))).toEqual(["page", null]);
});

test.each(["", "#/", "#/nope", "#/alphabet", "#alpha", "#/%E0%A4%A"])(
  'an empty, unknown or malformed address ("%s") goes to the first section without a new history entry',
  async hash => {
    window.location.hash = hash;
    const entries = window.history.length;

    renderFrame();

    expect(await screen.findByText('Alpha at ""')).toBeDefined();
    expect(window.location.hash).toBe("#/alpha");
    expect(window.history.length).toBe(entries);
  },
);

test("an address its section does not have goes to the first section", async () => {
  window.location.hash = "#/beta/missing";

  renderFrame();

  expect(await screen.findByText('Alpha at ""')).toBeDefined();
  expect(window.location.hash).toBe("#/alpha");
});

test("one button collapses and expands the sidebar, says which it is, and leaves the sections reachable", () => {
  window.location.hash = "#/alpha";
  renderFrame();
  expect(toggle().getAttribute("aria-expanded")).toBe("true");

  fireEvent.click(toggle());

  expect(toggle().getAttribute("aria-expanded")).toBe("false");
  expect(screen.getAllByRole("button", { name: "Sidebar" })).toHaveLength(1);
  expect(sectionLinks().map(link => link.getAttribute("href"))).toEqual(["#/alpha", "#/beta/things/1"]);
  expect(screen.getByRole("link", { name: "Beta" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Sign out" })).toBeDefined();

  fireEvent.click(toggle());

  expect(toggle().getAttribute("aria-expanded")).toBe("true");
});

test("the sidebar is still collapsed, or expanded, after a reload", () => {
  window.location.hash = "#/alpha";
  const storage = memoryStorage();
  const first = renderFrame({ storage });
  fireEvent.click(toggle());
  first.view.unmount();

  const second = renderFrame({ storage });
  expect(toggle().getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(toggle());
  second.view.unmount();

  renderFrame({ storage });
  expect(toggle().getAttribute("aria-expanded")).toBe("true");
});

test.each([
  ["refuses to be read or written", blockedStorage],
  ["is missing", null],
])("a storage that %s does not break the page: the sidebar still collapses", async (_case, storage) => {
  window.location.hash = "#/alpha";

  renderFrame({ storage });

  expect(screen.getByText('Alpha at ""')).toBeDefined();
  fireEvent.click(toggle());
  await waitFor(() => expect(toggle().getAttribute("aria-expanded")).toBe("false"));
});
