/**
 * The sections of the app, in sidebar order. A new section is one entry here
 * and one folder, `src/sections/<id>/web`, that exports its component.
 *
 * The first section is where an empty or unknown address leads.
 */

import { TRANSCRIPTION_HOME, TRANSCRIPTION_PREFIX } from "../sections/transcription/web/addresses.ts";
import { TranscriptionSection } from "../sections/transcription/web/TranscriptionSection.tsx";
import type { Section } from "./section.ts";
import { SERVICE_KEYS_HREF, SETTINGS_PREFIX } from "./settings/addresses.ts";
import { SettingsSection } from "./settings/SettingsSection.tsx";

export const SECTIONS: readonly [Section, ...Section[]] = [
  {
    id: "transcription",
    label: "Transcription",
    marker: "T",
    prefix: TRANSCRIPTION_PREFIX,
    home: TRANSCRIPTION_HOME,
    render: props => <TranscriptionSection {...props} />,
  },
  {
    id: "settings",
    label: "Settings",
    marker: "S",
    prefix: SETTINGS_PREFIX,
    home: SERVICE_KEYS_HREF,
    render: props => <SettingsSection {...props} />,
  },
];
