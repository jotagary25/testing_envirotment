import type { SpeakerView } from "../../../http/contract.ts";
import { clipQuote, countOf, formatDuration } from "../../format.ts";
import { Timestamp } from "../atoms/Timestamp.tsx";
import { TextField } from "../../../../../web/components/molecules/TextField.tsx";

interface SpeakerCardProps {
  speaker: SpeakerView;
  /** The name as currently typed, saved or not. */
  name: string;
  onNameChange(name: string): void;
}

/** One speaker: an editable name next to the figures and the clipped quotes that help recognise who it is. */
export function SpeakerCard({ speaker, name, onNameChange }: SpeakerCardProps) {
  return (
    <fieldset className="speaker">
      <legend>{`Speaker ${speaker.label}`}</legend>
      <p className="speaker__figures">
        {`${countOf(speaker.turns, "turn")} · ${formatDuration(speaker.talkMs)}`}
      </p>
      <TextField label="Name" value={name} onChange={onNameChange} placeholder="Unnamed" />
      <ul className="speaker__samples">
        {speaker.samples.map(sample => (
          <li key={sample.startMs}>
            <Timestamp milliseconds={sample.startMs} /> {clipQuote(sample.text)}
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
