"""Resumable uploads from the phone.

1. POST /api/v1/listings/{id}/uploads   {files: [{path, size, sha256}], rooms: [...]}
   -> {upload_id, files: [{path, size, received}]}    (re-posting the same manifest resumes)
2. PUT  /api/v1/uploads/{upload_id}/files/{path}       body = bytes
   Optional header  Content-Range: bytes START-END/TOTAL  to send a file in pieces or continue
   after a dropped connection. START must equal what the server already has.
3. GET  /api/v1/uploads/{upload_id}                     how much of each file has arrived
4. POST /api/v1/uploads/{upload_id}/complete            checks sizes and checksums, starts processing
"""
from __future__ import annotations

import hashlib
import re
from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import config
from app.auth import current_user
from app.db import Listing, Upload, UploadFile, User, get_db
from app.jobs import enqueue
from app.listings_common import listing_out, owned_listing, raw_prefix
from app.storage import store

router = APIRouter(prefix="/api/v1", tags=["uploads"])
PATH_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*(/[A-Za-z0-9][A-Za-z0-9._-]*)*$")
RANGE_RE = re.compile(r"^bytes (\d+)-(\d+)/(\d+)$")


class FileIn(BaseModel):
    path: str = Field(max_length=300)
    size: int = Field(ge=0)
    sha256: str = Field("", pattern="^([0-9a-f]{64})?$")


class Manifest(BaseModel):
    files: list[FileIn] = Field(max_length=50000)
    rooms: list[dict] = []


def sha256_file(p) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def upload_out(u: Upload) -> dict:
    files = [{"path": f.path, "size": f.size, "received": f.received} for f in u.files]
    return {"upload_id": u.id, "listing_id": u.listing_id, "state": u.state, "total_bytes": u.total_bytes,
            "received_bytes": sum(f["received"] for f in files), "files": files}


@router.post("/listings/{lid}/uploads")
def start_upload(body: Manifest, l: Listing = Depends(owned_listing), db: Session = Depends(get_db)):
    total = sum(f.size for f in body.files)
    if total > config.settings.max_listing_bytes:
        raise HTTPException(413, "This upload is larger than the limit for one listing")
    for f in body.files:
        if not PATH_RE.match(f.path) or f.size > config.settings.max_file_bytes:
            raise HTTPException(422, f"File not allowed: {f.path[:80]}")
    # resume an open upload with the same file list instead of starting over
    for u in db.scalars(select(Upload).where(Upload.listing_id == l.id, Upload.state == "open")):
        if sorted((f.path, f.size) for f in u.files) == sorted((f.path, f.size) for f in body.files):
            return upload_out(u)
        u.state = "cancelled"
    u = Upload(listing_id=l.id, total_bytes=total)
    u.files = [UploadFile(path=f.path, size=f.size, sha256=f.sha256) for f in body.files]
    for f in u.files:  # files already on the server from an earlier attempt count as received
        have = store().size(f"{raw_prefix(l.id)}/{f.path}")
        f.received = have if have == f.size else 0
    db.add(u)
    if body.rooms:
        l.rooms = body.rooms
    l.status = "uploading"
    l.error = ""
    db.commit()
    return upload_out(u)


def get_upload(uid: str, user: User, db: Session) -> Upload:
    u = db.get(Upload, uid)
    if not u:
        raise HTTPException(404, "Upload not found")
    l = db.get(Listing, u.listing_id)
    if not l or (l.owner_id != user.id and user.role != "admin"):
        raise HTTPException(404, "Upload not found")
    return u


@router.get("/uploads/{uid}")
def upload_status(uid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return upload_out(get_upload(uid, user, db))


@router.put("/uploads/{uid}/files/{path:path}")
async def put_file(uid: str, path: str, request: Request, content_range: Optional[str] = Header(None),
                   user: User = Depends(current_user), db: Session = Depends(get_db)):
    u = get_upload(uid, user, db)
    if u.state != "open":
        raise HTTPException(409, "This upload is already finished")
    f = next((x for x in u.files if x.path == path), None)
    if not f:
        raise HTTPException(404, "File is not in this upload's manifest")
    start = 0
    if content_range:
        m = RANGE_RE.match(content_range.strip())
        if not m or int(m.group(3)) != f.size:
            raise HTTPException(400, "Bad Content-Range")
        start = int(m.group(1))
    if start != f.received:
        raise HTTPException(409, f"Server has {f.received} bytes of this file; resume from there",
                            headers={"Upload-Offset": str(f.received)})
    key = f"{raw_prefix(u.listing_id)}/{path}"
    n = start
    with store().open_write(key, start) as fh:
        async for chunk in request.stream():
            n += len(chunk)
            if n > f.size:
                raise HTTPException(413, "More bytes than declared")
            fh.write(chunk)
    f.received = n
    db.commit()
    return {"path": path, "received": n, "size": f.size}


@router.post("/uploads/{uid}/complete")
def complete(uid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    u = get_upload(uid, user, db)
    if u.state == "complete":
        return {**upload_out(u), "listing": listing_out(db.get(Listing, u.listing_id), db)}
    missing = [f.path for f in u.files if f.received != f.size]
    if missing:
        raise HTTPException(409, {"message": f"{len(missing)} files are incomplete", "missing": missing[:50]})
    s = store()
    bad = []
    for f in u.files:
        key = f"{raw_prefix(u.listing_id)}/{f.path}"
        if f.sha256:
            local = s.local_file(key)
            if local and sha256_file(local) != f.sha256:
                bad.append(f.path)
                f.received = 0
                continue
        if hasattr(s, "finalize"):
            s.finalize(key)
        f.verified = True
    if bad:
        db.commit()
        raise HTTPException(422, {"message": "Some files arrived damaged; send them again", "files": bad[:50]})
    u.state = "complete"
    l = db.get(Listing, u.listing_id)
    enqueue(db, l)
    return {**upload_out(u), "listing": listing_out(l, db)}
