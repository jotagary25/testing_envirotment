import { describe, expect, test } from "bun:test";
import { createEngineRegistry } from "./registry.ts";

describe("engine registry", () => {
  test("lists AssemblyAI, Soniox, ElevenLabs and Gemini in that order and marks the ones with a key as configured", () => {
    const registry = createEngineRegistry({ ASSEMBLYAI_API_KEY: "a-key", ELEVENLABS_API_KEY: "e-key", GEMINI_API_KEY: "  " });

    expect(registry.options().map(option => [option.id, option.configured])).toEqual([
      ["assemblyai", true],
      ["soniox", false],
      ["elevenlabs", true],
      ["gemini", false],
    ]);
    expect(registry.options()[2]).toMatchObject({ label: "ElevenLabs", maxDurationMs: 15 * 60 * 60 * 1000 });
    expect(registry.options()[3]).toMatchObject({ label: "Gemini Transcribe", maxDurationMs: 30 * 60 * 1000 });
  });

  test("ElevenLabs cannot be used without its key", () => {
    const registry = createEngineRegistry({ ASSEMBLYAI_API_KEY: "a-key" });

    expect(registry.get("elevenlabs")).toBeUndefined();
    expect(registry.options().find(option => option.id === "elevenlabs")?.configured).toBe(false);
  });

  test("only configured engines can be used", () => {
    const registry = createEngineRegistry({ SONIOX_API_KEY: "s-key" });

    expect(registry.get("soniox")?.description.id).toBe("soniox");
    expect(registry.get("assemblyai")).toBeUndefined();
    expect(registry.get("demo")).toBeUndefined();
  });

  test("a stored response can be interpreted even when the engine has no key any more", () => {
    const registry = createEngineRegistry({});

    expect(registry.get("assemblyai")).toBeUndefined();
    expect(registry.parser("assemblyai")?.parse({ utterances: [{ speaker: "A", text: "Hola.", start: 0, end: 500 }] }).utterances).toHaveLength(1);
    expect(registry.parser("demo")).toBeUndefined();
  });

  test("the demo engine exists only when it is switched on", () => {
    const registry = createEngineRegistry({ ENABLE_DEMO_ENGINE: "1" });

    expect(registry.options().at(-1)).toMatchObject({ id: "demo", configured: true });
    expect(registry.get("demo")).toBeDefined();
  });
});
