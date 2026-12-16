from __future__ import annotations

import json
import secrets
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import current_user
from app.db import Listing, User, get_db
from app.jobs import enqueue
from app.listings_common import listing_out, out_prefix, owned_listing
from app.storage import store

router = APIRouter(prefix="/api/v1", tags=["listings"])


class ListingIn(BaseModel):
    address: Optional[str] = Field(None, max_length=300)
    title: Optional[str] = Field(None, max_length=200)
    description: Optional[str] = Field(None, max_length=20000)
    price: Optional[float] = Field(None, ge=0)
    beds: Optional[float] = Field(None, ge=0, le=100)
    baths: Optional[float] = Field(None, ge=0, le=100)
    sqft: Optional[float] = Field(None, ge=0)
    visibility: Optional[str] = Field(None, pattern="^(private|link|public)$")


@router.get("/listings")
def list_listings(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(Listing).where(Listing.owner_id == user.id).order_by(Listing.created_at.desc())).all()
    return {"listings": [listing_out(l, db) for l in rows]}


@router.post("/listings", status_code=201)
def create_listing(body: ListingIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    l = Listing(owner_id=user.id, **{k: v for k, v in body.model_dump(exclude_none=True).items()})
    if not l.address:
        l.address = "Untitled home"
    db.add(l)
    db.commit()
    return listing_out(l, db)


@router.get("/listings/{lid}")
def get_listing(l: Listing = Depends(owned_listing), db: Session = Depends(get_db)):
    return listing_out(l, db)


@router.patch("/listings/{lid}")
def update_listing(body: ListingIn, l: Listing = Depends(owned_listing), db: Session = Depends(get_db)):
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(l, k, v)
    if l.visibility != "private" and not l.share_token:
        l.share_token = secrets.token_urlsafe(12)
    db.commit()
    return listing_out(l, db)


@router.delete("/listings/{lid}", status_code=204)
def delete_listing(l: Listing = Depends(owned_listing), db: Session = Depends(get_db)):
    store().delete_prefix(f"listings/{l.id}")
    db.delete(l)
    db.commit()
    return Response(status_code=204)


@router.post("/listings/{lid}/share")
def share(l: Listing = Depends(owned_listing), db: Session = Depends(get_db)):
    """Turn on link sharing (or rotate the link, which breaks the old one)."""
    l.share_token = secrets.token_urlsafe(12)
    if l.visibility == "private":
        l.visibility = "link"
    db.commit()
    out = listing_out(l, db)
    return {"share_token": l.share_token, "url": out["share_url"]}


@router.delete("/listings/{lid}/share")
def unshare(l: Listing = Depends(owned_listing), db: Session = Depends(get_db)):
    l.share_token = None
    l.visibility = "private"
    db.commit()
    return {"ok": True}


@router.post("/listings/{lid}/reprocess")
def reprocess(l: Listing = Depends(owned_listing), db: Session = Depends(get_db)):
    enqueue(db, l)
    return listing_out(l, db)


def read_model(lid: str) -> dict:
    key = f"{out_prefix(lid)}/tour/house.json"
    if not store().exists(key):
        raise HTTPException(404, "Model not ready")
    return json.loads(store().read_bytes(key))


@router.get("/listings/{lid}/model")
def get_model(l: Listing = Depends(owned_listing)):
    return read_model(l.id)


@router.get("/listings/{lid}/cover.jpg")
def cover(l: Listing = Depends(owned_listing)):
    return file_response(f"listings/{l.id}/{l.cover_path}")


@router.get("/listings/{lid}/files/{path:path}")
def output_file(path: str, l: Listing = Depends(owned_listing)):
    """Processing outputs: tour/house.json, splat/transforms.json, splat/scene.ply, house.usdz..."""
    return file_response(f"{out_prefix(l.id)}/{path}")


def file_response(key: str):
    s = store()
    try:
        local = s.local_file(key)
    except ValueError:
        raise HTTPException(404)
    if local:
        return FileResponse(local)
    if hasattr(s, "presigned_get") and s.exists(key):
        return Response(status_code=307, headers={"Location": s.presigned_get(key)})
    raise HTTPException(404)
