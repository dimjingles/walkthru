"""Shared helpers for listing routes (also importable by other routers, e.g. designs)."""
from __future__ import annotations

from typing import Optional

from fastapi import Depends, HTTPException
from sqlalchemy.orm import Session

from app import config
from app.auth import current_user
from app.db import Job, Listing, User, get_db, select


def raw_prefix(lid: str) -> str:
    return f"listings/{lid}/raw"


def out_prefix(lid: str) -> str:
    return f"listings/{lid}/out"


def owned_listing(lid: str, user: User = Depends(current_user), db: Session = Depends(get_db)) -> Listing:
    """Dependency: the listing, if the signed-in user owns it (404 otherwise, so ids don't leak)."""
    l = db.get(Listing, lid)
    if not l or (l.owner_id != user.id and user.role != "admin"):
        raise HTTPException(404, "Listing not found")
    return l


def latest_job(db: Session, lid: str) -> Optional[Job]:
    return db.scalar(select(Job).where(Job.listing_id == lid).order_by(Job.id.desc()).limit(1))


def listing_out(l: Listing, db: Optional[Session] = None) -> dict:
    base = config.settings.public_url.rstrip("/")
    ready = l.status == "ready"
    d = {
        "id": l.id, "address": l.address, "title": l.title or l.address, "description": l.description,
        "price": l.price, "beds": l.beds, "baths": l.baths, "sqft": l.sqft or (l.summary or {}).get("sqft"),
        "status": l.status, "visibility": l.visibility, "error": l.error or None,
        "rooms": l.rooms or [], "summary": l.summary or {},
        "share_token": l.share_token,
        "share_url": f"{base}/t/{l.share_token}/" if l.share_token and l.visibility != "private" else None,
        "model_url": f"{base}/api/v1/listings/{l.id}/model" if ready else None,
        "viewer_url": f"{base}/tours/{l.id}/" if ready else None,
        "splat_url": f"{base}/api/v1/listings/{l.id}/files/splat/scene.ply" if (l.summary or {}).get("splat") else None,
        "cover_url": f"{base}/api/v1/listings/{l.id}/cover.jpg" if l.cover_path else None,
        "model_version": l.model_version,
        "created_at": l.created_at.isoformat() if l.created_at else None,
        "updated_at": l.updated_at.isoformat() if l.updated_at else None,
    }
    if db is not None:
        j = latest_job(db, l.id)
        if j:
            d["job"] = {"state": j.state, "step": j.step, "attempts": j.attempts}
    return d
