import { expect, test } from "bun:test";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ServiceKeyView } from "../../../platform/http/contract.ts";
import { createPlatformClient } from "../../api/platform-client.ts";
import { fakeServer, serviceKey, withoutKey, type FakeRoute } from "../../test/fakes.ts";
import { ServiceKeysContainer } from "./ServiceKeysContainer.tsx";

const WHOLE_KEY = "sx-0123456789-whole-secret-4d2a";

const assemblyai = serviceKey();
const soniox = withoutKey({ service: "soniox", name: "Soniox" });

function renderKeys(keys: ServiceKeyView[], routes: Record<string, FakeRoute> = {}) {
  const server = fakeServer({ "GET /backstage/keys": { body: keys }, ...routes });
  render(<ServiceKeysContainer api={createPlatformClient(server.fetch)} />);
  return { server };
}

const rowOf = async (name: string) => (await screen.findByText(name, { selector: ".key-row__name" })).closest("li")!;
const rowNames = () => screen.getAllByRole("listitem").filter(item => item.matches(".key-row")).map(nameIn);
const nameIn = (row: HTMLElement) => row.querySelector(".key-row__name")?.textContent;
const sectionFilter = () => screen.findByLabelText<HTMLSelectElement>("Section");

test("lists every service as name → key: the stored key's ends, no key, or a stored key that cannot be read", async () => {
  renderKeys([
    assemblyai,
    soniox,
    serviceKey({ service: "gemini", name: "Gemini", configured: true, preview: null }),
  ]);

  expect((await rowOf("AssemblyAI")).querySelector(".key-row__summary")?.textContent).toBe("AssemblyAI → aai-…9f3c");
  expect((await rowOf("Soniox")).querySelector(".key-row__summary")?.textContent).toBe("Soniox → No key");
  expect((await rowOf("Gemini")).querySelector(".key-row__summary")?.textContent).toBe(
    "Gemini → The stored key cannot be read. Save it again.",
  );
  expect(rowNames()).toEqual(["AssemblyAI", "Soniox", "Gemini"]);
});

test("each service shows the sections it is tagged with, and the filter narrows the list to one of them", async () => {
  const transcription = { id: "transcription", label: "Transcription" };
  const notes = { id: "notes", label: "Notes" };
  renderKeys([
    serviceKey({ service: "assemblyai", name: "AssemblyAI", sections: [transcription] }),
    serviceKey({ service: "gemini", name: "Gemini", sections: [transcription, notes] }),
    serviceKey({ service: "mistral", name: "Mistral", sections: [notes] }),
  ]);
  const tagsOf = async (name: string) =>
    [...(await rowOf(name)).querySelectorAll(".tag")].map(tag => tag.textContent);

  expect(await tagsOf("AssemblyAI")).toEqual(["Transcription"]);
  expect(await tagsOf("Gemini")).toEqual(["Transcription", "Notes"]);
  const filter = await sectionFilter();
  expect([...filter.options].map(option => option.textContent)).toEqual(["All sections", "Transcription", "Notes"]);
  expect(filter.selectedOptions[0]?.textContent).toBe("All sections");
  expect(rowNames()).toEqual(["AssemblyAI", "Gemini", "Mistral"]);

  fireEvent.change(filter, { target: { value: "notes" } });
  expect(rowNames()).toEqual(["Gemini", "Mistral"]);

  fireEvent.change(filter, { target: { value: "transcription" } });
  expect(rowNames()).toEqual(["AssemblyAI", "Gemini"]);

  fireEvent.change(filter, { target: { value: "" } });
  expect(rowNames()).toEqual(["AssemblyAI", "Gemini", "Mistral"]);
});

test("setting a key, then replacing it, sends it and shows only what the server answers; the whole key never stays in the page", async () => {
  const answers = [
    serviceKey({ service: "soniox", name: "Soniox", preview: "sx-0…4d2a" }),
    serviceKey({ service: "soniox", name: "Soniox", preview: "sx-9…77aa" }),
  ];
  const { server } = renderKeys([assemblyai, soniox], { "PUT /backstage/keys/soniox": () => ({ body: answers.shift() }) });
  const row = await rowOf("Soniox");
  const input = within(row).getByLabelText<HTMLInputElement>("New key for Soniox");
  expect(input.type).toBe("password");
  expect(input.getAttribute("autocomplete")).toBe("off");
  expect(within(row).getByRole<HTMLButtonElement>("button", { name: "Save key" }).disabled).toBe(true);

  fireEvent.change(input, { target: { value: WHOLE_KEY } });
  fireEvent.click(within(row).getByRole("button", { name: "Save key" }));

  await waitFor(() => expect(row.querySelector(".key-row__summary")?.textContent).toBe("Soniox → sx-0…4d2a"));
  const [request] = server.sent("PUT /backstage/keys/soniox");
  expect(JSON.parse(request?.body as string)).toEqual({ key: WHOLE_KEY });
  expect(request?.headers).toEqual({ "Content-Type": "application/json" });
  expect(input.value).toBe("");
  expect(document.body.innerHTML).not.toContain(WHOLE_KEY);
  expect((await rowOf("AssemblyAI")).querySelector(".key-row__summary")?.textContent).toBe("AssemblyAI → aai-…9f3c");

  fireEvent.change(input, { target: { value: "sx-9-another-whole-secret-77aa" } });
  fireEvent.click(within(row).getByRole("button", { name: "Replace key" }));

  await waitFor(() => expect(row.querySelector(".key-row__summary")?.textContent).toBe("Soniox → sx-9…77aa"));
  expect(JSON.parse(server.sent("PUT /backstage/keys/soniox")[1]?.body as string)).toEqual({
    key: "sx-9-another-whole-secret-77aa",
  });
  expect(document.body.innerHTML).not.toContain("sx-9-another-whole-secret-77aa");
});

test("removing a key asks first in the page, and only then deletes it and shows the service without a key", async () => {
  const { server } = renderKeys([assemblyai, soniox], {
    "DELETE /backstage/keys/assemblyai": { body: withoutKey({ updatedAt: "2026-12-07T09:00:00.000Z" }) },
  });
  const row = await rowOf("AssemblyAI");
  expect(within(await rowOf("Soniox")).queryByRole("button", { name: "Remove key" })).toBeNull();

  fireEvent.click(within(row).getByRole("button", { name: "Remove key" }));
  expect(within(row).getByText("Remove the key of AssemblyAI?")).toBeDefined();
  fireEvent.click(within(row).getByRole("button", { name: "Keep it" }));

  expect(within(row).queryByText("Remove the key of AssemblyAI?")).toBeNull();
  expect(server.sent("DELETE /backstage/keys/assemblyai")).toEqual([]);

  fireEvent.click(within(row).getByRole("button", { name: "Remove key" }));
  fireEvent.click(within(row).getByRole("button", { name: "Remove" }));

  await waitFor(() => expect(row.querySelector(".key-row__summary")?.textContent).toBe("AssemblyAI → No key"));
  expect(server.sent("DELETE /backstage/keys/assemblyai")).toHaveLength(1);
  expect(within(row).queryByRole("button", { name: "Remove key" })).toBeNull();
  expect(within(row).queryByText("Remove the key of AssemblyAI?")).toBeNull();
});

test("a key the server refuses shows the server's text in its row and changes nothing", async () => {
  renderKeys([assemblyai, soniox], {
    "PUT /backstage/keys/soniox": { status: 404, body: { error: "There is no service called soniox." } },
  });
  const row = await rowOf("Soniox");

  fireEvent.change(within(row).getByLabelText("New key for Soniox"), { target: { value: WHOLE_KEY } });
  fireEvent.click(within(row).getByRole("button", { name: "Save key" }));

  expect((await within(row).findByRole("alert")).textContent).toBe("There is no service called soniox.");
  expect(row.querySelector(".key-row__summary")?.textContent).toBe("Soniox → No key");
  expect(within(await rowOf("AssemblyAI")).queryByRole("alert")).toBeNull();
  expect(document.body.innerHTML).not.toContain(WHOLE_KEY);
});

test("a removal the server refuses shows the server's text in its row and keeps the key", async () => {
  renderKeys([assemblyai], {
    "DELETE /backstage/keys/assemblyai": { status: 500, body: { error: "The database is not answering." } },
  });
  const row = await rowOf("AssemblyAI");

  fireEvent.click(within(row).getByRole("button", { name: "Remove key" }));
  fireEvent.click(within(row).getByRole("button", { name: "Remove" }));

  expect((await within(row).findByRole("alert")).textContent).toBe("The database is not answering.");
  expect(row.querySelector(".key-row__summary")?.textContent).toBe("AssemblyAI → aai-…9f3c");
});

test("shows the server's text when the services cannot be loaded", async () => {
  renderKeys([], { "GET /backstage/keys": { status: 500, body: { error: "The database is not answering." } } });

  expect((await screen.findByRole("alert")).textContent).toBe("The database is not answering.");
});
