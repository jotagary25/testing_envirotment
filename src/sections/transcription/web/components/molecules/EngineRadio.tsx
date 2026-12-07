import { SERVICE_KEYS_HREF } from "../../../../../web/settings/addresses.ts";
import type { EngineChoice } from "../../engine-choices.ts";
import { formatDuration, formatPricePerHour } from "../../format.ts";

interface EngineRadioProps {
  choice: EngineChoice;
  checked: boolean;
  onSelect(): void;
}

/**
 * One engine of the engine picker: its label, price and limit, why it cannot be
 * selected when it cannot, and where to add its key when that is what is missing.
 */
export function EngineRadio({ choice, checked, onSelect }: EngineRadioProps) {
  const { engine, unavailableReason } = choice;
  const unavailable = unavailableReason !== null;
  return (
    <label className={unavailable ? "engine engine--unavailable" : "engine"}>
      <input type="radio" name="engine" value={engine.id} checked={checked} disabled={unavailable} onChange={onSelect} />
      <span className="engine__text">
        <span className="engine__name">{engine.label}</span>
        <span className="engine__terms">
          {`${formatPricePerHour(engine.pricePerHourUsd)} · up to ${formatDuration(engine.maxDurationMs)}`}
        </span>
        {unavailable && <span className="engine__reason">{unavailableReason}</span>}
        {!engine.configured && <a href={SERVICE_KEYS_HREF}>Add it in Settings → Service keys</a>}
      </span>
    </label>
  );
}
