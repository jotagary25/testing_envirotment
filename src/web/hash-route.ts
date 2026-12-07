/** The address of the current screen is the URL hash, e.g. `#/transcription/recordings/<id>`. */

import { useEffect, useState } from "react";

/** The current hash, kept in step with the address bar. */
export function useHash(): string {
  const [hash, setHash] = useState(() => window.location.hash);

  useEffect(() => {
    const onHashChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  return hash;
}

export function navigate(href: string): void {
  window.location.hash = href;
}

/**
 * Puts another address in place of the current one, so that "back" does not
 * return to an address that leads nowhere. The browser announces no change
 * when an entry is replaced, so the page is told here.
 */
export function replaceAddress(href: string): void {
  window.history.replaceState(null, "", href);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}
