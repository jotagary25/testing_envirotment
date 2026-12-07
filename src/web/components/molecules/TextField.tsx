import { useId } from "react";

interface TextFieldProps {
  label: string;
  value: string;
  onChange(value: string): void;
  hint?: string | undefined;
  placeholder?: string;
  disabled?: boolean;
  /** What the browser may fill in by itself, e.g. "username". */
  autoComplete?: string;
}

/** A labelled text input with an optional hint underneath. */
export function TextField({ label, value, onChange, hint, placeholder, disabled = false, autoComplete }: TextFieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        autoComplete={autoComplete}
        aria-describedby={hint ? hintId : undefined}
        onChange={event => onChange(event.target.value)}
      />
      {hint && (
        <p id={hintId} className="hint">
          {hint}
        </p>
      )}
    </div>
  );
}
