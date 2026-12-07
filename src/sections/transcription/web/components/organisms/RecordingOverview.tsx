import type { RecordingSummary } from "../../../http/contract.ts";
import { formatDateTime, formatDuration, isInProgress } from "../../format.ts";
import { Button } from "../../../../../web/components/atoms/Button.tsx";
import { ButtonLink } from "../../../../../web/components/atoms/ButtonLink.tsx";
import { ErrorMessage } from "../../../../../web/components/atoms/ErrorMessage.tsx";
import { StatusBadge } from "../atoms/StatusBadge.tsx";

interface RecordingOverviewProps {
  recording: RecordingSummary;
  resuming: boolean;
  resumeError: string | null;
  onResume(): void;
  /** Where the transcript downloads from as Markdown; only a completed recording has one. */
  markdownUrl?: string | undefined;
}

/**
 * What a recording is and how its transcription is going, with the Markdown
 * download once it is completed and the way out when it failed.
 */
export function RecordingOverview({ recording, resuming, resumeError, onResume, markdownUrl }: RecordingOverviewProps) {
  return (
    <section className="card stack">
      <div className="overview__title">
        <h2>{recording.filename}</h2>
        <StatusBadge status={recording.status} />
      </div>

      <dl className="facts">
        <div>
          <dt>Engine</dt>
          <dd>{recording.engine}</dd>
        </div>
        <div>
          <dt>Language</dt>
          <dd>{recording.language}</dd>
        </div>
        {recording.durationMs !== null && (
          <div>
            <dt>Duration</dt>
            <dd>{formatDuration(recording.durationMs)}</dd>
          </div>
        )}
        <div>
          <dt>Created</dt>
          <dd>{formatDateTime(recording.createdAt)}</dd>
        </div>
      </dl>

      {markdownUrl && (
        <div>
          <ButtonLink href={markdownUrl} download>
            Download Markdown
          </ButtonLink>
        </div>
      )}

      {isInProgress(recording.status) && <p className="hint">This page refreshes every few seconds.</p>}

      {recording.status === "failed" && (
        <>
          <ErrorMessage>{recording.error ?? "The transcription failed."}</ErrorMessage>
          {recording.resumable && (
            <div className="stack stack--tight">
              <p className="hint">
                The job was already submitted to the engine. Collecting it again does not charge you twice.
              </p>
              <div>
                <Button onClick={onResume} disabled={resuming}>
                  {resuming ? "Collecting…" : "Collect the transcript again"}
                </Button>
              </div>
              {resumeError && <ErrorMessage>{resumeError}</ErrorMessage>}
            </div>
          )}
        </>
      )}
    </section>
  );
}
