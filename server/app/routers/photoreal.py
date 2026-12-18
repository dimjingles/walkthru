"""The photoreal tour: the trained Gaussian splat (server/splat-viewer, Spark renderer) lined up with the
floor-plan model.

  /photoreal/{id}/          owner's view: ?key=... (signed link from the listing's photoreal_url), ?token=...
                            or an Authorization header; public listings open for everyone
  /photoreal/t/{share}/     share-link view
  .../data/house.json       the floor-plan model (rooms, levels, worldToModel)
  .../data/scene.splat      the splat, compact web format
The page passes its own query string (?key / ?token) on to the data URLs.
"""
from __future__ import annotations

import os
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy.orm import Session

from app.auth import optional_user
from app.db import Listing, User, get_db
from app.listings_common import check_view_key, out_prefix
from app.routers.listings import file_response, read_model
from app.routers.public import shared_listing

router = APIRouter(tags=["photoreal"])
PAGE = Path(__file__).resolve().parent.parent.parent / "splat-viewer"


def page_asset(asset: str):
    f = (PAGE / (asset or "index.html")).resolve()
    if not str(f).startswith(str(PAGE) + os.sep) or not f.is_file():
        raise HTTPException(404)
    cache = "no-cache" if f.suffix in (".html",) or f.name == "splat.js" else "max-age=604800"
    return FileResponse(f, headers={"Cache-Control": cache, "Referrer-Policy": "no-referrer"})


def data(l: Listing, name: str):
    if not (l.summary or {}).get("splat"):
        raise HTTPException(404, "No photoreal scene for this home yet")
    if name == "house.json":
        return JSONResponse(read_model(l.id), headers={"Cache-Control": "no-cache"})
    if name == "scene.splat":
        return file_response(f"{out_prefix(l.id)}/splat/scene.splat")
    raise HTTPException(404)


@router.get("/photoreal/t/{token}/data/{name}")
def shared_data(token: str, name: str, db: Session = Depends(get_db)):
    return data(shared_listing(token, db), name)


@router.get("/photoreal/t/{token}/{asset:path}")
def shared_page(token: str, asset: str, db: Session = Depends(get_db)):
    shared_listing(token, db)
    return page_asset(asset)


@router.get("/photoreal/{lid}/data/{name}")
def owner_data(lid: str, name: str, key: Optional[str] = Query(None), token: Optional[str] = Query(None),
               user: Optional[User] = Depends(optional_user), db: Session = Depends(get_db)):
    l = db.get(Listing, lid)
    if not l:
        raise HTTPException(404)
    if key and check_view_key(lid, key):
        return data(l, name)
    if user is None and token:
        user = optional_user(f"Bearer {token}", db)
    if l.visibility == "public" or (user and (user.id == l.owner_id or user.role == "admin")):
        return data(l, name)
    raise HTTPException(404)


@router.get("/photoreal/{lid}/{asset:path}")
def owner_page(lid: str, asset: str, db: Session = Depends(get_db)):
    if not db.get(Listing, lid):
        raise HTTPException(404)
    return page_asset(asset)
