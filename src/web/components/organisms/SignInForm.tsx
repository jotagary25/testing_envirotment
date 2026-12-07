import { useRef, useState, type FormEvent } from "react";
import type { SignInRequest } from "../../../platform/http/contract.ts";
import { Button } from "../atoms/Button.tsx";
import { ErrorMessage } from "../atoms/ErrorMessage.tsx";
import { SecretField } from "../molecules/SecretField.tsx";
import { TextField } from "../molecules/TextField.tsx";

interface SignInFormProps {
  appName: string;
  submitting: boolean;
  error: string | null;
  onSubmit(credentials: SignInRequest): void;
}

/** The only screen there is without a session. */
export function SignInForm({ appName, submitting, error, onSubmit }: SignInFormProps) {
  const [username, setUsername] = useState("");
  const password = useRef<HTMLInputElement>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    const field = password.current;
    if (!field || username.trim() === "" || field.value === "") return;
    const credentials = { username: username.trim(), password: field.value };
    // The password leaves the page with the request.
    field.value = "";
    onSubmit(credentials);
  }

  return (
    <main className="sign-in">
      <form className="card stack" onSubmit={submit}>
        <h1>{appName}</h1>
        <TextField label="Username" value={username} onChange={setUsername} autoComplete="username" />
        <SecretField label="Password" inputRef={password} autoComplete="current-password" />
        {error && <ErrorMessage>{error}</ErrorMessage>}
        <div>
          <Button type="submit" disabled={submitting}>
            {submitting ? "Signing in…" : "Sign in"}
          </Button>
        </div>
      </form>
    </main>
  );
}
