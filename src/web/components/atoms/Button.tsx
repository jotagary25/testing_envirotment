import type { ButtonHTMLAttributes } from "react";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** An outline instead of a filled button, for the action that is not the main one. */
  quiet?: boolean;
}

/** A button that does not submit a form unless it is asked to with `type="submit"`. */
export function Button({ type = "button", quiet = false, ...rest }: ButtonProps) {
  return <button {...rest} type={type} className={quiet ? "button button--quiet" : "button"} />;
}
