"""Upload inspection: real file type from magic bytes, never from the client.

The client's Content-Type header and filename extension are ignored for
security decisions. A file is accepted only if its leading bytes match an
allowed signature for the requested analysis kind; known executable, archive,
script and document signatures are rejected explicitly.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass


@dataclass(frozen=True)
class Detected:
    fmt: str  # mp3, wav, m4a, mp4, mov, ogg, flac, webm, avi, jpeg, png, webp, aac
    mime: str
    family: str  # audio | video | audio_or_video | image


BLOCKED_SIGNATURES: list[tuple[bytes, int, str]] = [
    (b"MZ", 0, "windows_executable"),
    (b"\x7fELF", 0, "elf_executable"),
    (b"\xfe\xed\xfa\xce", 0, "macho_executable"),
    (b"\xfe\xed\xfa\xcf", 0, "macho_executable"),
    (b"\xce\xfa\xed\xfe", 0, "macho_executable"),
    (b"\xcf\xfa\xed\xfe", 0, "macho_executable"),
    (b"\xca\xfe\xba\xbe", 0, "macho_fat_or_java_class"),
    (b"#!", 0, "script"),
    (b"PK\x03\x04", 0, "zip_archive"),
    (b"PK\x05\x06", 0, "zip_archive"),
    (b"%PDF", 0, "pdf_document"),
    (b"\xd0\xcf\x11\xe0", 0, "ole_document"),
    (b"Rar!", 0, "rar_archive"),
    (b"7z\xbc\xaf\x27\x1c", 0, "7z_archive"),
    (b"\x1f\x8b", 0, "gzip_archive"),
    (b"dex\n", 0, "android_dex"),
]

_TEXTUAL = re.compile(rb"^\s*(<\?xml|<svg|<!doctype|<html|<script|\{\s*\"|<\?php)", re.IGNORECASE)

ISO_AUDIO_BRANDS = {b"M4A ", b"M4B ", b"M4P "}
ISO_VIDEO_BRANDS = {b"isom", b"iso2", b"iso4", b"iso5", b"iso6", b"mp41", b"mp42", b"avc1", b"dash", b"MSNV",
                    b"3gp4", b"3gp5", b"3gp6", b"3g2a", b"mmp4", b"M4V ", b"f4v ", b"av01"}  # fmt: skip
QT_ATOMS = {b"moov", b"mdat", b"wide", b"free", b"skip", b"pnot"}


class FileRejected(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


def detect(head: bytes) -> Detected | None:
    if len(head) < 12:
        return None
    for sig, off, name in BLOCKED_SIGNATURES:
        if head[off : off + len(sig)] == sig:
            raise FileRejected("blocked_file_type", f"file type not allowed ({name.replace('_', ' ')})")
    if _TEXTUAL.match(head[:64]):
        raise FileRejected("blocked_file_type", "markup, script and document files are not accepted")

    if head[:3] == b"\xff\xd8\xff":
        return Detected("jpeg", "image/jpeg", "image")
    if head[:8] == b"\x89PNG\r\n\x1a\n":
        return Detected("png", "image/png", "image")
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return Detected("webp", "image/webp", "image")
    if head[:4] == b"RIFF" and head[8:12] == b"WAVE":
        return Detected("wav", "audio/wav", "audio")
    if head[:4] == b"RIFF" and head[8:12] == b"AVI ":
        return Detected("avi", "video/x-msvideo", "video")
    if head[:4] == b"fLaC":
        return Detected("flac", "audio/flac", "audio")
    if head[:4] == b"OggS":
        return Detected("ogg", "audio/ogg", "audio_or_video")
    if head[:3] == b"ID3":
        return Detected("mp3", "audio/mpeg", "audio")
    if head[:4] == b"\x1a\x45\xdf\xa3":
        if b"webm" in head[:64]:
            return Detected("webm", "video/webm", "audio_or_video")
        return Detected("mkv", "video/x-matroska", "audio_or_video")
    if head[4:8] == b"ftyp":
        brand = head[8:12]
        if brand in ISO_AUDIO_BRANDS:
            return Detected("m4a", "audio/mp4", "audio")
        if brand == b"qt  ":
            return Detected("mov", "video/quicktime", "video")
        if brand in ISO_VIDEO_BRANDS:
            return Detected("mp4", "video/mp4", "audio_or_video")
        return None
    if head[4:8] in QT_ATOMS:
        return Detected("mov", "video/quicktime", "video")
    # MPEG audio frame sync (MP3 without ID3) and AAC ADTS
    if head[0] == 0xFF and (head[1] & 0xE0) == 0xE0:
        layer = (head[1] >> 1) & 0x03
        if layer == 0:  # ADTS
            return Detected("aac", "audio/aac", "audio")
        if layer == 1:  # Layer III
            return Detected("mp3", "audio/mpeg", "audio")
    return None


def accepts(detected: Detected, kind: str) -> bool:
    if kind == "image":
        return detected.family == "image"
    if kind == "audio":
        return detected.family in {"audio", "audio_or_video"}
    if kind == "video":
        return detected.family in {"video", "audio_or_video"}
    return False


_SAFE_NAME = re.compile(r"[^\w.\- ()؀-ۿ]+")


def sanitize_filename(name: str | None) -> str | None:
    """Keep a display-only filename: no paths, no control chars, bounded length."""
    if not name:
        return None
    name = unicodedata.normalize("NFC", name).replace("\\", "/").split("/")[-1]
    name = "".join(ch for ch in name if unicodedata.category(ch)[0] != "C")
    name = _SAFE_NAME.sub("_", name).strip(" .")
    return name[:120] or None
