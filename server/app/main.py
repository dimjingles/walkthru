"""Walkthru prototype server.

  POST /api/listings                       create a listing        {address, rooms?} -> {id}
  PUT  /api/listings/{id}/files/{path}     upload one raw file (the phone sends its whole listing folder)
  POST /api/listings/{id}/submit           start processing
  GET  /api/listings/{id}                  status
  GET  /tours/{id}/                        the walkable tour (shareable link)
  GET  /                                   a bare dashboard listing every home

Storage is a local folder (WALKTHRU_DATA, default ./data). In the product this becomes Postgres
plus R2 with presigned uploads, and processing moves to a GPU job queue.
"""
from __future__ import annotations

import html
import json
import os
import re
import secrets
import time
from pathlib import Path

from fastapi import BackgroundTasks, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse
from pydantic import BaseModel

from pipeline.process import process

DATA = Path(os.environ.get("WALKTHRU_DATA", "data")).resolve()
VIEWER = Path(__file__).resolve().parent.parent / "viewer"
MAX_FILE = 50 * 1024 * 1024
ID_RE = re.compile(r"^[a-z0-9]{10}$")
PATH_RE = re.compile(r"^[A-Za-z0-9._/-]{1,200}$")

app = FastAPI(title="Walkthru")


class NewListing(BaseModel):
    address: str = "Untitled home"
    rooms: list[str] = []


def listing_dir(lid: str) -> Path:
    if not ID_RE.match(lid):
        raise HTTPException(404)
    d = DATA / lid
    if not (d / "listing.json").exists():
        raise HTTPException(404)
    return d


@app.post("/api/listings")
def create_listing(body: NewListing):
    lid = secrets.token_hex(5)
    d = DATA / lid
    (d / "raw").mkdir(parents=True)
    (d / "listing.json").write_text(json.dumps({"id": lid, "address": body.address[:200], "rooms": body.rooms,
                                                "created": time.time()}))
    (d / "status.json").write_text(json.dumps({"state": "uploading"}))
    return {"id": lid}


@app.put("/api/listings/{lid}/files/{path:path}")
async def upload_file(lid: str, path: str, request: Request):
    d = listing_dir(lid)
    if not PATH_RE.match(path) or ".." in path.split("/"):
        raise HTTPException(400, "bad path")
    target = (d / "raw" / path).resolve()
    if not str(target).startswith(str((d / "raw").resolve()) + os.sep):
        raise HTTPException(400, "bad path")
    target.parent.mkdir(parents=True, exist_ok=True)
    size = 0
    with target.open("wb") as fh:
        async for chunk in request.stream():
            size += len(chunk)
            if size > MAX_FILE:
                fh.close()
                target.unlink()
                raise HTTPException(413, "file too large")
            fh.write(chunk)
    return {"path": path, "bytes": size}


@app.post("/api/listings/{lid}/submit")
def submit(lid: str, tasks: BackgroundTasks):
    d = listing_dir(lid)
    (d / "status.json").write_text(json.dumps({"state": "queued"}))
    tasks.add_task(run_job, d)
    return {"id": lid, "state": "queued", "tour": f"/tours/{lid}/"}


def run_job(d: Path) -> None:
    try:
        process(d)
    except Exception as e:  # surface pipeline errors on the status page
        (d / "status.json").write_text(json.dumps({"state": "failed", "error": repr(e)}))


@app.get("/api/listings/{lid}")
def get_listing(lid: str):
    d = listing_dir(lid)
    return {**json.loads((d / "listing.json").read_text()), "status": json.loads((d / "status.json").read_text())}


@app.get("/tours/{lid}/house-data.js")
def tour_data(lid: str):
    f = listing_dir(lid) / "tour" / "house-data.js"
    if not f.exists():
        raise HTTPException(404, "tour not ready")
    return FileResponse(f, media_type="text/javascript")


@app.get("/tours/{lid}/")
def tour_page(lid: str):
    listing_dir(lid)
    return FileResponse(VIEWER / "index.html", media_type="text/html")


@app.get("/tours/{lid}/{asset:path}")
def tour_asset(lid: str, asset: str):
    f = (VIEWER / asset).resolve()
    if not str(f).startswith(str(VIEWER) + os.sep) or not f.is_file():
        raise HTTPException(404)
    return FileResponse(f)


@app.get("/", response_class=HTMLResponse)
def dashboard():
    rows = []
    for d in sorted(DATA.glob("*/listing.json"), key=lambda p: p.stat().st_mtime, reverse=True):
        meta = json.loads(d.read_text())
        st = json.loads((d.parent / "status.json").read_text())
        lid = html.escape(meta["id"])
        rows.append(f"<tr><td>{html.escape(meta['address'])}</td><td>{html.escape(st.get('state', ''))}</td>"
                    f"<td><a href='/tours/{lid}/'>Open tour</a></td></tr>")
    return ("<!doctype html><meta name=viewport content='width=device-width'><title>Walkthru</title>"
            "<style>body{font:15px system-ui;margin:2em}td{padding:.4em 1em;border-bottom:1px solid #ddd}</style>"
            "<h1>Walkthru listings</h1><table>" + "".join(rows) + "</table>")
