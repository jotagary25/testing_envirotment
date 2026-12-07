import { useId } from "react";

export interface SidebarEntry {
  id: string;
  label: string;
  /** Stands for the entry while the sidebar is collapsed. */
  marker: string;
  href: string;
  current: boolean;
}

interface SidebarProps {
  appName: string;
  entries: readonly SidebarEntry[];
  username: string;
  collapsed: boolean;
  onToggle(): void;
  onSignOut(): void;
}

/**
 * The left side of the frame: the sections, who is signed in and the way out.
 * Collapsed, it is a narrow rail of markers; every name stays in place for
 * screen readers, so the same entries work in both states.
 */
export function Sidebar({ appName, entries, username, collapsed, onToggle, onSignOut }: SidebarProps) {
  const bodyId = useId();

  return (
    <aside className={collapsed ? "sidebar sidebar--collapsed" : "sidebar"}>
      <div className="sidebar__top">
        <span className="sidebar__brand sidebar__label">{appName}</span>
        <button
          type="button"
          className="sidebar__toggle"
          aria-label="Sidebar"
          aria-expanded={!collapsed}
          aria-controls={bodyId}
          onClick={onToggle}
        >
          <span aria-hidden="true">{collapsed ? "»" : "«"}</span>
        </button>
      </div>

      <div id={bodyId} className="sidebar__body">
        <nav aria-label="Sections">
          <ul className="sidebar__entries">
            {entries.map(entry => (
              <li key={entry.id}>
                <a
                  className="sidebar__entry"
                  href={entry.href}
                  title={entry.label}
                  aria-current={entry.current ? "page" : undefined}
                >
                  <span className="sidebar__marker" aria-hidden="true">
                    {entry.marker}
                  </span>
                  <span className="sidebar__label">{entry.label}</span>
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="sidebar__account">
          <span className="sidebar__label sidebar__username">{username}</span>
          <button type="button" className="sidebar__entry" title="Sign out" onClick={onSignOut}>
            <span className="sidebar__marker" aria-hidden="true">
              ⏻
            </span>
            <span className="sidebar__label">Sign out</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
