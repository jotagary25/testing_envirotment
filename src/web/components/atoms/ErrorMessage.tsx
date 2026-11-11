import type { ReactNode } from "react";

/** An error the user has to see; announced by screen readers as soon as it appears. */
export function ErrorMessage({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="error">
      {children}
    </p>
  );
}
