"""File storage. Keys look like "listings/<id>/raw/rooms/1-kitchen/frames/000001.jpg".

LocalStorage keeps files under WALKTHRU_DATA. S3Storage talks to any S3-compatible store
(Cloudflare R2, AWS S3) and needs `pip install boto3` plus the usual AWS_* credentials.
The pipeline always works on a local folder: `checkout` copies a prefix down, `publish` copies results up.
"""
from __future__ import annotations

import os
import shutil
from pathlib import Path
from typing import BinaryIO, Iterator, Optional

from app import config


class LocalStorage:
    def __init__(self, root: Path):
        self.root = root

    def path(self, key: str) -> Path:
        p = (self.root / key).resolve()
        if not str(p).startswith(str(self.root.resolve()) + os.sep):
            raise ValueError("bad key")
        return p

    def open_write(self, key: str, offset: int = 0) -> BinaryIO:
        p = self.path(key)
        p.parent.mkdir(parents=True, exist_ok=True)
        if offset == 0:
            return p.open("wb")
        fh = p.open("r+b")
        fh.seek(offset)
        fh.truncate()
        return fh

    def size(self, key: str) -> int:
        p = self.path(key)
        return p.stat().st_size if p.exists() else 0

    def exists(self, key: str) -> bool:
        return self.path(key).exists()

    def read_bytes(self, key: str) -> bytes:
        return self.path(key).read_bytes()

    def write_bytes(self, key: str, data: bytes) -> None:
        p = self.path(key)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data)

    def local_file(self, key: str) -> Optional[Path]:
        p = self.path(key)
        return p if p.is_file() else None

    def list(self, prefix: str) -> Iterator[str]:
        base = self.path(prefix) if prefix else self.root
        if base.is_dir():
            for p in base.rglob("*"):
                if p.is_file():
                    yield str(p.relative_to(self.root))

    def delete_prefix(self, prefix: str) -> None:
        p = self.path(prefix)
        if p.is_dir():
            shutil.rmtree(p)

    def checkout(self, prefix: str, dest: Path) -> Path:
        """Local storage needs no copy: the pipeline reads the files where they are."""
        return self.path(prefix)

    def publish(self, src: Path, prefix: str) -> None:
        target = self.path(prefix)
        if src.resolve() != target.resolve():
            shutil.copytree(src, target, dirs_exist_ok=True)


class S3Storage:  # pragma: no cover - needs a real bucket
    def __init__(self, bucket: str, endpoint: str = ""):
        import boto3  # noqa: WPS433

        self.bucket = bucket
        self.s3 = boto3.client("s3", endpoint_url=endpoint or None)
        self.spool = config.settings.data_dir / "spool"

    def open_write(self, key: str, offset: int = 0) -> BinaryIO:
        # chunks are assembled on local disk, then sent whole by finalize()
        p = self.spool / key
        p.parent.mkdir(parents=True, exist_ok=True)
        fh = p.open("r+b" if offset and p.exists() else "wb")
        fh.seek(offset)
        fh.truncate()
        return fh

    def finalize(self, key: str) -> None:
        p = self.spool / key
        self.s3.upload_file(str(p), self.bucket, key)
        p.unlink()

    def size(self, key: str) -> int:
        p = self.spool / key
        if p.exists():
            return p.stat().st_size
        try:
            return self.s3.head_object(Bucket=self.bucket, Key=key)["ContentLength"]
        except Exception:
            return 0

    def exists(self, key: str) -> bool:
        return self.size(key) > 0

    def read_bytes(self, key: str) -> bytes:
        return self.s3.get_object(Bucket=self.bucket, Key=key)["Body"].read()

    def write_bytes(self, key: str, data: bytes) -> None:
        self.s3.put_object(Bucket=self.bucket, Key=key, Body=data)

    def local_file(self, key: str) -> Optional[Path]:
        return None

    def presigned_get(self, key: str, seconds: int = 3600) -> str:
        return self.s3.generate_presigned_url("get_object", Params={"Bucket": self.bucket, "Key": key}, ExpiresIn=seconds)

    def list(self, prefix: str) -> Iterator[str]:
        pages = self.s3.get_paginator("list_objects_v2").paginate(Bucket=self.bucket, Prefix=prefix)
        for page in pages:
            for o in page.get("Contents", []):
                yield o["Key"]

    def delete_prefix(self, prefix: str) -> None:
        keys = [{"Key": k} for k in self.list(prefix)]
        for i in range(0, len(keys), 1000):
            self.s3.delete_objects(Bucket=self.bucket, Delete={"Objects": keys[i:i + 1000]})

    def checkout(self, prefix: str, dest: Path) -> Path:
        for k in self.list(prefix):
            p = dest / k[len(prefix):].lstrip("/")
            p.parent.mkdir(parents=True, exist_ok=True)
            self.s3.download_file(self.bucket, k, str(p))
        return dest

    def publish(self, src: Path, prefix: str) -> None:
        for p in src.rglob("*"):
            if p.is_file():
                self.s3.upload_file(str(p), self.bucket, f"{prefix}/{p.relative_to(src)}")


_store = None


def store():
    global _store
    if _store is None:
        s = config.settings
        _store = S3Storage(s.s3_bucket, s.s3_endpoint) if s.storage == "s3" else LocalStorage(s.data_dir)
    return _store


def reset_store() -> None:
    global _store
    _store = None
