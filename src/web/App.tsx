import type { ApiClient } from "../sections/transcription/web/api/client.ts";
import { RecordingDetailContainer } from "../sections/transcription/web/containers/RecordingDetailContainer.tsx";
import { RecordingsListContainer } from "../sections/transcription/web/containers/RecordingsListContainer.tsx";
import { UploadContainer } from "../sections/transcription/web/containers/UploadContainer.tsx";
import type { Scheduler } from "../sections/transcription/web/containers/usePolledResource.ts";
import { HOME_HREF, navigate, recordingHref, useHashRoute } from "./hash-route.ts";
import type { ReadDuration } from "../sections/transcription/web/media-duration.ts";

interface AppProps {
  api: ApiClient;
  /** Defaults to the browser's media decoder. */
  readDuration?: ReadDuration;
  /** Defaults to a real 3 second interval. */
  schedule?: Scheduler;
}

/** The page frame and the choice of screen: home (`#/`) or one recording (`#/recordings/<id>`). */
export function App({ api, readDuration, schedule }: AppProps) {
  const route = useHashRoute();

  return (
    <div className="page">
      <header className="page__header">
        <h1>
          <a href={HOME_HREF}>Transcriptor</a>
        </h1>
        <p className="hint">Meeting recordings turned into transcripts with named speakers.</p>
      </header>

      <main className="stack stack--loose">
        {route.screen === "recording" ? (
          <>
            <nav>
              <a href={HOME_HREF}>← All recordings</a>
            </nav>
            <RecordingDetailContainer key={route.recordingId} api={api} recordingId={route.recordingId} schedule={schedule} />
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
      </main>
    </div>
  );
}
