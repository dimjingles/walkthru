"""What anyone with a share link (or a public listing) can see, without signing in."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import config
from app.db import Listing, User, get_db
from app.listings_common import listing_out
from app.routers.listings import file_response, read_model

router = APIRouter(prefix="/api/v1", tags=["public"])
PRIVATE_FIELDS = ("share_token", "error", "job")


def shared_listing(token: str, db: Session) -> Listing:
    l = db.scalar(select(Listing).where(Listing.share_token == token))
    if not l or l.visibility == "private":
        raise HTTPException(404, "This tour isn't shared")
    return l


def public_out(l: Listing, db: Session) -> dict:
    d = listing_out(l)
    for k in PRIVATE_FIELDS:
        d.pop(k, None)
    root = config.settings.public_url.rstrip("/")
    api = f"{root}/api/v1/public/{l.share_token}"
    d["model_url"] = f"{api}/model" if l.status == "ready" else None
    d["viewer_url"] = f"{root}/t/{l.share_token}/" if l.status == "ready" else None   # the bare tour
    d["cover_url"] = f"{api}/cover.jpg" if l.cover_path else None
    d["splat_url"] = None
    d["photoreal_url"] = f"{root}/photoreal/t/{l.share_token}/" if d.get("photoreal_url") else None
    owner = db.get(User, l.owner_id)
    d["agent"] = {"name": owner.name, "brokerage": owner.brokerage, "email": owner.email, "phone": owner.phone} if owner else None
    return d


@router.get("/public/{token}")
def public_listing(token: str, db: Session = Depends(get_db)):
    return public_out(shared_listing(token, db), db)


@router.get("/public/{token}/model")
def public_model(token: str, db: Session = Depends(get_db)):
    return read_model(shared_listing(token, db).id)


@router.get("/public/{token}/cover.jpg")
def public_cover(token: str, db: Session = Depends(get_db)):
    l = shared_listing(token, db)
    return file_response(f"listings/{l.id}/{l.cover_path}")


@router.get("/public")
def public_index(db: Session = Depends(get_db)):
    """Listings their agents marked public (for a gallery page)."""
    rows = db.scalars(select(Listing).where(Listing.visibility == "public", Listing.status == "ready")
                      .order_by(Listing.updated_at.desc()).limit(100)).all()
    return {"listings": [public_out(l, db) for l in rows if l.share_token]}
