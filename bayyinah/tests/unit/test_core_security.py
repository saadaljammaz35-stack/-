"""Crypto, file-type detection, security helpers, audio quality, trust codes."""

from __future__ import annotations

import io
import os

import numpy as np
import pytest

from bayyinah_ai.audio.features import SR, assess_quality, cepstral_stats
from bayyinah_api.core.crypto import DecryptionError, decrypt_stream, encrypt_stream
from bayyinah_api.core.files import FileRejected, accepts, detect, sanitize_filename
from bayyinah_api.core.security import (
    hash_password,
    hmac_hex,
    normalize_code,
    password_problems,
    truncate_ip,
    verify_password,
)

KEY = os.urandom(32)


def _enc(data: bytes, chunk: int = 1024) -> bytes:
    out = io.BytesIO()
    encrypt_stream(io.BytesIO(data), out, KEY, chunk_size=chunk)
    return out.getvalue()


class TestCrypto:
    @pytest.mark.parametrize("size", [0, 1, 1023, 1024, 1025, 5000])
    def test_roundtrip(self, size: int) -> None:
        data = os.urandom(size)
        assert b"".join(decrypt_stream(io.BytesIO(_enc(data)), KEY)) == data

    def test_bit_flip_detected(self) -> None:
        blob = bytearray(_enc(os.urandom(3000)))
        blob[-20] ^= 0x01
        with pytest.raises(DecryptionError):
            b"".join(decrypt_stream(io.BytesIO(bytes(blob)), KEY))

    def test_truncation_detected(self) -> None:
        blob = _enc(os.urandom(3000))
        cut = blob[: len(blob) - (1024 + 16 + 4)]  # drop the last chunk
        with pytest.raises(DecryptionError):
            b"".join(decrypt_stream(io.BytesIO(cut), KEY))

    def test_wrong_key_rejected(self) -> None:
        with pytest.raises(DecryptionError):
            b"".join(decrypt_stream(io.BytesIO(_enc(b"secret")), os.urandom(32)))

    def test_ciphertext_hides_plaintext(self) -> None:
        assert b"transcript" not in _enc(b"transcript " * 100)


class TestFileDetection:
    @pytest.mark.parametrize(
        ("head", "fmt"),
        [
            (b"\xff\xd8\xff\xe0" + b"\0" * 20, "jpeg"),
            (b"\x89PNG\r\n\x1a\n" + b"\0" * 8, "png"),
            (b"RIFF\0\0\0\0WEBPVP8 ", "webp"),
            (b"RIFF\0\0\0\0WAVEfmt ", "wav"),
            (b"ID3\x04\0\0\0\0\0\0\0\0", "mp3"),
            (b"fLaC\0\0\0\x22" + b"\0" * 8, "flac"),
            (b"OggS\0\x02" + b"\0" * 10, "ogg"),
            (b"\0\0\0\x20ftypM4A \0\0\0\0", "m4a"),
            (b"\0\0\0\x18ftypmp42\0\0\0\0", "mp4"),
            (b"\0\0\0\x14ftypqt  \0\0\0\0", "mov"),
            (b"\x1a\x45\xdf\xa3\x01\0\0\0\0\0\0\x1f\x42\x86\x81\x01webm", "webm"),
            (b"RIFF\0\0\0\0AVI LIST", "avi"),
        ],
    )
    def test_allowed_formats(self, head: bytes, fmt: str) -> None:
        d = detect(head + b"\0" * 16)
        assert d is not None and d.fmt == fmt

    @pytest.mark.parametrize(
        "head",
        [b"MZ\x90\0" + b"\0" * 20, b"\x7fELF\x02\x01" + b"\0" * 20, b"PK\x03\x04" + b"\0" * 20, b"%PDF-1.7" + b"\0" * 20,
         b"#!/bin/sh\nrm -rf /\n" + b"\0" * 10, b"<svg xmlns='http://www.w3.org/2000/svg'><script>",
         b"<!DOCTYPE html><html><script>alert(1)</script>", b"\xca\xfe\xba\xbe" + b"\0" * 20],
    )  # fmt: skip
    def test_blocked_signatures(self, head: bytes) -> None:
        with pytest.raises(FileRejected):
            detect(head)

    def test_extension_and_client_mime_are_irrelevant(self) -> None:
        # an executable is rejected regardless of what the client claims
        with pytest.raises(FileRejected):
            detect(b"MZ" + b"\0" * 40)

    def test_kind_acceptance(self) -> None:
        png = detect(b"\x89PNG\r\n\x1a\n" + b"\0" * 20)
        assert png and accepts(png, "image") and not accepts(png, "audio")

    def test_sanitize_filename(self) -> None:
        assert sanitize_filename("../../etc/passwd") == "passwd"
        assert sanitize_filename("C:\\x\\تسجيل صوتي.m4a") == "تسجيل صوتي.m4a"
        assert sanitize_filename("a\x00b\u202e.mp3") == "ab.mp3"


class TestSecurityHelpers:
    def test_password_hash_roundtrip(self) -> None:
        h = hash_password("Truth-Before-Trust-2026")
        assert h.startswith("$argon2id$")
        assert verify_password(h, "Truth-Before-Trust-2026")
        assert not verify_password(h, "wrong")
        assert not verify_password(None, "anything")

    def test_password_policy(self) -> None:
        assert password_problems("short", "a@b.com")
        assert password_problems("aaaaaaaaaaaa", "a@b.com")
        assert password_problems("sarah-secure-2026", "sarah@example.com")
        assert not password_problems("Truth-Before-Trust-2026", "a@b.com")

    def test_ip_truncation(self) -> None:
        assert truncate_ip("203.0.113.77") == "203.0.113.0/24"
        assert truncate_ip("2001:db8:abcd:12::1") == "2001:db8:abcd::/48"
        assert truncate_ip("garbage") is None

    def test_hmac_domain_separation(self) -> None:
        assert hmac_hex("123456", purpose="invite") != hmac_hex("123456", purpose="challenge:x")

    def test_code_normalisation(self) -> None:
        assert normalize_code(" ab-c d ") == "ABCD"


class TestAudioQuality:
    def test_silence_has_no_speech(self) -> None:
        q = assess_quality(np.zeros(SR * 3, dtype=np.float32), [], None)
        assert q.speech_s == 0 and "quality.no_speech" in q.issues and q.score < 0.1

    def test_clipping_and_narrowband_detected(self) -> None:
        t = np.arange(SR * 4) / SR
        x = np.clip(1.5 * np.sin(2 * np.pi * 300 * t), -1, 1).astype(np.float32)
        q = assess_quality(x, [(0, len(x))], 24000)
        assert "quality.clipping" in q.issues
        assert "quality.narrowband" in q.issues
        assert "quality.low_bitrate" in q.issues

    def test_lfcc_stats_shape(self) -> None:
        x = np.random.default_rng(0).normal(0, 0.1, SR * 2).astype(np.float32)
        assert cepstral_stats(x).shape == (80,)
        assert np.isfinite(cepstral_stats(x, scale="mel")).all()
