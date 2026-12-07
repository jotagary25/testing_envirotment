/**
 * What the frame knows about a section. A section lives in its own folder
 * (`src/sections/<id>/web`) and is listed once, in `sections.tsx`.
 */

import type { ReactNode } from "react";
import type { Fetch } from "./api/http.ts";

export interface SectionProps {
  /** The address after the section's prefix: "" at the prefix itself, "/recordings/abc" below it. */
  path: string;
  /** The section's way to the server; it also notices when the session has ended. */
  fetchFrom: Fetch;
  /** To call when `path` is not an address of the section. */
  onUnknownPath(): void;
}

export interface Section {
  id: string;
  /** The name shown in the sidebar. */
  label: string;
  /** One or two characters that stand for the section while the sidebar is collapsed. */
  marker: string;
  /** Every address of the section is the prefix or starts with the prefix and a slash, e.g. "#/transcription". */
  prefix: string;
  /** The address the sidebar entry opens. */
  home: string;
  render(props: SectionProps): ReactNode;
}
