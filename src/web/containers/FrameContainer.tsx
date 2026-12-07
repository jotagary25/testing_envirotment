import { useCallback, useEffect } from "react";
import type { SessionView } from "../../platform/http/contract.ts";
import type { Fetch } from "../api/http.ts";
import { APP_NAME } from "../app-name.ts";
import { ErrorMessage } from "../components/atoms/ErrorMessage.tsx";
import { Sidebar } from "../components/organisms/Sidebar.tsx";
import { replaceAddress, useHash } from "../hash-route.ts";
import type { Section } from "../section.ts";
import { useStoredFlag, type FlagStorage } from "../stored-flag.ts";

interface FrameContainerProps {
  /** At least one. An address no section has leads to the first one. */
  sections: readonly [Section, ...Section[]];
  session: SessionView;
  fetchFrom: Fetch;
  /** Where the sidebar's state is remembered; null when the browser offers nowhere. */
  storage: FlagStorage | null;
  signOutError: string | null;
  onSignOut(): void;
}

const SIDEBAR_COLLAPSED_KEY = "sidebar-collapsed";

/** The section an address belongs to and the rest of the address, or null when no section has it. */
function sectionAt(sections: readonly Section[], hash: string): { section: Section; path: string } | null {
  for (const section of sections) {
    if (hash === section.prefix) return { section, path: "" };
    if (hash.startsWith(`${section.prefix}/`)) return { section, path: hash.slice(section.prefix.length) };
  }
  return null;
}

/** What a signed-in user sees: the sidebar and the section the address names. */
export function FrameContainer({ sections, session, fetchFrom, storage, signOutError, onSignOut }: FrameContainerProps) {
  const hash = useHash();
  const [collapsed, setCollapsed] = useStoredFlag(SIDEBAR_COLLAPSED_KEY, storage);
  const open = sectionAt(sections, hash);

  const defaultAddress = sections[0].home;
  const goToDefault = useCallback(() => replaceAddress(defaultAddress), [defaultAddress]);

  const nowhere = open === null;
  useEffect(() => {
    if (nowhere) goToDefault();
  }, [nowhere, goToDefault]);

  return (
    <div className="frame">
      <Sidebar
        appName={APP_NAME}
        entries={sections.map(section => ({
          id: section.id,
          label: section.label,
          marker: section.marker,
          href: section.home,
          current: section === open?.section,
        }))}
        username={session.username}
        collapsed={collapsed}
        onToggle={() => setCollapsed(!collapsed)}
        onSignOut={onSignOut}
      />
      <main className="frame__content">
        {signOutError && <ErrorMessage>{signOutError}</ErrorMessage>}
        {open?.section.render({ path: open.path, fetchFrom, onUnknownPath: goToDefault })}
      </main>
    </div>
  );
}
