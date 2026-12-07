import { useEffect, useMemo } from "react";
import { navigate } from "../../../web/hash-route.ts";
import type { SectionProps } from "../../../web/section.ts";
import { TRANSCRIPTION_HOME, recordingHref, screenAt } from "./addresses.ts";
import { createApiClient } from "./api/client.ts";
import { RecordingDetailContainer } from "./containers/RecordingDetailContainer.tsx";
import { RecordingsListContainer } from "./containers/RecordingsListContainer.tsx";
import { UploadContainer } from "./containers/UploadContainer.tsx";
import type { Scheduler } from "./containers/usePolledResource.ts";
import type { ReadDuration } from "./media-duration.ts";

interface TranscriptionSectionProps extends SectionProps {
  /** Defaults to the browser's media decoder. */
  readDuration?: ReadDuration;
  /** Defaults to a real 3 second interval. */
  schedule?: Scheduler;
}

/** The Transcription section: the upload form and the recordings at its own address, one recording below it. */
export function TranscriptionSection({ path, fetchFrom, onUnknownPath, readDuration, schedule }: TranscriptionSectionProps) {
  const api = useMemo(() => createApiClient(fetchFrom), [fetchFrom]);
  const screen = screenAt(path);
  const unknown = screen === null;

  useEffect(() => {
    if (unknown) onUnknownPath();
  }, [unknown, onUnknownPath]);

  if (!screen) return null;

  return (
    <div className="stack stack--loose">
      <header>
        <h1>Transcription</h1>
        <p className="hint">Meeting recordings turned into transcripts with named speakers.</p>
      </header>

      {screen.screen === "recording" ? (
        <>
          <nav>
            <a href={TRANSCRIPTION_HOME}>← All recordings</a>
          </nav>
          <RecordingDetailContainer key={screen.recordingId} api={api} recordingId={screen.recordingId} schedule={schedule} />
        </>
      ) : (
        <>
          <section className="stack" aria-labelledby="upload-heading">
            <h2 id="upload-heading">New transcription</h2>
            <UploadContainer
              api={api}
              readDuration={readDuration}
              onRecordingCreated={recordingId => navigate(recordingHref(recordingId))}
            />
          </section>
          <section className="stack" aria-labelledby="recordings-heading">
            <h2 id="recordings-heading">Recordings</h2>
            <RecordingsListContainer api={api} schedule={schedule} />
          </section>
        </>
      )}
    </div>
  );
}
