import { useState, type ReactNode } from "react";

interface CollapsibleProps {
  title: string;
  /** The id of the title's heading, so the content can be labelled by it. */
  titleId: string;
  /** A short figure shown next to the title, readable while the section is closed. */
  detail: string;
  defaultOpen: boolean;
  children: ReactNode;
}

/**
 * A section the user opens and closes from its title. `defaultOpen` only
 * decides how it starts: after that the section stays as the user left it,
 * so it never opens or closes under them when the data changes.
 */
export function Collapsible({ title, titleId, detail, defaultOpen, children }: CollapsibleProps) {
  const [startsOpen] = useState(defaultOpen);

  return (
    <details className="collapsible" open={startsOpen}>
      <summary>
        <h3 id={titleId}>{title}</h3> <span className="collapsible__detail">{detail}</span>
      </summary>
      <div className="stack">{children}</div>
    </details>
  );
}
