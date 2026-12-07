import { useRef, useState, type FormEvent } from "react";
import type { ServiceKeyView } from "../../../../platform/http/contract.ts";
import { Button } from "../../../components/atoms/Button.tsx";
import { ErrorMessage } from "../../../components/atoms/ErrorMessage.tsx";
import { SecretField } from "../../../components/molecules/SecretField.tsx";

interface ServiceKeyRowProps {
  service: ServiceKeyView;
  /** True while a change to this service is on its way to the server. */
  busy: boolean;
  error: string | null;
  onSave(key: string): void;
  onRemove(): void;
}

/** What the server says about the stored key: its two ends, that there is none, or that it cannot be read. */
function StoredKey({ service }: { service: ServiceKeyView }) {
  if (!service.configured) return <span className="hint">No key</span>;
  if (service.preview === null) {
    return <span className="key-row__unreadable">The stored key cannot be read. Save it again.</span>;
  }
  return <code className="key-row__preview">{service.preview}</code>;
}

/**
 * One service as `name → key`, with its section tags, the way to set or
 * replace its key and, when it has one, the way to remove it after confirming.
 */
export function ServiceKeyRow({ service, busy, error, onSave, onRemove }: ServiceKeyRowProps) {
  const input = useRef<HTMLInputElement>(null);
  const [filled, setFilled] = useState(false);
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);

  function save(event: FormEvent) {
    event.preventDefault();
    const field = input.current;
    if (!field || field.value.trim() === "") return;
    const key = field.value;
    field.value = "";
    setFilled(false);
    onSave(key);
  }

  function remove() {
    setConfirmingRemoval(false);
    onRemove();
  }

  return (
    <li className="key-row">
      <div className="key-row__heading">
        <p className="key-row__summary">
          <span className="key-row__name">{service.name}</span>
          {" → "}
          <StoredKey service={service} />
        </p>
        <ul className="tags" aria-label={`Sections that use ${service.name}`}>
          {service.sections.map(section => (
            <li key={section.id} className="tag">
              {section.label}
            </li>
          ))}
        </ul>
      </div>

      <form className="key-row__form" onSubmit={save}>
        <SecretField
          label={`New key for ${service.name}`}
          inputRef={input}
          autoComplete="off"
          disabled={busy}
          onFilledChange={setFilled}
        />
        <Button type="submit" disabled={!filled || busy}>
          {service.configured ? "Replace key" : "Save key"}
        </Button>
        {service.configured && !confirmingRemoval && (
          <Button quiet disabled={busy} onClick={() => setConfirmingRemoval(true)}>
            Remove key
          </Button>
        )}
      </form>

      {service.configured && confirmingRemoval && (
        <div className="key-row__confirm">
          <p>{`Remove the key of ${service.name}?`}</p>
          <Button disabled={busy} onClick={remove}>
            Remove
          </Button>
          <Button quiet onClick={() => setConfirmingRemoval(false)}>
            Keep it
          </Button>
        </div>
      )}

      {error && <ErrorMessage>{error}</ErrorMessage>}
    </li>
  );
}
