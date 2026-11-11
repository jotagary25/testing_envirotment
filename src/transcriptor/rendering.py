"""Render a transcript as a readable Markdown document."""

from transcriptor.transcript import Transcript


def format_timestamp(milliseconds: int) -> str:
    seconds = milliseconds // 1000
    return f"{seconds // 3600:02d}:{seconds % 3600 // 60:02d}:{seconds % 60:02d}"


def render_markdown(transcript: Transcript) -> str:
    speakers = ", ".join(transcript.display_name(label) for label in transcript.labels())
    header = [f"# {transcript.source}", ""]
    if transcript.duration_ms is not None:
        header.append(f"- Duration: {format_timestamp(transcript.duration_ms)}")
    header += [
        f"- Language: {transcript.language}",
        f"- Engine: {transcript.engine}",
        f"- Speakers: {speakers}",
        "",
    ]
    turns = [
        f"**[{format_timestamp(u.start_ms)}] {transcript.display_name(u.speaker)}:** {u.text}\n"
        for u in transcript.utterances
    ]
    return "\n".join(header + turns)
