import type { EngineChoice } from "../../engine-choices.ts";
import { formatDuration, formatPricePerHour } from "../../format.ts";

interface EngineRadioProps {
  choice: EngineChoice;
  checked: boolean;
  onSelect(): void;
}

/** One engine of the engine picker: its label, price and limit, and why it cannot be selected when it cannot. */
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
      </span>
    </label>
  );
}
