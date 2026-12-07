import { useId, type RefObject } from "react";

interface SecretFieldProps {
  label: string;
  /**
   * The input itself. Whoever sends the secret reads it from here and empties
   * the input: the secret is never copied into the page's state.
   */
  inputRef: RefObject<HTMLInputElement | null>;
  autoComplete: "off" | "current-password";
  disabled?: boolean;
  /** Told whether the input holds anything, which is all the page needs to know before sending. */
  onFilledChange?(filled: boolean): void;
}

/** A labelled input for a password or a key: masked, and never rendered back. */
export function SecretField({ label, inputRef, autoComplete, disabled = false, onFilledChange }: SecretFieldProps) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        ref={inputRef}
        type="password"
        autoComplete={autoComplete}
        spellCheck={false}
        disabled={disabled}
        onChange={event => onFilledChange?.(event.target.value.trim() !== "")}
      />
    </div>
  );
}
