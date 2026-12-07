import { useState, type FormEvent } from "react";
import type { EngineId, EngineOption } from "../../../http/contract.ts";
import type { NewRecording } from "../../api/client.ts";
import { engineChoices, selectedEngine } from "../../engine-choices.ts";
import { formatDuration } from "../../format.ts";
import { Button } from "../../../../../web/components/atoms/Button.tsx";
import { ErrorMessage } from "../../../../../web/components/atoms/ErrorMessage.tsx";
import { EngineRadio } from "../molecules/EngineRadio.tsx";
import { TextField } from "../../../../../web/components/molecules/TextField.tsx";

const DEFAULT_LANGUAGE = "es";

/** What is known about the length of the chosen file. `milliseconds` is null when it could not be read. */
export type RecordingDuration = { state: "none" } | { state: "reading" } | { state: "read"; milliseconds: number | null };

interface UploadFormProps {
  engines: readonly EngineOption[];
  duration: RecordingDuration;
  submitting: boolean;
  error: string | null;
  onFileChange(file: File | null): void;
  onSubmit(recording: NewRecording): void;
}

export function UploadForm({ engines, duration, submitting, error, onFileChange, onSubmit }: UploadFormProps) {
  const [file, setFile] = useState<File | null>(null);
  const [chosenEngine, setChosenEngine] = useState<EngineId | null>(null);
  const [language, setLanguage] = useState(DEFAULT_LANGUAGE);
  const [participants, setParticipants] = useState("");

  const durationMs = duration.state === "read" ? duration.milliseconds : null;
  const choices = engineChoices(engines, durationMs);
  const engine = selectedEngine(choices, chosenEngine);
  const matchesNames = engine?.supportsNameMatching ?? false;

  function chooseFile(chosen: File | null) {
    setFile(chosen);
    onFileChange(chosen);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!file || !engine) return;
    onSubmit({
      file,
      engine: engine.id,
      language: language.trim() || DEFAULT_LANGUAGE,
      participants: matchesNames ? participants : "",
    });
  }

  return (
    <form className="card stack" onSubmit={submit}>
      <div className="field">
        <label htmlFor="recording-file">Recording</label>
        <input
          id="recording-file"
          type="file"
          accept="video/*,audio/*"
          aria-describedby="recording-duration"
          onChange={event => chooseFile(event.target.files?.[0] ?? null)}
        />
        <p id="recording-duration" className="hint">
          {durationHint(duration)}
        </p>
      </div>

      <fieldset className="engines">
        <legend>Engine</legend>
        {choices.map(choice => (
          <EngineRadio
            key={choice.engine.id}
            choice={choice}
            checked={choice.engine.id === engine?.id}
            onSelect={() => setChosenEngine(choice.engine.id)}
          />
        ))}
        {!engine && <p className="hint">No engine can take this recording.</p>}
      </fieldset>

      <div className="field-row">
        <TextField label="Language" value={language} onChange={setLanguage} hint="Language code, for example es or en." />
        <TextField
          label="Participants"
          value={participants}
          onChange={setParticipants}
          placeholder="Ana, Bruno, Carla"
          disabled={!matchesNames}
          hint={
            matchesNames
              ? "Comma separated. The engine matches these names to the speakers, best effort."
              : "This engine does not match names. Name the speakers after transcription."
          }
        />
      </div>

      {error && <ErrorMessage>{error}</ErrorMessage>}

      <div>
        <Button type="submit" disabled={!file || !engine || submitting}>
          {submitting ? "Uploading…" : "Transcribe"}
        </Button>
      </div>
    </form>
  );
}

function durationHint(duration: RecordingDuration): string {
  if (duration.state === "none") return "A video or audio file. The whole recording is sent in one request.";
  if (duration.state === "reading") return "Reading the duration…";
  return duration.milliseconds === null
    ? "Duration unknown. The server checks the engine's limit."
    : `Duration: ${formatDuration(duration.milliseconds)}`;
}
