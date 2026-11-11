import { formatTimestamp } from "../../../transcription/transcript.ts";

/** A moment of the recording, written `[hh:mm:ss]`. */
export function Timestamp({ milliseconds }: { milliseconds: number }) {
  return <span className="timestamp">{`[${formatTimestamp(milliseconds)}]`}</span>;
}
