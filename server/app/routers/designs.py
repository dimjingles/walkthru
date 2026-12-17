"""Designs and furniture: the design-tool half of Walkthru.

A listing has any number of designs ("Staging plan", "Our furniture", "Open-plan reno"). A design holds items: real
products added from a store link (or typed in), each with price, quantity, status and an optional place in the 3D
model. Placed items are drawn by the viewer through HOUSE.myFurniture (type 'product'); see viewer_item().

  GET    /api/v1/listings/{lid}/designs                 designs of a listing, with item counts and totals
  POST   /api/v1/listings/{lid}/designs                 {name, copy_from?}
  GET    /api/v1/designs/{did}                          design + items
  PATCH  /api/v1/designs/{did}                          {name, notes, budget, shared, position}
  DELETE /api/v1/designs/{did}
  POST   /api/v1/designs/{did}/duplicate
  GET    /api/v1/designs/{did}/items.csv                shopping list
  GET    /api/v1/designs/{did}/house                    the listing's model with this design's furniture merged in
  POST   /api/v1/designs/{did}/items                    add an item
  PATCH  /api/v1/items/{iid}                            edit (also move/rotate: level, at, face, elev)
  DELETE /api/v1/items/{iid}
  POST   /api/v1/items/{iid}/duplicate
  GET    /api/v1/items                                  every item across the user's listings (the directory)
  POST   /api/v1/import/product                         {url} -> product details read from the store page
  GET    /api/v1/img?u=...                              product photos, proxied so the 3D viewer can use them as textures
  GET    /api/v1/public/{token}/designs                 designs the agent shared on the listing's link
  GET    /api/v1/public/{token}/designs/{did}/house
"""
from __future__ import annotations

import csv
import hashlib
import io
import re
import time
from datetime import datetime
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Integer, String, Text, func, select
from sqlalchemy.orm import Mapped, Session, mapped_column, relationship

from app import config
from app.auth import current_user
from app.db import Base, Listing, User, get_db, new_id, now
from app.listings_common import owned_listing
from app.product_import import DEFAULT_SIZE_IN, ImportError_, check_url, fetch, import_product

router = APIRouter(prefix="/api/v1", tags=["designs"])

CATEGORIES = sorted(DEFAULT_SIZE_IN)
STATUSES = ("idea", "shortlist", "approved", "ordered", "delivered", "returned")
MAX_ITEMS_PER_DESIGN = 1000


# ───────────────────────── tables ─────────────────────────

class Design(Base):
    __tablename__ = "designs"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id(6))
    listing_id: Mapped[str] = mapped_column(ForeignKey("listings.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(120), default="Design")
    notes: Mapped[str] = mapped_column(Text, default="")
    budget: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    currency: Mapped[str] = mapped_column(String(3), default="CAD")
    shared: Mapped[bool] = mapped_column(Boolean, default=True)       # shown to clients on the listing's share link
    position: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)
    items: Mapped[list["DesignItem"]] = relationship(back_populates="design", cascade="all, delete-orphan",
                                                     order_by="DesignItem.position")


class DesignItem(Base):
    __tablename__ = "design_items"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: new_id(6))
    design_id: Mapped[str] = mapped_column(ForeignKey("designs.id", ondelete="CASCADE"), index=True)
    listing_id: Mapped[str] = mapped_column(String(32), index=True)
    url: Mapped[str] = mapped_column(String(2000), default="")
    name: Mapped[str] = mapped_column(String(300), default="")
    vendor: Mapped[str] = mapped_column(String(120), default="")
    sku: Mapped[str] = mapped_column(String(120), default="")
    price: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    currency: Mapped[str] = mapped_column(String(3), default="CAD")
    qty: Mapped[int] = mapped_column(Integer, default=1)
    image_url: Mapped[str] = mapped_column(String(2000), default="")
    category: Mapped[str] = mapped_column(String(40), default="decor")
    size_in: Mapped[list] = mapped_column(JSON, default=lambda: [24, 24, 24])   # width, depth, height in inches
    color: Mapped[str] = mapped_column(String(7), default="#b8b2a8")
    accent: Mapped[str] = mapped_column(String(7), default="#3a2e26")
    finish: Mapped[str] = mapped_column(String(120), default="")               # "Antique brass", "Performance velvet, olive"
    dims_text: Mapped[str] = mapped_column(String(200), default="")
    description: Mapped[str] = mapped_column(Text, default="")
    room: Mapped[str] = mapped_column(String(120), default="")
    status: Mapped[str] = mapped_column(String(20), default="idea")
    notes: Mapped[str] = mapped_column(Text, default="")
    # place in the 3D model (feet, same frame as house.json). level None = not placed yet.
    level: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    at: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)
    face: Mapped[float] = mapped_column(Float, default=0)
    elev: Mapped[float] = mapped_column(Float, default=0)
    viewer: Mapped[dict] = mapped_column(JSON, default=dict)   # extra viewer fields, e.g. {"type": "scallopPendant", "bottom": 5.5}
    # what the product page said beyond the basics: {materials, specs: {label: value}, availability, images: [...], sources, variant}
    details: Mapped[dict] = mapped_column(JSON, default=dict)
    position: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)
    design: Mapped[Design] = relationship(back_populates="items")


# ───────────────────────── input models ─────────────────────────

HEX = r"^#[0-9a-fA-F]{6}$"


class DesignIn(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=120)
    notes: Optional[str] = Field(None, max_length=20000)
    budget: Optional[float] = Field(None, ge=0)
    currency: Optional[str] = Field(None, pattern=r"^[A-Za-z]{3}$")
    shared: Optional[bool] = None
    position: Optional[int] = None
    copy_from: Optional[str] = None


class ItemIn(BaseModel):
    url: Optional[str] = Field(None, max_length=2000)
    name: Optional[str] = Field(None, max_length=300)
    vendor: Optional[str] = Field(None, max_length=120)
    sku: Optional[str] = Field(None, max_length=120)
    price: Optional[float] = Field(None, ge=0, le=10_000_000)
    currency: Optional[str] = Field(None, pattern=r"^[A-Za-z]{3}$")
    qty: Optional[int] = Field(None, ge=0, le=999)
    image_url: Optional[str] = Field(None, max_length=2000)
    category: Optional[str] = None
    size_in: Optional[list[float]] = None
    color: Optional[str] = Field(None, pattern=HEX)
    accent: Optional[str] = Field(None, pattern=HEX)
    finish: Optional[str] = Field(None, max_length=120)
    dims_text: Optional[str] = Field(None, max_length=200)
    description: Optional[str] = Field(None, max_length=5000)
    room: Optional[str] = Field(None, max_length=120)
    status: Optional[str] = None
    notes: Optional[str] = Field(None, max_length=10000)
    level: Optional[str] = Field(None, max_length=40)
    at: Optional[list[float]] = None
    face: Optional[float] = None
    elev: Optional[float] = Field(None, ge=0, le=40)
    viewer: Optional[dict] = None
    details: Optional[dict] = None
    position: Optional[int] = None
    unplace: Optional[bool] = None     # true: take it out of the 3D model but keep it in the list
    design_id: Optional[str] = None    # move to another design of the same listing

    @field_validator("category")
    @classmethod
    def _cat(cls, v):
        if v is not None and v not in DEFAULT_SIZE_IN:
            raise ValueError(f"category must be one of {', '.join(CATEGORIES)}")
        return v

    @field_validator("details")
    @classmethod
    def _details(cls, v):
        if v is None:
            return v
        out: dict[str, Any] = {}
        for k in ("materials", "availability", "variant"):
            if isinstance(v.get(k), str) and v[k].strip():
                out[k] = v[k].strip()[:200]
        specs = v.get("specs")
        if isinstance(specs, dict):
            out["specs"] = {str(a)[:60]: str(b)[:200] for a, b in list(specs.items())[:30] if isinstance(b, (str, int, float))}
        for k, n in (("images", 8), ("sources", 5)):
            if isinstance(v.get(k), list):
                out[k] = [u for u in v[k] if isinstance(u, str) and re.match(r"^https?://", u) and len(u) < 2000][:n]
        return out

    @field_validator("status")
    @classmethod
    def _status(cls, v):
        if v is not None and v not in STATUSES:
            raise ValueError(f"status must be one of {', '.join(STATUSES)}")
        return v

    @field_validator("size_in")
    @classmethod
    def _size(cls, v):
        if v is not None and (len(v) != 3 or any(not (0 <= x <= 1200) for x in v)):
            raise ValueError("size_in is [width, depth, height] in inches")
        return v

    @field_validator("at")
    @classmethod
    def _at(cls, v):
        if v is not None and (len(v) != 2 or any(abs(x) > 2000 for x in v)):
            raise ValueError("at is [x, d] in feet")
        return v

    @field_validator("url", "image_url")
    @classmethod
    def _url(cls, v):
        if v and not re.match(r"^https?://", v, re.I):
            raise ValueError("links must start with http:// or https://")
        return v

    @field_validator("viewer")
    @classmethod
    def _viewer(cls, v):
        if v is not None and len(str(v)) > 4000:
            raise ValueError("viewer settings too large")
        return v


class ImportIn(BaseModel):
    url: str = Field(..., min_length=4, max_length=2000)


# ───────────────────────── output ─────────────────────────

def item_out(i: DesignItem) -> dict:
    return {
        "id": i.id, "design_id": i.design_id, "listing_id": i.listing_id, "url": i.url, "name": i.name, "vendor": i.vendor,
        "sku": i.sku, "price": i.price, "currency": i.currency, "qty": i.qty,
        "subtotal": round((i.price or 0) * (i.qty or 0), 2), "image_url": i.image_url,
        "image": proxied(i.image_url), "category": i.category, "size_in": i.size_in, "color": i.color,
        "accent": i.accent, "finish": i.finish, "dims_text": i.dims_text, "description": i.description,
        "room": i.room, "status": i.status, "notes": i.notes, "placed": bool(i.level and i.at), "level": i.level,
        "at": i.at, "face": i.face, "elev": i.elev, "viewer": i.viewer or {}, "position": i.position,
        "details": {**(i.details or {}), "photos": [proxied(u) for u in (i.details or {}).get("images", [])]},
        "created_at": i.created_at.isoformat() if i.created_at else None,
        "updated_at": i.updated_at.isoformat() if i.updated_at else None,
    }


def totals(items: list[DesignItem]) -> dict:
    by_room: dict[str, float] = {}
    by_cat: dict[str, float] = {}
    by_status: dict[str, float] = {}
    total = 0.0
    for i in items:
        sub = (i.price or 0) * (i.qty or 0)
        total += sub
        by_room[i.room or "Unassigned"] = by_room.get(i.room or "Unassigned", 0) + sub
        by_cat[i.category] = by_cat.get(i.category, 0) + sub
        by_status[i.status] = by_status.get(i.status, 0) + sub
    r2 = lambda d: {k: round(v, 2) for k, v in sorted(d.items(), key=lambda kv: -kv[1])}
    return {"total": round(total, 2), "count": len(items), "units": sum(i.qty or 0 for i in items),
            "placed": sum(1 for i in items if i.level and i.at), "missing_price": sum(1 for i in items if i.price is None),
            "by_room": r2(by_room), "by_category": r2(by_cat), "by_status": r2(by_status)}


def design_out(d: Design, with_items: bool = True, public: bool = False) -> dict:
    items = list(d.items)
    out = {"id": d.id, "listing_id": d.listing_id, "name": d.name, "notes": "" if public else d.notes,
           "budget": d.budget, "currency": d.currency, "shared": d.shared, "position": d.position,
           "totals": totals(items), "created_at": d.created_at.isoformat() if d.created_at else None,
           "updated_at": d.updated_at.isoformat() if d.updated_at else None,
           "cover": next((proxied(i.image_url) for i in items if i.image_url), None)}
    if with_items:
        out["items"] = [item_out(i) for i in items]
        if public:
            for it in out["items"]:
                it.pop("notes", None)
    return out


def _hexint(h: str, default: int) -> int:
    try:
        return int(h.lstrip("#"), 16)
    except (ValueError, AttributeError):
        return default


def viewer_item(i: DesignItem) -> Optional[dict]:
    """The HOUSE.myFurniture entry the 3D viewer draws for a placed item."""
    if not (i.level and i.at):
        return None
    w, d, h = [(v or 0) / 12 for v in (i.size_in or [24, 24, 24])]
    it = {"id": i.id, "type": "product", "category": i.category, "name": i.name or "Item", "level": i.level,
          "at": i.at, "face": i.face or 0, "size": [round(w, 3), round(d, 3), round(h, 3)],
          "color": _hexint(i.color, 0xb8b2a8), "accent": _hexint(i.accent, 0x3a2e26), "elev": i.elev or 0,
          "url": i.url, "price": i.price, "vendor": i.vendor}
    if i.image_url and i.category in ("art", "rug"):
        it["image"] = proxied(i.image_url)
    extra = dict(i.viewer or {})
    if extra.get("type") and extra["type"] != "product":
        # a hand-built model in the viewer (e.g. scallopPendant): its own size convention
        it.update({"type": extra["type"]})
    it.update({k: v for k, v in extra.items() if k not in ("id", "level", "at", "face")})
    return it


def proxied(url: str) -> Optional[str]:
    return f"/api/v1/img?u={_q(url)}" if url else None


def _q(s: str) -> str:
    from urllib.parse import quote
    return quote(s, safe="")


# ───────────────────────── access helpers ─────────────────────────

def _design(did: str, user: User, db: Session) -> Design:
    d = db.get(Design, did)
    if not d:
        raise HTTPException(404, "Design not found")
    l = db.get(Listing, d.listing_id)
    if not l or (l.owner_id != user.id and user.role != "admin"):
        raise HTTPException(404, "Design not found")
    return d


def owned_design(did: str, user: User = Depends(current_user), db: Session = Depends(get_db)) -> Design:
    return _design(did, user, db)


def owned_item(iid: str, user: User = Depends(current_user), db: Session = Depends(get_db)) -> DesignItem:
    i = db.get(DesignItem, iid)
    if not i:
        raise HTTPException(404, "Item not found")
    _design(i.design_id, user, db)
    return i


def _touch(d: Design) -> None:
    d.updated_at = now()


def _copy_items(src: Design, dst: Design) -> None:
    cols = [c.key for c in DesignItem.__table__.columns if c.key not in ("id", "design_id", "created_at", "updated_at")]
    for i in src.items:
        dst.items.append(DesignItem(**{k: getattr(i, k) for k in cols}))


def ensure_design(db: Session, l: Listing) -> list[Design]:
    rows = db.scalars(select(Design).where(Design.listing_id == l.id).order_by(Design.position, Design.created_at)).all()
    if not rows:
        d = Design(listing_id=l.id, name="Design 1")
        db.add(d)
        db.commit()
        rows = [d]
    return list(rows)


# ───────────────────────── designs ─────────────────────────

@router.get("/listings/{lid}/designs")
def list_designs(l: Listing = Depends(owned_listing), db: Session = Depends(get_db)):
    return {"designs": [design_out(d, with_items=False) for d in ensure_design(db, l)],
            "categories": CATEGORIES, "statuses": STATUSES}


@router.post("/listings/{lid}/designs", status_code=201)
def create_design(body: DesignIn, l: Listing = Depends(owned_listing), db: Session = Depends(get_db),
                  user: User = Depends(current_user)):
    n = db.scalar(select(func.count()).select_from(Design).where(Design.listing_id == l.id)) or 0
    if n >= 50:
        raise HTTPException(400, "A listing can have up to 50 designs")
    d = Design(listing_id=l.id, name=(body.name or f"Design {n + 1}").strip(), notes=body.notes or "",
               budget=body.budget, currency=(body.currency or "CAD").upper(), position=n,
               shared=True if body.shared is None else body.shared)
    if body.copy_from:
        src = _design(body.copy_from, user, db)
        if src.listing_id != l.id:
            raise HTTPException(400, "copy_from must be a design of the same listing")
        _copy_items(src, d)
    db.add(d)
    db.commit()
    return design_out(d)


@router.get("/designs/{did}")
def get_design(d: Design = Depends(owned_design)):
    return design_out(d)


@router.patch("/designs/{did}")
def update_design(body: DesignIn, d: Design = Depends(owned_design), db: Session = Depends(get_db)):
    data = body.model_dump(exclude_none=True, exclude={"copy_from"})
    if "currency" in data:
        data["currency"] = data["currency"].upper()
    for k, v in data.items():
        setattr(d, k, v)
    if "budget" in body.model_fields_set and body.budget is None:
        d.budget = None
    db.commit()
    return design_out(d)


@router.delete("/designs/{did}", status_code=204)
def delete_design(d: Design = Depends(owned_design), db: Session = Depends(get_db)):
    db.delete(d)
    db.commit()
    return Response(status_code=204)


@router.post("/designs/{did}/duplicate", status_code=201)
def duplicate_design(d: Design = Depends(owned_design), db: Session = Depends(get_db)):
    n = db.scalar(select(func.count()).select_from(Design).where(Design.listing_id == d.listing_id)) or 0
    c = Design(listing_id=d.listing_id, name=f"{d.name} (copy)"[:120], notes=d.notes, budget=d.budget,
               currency=d.currency, shared=False, position=n)
    _copy_items(d, c)
    db.add(c)
    db.commit()
    return design_out(c)


@router.get("/designs/{did}/items.csv")
def design_csv(d: Design = Depends(owned_design), db: Session = Depends(get_db)):
    l = db.get(Listing, d.listing_id)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["Room", "Item", "Vendor", "SKU", "Category", "Finish", "Materials", "Width (in)", "Depth (in)", "Height (in)",
                "Qty", "Unit price", "Subtotal", "Currency", "Status", "Link", "Notes"])
    for i in sorted(d.items, key=lambda i: (i.room or "~", i.position)):
        s = i.size_in or [None, None, None]
        w.writerow([i.room, i.name, i.vendor, i.sku, i.category, i.finish, (i.details or {}).get("materials", ""), *s, i.qty,
                    "" if i.price is None else f"{i.price:.2f}", f"{(i.price or 0) * (i.qty or 0):.2f}", i.currency,
                    i.status, i.url, i.notes])
    t = totals(list(d.items))
    w.writerow([])
    w.writerow(["", "Total", "", "", "", "", "", "", "", "", t["units"], "", f"{t['total']:.2f}", d.currency])
    name = re.sub(r"[^\w-]+", "-", f"{(l.address if l else '')} {d.name}".strip()).strip("-")[:80] or "design"
    return Response(buf.getvalue(), media_type="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="{name}.csv"'})


def house_with_design(lid: str, d: Optional[Design]) -> dict:
    from app.routers.listings import read_model
    house = read_model(lid)
    if d is not None:
        house["myFurniture"] = [v for v in (viewer_item(i) for i in d.items) if v]
    return house


@router.get("/designs/{did}/house")
def design_house(d: Design = Depends(owned_design)):
    return house_with_design(d.listing_id, d)


# ───────────────────────── items ─────────────────────────

def _apply(i: DesignItem, body: ItemIn) -> None:
    data = body.model_dump(exclude_unset=True, exclude={"unplace", "design_id"})
    for k, v in data.items():
        if k in ("price", "level", "at") or v is not None:
            setattr(i, k, v)
    if body.currency:
        i.currency = body.currency.upper()
    if body.face is not None:
        i.face = ((body.face + 180) % 360) - 180
    if body.unplace:
        i.level, i.at = None, None


@router.post("/designs/{did}/items", status_code=201)
def add_item(body: ItemIn, d: Design = Depends(owned_design), db: Session = Depends(get_db)):
    if len(d.items) >= MAX_ITEMS_PER_DESIGN:
        raise HTTPException(400, f"A design can hold up to {MAX_ITEMS_PER_DESIGN} items")
    i = DesignItem(listing_id=d.listing_id, currency=d.currency, position=len(d.items))
    cat = body.category or "decor"
    i.category = cat
    i.size_in = list(DEFAULT_SIZE_IN[cat])
    _apply(i, body)
    i.name = (i.name or "New item").strip()
    d.items.append(i)
    _touch(d)
    db.commit()
    return item_out(i)


@router.patch("/items/{iid}")
def update_item(body: ItemIn, i: DesignItem = Depends(owned_item), db: Session = Depends(get_db),
                user: User = Depends(current_user)):
    if body.design_id and body.design_id != i.design_id:
        target = _design(body.design_id, user, db)
        if target.listing_id != i.listing_id:
            raise HTTPException(400, "Items can only move between designs of the same listing")
        i.design_id = target.id
    _apply(i, body)
    _touch(i.design)
    db.commit()
    return item_out(i)


@router.delete("/items/{iid}", status_code=204)
def delete_item(i: DesignItem = Depends(owned_item), db: Session = Depends(get_db)):
    _touch(i.design)
    db.delete(i)
    db.commit()
    return Response(status_code=204)


@router.post("/items/{iid}/duplicate", status_code=201)
def duplicate_item(i: DesignItem = Depends(owned_item), db: Session = Depends(get_db)):
    cols = [c.key for c in DesignItem.__table__.columns if c.key not in ("id", "created_at", "updated_at")]
    c = DesignItem(**{k: getattr(i, k) for k in cols})
    c.position = len(i.design.items)
    if c.at:
        c.at = [c.at[0] + 1.5, c.at[1] + 1.5]
    db.add(c)
    _touch(i.design)
    db.commit()
    return item_out(c)


@router.get("/items")
def all_items(listing: Optional[str] = None, design: Optional[str] = None, q: Optional[str] = None,
              status: Optional[str] = None, category: Optional[str] = None, room: Optional[str] = None,
              user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The item directory: everything the user has added, across listings and designs."""
    stmt = (select(DesignItem, Design, Listing).join(Design, DesignItem.design_id == Design.id)
            .join(Listing, Design.listing_id == Listing.id))
    if user.role != "admin":
        stmt = stmt.where(Listing.owner_id == user.id)
    if listing:
        stmt = stmt.where(Listing.id == listing)
    if design:
        stmt = stmt.where(Design.id == design)
    if status:
        stmt = stmt.where(DesignItem.status == status)
    if category:
        stmt = stmt.where(DesignItem.category == category)
    if room:
        stmt = stmt.where(DesignItem.room == room)
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(func.lower(DesignItem.name).like(like) | func.lower(DesignItem.vendor).like(like)
                          | func.lower(DesignItem.notes).like(like) | func.lower(DesignItem.sku).like(like))
    rows = db.execute(stmt.order_by(Listing.created_at.desc(), Design.position, DesignItem.position).limit(5000)).all()
    items = []
    for i, d, l in rows:
        o = item_out(i)
        o["design_name"] = d.name
        o["listing_address"] = l.title or l.address
        items.append(o)
    return {"items": items, "totals": totals([r[0] for r in rows]), "categories": CATEGORIES, "statuses": STATUSES}


# ───────────────────────── product links ─────────────────────────

_import_cache: dict[str, tuple[float, dict]] = {}
_rate: dict[str, list[float]] = {}


def _limit(user: User, n: int = 30, per: float = 60) -> None:
    t = time.time()
    hits = [x for x in _rate.get(user.id, []) if t - x < per]
    if len(hits) >= n:
        raise HTTPException(429, "Too many links at once. Try again in a minute.")
    hits.append(t)
    _rate[user.id] = hits


@router.post("/import/product")
def import_link(body: ImportIn, user: User = Depends(current_user)):
    """Read a product page (name, price, photo, dimensions, category). Blocked pages still return a usable draft."""
    _limit(user)
    try:
        url = check_url(body.url)
    except ImportError_ as e:
        raise HTTPException(400, str(e))
    hit = _import_cache.get(url)
    if hit and time.time() - hit[0] < 3600:
        return hit[1]
    try:
        out = import_product(url)
    except ImportError_ as e:
        raise HTTPException(400, str(e))
    size = out.pop("size_in")
    out["size_in"] = size
    out["color"] = f"#{out['color']:06x}" if isinstance(out.get("color"), int) else None
    out["image"] = proxied(out["image_url"]) if out.get("image_url") else None
    for im in out.get("images", []):
        _seen_images[im] = time.time()
    if len(_seen_images) > 5000:
        _seen_images.clear()
    _import_cache[url] = (time.time(), out)
    if len(_import_cache) > 500:
        for k in sorted(_import_cache, key=lambda k: _import_cache[k][0])[:100]:
            _import_cache.pop(k, None)
    return out


IMG_TYPES = ("image/jpeg", "image/png", "image/webp", "image/gif", "image/avif")


_seen_images: dict[str, float] = {}


def _known_image(db: Session, url: str) -> bool:
    """Only photos of items someone added (or a link just imported) go through the proxy: it is not an open proxy."""
    if time.time() - _seen_images.get(url, 0) < 3600:
        return True
    if db.scalar(select(DesignItem.id).where(DesignItem.image_url == url).limit(1)) is not None:
        return True
    # gallery photos kept in an item's details
    return db.scalar(select(DesignItem.id).where(DesignItem.details.cast(String).contains(url)).limit(1)) is not None


@router.get("/img")
def image_proxy(u: str = Query(..., max_length=2000), db: Session = Depends(get_db)):
    """Product photos through our own origin, so WebGL can texture with them. Cached on disk for a week."""
    try:
        url = check_url(u)
    except ImportError_:
        raise HTTPException(400, "bad image link")
    if not (_known_image(db, u) or _known_image(db, url)):
        raise HTTPException(404, "Unknown image")
    cache = config.settings.data_dir / "imgcache"
    key = hashlib.sha256(url.encode()).hexdigest()
    f, meta = cache / key, cache / (key + ".type")
    if f.exists() and meta.exists() and time.time() - f.stat().st_mtime < 7 * 86400:
        return Response(f.read_bytes(), media_type=meta.read_text(),
                        headers={"Cache-Control": "public, max-age=604800"})
    try:
        body, ctype, _ = fetch(url, accept="image/avif,image/webp,image/*;q=0.9", max_bytes=8 * 1024 * 1024)
    except ImportError_ as e:
        raise HTTPException(502, str(e))
    ctype = (ctype or "").split(";")[0].strip().lower()
    if ctype not in IMG_TYPES:
        sniff = {b"\xff\xd8": "image/jpeg", b"\x89P": "image/png", b"RI": "image/webp", b"GI": "image/gif"}
        ctype = sniff.get(body[:2], "")
        if not ctype:
            raise HTTPException(415, "That link isn't an image")
    cache.mkdir(parents=True, exist_ok=True)
    f.write_bytes(body)
    meta.write_text(ctype)
    return Response(body, media_type=ctype, headers={"Cache-Control": "public, max-age=604800"})


# ───────────────────────── public (share link) ─────────────────────────

@router.get("/public/{token}/designs")
def public_designs(token: str, db: Session = Depends(get_db)):
    from app.routers.public import shared_listing
    l = shared_listing(token, db)
    rows = db.scalars(select(Design).where(Design.listing_id == l.id, Design.shared.is_(True))
                      .order_by(Design.position, Design.created_at)).all()
    return {"designs": [design_out(d, public=True) for d in rows]}


@router.get("/public/{token}/designs/{did}/house")
def public_design_house(token: str, did: str, db: Session = Depends(get_db)):
    from app.routers.public import shared_listing
    l = shared_listing(token, db)
    d = db.get(Design, did)
    if not d or d.listing_id != l.id or not d.shared:
        raise HTTPException(404, "Design not found")
    return house_with_design(l.id, d)
