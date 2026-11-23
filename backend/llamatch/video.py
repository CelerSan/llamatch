"""Videos sent with a message (step 29e): container recognised from the content, then read with
PyAV (FFmpeg inside the Python package: no external program, nothing downloaded).

From a video Llamatch keeps a few still images spread over its length (sent to models that see
images but not videos) and transcribes its sound track (llamatch/transcription)."""

import io
from dataclasses import dataclass

from llamatch.i18n import t

VIDEO_TYPES = {
    "video/mp4": "mp4",
    "video/quicktime": "mov",
    "video/webm": "webm",
    "video/x-matroska": "mkv",
}
AUDIO_ONLY_BRANDS = (b"M4A ", b"M4B ")  # MP4 files holding only sound (step 29d)
FRAME_SIDE = 1024  # longest side of the still images kept
MAX_FRAMES = 32
DEFAULT_FRAMES = 8


class VideoError(ValueError):
    """The video cannot be read (message shown in French)."""


def detect_container(data: bytes) -> str | None:
    """MP4 / QuickTime / WebM / Matroska from the first bytes. Such a file may still hold no
    picture (a WebM recording of a voice): see probe()."""
    if data[4:8] == b"ftyp":
        brand = data[8:12]
        if brand in AUDIO_ONLY_BRANDS:
            return None
        return "video/quicktime" if brand == b"qt  " else "video/mp4"
    if data.startswith(b"\x1a\x45\xdf\xa3"):
        return "video/webm" if b"webm" in data[:64] else "video/x-matroska"
    return None


@dataclass(frozen=True)
class Probe:
    has_video: bool
    has_audio: bool
    duration: float | None  # seconds
    width: int | None = None  # pixels of the pictures
    height: int | None = None


def probe(data: bytes) -> Probe:
    import av

    try:
        with av.open(io.BytesIO(data)) as container:
            duration = container.duration / av.time_base if container.duration else None
            video = container.streams.video[0] if container.streams.video else None
            return Probe(
                has_video=video is not None,
                has_audio=bool(container.streams.audio),
                duration=duration,
                width=video.width if video is not None else None,
                height=video.height if video is not None else None,
            )
    except (av.FFmpegError, ValueError, OSError) as exc:
        raise VideoError(t("video.broken")) from exc


@dataclass(frozen=True)
class Frame:
    seconds: float
    jpeg: bytes


def extract_frames(data: bytes, count: int) -> list[Frame]:
    """`count` still images spread evenly over the video (the middle of each equal part), as
    JPEG reduced to FRAME_SIDE. Fewer when the video has fewer distinct pictures."""
    import av
    from PIL import Image

    count = max(1, min(count, MAX_FRAMES))
    try:
        with av.open(io.BytesIO(data)) as container:
            stream = container.streams.video[0]
            stream.thread_type = "AUTO"
            times = [frame.time for frame in container.decode(stream) if frame.time is not None]
        if not times:
            raise VideoError(t("video.no_image"))
        # The video ends when its last picture stops being shown.
        end = times[-1] + (times[-1] - times[-2] if len(times) > 1 else 0)
        wanted = [end * (i + 0.5) / count for i in range(count)] if end > 0 else [0.0]
        chosen = sorted({min(times, key=lambda t, w=w: abs(t - w)) for w in wanted})
        frames: list[Frame] = []
        with av.open(io.BytesIO(data)) as container:
            stream = container.streams.video[0]
            pending = list(chosen)
            for frame in container.decode(stream):
                if not pending:
                    break
                if frame.time is None or abs(frame.time - pending[0]) > 1e-6:
                    continue
                pending.pop(0)
                image = frame.to_image()
                image.thumbnail((FRAME_SIDE, FRAME_SIDE), Image.Resampling.LANCZOS)
                out = io.BytesIO()
                image.convert("RGB").save(out, "JPEG", quality=85)
                frames.append(Frame(seconds=frame.time, jpeg=out.getvalue()))
    except VideoError:
        raise
    except (av.FFmpegError, ValueError, OSError, IndexError) as exc:
        raise VideoError(t("video.broken")) from exc
    return frames


def timestamp(seconds: float) -> str:
    """0:05, 1:02:03 (whole seconds, rounded down)."""
    total = int(seconds)
    hours, rest = divmod(total, 3600)
    minutes, secs = divmod(rest, 60)
    return f"{hours}:{minutes:02d}:{secs:02d}" if hours else f"{minutes}:{secs:02d}"
