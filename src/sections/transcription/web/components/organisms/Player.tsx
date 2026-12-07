import { useEffect, useRef } from "react";
import { readTextTrack, type ReadTextTrack } from "../../text-track.ts";
import { Button } from "../../../../../web/components/atoms/Button.tsx";

/**
 * Why the recording is not playing: the browser cannot decode it, the server
 * no longer has the file, or loading it was cut short and can be tried again.
 */
export type PlaybackProblem = "format" | "missing" | "interrupted";

const PROBLEM_MESSAGES: Record<PlaybackProblem, string> = {
  format: "This browser cannot play this file format. The transcript is still available below.",
  missing: "The recording file is no longer available. The transcript is still available below.",
  interrupted: "Playback was interrupted. The transcript is still available below.",
};

interface PlayerProps {
  mediaUrl: string;
  /** Changes whenever the subtitles change, which makes the browser load them again. */
  subtitlesUrl: string;
  /** The recording's language code, announced as the subtitles' language. */
  language: string;
  subtitlesOn: boolean;
  /** Set once playback has failed; the player is replaced by an explanation. */
  problem: PlaybackProblem | null;
  onSubtitlesToggle(): void;
  /** Called with the browser's media error code (`MediaError.code`), or null when it gave none. */
  onPlaybackError(code: number | null): void;
  onRetry(): void;
  /** Defaults to the browser's own text track. */
  textTrackOf?: ReadTextTrack | undefined;
}

/**
 * Plays the recording with its subtitles and one button to turn them on and
 * off. A `<video>` element is used for audio files too, because subtitles are
 * not drawn on an `<audio>` element.
 */
export function Player({
  mediaUrl,
  subtitlesUrl,
  language,
  subtitlesOn,
  problem,
  onSubtitlesToggle,
  onPlaybackError,
  onRetry,
  textTrackOf = readTextTrack,
}: PlayerProps) {
  const track = useRef<HTMLTrackElement>(null);

  // "hidden" keeps the cues loaded without drawing them. Applied again when the
  // subtitles are reloaded or the player comes back, so neither turns them back on.
  useEffect(() => {
    if (track.current) textTrackOf(track.current).mode = subtitlesOn ? "showing" : "hidden";
  }, [subtitlesOn, subtitlesUrl, problem, textTrackOf]);

  return (
    <section className="stack" aria-label="Player">
      {problem ? (
        <div className="card stack stack--tight" role="status">
          <p className="hint">{PROBLEM_MESSAGES[problem]}</p>
          {problem === "interrupted" && (
            <div>
              <Button onClick={onRetry}>Try again</Button>
            </div>
          )}
        </div>
      ) : (
        <>
          <video
            className="player__video"
            src={mediaUrl}
            controls
            preload="metadata"
            onError={event => onPlaybackError(event.currentTarget.error?.code ?? null)}
          >
            <track ref={track} kind="subtitles" src={subtitlesUrl} srcLang={language} label="Subtitles" default />
          </video>
          <div>
            <Button aria-pressed={subtitlesOn} onClick={onSubtitlesToggle}>
              Subtitles <span aria-hidden="true">{subtitlesOn ? "on" : "off"}</span>
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
