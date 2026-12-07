import { useState } from "react";
import type { SessionView, SignInRequest } from "../../platform/http/contract.ts";
import { HttpError, errorMessage } from "../api/http.ts";
import type { PlatformClient } from "../api/platform-client.ts";
import { APP_NAME } from "../app-name.ts";
import { SignInForm } from "../components/organisms/SignInForm.tsx";

interface SignInContainerProps {
  api: Pick<PlatformClient, "signIn">;
  onSignedIn(session: SessionView): void;
}

const TOO_MANY_ATTEMPTS = 429;

function formatWait(seconds: number): string {
  if (seconds < 60) return seconds === 1 ? "1 second" : `${seconds} seconds`;
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

/** The server's own text, except after too many attempts, where the wait it asks for is spelled out. */
function signInFailure(failure: unknown): string {
  if (failure instanceof HttpError && failure.status === TOO_MANY_ATTEMPTS && failure.retryAfterSeconds !== null) {
    return `Too many failed attempts. Try again in ${formatWait(failure.retryAfterSeconds)}.`;
  }
  return errorMessage(failure);
}

/** Sends the credentials and reports who signed in. */
export function SignInContainer({ api, onSignedIn }: SignInContainerProps) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signIn(credentials: SignInRequest) {
    setSubmitting(true);
    setError(null);
    try {
      onSignedIn(await api.signIn(credentials));
    } catch (failure) {
      setError(signInFailure(failure));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SignInForm appName={APP_NAME} submitting={submitting} error={error} onSubmit={credentials => void signIn(credentials)} />
  );
}
