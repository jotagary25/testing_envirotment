import { useId } from "react";
import type { SectionTag, ServiceKeyView } from "../../../../platform/http/contract.ts";
import { ServiceKeyRow } from "../molecules/ServiceKeyRow.tsx";

/** The value of the filter that shows every section. */
export const ALL_SECTIONS = "";

interface ServiceKeysProps {
  /** The services to show, already narrowed to the chosen section. */
  services: readonly ServiceKeyView[];
  /** The sections the list can be narrowed to. */
  sections: readonly SectionTag[];
  /** The id of the chosen section, or `ALL_SECTIONS`. */
  filter: string;
  /** The ids of the services with a change on its way to the server. */
  busy: ReadonlySet<string>;
  /** Service id -> why its latest change failed. */
  errors: Readonly<Record<string, string>>;
  onFilterChange(sectionId: string): void;
  onSave(service: string, key: string): void;
  onRemove(service: string): void;
}

export function ServiceKeys({ services, sections, filter, busy, errors, onFilterChange, onSave, onRemove }: ServiceKeysProps) {
  const filterId = useId();

  return (
    <div className="stack">
      <div className="field key-filter">
        <label htmlFor={filterId}>Section</label>
        <select id={filterId} value={filter} onChange={event => onFilterChange(event.target.value)}>
          <option value={ALL_SECTIONS}>All sections</option>
          {sections.map(section => (
            <option key={section.id} value={section.id}>
              {section.label}
            </option>
          ))}
        </select>
      </div>

      <ul className="card key-rows">
        {services.map(service => (
          <ServiceKeyRow
            key={service.service}
            service={service}
            busy={busy.has(service.service)}
            error={errors[service.service] ?? null}
            onSave={key => onSave(service.service, key)}
            onRemove={() => onRemove(service.service)}
          />
        ))}
      </ul>
    </div>
  );
}
