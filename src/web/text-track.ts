/**
 * Reaches the text track behind a `<track>` element, which is what turns
 * subtitles on and off. It is a seam because test DOMs do not keep a track's
 * mode: the player gets this function instead of touching the element.
 */

/** The part of a text track the player drives: "showing" or "hidden". */
export type SubtitleTrack = Pick<TextTrack, "mode">;

export type ReadTextTrack = (element: HTMLTrackElement) => SubtitleTrack;

export const readTextTrack: ReadTextTrack = element => element.track;
