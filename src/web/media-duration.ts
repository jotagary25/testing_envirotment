/**
 * Reads how long a recording is without uploading it, so the form can rule
 * out the engines that would reject it.
 */

/** Resolves to the duration in milliseconds, or null when it cannot be read. */
export type ReadDuration = (file: File) => Promise<number | null>;

/**
 * Loads only the file's metadata through a media element. A `<video>`
 * element reads audio files too. Never rejects: an unreadable file is null,
 * and the server enforces the engine's limit anyway.
 */
export function readMediaDuration(
  file: File,
  createElement: () => HTMLMediaElement = () => document.createElement("video"),
): Promise<number | null> {
  return new Promise(resolve => {
    const element = createElement();
    const url = URL.createObjectURL(file);

    const finish = (durationMs: number | null) => {
      URL.revokeObjectURL(url);
      element.removeAttribute("src");
      resolve(durationMs);
    };

    element.addEventListener(
      "loadedmetadata",
      () => finish(Number.isFinite(element.duration) ? Math.round(element.duration * 1000) : null),
      { once: true },
    );
    element.addEventListener("error", () => finish(null), { once: true });

    element.preload = "metadata";
    element.src = url;
  });
}
