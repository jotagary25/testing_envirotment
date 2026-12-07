import { describe, expect, test } from "bun:test";
import { createEngineRegistry } from "./registry.ts";

/** Stored keys the test can change, as the user would in Settings. */
function storedKeys(initial: Record<string, string> = {}) {
  const keys: Record<string, string | undefined> = { ...initial };
  return { keys, readKey: async (service: string) => keys[service] ?? null };
}

describe("engine registry", () => {
  test("lists AssemblyAI, Soniox, ElevenLabs and Gemini in that order and marks the ones with a stored key as configured", async () => {
    const registry = createEngineRegistry({ ...storedKeys({ assemblyai: "a-key", elevenlabs: "e-key" }), demo: false });

    const options = await registry.options();

    expect(options.map(option => [option.id, option.configured])).toEqual([
      ["assemblyai", true],
      ["soniox", false],
      ["elevenlabs", true],
      ["gemini", false],
    ]);
    expect(options[2]).toMatchObject({ label: "ElevenLabs", maxDurationMs: 15 * 60 * 60 * 1000 });
    expect(options[3]).toMatchObject({ label: "Gemini Transcribe", maxDurationMs: 30 * 60 * 1000 });
  });

  test("only engines with a stored key can be used", async () => {
    const registry = createEngineRegistry({ ...storedKeys({ soniox: "s-key" }), demo: false });

    expect((await registry.get("soniox"))?.description.id).toBe("soniox");
    expect(await registry.get("assemblyai")).toBeUndefined();
    expect(await registry.get("elevenlabs")).toBeUndefined();
    expect(await registry.get("demo")).toBeUndefined();
  });

  test("a key saved, replaced or removed while the app runs applies at once", async () => {
    const stored = storedKeys();
    const registry = createEngineRegistry({ ...stored, demo: false });
    expect(await registry.get("assemblyai")).toBeUndefined();

    stored.keys.assemblyai = "first-key";
    const withFirstKey = await registry.get("assemblyai");
    expect(withFirstKey).toBeDefined();
    expect((await registry.options())[0]).toMatchObject({ id: "assemblyai", configured: true });

    stored.keys.assemblyai = "second-key";
    expect(await registry.get("assemblyai")).not.toBe(withFirstKey);

    delete stored.keys.assemblyai;
    expect(await registry.get("assemblyai")).toBeUndefined();
    expect((await registry.options())[0]).toMatchObject({ id: "assemblyai", configured: false });
  });

  test("an engine is the same object while its key does not change, so it keeps what it is waiting for", async () => {
    const registry = createEngineRegistry({ ...storedKeys({ elevenlabs: "e-key" }), demo: false });

    expect(await registry.get("elevenlabs")).toBe(await registry.get("elevenlabs"));
  });

  test("a stored response can be interpreted even when the engine has no key any more", () => {
    const registry = createEngineRegistry({ ...storedKeys(), demo: false });

    expect(registry.parser("assemblyai")?.parse({ utterances: [{ speaker: "A", text: "Hola.", start: 0, end: 500 }] }).utterances).toHaveLength(1);
    expect(registry.parser("demo")).toBeUndefined();
  });

  test("the demo engine exists only when it is switched on, and needs no key", async () => {
    const registry = createEngineRegistry({ ...storedKeys(), demo: true });

    expect((await registry.options()).at(-1)).toMatchObject({ id: "demo", configured: true });
    expect(await registry.get("demo")).toBeDefined();
    expect(registry.parser("demo")).toBeDefined();
  });
});
