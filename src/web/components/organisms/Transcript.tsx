import type { SpeakerView, UtteranceView } from "../../../http/contract.ts";
import { displayName, type SpeakerNames } from "../../../transcription/transcript.ts";
import { Timestamp } from "../atoms/Timestamp.tsx";

interface TranscriptProps {
  utterances: readonly UtteranceView[];
  speakers: readonly SpeakerView[];
  markdownUrl: string;
}

/** Every utterance in order as `[hh:mm:ss] Speaker name: text`, with the saved names. */
export function Transcript({ utterances, speakers, markdownUrl }: TranscriptProps) {
  const names: SpeakerNames = {};
  for (const speaker of speakers) {
    if (speaker.name) names[speaker.label] = speaker.name;
  }

  return (
    <section className="stack" aria-labelledby="transcript-heading">
      <div className="transcript__title">
        <h3 id="transcript-heading">Transcript</h3>
        <a href={markdownUrl} download>
          Download Markdown
        </a>
      </div>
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
    </section>
  );
}
