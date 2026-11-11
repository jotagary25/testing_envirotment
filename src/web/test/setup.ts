/**
 * Preloaded before every UI test: gives Bun a DOM and unmounts whatever a
 * test rendered. The DOM has to exist before Testing Library is loaded,
 * because the library binds `screen` to `document.body` on import.
 */

import { afterEach } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

GlobalRegistrator.register({ url: "http://localhost/" });

const { cleanup } = await import("@testing-library/react");

afterEach(() => {
  cleanup();
  window.location.hash = "";
});
