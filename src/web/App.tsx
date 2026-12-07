import { useCallback, useEffect, useMemo, useState } from "react";
import type { SessionView } from "../platform/http/contract.ts";
import { browserFetch, errorMessage, watchForSessionEnd, type Fetch } from "./api/http.ts";
import { createPlatformClient } from "./api/platform-client.ts";
import { ErrorMessage } from "./components/atoms/ErrorMessage.tsx";
import { FrameContainer } from "./containers/FrameContainer.tsx";
import { SignInContainer } from "./containers/SignInContainer.tsx";
import type { Section } from "./section.ts";
import { SECTIONS } from "./sections.tsx";
import { browserStorage, type FlagStorage } from "./stored-flag.ts";

interface AppProps {
  /** Defaults to the browser's `fetch`. */
  fetchFrom?: Fetch;
  sections?: readonly [Section, ...Section[]];
  /** Defaults to the browser's storage. */
  storage?: FlagStorage | null;
}

type SessionState =
  | { status: "checking" }
  | { status: "signed-out" }
  | { status: "signed-in"; session: SessionView }
  | { status: "unknown"; error: string };

/**
 * The session gate: nothing but the sign-in screen exists until the server
 * says who is signed in, and the page returns to it as soon as any call, from
 * any screen, answers that the session has ended.
 */
export function App({ fetchFrom = browserFetch, sections = SECTIONS, storage = browserStorage() }: AppProps) {
  const [state, setState] = useState<SessionState>({ status: "checking" });
  const [signOutError, setSignOutError] = useState<string | null>(null);

  const leave = useCallback(() => {
    setState({ status: "signed-out" });
    setSignOutError(null);
  }, []);

  const watchedFetch = useMemo(() => watchForSessionEnd(fetchFrom, leave), [fetchFrom, leave]);
  const api = useMemo(() => createPlatformClient(watchedFetch), [watchedFetch]);

  useEffect(() => {
    let current = true;
    api.currentSession().then(
      session => current && setState(session ? { status: "signed-in", session } : { status: "signed-out" }),
      failure => current && setState({ status: "unknown", error: errorMessage(failure) }),
    );
    return () => {
      current = false;
    };
  }, [api]);

  async function signOut() {
    setSignOutError(null);
    try {
      await api.signOut();
      leave();
    } catch (failure) {
      setSignOutError(errorMessage(failure));
    }
  }

  switch (state.status) {
    case "checking":
      return null;
    case "unknown":
      return (
        <main className="sign-in">
          <ErrorMessage>{state.error}</ErrorMessage>
        </main>
      );
    case "signed-out":
      return <SignInContainer api={api} onSignedIn={session => setState({ status: "signed-in", session })} />;
    case "signed-in":
      return (
        <FrameContainer
          sections={sections}
          session={state.session}
          fetchFrom={watchedFetch}
          storage={storage}
          signOutError={signOutError}
          onSignOut={() => void signOut()}
        />
      );
  }
}
