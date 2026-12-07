import type { SpeakerView, UtteranceView } from "../../../http/contract.ts";
import { displayName, type SpeakerNames } from "../../../domain/transcript.ts";
import { countOf } from "../../format.ts";
import { Timestamp } from "../atoms/Timestamp.tsx";
import { Collapsible } from "../../../../../web/components/molecules/Collapsible.tsx";

interface TranscriptProps {
  utterances: readonly UtteranceView[];
  speakers: readonly SpeakerView[];
}

/**
 * Every utterance in order as `[hh:mm:ss] Speaker name: text`, with the saved
 * names, in a section that starts closed.
 */
export function Transcript({ utterances, speakers }: TranscriptProps) {
  const names: SpeakerNames = {};
  for (const speaker of speakers) {
    if (speaker.name) names[speaker.label] = speaker.name;
  }

  return (
    <section aria-labelledby="transcript-heading">
      <Collapsible
        title="Transcript"
        titleId="transcript-heading"
        detail={countOf(utterances.length, "turn")}
        defaultOpen={false}
      >
        {utterances.length === 0 ? (
          <p className="hint">No speech was found in this recording.</p>
        ) : (
          <ol className="card transcript" aria-labelledby="transcript-heading">
            {utterances.map((utterance, index) => (
              <li key={index}>
                <Timestamp milliseconds={utterance.startMs} />{" "}
                <strong>{`${displayName(names, utterance.speaker)}:`}</strong> {utterance.text}
              </li>
            ))}
          </ol>
        )}
      </Collapsible>
    </section>
  );
}
