"""The walkable tour page. The viewer (server/viewer) loads ./house-data.js next to itself.

  /tours/{id}/   owner's view: ?key=... (the signed link in the listing's viewer_url), ?token=... or the
                 Authorization header via the web app. The page passes ?key / ?token on to house-data.js.
  /t/{share}/    share link anyone can open
"""
from __future__ import annotations

import json
import os
import re
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse, HTMLResponse, Response
from sqlalchemy.orm import Session

from app.auth import optional_user
from app.db import Listing, User, get_db
from app.listings_common import VIEW_KEY_RE, check_view_key
from app.routers.listings import read_model
from app.routers.public import shared_listing

router = APIRouter(tags=["tours"])
TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{16,128}$")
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
def tour_data(lid: str, token: Optional[str] = Query(None), key: Optional[str] = Query(None),
              user: Optional[User] = Depends(optional_user), db: Session = Depends(get_db)):
    if key and check_view_key(lid, key) and db.get(Listing, lid):
        return js(read_model(lid))
    if user is None and token:
        user = optional_user(f"Bearer {token}", db)
    return js(read_model(_owner_or_shared(lid, user, db).id))


@router.get("/tours/{lid}/{asset:path}")
def tour_page(lid: str, asset: str, key: Optional[str] = Query(None), token: Optional[str] = Query(None),
              db: Session = Depends(get_db)):
    if not db.get(Listing, lid):
        raise HTTPException(404)
    if asset in ("", "index.html") and (key or token):
        # hand the page's credential on to its data script; only well-formed values, so nothing can be injected
        q = f"key={key}" if key and VIEW_KEY_RE.match(key) else f"token={token}" if token and TOKEN_RE.match(token) else ""
        if q:
            html = (VIEWER / "index.html").read_text()
            html = html.replace('src="house-data.js"', f'src="house-data.js?{q}"', 1)
            return HTMLResponse(html, headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})
    return viewer_asset(asset)
