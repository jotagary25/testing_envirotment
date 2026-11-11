/** The two screens of the app, addressed by the URL hash: `#/` and `#/recordings/<id>`. */

import { useEffect, useState } from "react";

export type Route = { screen: "home" } | { screen: "recording"; recordingId: string };

const RECORDING_PATH = /^#\/recordings\/([^/]+)$/;

/** Anything that is not a recording's address, a malformed one included, is the home screen. */
export function parseRoute(hash: string): Route {
  const encodedId = RECORDING_PATH.exec(hash)?.[1];
  if (!encodedId) return { screen: "home" };
  try {
    return { screen: "recording", recordingId: decodeURIComponent(encodedId) };
  } catch {
    return { screen: "home" };
  }
}

export const HOME_HREF = "#/";

export function recordingHref(recordingId: string): string {
  return `#/recordings/${encodeURIComponent(recordingId)}`;
}

/** The current route, kept in step with the address bar. */
export function useHashRoute(): Route {
  const [hash, setHash] = useState(() => window.location.hash);

  useEffect(() => {
    const onHashChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  return parseRoute(hash);
}

export function navigate(href: string): void {
  window.location.hash = href;
}
