import type { ButtonHTMLAttributes } from "react";

/** A button that does not submit a form unless it is asked to with `type="submit"`. */
export function Button({ type = "button", ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button {...rest} type={type} className="button" />;
}
