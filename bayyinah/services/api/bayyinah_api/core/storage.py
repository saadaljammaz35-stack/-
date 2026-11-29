"""Object storage for user media.

Two backends behind one interface:
* LocalEncryptedStorage: files on disk, AES-256-GCM encrypted at rest
  (core.crypto). Used in development and single-node deployments.
* S3Storage: any S3-compatible service (AWS S3, MinIO, Supabase Storage S3
  endpoint), with server-side encryption requested on every put.

Keys are generated server-side ("media/<owner>/<media>/original"); user input
never reaches a filesystem path.
"""

from __future__ import annotations

import hashlib
import hmac
import io
import os
import re
import shutil
import tempfile
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import BinaryIO, Protocol

from .config import get_settings
from .crypto import decrypt_stream, encrypt_stream
from .security import b64key

_KEY_RE = re.compile(r"^[a-z0-9][a-z0-9/_.-]{0,250}$")


def _check_key(key: str) -> str:
    if not _KEY_RE.match(key) or ".." in key or key.startswith("/"):
        raise ValueError("invalid storage key")
    return key


class Storage(Protocol):
    def put_file(self, key: str, path: Path) -> None: ...
    def put_bytes(self, key: str, data: bytes) -> None: ...
    @contextmanager
    def open_local(self, key: str) -> Iterator[Path]: ...
    def read_bytes(self, key: str) -> bytes: ...
    def delete(self, key: str) -> None: ...
    def exists(self, key: str) -> bool: ...


class LocalEncryptedStorage:
    def __init__(self, root: Path, master_key: bytes, temp_dir: Path) -> None:
        self.root = root
        self.key = master_key
        self.temp_dir = temp_dir
        root.mkdir(parents=True, exist_ok=True, mode=0o700)
        temp_dir.mkdir(parents=True, exist_ok=True, mode=0o700)

    def _path(self, key: str) -> Path:
        p = (self.root / _check_key(key)).resolve()
        if self.root.resolve() not in p.parents:
            raise ValueError("storage key escapes root")
        return p

    def put_file(self, key: str, path: Path) -> None:
        dest = self._path(key)
        dest.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        tmp = dest.with_suffix(".tmp")
        with path.open("rb") as src, tmp.open("wb") as dst:
            encrypt_stream(src, dst, self.key)
        os.chmod(tmp, 0o600)
        tmp.replace(dest)

    def put_bytes(self, key: str, data: bytes) -> None:
        with tempfile.NamedTemporaryFile(dir=self.temp_dir, delete=False) as fh:
            fh.write(data)
            tmp = Path(fh.name)
        try:
            self.put_file(key, tmp)
        finally:
            tmp.unlink(missing_ok=True)

    @contextmanager
    def open_local(self, key: str) -> Iterator[Path]:
        """Decrypt into a private temp file for processing; always removed after use."""
        src = self._path(key)
        fd, name = tempfile.mkstemp(dir=self.temp_dir, prefix="dec-")
        out = Path(name)
        try:
            with os.fdopen(fd, "wb") as dst, src.open("rb") as fh:
                for chunk in decrypt_stream(fh, self.key):
                    dst.write(chunk)
            yield out
        finally:
            out.unlink(missing_ok=True)

    def read_bytes(self, key: str) -> bytes:
        with self._path(key).open("rb") as fh:
            return b"".join(decrypt_stream(fh, self.key))

    def delete(self, key: str) -> None:
        p = self._path(key)
        p.unlink(missing_ok=True)
        # remove now-empty parent dirs (media/<owner>/<media>/)
        for parent in p.parents:
            if parent == self.root or not parent.is_relative_to(self.root):
                break
            try:
                parent.rmdir()
            except OSError:
                break

    def delete_prefix(self, prefix: str) -> None:
        p = self._path(prefix.rstrip("/"))
        if p.is_dir():
            shutil.rmtree(p, ignore_errors=True)
        elif p.exists():
            p.unlink()

    def exists(self, key: str) -> bool:
        return self._path(key).exists()


class S3Storage:
    def __init__(self) -> None:
        import boto3

        s = get_settings()
        self.bucket = s.s3_bucket
        self.sse = s.s3_sse
        self.temp_dir = s.temp_dir
        self.client = boto3.client(
            "s3",
            endpoint_url=s.s3_endpoint_url,
            region_name=s.s3_region,
            aws_access_key_id=s.s3_access_key_id,
            aws_secret_access_key=s.s3_secret_access_key,
        )

    def _extra(self) -> dict[str, str]:
        return {} if self.sse == "none" else {"ServerSideEncryption": self.sse}

    def put_file(self, key: str, path: Path) -> None:
        self.client.upload_file(str(path), self.bucket, _check_key(key), ExtraArgs=self._extra())

    def put_bytes(self, key: str, data: bytes) -> None:
        self.client.put_object(Bucket=self.bucket, Key=_check_key(key), Body=data, **self._extra())

    @contextmanager
    def open_local(self, key: str) -> Iterator[Path]:
        fd, name = tempfile.mkstemp(dir=self.temp_dir, prefix="s3-")
        os.close(fd)
        out = Path(name)
        try:
            self.client.download_file(self.bucket, _check_key(key), str(out))
            yield out
        finally:
            out.unlink(missing_ok=True)

    def read_bytes(self, key: str) -> bytes:
        return self.client.get_object(Bucket=self.bucket, Key=_check_key(key))["Body"].read()

    def delete(self, key: str) -> None:
        self.client.delete_object(Bucket=self.bucket, Key=_check_key(key))

    def delete_prefix(self, prefix: str) -> None:
        paginator = self.client.get_paginator("list_objects_v2")
        for page in paginator.paginate(Bucket=self.bucket, Prefix=_check_key(prefix)):
            objs = [{"Key": o["Key"]} for o in page.get("Contents", [])]
            if objs:
                self.client.delete_objects(Bucket=self.bucket, Delete={"Objects": objs})

    def exists(self, key: str) -> bool:
        try:
            self.client.head_object(Bucket=self.bucket, Key=_check_key(key))
            return True
        except Exception:
            return False


_storage: LocalEncryptedStorage | S3Storage | DbEncryptedStorage | None = None


class DbEncryptedStorage:
    """Encrypted objects inside PostgreSQL, for serverless hosts without a persistent disk.

    Same AES-256-GCM "BYN1" format and per-object data key as file storage; the database only
    ever sees ciphertext. Intended for small objects (text/link content, result sidecars).
    """

    def __init__(self, master_key: bytes, temp_dir: Path) -> None:
        self.key = master_key
        self.temp_dir = temp_dir
        temp_dir.mkdir(parents=True, exist_ok=True, mode=0o700)

    @staticmethod
    def _session():  # type: ignore[no-untyped-def]
        from .db import get_sessionmaker

        return get_sessionmaker()()

    def put_bytes(self, key: str, data: bytes) -> None:
        from sqlalchemy.dialects.postgresql import insert

        from .models import StorageObject

        out = io.BytesIO()
        encrypt_stream(io.BytesIO(data), out, self.key)
        blob = out.getvalue()
        with self._session() as db, db.begin():
            db.execute(insert(StorageObject).values(key=_check_key(key), data=blob)
                       .on_conflict_do_update(index_elements=["key"], set_={"data": blob}))  # fmt: skip

    def put_file(self, key: str, path: Path) -> None:
        self.put_bytes(key, path.read_bytes())

    def read_bytes(self, key: str) -> bytes:
        from .models import StorageObject

        with self._session() as db:
            row = db.get(StorageObject, _check_key(key))
            data = row.data if row is not None else None
        if data is None:
            raise FileNotFoundError(key)
        return b"".join(decrypt_stream(io.BytesIO(data), self.key))

    @contextmanager
    def open_local(self, key: str) -> Iterator[Path]:
        fd, name = tempfile.mkstemp(dir=self.temp_dir, prefix="dec-")
        out = Path(name)
        try:
            with os.fdopen(fd, "wb") as dst:
                dst.write(self.read_bytes(key))
            yield out
        finally:
            out.unlink(missing_ok=True)

    def delete(self, key: str) -> None:
        from sqlalchemy import delete

        from .models import StorageObject

        with self._session() as db, db.begin():
            db.execute(delete(StorageObject).where(StorageObject.key == _check_key(key)))

    def delete_prefix(self, prefix: str) -> None:
        from sqlalchemy import delete, or_

        from .models import StorageObject

        p = _check_key(prefix.rstrip("/"))
        like = p.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "/%"
        with self._session() as db, db.begin():
            db.execute(delete(StorageObject).where(or_(StorageObject.key == p, StorageObject.key.like(like, escape="\\"))))

    def exists(self, key: str) -> bool:
        from .models import StorageObject

        with self._session() as db:
            return db.get(StorageObject, _check_key(key)) is not None


def get_storage() -> LocalEncryptedStorage | S3Storage | DbEncryptedStorage:
    global _storage
    if _storage is None:
        s = get_settings()
        if s.storage_backend == "s3":
            _storage = S3Storage()
        elif s.storage_backend == "db":
            _storage = DbEncryptedStorage(b64key(s.storage_encryption_key), s.temp_dir)
        else:
            _storage = LocalEncryptedStorage(s.storage_local_root, b64key(s.storage_encryption_key), s.temp_dir)
    return _storage


def reset_storage() -> None:
    global _storage
    _storage = None


# ── short-lived signed URLs for derived artefacts (e.g. evidence thumbnails) ──


def sign_path(path: str, ttl_seconds: int | None = None) -> str:
    s = get_settings()
    expires = int(time.time()) + (ttl_seconds or s.signed_url_ttl_seconds)
    sig = hmac.new(s.secret_key.encode(), f"{path}|{expires}".encode(), hashlib.sha256).hexdigest()[:32]
    return f"{path}?exp={expires}&sig={sig}"


def verify_signed(path: str, exp: int, sig: str) -> bool:
    if exp < time.time():
        return False
    s = get_settings()
    expected = hmac.new(s.secret_key.encode(), f"{path}|{exp}".encode(), hashlib.sha256).hexdigest()[:32]
    return hmac.compare_digest(expected, sig)


def copy_stream_limited(src: BinaryIO, dst: BinaryIO, limit: int) -> tuple[int, str]:
    """Copy with a hard byte limit; returns (size, sha256). Raises ValueError past the limit."""
    h = hashlib.sha256()
    total = 0
    while chunk := src.read(1024 * 1024):
        total += len(chunk)
        if total > limit:
            raise ValueError("limit exceeded")
        h.update(chunk)
        dst.write(chunk)
    return total, h.hexdigest()
