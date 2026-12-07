import { useEffect, useState } from "react";
import type { SectionTag, ServiceKeyView } from "../../../platform/http/contract.ts";
import { errorMessage } from "../../api/http.ts";
import type { PlatformClient } from "../../api/platform-client.ts";
import { ErrorMessage } from "../../components/atoms/ErrorMessage.tsx";
import { ALL_SECTIONS, ServiceKeys } from "../components/organisms/ServiceKeys.tsx";

interface ServiceKeysContainerProps {
  api: Pick<PlatformClient, "listKeys" | "saveKey" | "removeKey">;
}

/** The sections the services are tagged with, each once, in the order they first appear. */
function sectionsOf(services: readonly ServiceKeyView[]): SectionTag[] {
  const sections = new Map<string, SectionTag>();
  for (const service of services) {
    for (const section of service.sections) {
      if (!sections.has(section.id)) sections.set(section.id, section);
    }
  }
  return [...sections.values()];
}

/** Loads the services with what is known of their keys, and sends each change of a key to the server. */
export function ServiceKeysContainer({ api }: ServiceKeysContainerProps) {
  const [services, setServices] = useState<ServiceKeyView[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState(ALL_SECTIONS);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});

  useEffect(() => {
    let current = true;
    api.listKeys().then(
      loaded => current && setServices(loaded),
      failure => current && setLoadError(errorMessage(failure)),
    );
    return () => {
      current = false;
    };
  }, [api]);

  /** Sends one change and shows the service as the server answers it. */
  async function change(service: string, send: () => Promise<ServiceKeyView>) {
    setBusy(sending => new Set(sending).add(service));
    setErrors(({ [service]: _solved, ...others }) => others);
    try {
      const answered = await send();
      setServices(shown => shown && shown.map(one => (one.service === answered.service ? answered : one)));
    } catch (failure) {
      setErrors(others => ({ ...others, [service]: errorMessage(failure) }));
    } finally {
      setBusy(sending => new Set([...sending].filter(other => other !== service)));
    }
  }

  if (loadError) return <ErrorMessage>{loadError}</ErrorMessage>;
  if (!services) return <p className="hint">Loading the services…</p>;

  return (
    <ServiceKeys
      services={
        filter === ALL_SECTIONS
          ? services
          : services.filter(service => service.sections.some(section => section.id === filter))
      }
      sections={sectionsOf(services)}
      filter={filter}
      busy={busy}
      errors={errors}
      onFilterChange={setFilter}
      onSave={(service, key) => void change(service, () => api.saveKey(service, key))}
      onRemove={service => void change(service, () => api.removeKey(service))}
    />
  );
}
