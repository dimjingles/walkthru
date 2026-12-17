"""Pages of the web app that live outside /app/: the client share page at /s/{token}.

The page itself is the web app (web/index.html); it reads the token from the path and loads the tour, the listing
details and the shared furnishing plans from the public API. An unknown token still gets the page, which says the
link is off, so we don't need a database lookup here.
"""
from __future__ import annotations

import re
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, RedirectResponse

router = APIRouter(tags=["web app"], include_in_schema=False)
REPO = Path(__file__).resolve().parent.parent.parent.parent
TOKEN = re.compile(r"^[\w-]{6,64}$")


def _index() -> Path:
    for d in (REPO / "web" / "dist", REPO / "web"):
        if (d / "index.html").is_file():
            return d / "index.html"
    raise HTTPException(404)


@router.get("/s/{token}")
def share_page(token: str):
    if not TOKEN.match(token):
        raise HTTPException(404)
    return FileResponse(_index(), media_type="text/html", headers={"Cache-Control": "no-cache"})


@router.get("/s/{token}/")
def share_page_slash(token: str):
    return RedirectResponse(f"/s/{token}", status_code=308)
