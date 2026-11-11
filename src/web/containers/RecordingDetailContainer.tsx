import { useCallback, useState } from "react";
import type { RecordingDetail, SpeakerView } from "../../http/contract.ts";
import { errorMessage, type ApiClient } from "../api/client.ts";
import { ErrorMessage } from "../components/atoms/ErrorMessage.tsx";
import { RecordingOverview } from "../components/organisms/RecordingOverview.tsx";
import { SpeakersPanel } from "../components/organisms/SpeakersPanel.tsx";
import { Transcript } from "../components/organisms/Transcript.tsx";
import { isInProgress } from "../format.ts";
import { intervalScheduler, usePolledResource, type Scheduler } from "./usePolledResource.ts";

interface RecordingDetailContainerProps {
  api: ApiClient;
  recordingId: string;
  schedule?: Scheduler | undefined;
}

type DraftNames = Record<string, string>;

const stillTranscribing = (recording: RecordingDetail) => isInProgress(recording.status);

/** The drafts that differ from the saved names. A blank draft removes the name. */
function editedNames(speakers: readonly SpeakerView[], drafts: DraftNames): DraftNames {
  const edited: DraftNames = {};
  for (const speaker of speakers) {
    const draft = drafts[speaker.label]?.trim();
    if (draft !== undefined && draft !== (speaker.name ?? "")) edited[speaker.label] = draft;
  }
  return edited;
}

/**
 * Loads one recording and follows it until it is completed or failed; then
 * lets the user name its speakers, or collect a failed job again.
 */
export function RecordingDetailContainer({ api, recordingId, schedule = intervalScheduler }: RecordingDetailContainerProps) {
  const load = useCallback(() => api.getRecording(recordingId), [api, recordingId]);
  const recording = usePolledResource(load, stillTranscribing, schedule);

  const [draftNames, setDraftNames] = useState<DraftNames>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [resuming, setResuming] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);

  const detail = recording.value;
  const edited = detail ? editedNames(detail.speakers, draftNames) : {};

  async function saveNames() {
    setSaving(true);
    setSaveError(null);
    try {
      recording.replace(await api.renameSpeakers(recordingId, edited));
      setDraftNames({});
    } catch (failure) {
      setSaveError(errorMessage(failure));
    } finally {
      setSaving(false);
    }
  }

  async function resume() {
    setResuming(true);
    setResumeError(null);
    try {
      await api.resumeRecording(recordingId);
      await recording.refresh();
    } catch (failure) {
      setResumeError(errorMessage(failure));
    } finally {
      setResuming(false);
    }
  }

  return (
    <div className="stack stack--loose">
      {recording.error && <ErrorMessage>{recording.error}</ErrorMessage>}
      {!detail && !recording.error && <p className="hint">Loading the recording…</p>}
      {detail && (
        <>
          <RecordingOverview
            recording={detail}
            resuming={resuming}
            resumeError={resumeError}
            onResume={() => void resume()}
          />
          {detail.status === "completed" && (
            <>
              <SpeakersPanel
                speakers={detail.speakers}
                draftNames={draftNames}
                canSave={Object.keys(edited).length > 0}
                saving={saving}
                error={saveError}
                onNameChange={(label, name) => setDraftNames(drafts => ({ ...drafts, [label]: name }))}
                onSave={() => void saveNames()}
              />
              <Transcript
                utterances={detail.utterances}
                speakers={detail.speakers}
                markdownUrl={api.markdownUrl(recordingId)}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}
