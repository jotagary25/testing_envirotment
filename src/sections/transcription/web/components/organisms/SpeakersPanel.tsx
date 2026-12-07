import type { FormEvent } from "react";
import type { SpeakerView } from "../../../http/contract.ts";
import { Button } from "../../../../../web/components/atoms/Button.tsx";
import { ErrorMessage } from "../../../../../web/components/atoms/ErrorMessage.tsx";
import { Collapsible } from "../../../../../web/components/molecules/Collapsible.tsx";
import { SpeakerCard } from "../molecules/SpeakerCard.tsx";

interface SpeakersPanelProps {
  speakers: readonly SpeakerView[];
  /** Names typed but not saved yet, by speaker label. */
  draftNames: Readonly<Record<string, string>>;
  canSave: boolean;
  saving: boolean;
  error: string | null;
  onNameChange(label: string, name: string): void;
  onSave(): void;
}

/**
 * Every speaker with an editable name, saved together with one action. The
 * section starts open while a speaker still has no name.
 */
export function SpeakersPanel({ speakers, draftNames, canSave, saving, error, onNameChange, onSave }: SpeakersPanelProps) {
  function submit(event: FormEvent) {
    event.preventDefault();
    onSave();
  }

  return (
    <section aria-labelledby="speakers-heading">
      <Collapsible
        title="Speakers"
        titleId="speakers-heading"
        detail={`${speakers.length} detected`}
        defaultOpen={speakers.some(speaker => !speaker.name)}
      >
        <p className="hint">
          Naming a speaker never changes the transcribed text. Clear a name to go back to the speaker's label. The
          quotes are each speaker's longest lines, shown to help you recognise the voice.
        </p>
        <form className="stack" onSubmit={submit}>
          <div className="speakers">
            {speakers.map(speaker => (
              <SpeakerCard
                key={speaker.label}
                speaker={speaker}
                name={draftNames[speaker.label] ?? speaker.name ?? ""}
                onNameChange={name => onNameChange(speaker.label, name)}
              />
            ))}
          </div>
          {error && <ErrorMessage>{error}</ErrorMessage>}
          <div>
            <Button type="submit" disabled={!canSave || saving}>
              {saving ? "Saving…" : "Save names"}
            </Button>
          </div>
        </form>
      </Collapsible>
    </section>
  );
}
