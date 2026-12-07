import { useCallback } from "react";
import type { RecordingSummary } from "../../http/contract.ts";
import type { ApiClient } from "../api/client.ts";
import { ErrorMessage } from "../../../../web/components/atoms/ErrorMessage.tsx";
import { RecordingsList } from "../components/organisms/RecordingsList.tsx";
import { isInProgress } from "../format.ts";
import { intervalScheduler, usePolledResource, type Scheduler } from "./usePolledResource.ts";

interface RecordingsListContainerProps {
  api: ApiClient;
  schedule?: Scheduler | undefined;
}

const anyInProgress = (recordings: RecordingSummary[]) => recordings.some(recording => isInProgress(recording.status));

/** Loads the recordings and keeps the list fresh while any of them is still being transcribed. */
export function RecordingsListContainer({ api, schedule = intervalScheduler }: RecordingsListContainerProps) {
  const load = useCallback(() => api.listRecordings(), [api]);
  const recordings = usePolledResource(load, anyInProgress, schedule);

  return (
    <>
      {recordings.error && <ErrorMessage>{recordings.error}</ErrorMessage>}
      {recordings.value ? (
        <RecordingsList recordings={recordings.value} />
      ) : (
        !recordings.error && <p className="hint">Loading recordings…</p>
      )}
    </>
  );
}
