"""Floor plans drawn in the web app: a way to make a listing's 3D model without a scan.

The web app's plan editor (web/js/views/planner.js) keeps the plan as simple editable data (rooms as rectangles,
doors and windows, stairs) and converts it to the viewer's house model in the browser (web/js/plan.js, toHouse).
Saving stores both: the plan so it can be edited again, and the house model as the listing's tour.

  GET /api/v1/listings/{lid}/plan     {plan: {...} | null}
  PUT /api/v1/listings/{lid}/plan     {plan, house, sqft?}  -> the listing (now ready)
"""
from __future__ import annotations

import json
import math
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.db import Listing, get_db
from app.listings_common import listing_out, out_prefix, owned_listing
from app.storage import store

router = APIRouter(prefix="/api/v1", tags=["plans"])

MAX_BODY = 8 * 1024 * 1024        # a traced floor-plan image is kept inside the plan as a data URL
MAX_HOUSE = 3 * 1024 * 1024
MAX_LEVELS = 3
MAX_WALLS = 600


def plan_key(lid: str) -> str:
    return f"listings/{lid}/plan.json"


def _num(v: Any, lo: float = -1e4, hi: float = 1e4) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) and lo <= v <= hi


def _pt(v: Any) -> bool:
    return isinstance(v, list) and len(v) == 2 and all(_num(x) for x in v)


def _rect(v: Any) -> bool:
    return isinstance(v, list) and len(v) == 4 and all(_num(x) for x in v)


def _text(v: Any, n: int = 200) -> bool:
    return isinstance(v, str) and len(v) <= n


def validate_house(h: Any) -> list[str]:
    """Shape checks for a house model made in the browser. The viewer only ever sets text with textContent, so names
    are safe to show; this guards against models that would break the viewer or bloat storage."""
    errs: list[str] = []
    if not isinstance(h, dict):
        return ["house must be an object"]
    levels = h.get("levels")
    if not isinstance(levels, list) or not 1 <= len(levels) <= MAX_LEVELS:
        return [f"house needs 1 to {MAX_LEVELS} levels"]
    walls = 0
    for L in levels:
        if not isinstance(L, dict) or not _text(L.get("id"), 20) or not _text(L.get("name"), 80):
            errs.append("each level needs an id and a name")
            continue
        if not (_num(L.get("y"), -50, 100) and _num(L.get("h"), 5, 20)):
            errs.append(f"{L['name']}: bad height")
        for w in L.get("walls") or []:
            walls += 1
            if not (isinstance(w, dict) and _pt(w.get("a")) and _pt(w.get("b")) and _num(w.get("t", 0.4), 0.05, 3)):
                errs.append(f"{L['name']}: bad wall")
                break
            for o in w.get("open") or []:
                if not (isinstance(o, dict) and _num(o.get("at"), 0, 1e3) and _num(o.get("w"), 0.1, 100)
                        and o.get("type") in ("door", "window", "opening")):
                    errs.append(f"{L['name']}: bad door or window")
                    break
        for f in (L.get("floors") or []) + (L.get("ceilings") or []):
            if not (isinstance(f, dict) and _rect(f.get("rect"))):
                errs.append(f"{L['name']}: bad floor")
                break
    if walls > MAX_WALLS:
        errs.append("too many walls")
    for r in h.get("rooms") or []:
        if not (isinstance(r, dict) and _text(r.get("name"), 80) and _pt(r.get("at"))):
            errs.append("bad room")
            break
    for s in h.get("stairs") or []:
        if not (isinstance(s, dict) and all(_num(s.get(k)) for k in ("x0", "x1", "d0", "d1", "y0", "y1")) and _num(s.get("risers"), 2, 40)):
            errs.append("bad stairs")
            break
    return errs


def read_plan(lid: str) -> Optional[dict]:
    if not store().exists(plan_key(lid)):
        return None
    return json.loads(store().read_bytes(plan_key(lid)))


@router.get("/listings/{lid}/plan")
def get_plan(l: Listing = Depends(owned_listing)):
    return {"plan": read_plan(l.id)}


@router.put("/listings/{lid}/plan")
async def put_plan(request: Request, l: Listing = Depends(owned_listing), db: Session = Depends(get_db)):
    raw = await request.body()
    if len(raw) > MAX_BODY:
        raise HTTPException(413, "The plan is too large. Use a smaller floor-plan image.")
    try:
        body = json.loads(raw)
    except ValueError:
        raise HTTPException(422, "Body must be JSON")
    plan, house = body.get("plan"), body.get("house")
    if not isinstance(plan, dict) or not isinstance(plan.get("levels"), list):
        raise HTTPException(422, "plan is missing")
    if l.status in ("uploading", "processing"):
        raise HTTPException(409, "A scan is being processed for this listing. Wait for it to finish.")
    errs = validate_house(house)
    if errs:
        raise HTTPException(422, "; ".join(errs[:5]))
    hb = json.dumps(house, separators=(",", ":")).encode()
    if len(hb) > MAX_HOUSE:
        raise HTTPException(413, "The model is too large")
    house.setdefault("name", l.title or l.address or "Home")
    store().write_bytes(plan_key(l.id), json.dumps(plan, separators=(",", ":")).encode())
    store().write_bytes(f"{out_prefix(l.id)}/tour/house.json", json.dumps(house, separators=(",", ":")).encode())
    sqft = body.get("sqft")
    l.status = "ready"
    l.error = ""
    l.model_version = (l.model_version or 0) + 1
    l.rooms = [{"name": r["name"], "frames": 0, "coverage": None, "warnings": []} for r in house.get("rooms") or []]
    l.summary = {**(l.summary or {}), "source": "plan", "floors": len(house["levels"]),
                 **({"sqft": round(sqft)} if _num(sqft, 0, 1e6) else {})}
    db.commit()
    return listing_out(l, db)
