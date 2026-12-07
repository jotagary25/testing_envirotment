import { beforeEach, describe, expect, test } from "bun:test";
import { createCipher } from "./cipher.ts";
import { MemoryKeyStore } from "./memory-key-store.ts";
import { createVault, InvalidKeyError, UnknownServiceError, type ServiceDefinition, type Vault } from "./vault.ts";

const SECRET = "0123456789abcdef0123456789abcdef0123456789ab";
const TRANSCRIPTION = { id: "transcription", label: "Transcription" };
const NOTES = { id: "notes", label: "Notes" };
const SERVICES: ServiceDefinition[] = [
  { id: "assemblyai", name: "AssemblyAI", section: TRANSCRIPTION, legacyVariable: "ASSEMBLYAI_API_KEY" },
  { id: "gemini", name: "Gemini", section: TRANSCRIPTION, legacyVariable: "GEMINI_API_KEY" },
  { id: "gemini", name: "Gemini", section: NOTES },
  { id: "soniox", name: "Soniox", section: TRANSCRIPTION, legacyVariable: "SONIOX_API_KEY" },
];
const KEY = "sk-live-4f9a1c7e2b8d4f9a1c7e2b8d";
const AT = new Date("2026-12-07T12:00:00.000Z");

let store: MemoryKeyStore;
let vault: Vault;
let unreadable: string[];

async function vaultOver(keyStore: MemoryKeyStore, secret = SECRET, services = SERVICES): Promise<Vault> {
  return createVault({
    store: keyStore,
    cipher: await createCipher(secret),
    services,
    now: () => AT,
    onUnreadable: service => void unreadable.push(service),
  });
}

beforeEach(async () => {
  unreadable = [];
  store = new MemoryKeyStore();
  vault = await vaultOver(store);
});

describe("the services and their keys", () => {
  test("every service is listed once, in the order declared, tagged with each section that uses it, without a key", async () => {
    expect(await vault.list()).toEqual([
      { service: "assemblyai", name: "AssemblyAI", sections: [TRANSCRIPTION], configured: false, preview: null, updatedAt: null },
      { service: "gemini", name: "Gemini", sections: [TRANSCRIPTION, NOTES], configured: false, preview: null, updatedAt: null },
      { service: "soniox", name: "Soniox", sections: [TRANSCRIPTION], configured: false, preview: null, updatedAt: null },
    ]);
  });

  test("a saved key shows only its first and last characters, is stored sealed, and can be read by the app", async () => {
    const view = await vault.save("assemblyai", `  ${KEY}\n`, "gary");

    expect(view).toEqual({
      service: "assemblyai",
      name: "AssemblyAI",
      sections: [TRANSCRIPTION],
      configured: true,
      preview: "sk-l…2b8d",
      updatedAt: AT.toISOString(),
    });
    expect(JSON.stringify(await vault.list())).not.toContain(KEY);
    expect(JSON.stringify(store.rows())).not.toContain(KEY);
    expect(store.rows().find(row => row.service === "assemblyai")).toMatchObject({ updatedBy: "gary" });
    expect(await vault.read("assemblyai")).toBe(KEY);
    expect(await vault.read("soniox")).toBeNull();
  });

  test.each([
    ["abcdefghijklmnop", "abcd…mnop"],
    ["abcdefghijklmno", "ab…no"],
    ["abcdefgh", "ab…gh"],
    ["abcdefg", "…"],
  ])("a key of the length of %p shows %p", async (key, preview) => {
    expect((await vault.save("soniox", key, "gary")).preview).toBe(preview);
  });

  test("a key of any length shows at most half of itself", async () => {
    for (let length = 1; length <= 64; length += 1) {
      const preview = (await vault.save("soniox", "k".repeat(length), "gary")).preview!;

      expect([length, preview.replace("…", "").length <= length / 2]).toEqual([length, true]);
    }
  });

  test("saving again replaces the key", async () => {
    await vault.save("assemblyai", KEY, "gary");

    await vault.save("assemblyai", "another-key-0000000000", "gary");

    expect(await vault.read("assemblyai")).toBe("another-key-0000000000");
  });

  test("removing a key leaves the service listed without one", async () => {
    await vault.save("assemblyai", KEY, "gary");

    const { view, removed } = await vault.remove("assemblyai", "gary");

    expect(removed).toBe(true);
    expect(view).toMatchObject({ service: "assemblyai", configured: false, preview: null, updatedAt: AT.toISOString() });
    expect(await vault.read("assemblyai")).toBeNull();
  });

  test("removing the key of a service that has none changes nothing", async () => {
    const { view, removed } = await vault.remove("assemblyai", "gary");

    expect(removed).toBe(false);
    expect(view).toMatchObject({ service: "assemblyai", configured: false, updatedAt: null });
    expect(store.rows().find(row => row.service === "assemblyai")).toMatchObject({ updatedAt: null, updatedBy: null });
    // Never touched in the app, so a key still in the environment is imported.
    expect((await vault.importFromEnvironment({ ASSEMBLYAI_API_KEY: KEY })).imported).toEqual(["assemblyai"]);
  });

  test.each([[""], ["   "], ["two words"], ["x".repeat(513)]])("a key like %p is refused and nothing is stored", async key => {
    await expect(vault.save("assemblyai", key, "gary")).rejects.toBeInstanceOf(InvalidKeyError);
    expect(await vault.read("assemblyai")).toBeNull();
  });

  test("a service the app does not know is refused", async () => {
    await expect(vault.save("openai", KEY, "gary")).rejects.toBeInstanceOf(UnknownServiceError);
    await expect(vault.remove("openai", "gary")).rejects.toBeInstanceOf(UnknownServiceError);
    expect(await vault.read("openai")).toBeNull();
  });

  test("a stored key that the current secret cannot open is listed as configured but unreadable", async () => {
    await vault.save("assemblyai", KEY, "gary");

    const afterSecretChange = await vaultOver(store, "another-secret-another-secret-another-secret");

    expect((await afterSecretChange.list())[0]).toMatchObject({ service: "assemblyai", configured: true, preview: null });
    expect(await afterSecretChange.read("assemblyai")).toBeNull();
    await afterSecretChange.read("assemblyai");
    // Reported once, however often the key is asked for, and never for a service that simply has no key.
    expect(await afterSecretChange.read("soniox")).toBeNull();
    expect(unreadable).toEqual(["assemblyai"]);
  });

  test("saving the key again ends the unreadable state, and a later one is reported again", async () => {
    await vault.save("assemblyai", KEY, "gary");
    const afterSecretChange = await vaultOver(store, "another-secret-another-secret-another-secret");
    await afterSecretChange.read("assemblyai");

    await afterSecretChange.save("assemblyai", KEY, "gary");

    expect(await afterSecretChange.read("assemblyai")).toBe(KEY);
    expect(unreadable).toEqual(["assemblyai"]);
  });

  test("a service that is no longer declared is not listed, and its stored key is kept", async () => {
    await vault.save("soniox", KEY, "gary");

    const withoutSoniox = await vaultOver(store, SECRET, SERVICES.slice(0, 3));

    expect((await withoutSoniox.list()).map(view => view.service)).toEqual(["assemblyai", "gemini"]);
    expect(store.rows().find(row => row.service === "soniox")?.secret).not.toBeNull();
  });
});

describe("keys that were configured in the environment before", () => {
  const environment = { ASSEMBLYAI_API_KEY: ` ${KEY} `, GEMINI_API_KEY: "", SONIOX_API_KEY: "soniox-key-000000000000" };

  test("are imported for services that never had a key set in the app", async () => {
    const { imported, skipped } = await vault.importFromEnvironment(environment);

    expect(imported).toEqual(["assemblyai", "soniox"]);
    expect(skipped).toEqual([]);
    expect(await vault.read("assemblyai")).toBe(KEY);
    expect(await vault.read("gemini")).toBeNull();
    expect(store.rows().find(row => row.service === "soniox")).toMatchObject({ updatedBy: "environment" });
  });

  test("are not imported again over a key that was replaced or removed in the app", async () => {
    await vault.importFromEnvironment(environment);
    await vault.save("assemblyai", "replaced-in-the-app-0000", "gary");
    await vault.remove("soniox", "gary");

    const { imported } = await vault.importFromEnvironment(environment);

    expect(imported).toEqual([]);
    expect(await vault.read("assemblyai")).toBe("replaced-in-the-app-0000");
    expect(await vault.read("soniox")).toBeNull();
  });

  test("a value that cannot be a key is skipped and named, and the others are still imported", async () => {
    const { imported, skipped } = await vault.importFromEnvironment({
      ASSEMBLYAI_API_KEY: "two words",
      GEMINI_API_KEY: "x".repeat(513),
      SONIOX_API_KEY: "soniox-key-000000000000",
    });

    expect(imported).toEqual(["soniox"]);
    expect(skipped).toEqual(["ASSEMBLYAI_API_KEY", "GEMINI_API_KEY"]);
    expect(await vault.read("assemblyai")).toBeNull();
  });

  test("a leftover invalid value is not reported for a service whose key is already managed in the app", async () => {
    await vault.save("assemblyai", KEY, "gary");
    const sealedBefore = store.rows().find(row => row.service === "assemblyai")!.secret;

    const { imported, skipped } = await vault.importFromEnvironment({ ASSEMBLYAI_API_KEY: "two words" });

    expect({ imported, skipped }).toEqual({ imported: [], skipped: [] });
    expect(store.rows().find(row => row.service === "assemblyai")!.secret).toBe(sealedBefore);
  });

  test("two app instances starting together import each key once", async () => {
    const other = await vaultOver(store);

    const [first, second] = await Promise.all([vault.importFromEnvironment(environment), other.importFromEnvironment(environment)]);

    expect([...first.imported, ...second.imported].sort()).toEqual(["assemblyai", "soniox"]);
  });
});
