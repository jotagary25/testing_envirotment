import { useEffect, useMemo } from "react";
import { createPlatformClient } from "../api/platform-client.ts";
import type { SectionProps } from "../section.ts";
import { SERVICE_KEYS_PATH } from "./addresses.ts";
import { ServiceKeysContainer } from "./containers/ServiceKeysContainer.tsx";

/** Settings: for now, the keys of the services the sections use. */
export function SettingsSection({ path, fetchFrom, onUnknownPath }: SectionProps) {
  const api = useMemo(() => createPlatformClient(fetchFrom), [fetchFrom]);
  const unknown = path !== SERVICE_KEYS_PATH;

  useEffect(() => {
    if (unknown) onUnknownPath();
  }, [unknown, onUnknownPath]);

  if (unknown) return null;

  return (
    <div className="stack stack--loose">
      <header>
        <h1>Settings</h1>
      </header>
      <section className="stack" aria-labelledby="service-keys-heading">
        <h2 id="service-keys-heading">Service keys</h2>
        <p className="hint">
          The keys of the services each section uses. A stored key shows only its first and last characters.
        </p>
        <ServiceKeysContainer api={api} />
      </section>
    </div>
  );
}
