import { describe, expect, test } from "bun:test";
import { createCipher, UnreadableSecretError } from "./cipher.ts";

const SECRET = "0123456789abcdef0123456789abcdef0123456789ab";
const KEY = "sk-live-4f9a1c7e2b8d4f9a1c7e2b8d";

describe("sealing a service key", () => {
  test("a sealed key opens back to the same text and does not contain it", async () => {
    const cipher = await createCipher(SECRET);

    const sealed = await cipher.seal(KEY, "assemblyai");

    expect(sealed).not.toContain(KEY);
    expect(sealed).not.toContain(KEY.slice(8));
    expect(await cipher.open(sealed, "assemblyai")).toBe(KEY);
  });

  test("sealing the same key twice gives different text", async () => {
    const cipher = await createCipher(SECRET);

    expect(await cipher.seal(KEY, "assemblyai")).not.toBe(await cipher.seal(KEY, "assemblyai"));
  });

  test("a key sealed under another secret cannot be opened", async () => {
    const sealed = await (await createCipher(SECRET)).seal(KEY, "assemblyai");
    const other = await createCipher("another-secret-another-secret-another-secret");

    await expect(other.open(sealed, "assemblyai")).rejects.toBeInstanceOf(UnreadableSecretError);
  });

  test("a key sealed for one service cannot be opened as another's", async () => {
    const cipher = await createCipher(SECRET);
    const sealed = await cipher.seal(KEY, "assemblyai");

    await expect(cipher.open(sealed, "soniox")).rejects.toBeInstanceOf(UnreadableSecretError);
  });

  test.each([["plain-text"], ["v1.AAAA"], ["v1.!!!.???"], ["v9.AAAA.BBBB"], [""]])(
    "text that was never sealed (%p) is unreadable, not an unexpected failure",
    async sealed => {
      const cipher = await createCipher(SECRET);

      await expect(cipher.open(sealed, "assemblyai")).rejects.toBeInstanceOf(UnreadableSecretError);
    },
  );
});
