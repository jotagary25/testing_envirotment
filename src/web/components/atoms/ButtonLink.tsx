import type { AnchorHTMLAttributes } from "react";

/** A link that looks like a button, for actions the browser performs by itself, such as a download. */
export function ButtonLink(props: AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <a {...props} className="button" />;
}
