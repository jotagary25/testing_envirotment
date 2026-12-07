import { useEffect, useRef, useState } from "react";
import type { EngineOption } from "../../http/contract.ts";
import { errorMessage } from "../../../../web/api/http.ts";
import type { ApiClient, NewRecording } from "../api/client.ts";
import { ErrorMessage } from "../../../../web/components/atoms/ErrorMessage.tsx";
import { UploadForm, type RecordingDuration } from "../components/organisms/UploadForm.tsx";
import { readMediaDuration, type ReadDuration } from "../media-duration.ts";

interface UploadContainerProps {
  api: ApiClient;
  onRecordingCreated(recordingId: string): void;
  readDuration?: ReadDuration | undefined;
}

/** Loads the engines, measures the chosen file, and uploads the recording. */
export function UploadContainer({ api, onRecordingCreated, readDuration = readMediaDuration }: UploadContainerProps) {
  const [engines, setEngines] = useState<EngineOption[] | null>(null);
  const [enginesError, setEnginesError] = useState<string | null>(null);
  const [duration, setDuration] = useState<RecordingDuration>({ state: "none" });
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const chosenFile = useRef<File | null>(null);

  useEffect(() => {
    let current = true;
    api.listEngines().then(
      loaded => current && setEngines(loaded),
      failure => current && setEnginesError(errorMessage(failure)),
    );
    return () => {
      current = false;
    };
  }, [api]);

  async function measure(file: File | null) {
    chosenFile.current = file;
    if (!file) {
      setDuration({ state: "none" });
      return;
    }
    setDuration({ state: "reading" });
    const milliseconds = await readDuration(file).catch(() => null);
    // The user may have chosen another file while this one was being read.
    if (chosenFile.current === file) setDuration({ state: "read", milliseconds });
  }

  async function upload(recording: NewRecording) {
    setSubmitting(true);
    setSubmitError(null);
    try {
      const created = await api.createRecording(recording);
      onRecordingCreated(created.id);
    } catch (failure) {
      setSubmitError(errorMessage(failure));
    } finally {
      setSubmitting(false);
    }
  }

  if (enginesError) return <ErrorMessage>{enginesError}</ErrorMessage>;
  if (!engines) return <p className="hint">Loading engines…</p>;

  return (
    <UploadForm
      engines={engines}
      duration={duration}
      submitting={submitting}
      error={submitError}
      onFileChange={file => void measure(file)}
      onSubmit={recording => void upload(recording)}
    />
  );
}
