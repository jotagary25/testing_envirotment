import { useEffect, useRef } from "react";
import { readTextTrack, type ReadTextTrack } from "../../text-track.ts";
import { Button } from "../atoms/Button.tsx";

interface PlayerProps {
  mediaUrl: string;
  /** Changes whenever the subtitles change, which makes the browser load them again. */
  subtitlesUrl: string;
  /** The recording's language code, announced as the subtitles' language. */
  language: string;
  subtitlesOn: boolean;
  /** True once the browser has refused to play the file. */
  playbackFailed: boolean;
  onSubtitlesToggle(): void;
  onPlaybackFailed(): void;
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
  playbackFailed,
  onSubtitlesToggle,
  onPlaybackFailed,
  textTrackOf = readTextTrack,
}: PlayerProps) {
  const track = useRef<HTMLTrackElement>(null);

  // "hidden" keeps the cues loaded without drawing them. Applied again when the
  // subtitles are reloaded, so a reload never turns them back on.
  useEffect(() => {
    if (track.current) textTrackOf(track.current).mode = subtitlesOn ? "showing" : "hidden";
  }, [subtitlesOn, subtitlesUrl, textTrackOf]);

  return (
    <section className="stack" aria-label="Player">
      {playbackFailed ? (
        <p className="card hint" role="status">
          This browser cannot play this file format. The transcript is still available below.
        </p>
      ) : (
        <>
          <video className="player__video" src={mediaUrl} controls preload="metadata" onError={onPlaybackFailed}>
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
