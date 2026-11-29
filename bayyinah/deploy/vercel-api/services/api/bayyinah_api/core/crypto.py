"""Streaming authenticated encryption for stored media (AES-256-GCM, chunked).

Format (all integers big-endian):

    magic "BYN1" | wrapped_dek_len (2) | wrapped_dek | base_nonce (12) | chunk_size (4)
    then repeated: ciphertext_len (4) | ciphertext+tag

* A fresh 256-bit data key (DEK) per file, wrapped with the master key using
  AES-GCM (key-encryption-key never touches file data directly).
* Each chunk is sealed with nonce = base_nonce XOR counter, and the AAD binds
  the chunk index and a final-chunk flag. Reordering, truncation and chunk
  substitution all fail authentication (the "STREAM" construction).
"""

from __future__ import annotations

import os
import struct
from collections.abc import Iterator
from typing import BinaryIO

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

MAGIC = b"BYN1"
CHUNK = 1024 * 1024


class DecryptionError(Exception):
    pass


def _nonce(base: bytes, counter: int) -> bytes:
    n = int.from_bytes(base, "big") ^ counter
    return n.to_bytes(12, "big")


def _aad(index: int, final: bool) -> bytes:
    return struct.pack(">QB", index, 1 if final else 0)


def encrypt_stream(src: BinaryIO, dst: BinaryIO, master_key: bytes, chunk_size: int = CHUNK) -> None:
    dek = AESGCM.generate_key(bit_length=256)
    wrap_nonce = os.urandom(12)
    wrapped = wrap_nonce + AESGCM(master_key).encrypt(wrap_nonce, dek, MAGIC)
    base_nonce = os.urandom(12)
    dst.write(MAGIC + struct.pack(">H", len(wrapped)) + wrapped + base_nonce + struct.pack(">I", chunk_size))
    aes = AESGCM(dek)
    index = 0
    current = src.read(chunk_size)
    while True:
        nxt = src.read(chunk_size)
        final = not nxt
        ct = aes.encrypt(_nonce(base_nonce, index), current, _aad(index, final))
        dst.write(struct.pack(">I", len(ct)) + ct)
        if final:
            break
        current, index = nxt, index + 1


def decrypt_stream(src: BinaryIO, master_key: bytes) -> Iterator[bytes]:
    head = src.read(6)
    if len(head) != 6 or head[:4] != MAGIC:
        raise DecryptionError("not an encrypted BAYYINAH object")
    (wlen,) = struct.unpack(">H", head[4:])
    wrapped = src.read(wlen)
    try:
        dek = AESGCM(master_key).decrypt(wrapped[:12], wrapped[12:], MAGIC)
    except Exception as exc:
        raise DecryptionError("key unwrap failed") from exc
    base_nonce = src.read(12)
    src.read(4)  # chunk size (informational)
    aes = AESGCM(dek)
    index = 0
    pending: bytes | None = None
    while True:
        hdr = src.read(4)
        if not hdr:
            break
        (clen,) = struct.unpack(">I", hdr)
        ct = src.read(clen)
        if len(ct) != clen:
            raise DecryptionError("truncated chunk")
        if pending is not None:
            yield pending
        # Try as non-final first; if the next read is empty, it must have been final.
        peek_pos = src.tell()
        is_last = not src.read(1)
        src.seek(peek_pos)
        try:
            pending = aes.decrypt(_nonce(base_nonce, index), ct, _aad(index, is_last))
        except Exception as exc:
            raise DecryptionError("chunk authentication failed") from exc
        index += 1
    if pending is None:
        raise DecryptionError("empty ciphertext")
    yield pending
