"""The walkable tour page. The viewer (server/viewer) loads ./house-data.js next to itself.

  /tours/{id}/   owner's view (the page asks for a token: ?token=... or the Authorization header via the web app)
  /t/{share}/    share link anyone can open
"""
from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse, Response
from sqlalchemy.orm import Session

from app.auth import optional_user
from app.db import Listing, User, get_db
from app.routers.listings import read_model
from app.routers.public import shared_listing

router = APIRouter(tags=["tours"])
VIEWER = Path(__file__).resolve().parent.parent.parent / "viewer"


def js(model: dict) -> Response:
    body = "window.HOUSE = " + json.dumps(model) + ";\n"
    return Response(body, media_type="text/javascript", headers={"Cache-Control": "no-cache"})


def viewer_asset(asset: str):
    f = (VIEWER / (asset or "index.html")).resolve()
    if not str(f).startswith(str(VIEWER) + os.sep) or not f.is_file():
        raise HTTPException(404)
    return FileResponse(f, headers={"Cache-Control": "no-cache" if f.suffix in (".html", ".js") else "max-age=86400"})


@router.get("/t/{token}/house-data.js")
def shared_data(token: str, db: Session = Depends(get_db)):
    return js(read_model(shared_listing(token, db).id))


@router.get("/t/{token}/{asset:path}")
def shared_page(token: str, asset: str, db: Session = Depends(get_db)):
    shared_listing(token, db)
    return viewer_asset(asset)


def _owner_or_shared(lid: str, user: Optional[User], db: Session) -> Listing:
    l = db.get(Listing, lid)
    if not l:
        raise HTTPException(404)
    if l.visibility == "public" or (user and (user.id == l.owner_id or user.role == "admin")):
        return l
    raise HTTPException(404)


@router.get("/tours/{lid}/house-data.js")
def tour_data(lid: str, token: Optional[str] = Query(None), user: Optional[User] = Depends(optional_user),
              db: Session = Depends(get_db)):
    if user is None and token:
        user = optional_user(f"Bearer {token}", db)
    return js(read_model(_owner_or_shared(lid, user, db).id))


@router.get("/tours/{lid}/{asset:path}")
def tour_page(lid: str, asset: str, db: Session = Depends(get_db)):
    if not db.get(Listing, lid):
        raise HTTPException(404)
    return viewer_asset(asset)
