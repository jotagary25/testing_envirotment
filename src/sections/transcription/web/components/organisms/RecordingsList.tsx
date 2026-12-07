import type { RecordingSummary } from "../../../http/contract.ts";
import { formatDateTime, formatDuration } from "../../format.ts";
import { recordingHref } from "../../../../../web/hash-route.ts";
import { StatusBadge } from "../atoms/StatusBadge.tsx";

export function RecordingsList({ recordings }: { recordings: readonly RecordingSummary[] }) {
  if (recordings.length === 0) return <p className="hint">No recordings yet.</p>;

  return (
    <div className="card table-scroll">
      <table>
        <thead>
          <tr>
            <th scope="col">Recording</th>
            <th scope="col">Engine</th>
            <th scope="col">Status</th>
            <th scope="col">Duration</th>
            <th scope="col">Created</th>
          </tr>
        </thead>
        <tbody>
          {recordings.map(recording => (
            <tr key={recording.id}>
              <td>
                <a href={recordingHref(recording.id)}>{recording.filename}</a>
              </td>
              <td>{recording.engine}</td>
              <td>
                <StatusBadge status={recording.status} />
              </td>
              <td>{recording.durationMs === null ? "—" : formatDuration(recording.durationMs)}</td>
              <td>{formatDateTime(recording.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
