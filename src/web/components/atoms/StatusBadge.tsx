import type { RecordingStatus } from "../../../http/contract.ts";
import { STATUS_LABELS } from "../../format.ts";

export function StatusBadge({ status }: { status: RecordingStatus }) {
  return <span className={`badge badge--${status}`}>{STATUS_LABELS[status]}</span>;
}
