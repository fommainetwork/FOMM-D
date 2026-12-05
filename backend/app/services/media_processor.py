import io
import json
import logging
import subprocess
import tempfile
from dataclasses import dataclass

from PIL import Image, ImageOps

logger = logging.getLogger(__name__)


@dataclass
class MediaMetadataResult:
    width: int | None = None
    height: int | None = None
    duration_seconds: float | None = None
    thumbnail_bytes: bytes | None = None


def inspect_magic_bytes(data_prefix: bytes, ext: str) -> bool:
    """Basic server-side magic-byte check to reject spoofed executables/HTML disguised as media."""
    lower = data_prefix[:64].lstrip().lower()
    if ext not in {".svg", ".txt", ".json", ".csv"}:
        if lower.startswith((b"<!doctype html", b"<html", b"<script", b"mz", b"\x7felf")):
            return False
    if ext == ".png" and not data_prefix.startswith(b"\x89PNG\r\n\x1a\n"):
        return False
    if ext in {".jpg", ".jpeg"} and not data_prefix.startswith(b"\xff\xd8\xff"):
        return False
    if ext == ".gif" and not (data_prefix.startswith(b"GIF87a") or data_prefix.startswith(b"GIF89a")):
        return False
    if ext == ".pdf" and not data_prefix.startswith(b"%PDF-"):
        return False
    return True


def extract_image_metadata_and_thumbnail(file_path: str, ext: str) -> MediaMetadataResult:
    if ext == ".svg":
        return MediaMetadataResult()
    try:
        with Image.open(file_path) as img:
            img = ImageOps.exif_transpose(img)
            width, height = img.size
            thumb = img.copy()
            thumb.thumbnail((480, 360))
            if thumb.mode not in ("RGB", "RGBA"):
                thumb = thumb.convert("RGB")
            buf = io.BytesIO()
            thumb.save(buf, format="WEBP", quality=82)
            return MediaMetadataResult(
                width=width,
                height=height,
                thumbnail_bytes=buf.getvalue(),
            )
    except Exception as exc:
        logger.warning("Image metadata/thumbnail extraction failed: %s", exc)
        return MediaMetadataResult()


def extract_video_metadata_and_thumbnail(file_path: str) -> MediaMetadataResult:
    width: int | None = None
    height: int | None = None
    duration: float | None = None
    thumb_bytes: bytes | None = None

    try:
        probe = subprocess.run(
            [
                "ffprobe",
                "-v",
                "quiet",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                file_path,
            ],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        if probe.returncode == 0 and probe.stdout:
            info = json.loads(probe.stdout)
            fmt = info.get("format", {})
            if fmt.get("duration"):
                duration = round(float(fmt["duration"]), 2)
            for stream in info.get("streams", []):
                if stream.get("codec_type") == "video":
                    width = stream.get("width")
                    height = stream.get("height")
                    break
    except Exception as exc:
        logger.warning("ffprobe failed: %s", exc)

    try:
        with tempfile.NamedTemporaryFile(suffix=".jpg") as tmp_thumb:
            seek_ts = "00:00:01" if (duration and duration > 2) else "00:00:00"
            ff = subprocess.run(
                [
                    "ffmpeg",
                    "-y",
                    "-ss",
                    seek_ts,
                    "-i",
                    file_path,
                    "-vframes",
                    "1",
                    "-vf",
                    "scale=480:-2",
                    tmp_thumb.name,
                ],
                capture_output=True,
                timeout=20,
                check=False,
            )
            if ff.returncode == 0:
                with Image.open(tmp_thumb.name) as img:
                    buf = io.BytesIO()
                    img.convert("RGB").save(buf, format="WEBP", quality=82)
                    thumb_bytes = buf.getvalue()
    except Exception as exc:
        logger.warning("Video thumbnail generation failed: %s", exc)

    return MediaMetadataResult(
        width=width,
        height=height,
        duration_seconds=duration,
        thumbnail_bytes=thumb_bytes,
    )


def extract_audio_metadata(file_path: str) -> MediaMetadataResult:
    try:
        probe = subprocess.run(
            [
                "ffprobe",
                "-v",
                "quiet",
                "-print_format",
                "json",
                "-show_format",
                file_path,
            ],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        if probe.returncode == 0 and probe.stdout:
            info = json.loads(probe.stdout)
            dur = info.get("format", {}).get("duration")
            if dur:
                return MediaMetadataResult(duration_seconds=round(float(dur), 2))
    except Exception as exc:
        logger.warning("Audio ffprobe failed: %s", exc)
    return MediaMetadataResult()
