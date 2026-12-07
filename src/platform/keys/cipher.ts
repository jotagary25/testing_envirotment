/**
 * Seals a service key before it is stored, so the database alone does not
 * reveal it. AES-256-GCM with a key derived from the app's secret; each sealed
 * text is tied to the service it was sealed for.
 */

/** The text cannot be opened: it was sealed under another secret, for another service, or was never sealed. */
export class UnreadableSecretError extends Error {
  override name = "UnreadableSecretError";
}

export interface Cipher {
  /** Seals `plain` for `context` (the service's id). */
  seal(plain: string, context: string): Promise<string>;
  /** Opens a text sealed for `context`. Throws `UnreadableSecretError` when it cannot. */
  open(sealed: string, context: string): Promise<string>;
}

const VERSION = "v1";
const IV_BYTES = 12;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

export async function createCipher(secret: string): Promise<Cipher> {
  const material = await crypto.subtle.importKey("raw", encoder.encode(secret), "HKDF", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: encoder.encode("lab.service-keys"), info: encoder.encode("aes-256-gcm.v1") },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  const parameters = (iv: Uint8Array<ArrayBuffer>, context: string) => ({
    name: "AES-GCM",
    iv,
    additionalData: encoder.encode(context),
  });

  return {
    async seal(plain, context) {
      const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
      const sealed = await crypto.subtle.encrypt(parameters(iv, context), key, encoder.encode(plain));
      return `${VERSION}.${Buffer.from(iv).toString("base64url")}.${Buffer.from(sealed).toString("base64url")}`;
    },

    async open(sealed, context) {
      const [version, iv, body, ...rest] = sealed.split(".");
      if (version !== VERSION || !iv || !body || rest.length > 0) throw new UnreadableSecretError("Not a sealed secret.");
      try {
        const plain = await crypto.subtle.decrypt(
          parameters(new Uint8Array(Buffer.from(iv, "base64url")), context),
          key,
          new Uint8Array(Buffer.from(body, "base64url")),
        );
        return decoder.decode(plain);
      } catch {
        throw new UnreadableSecretError("The secret cannot be opened with the current app secret.");
      }
    },
  };
}
