"""GPU worker: trains splats for the main server when it runs with WALKTHRU_SPLAT_BACKEND=remote.
Run it on any NVIDIA machine (RunPod, Modal, Lambda, a box in the office). It trains with the same code
the server uses locally (pipeline/splat.py), with WORKER_BACKEND (default brush).

    POST   /jobs?steps=N        body: dataset.tgz (transforms.json, images/, sparse_lidar.ply)  -> {"id"}
    GET    /jobs/{id}           -> {"state": queued|running|done|failed, "error"?}
    GET    /jobs/{id}/result.ply
    DELETE /jobs/{id}
All calls need "Authorization: Bearer $WORKER_TOKEN". One job trains at a time.
"""
from __future__ import annotations

import io
import os
import secrets
import shutil
import tarfile
import threading
import traceback
from pathlib import Path

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import FileResponse

from pipeline import splat

ROOT = Path(os.environ.get("WORKER_DATA", "/tmp/walkthru-gpu"))
TOKEN = os.environ.get("WORKER_TOKEN", "")
BACKEND = os.environ.get("WORKER_BACKEND", "brush")
app = FastAPI(title="Walkthru GPU worker")
jobs: dict[str, dict] = {}
lock = threading.Lock()


def auth(h: str | None) -> None:
    if not TOKEN or not h or not secrets.compare_digest(h, f"Bearer {TOKEN}"):
        raise HTTPException(401)


def run(jid: str, steps: int) -> None:
    d = ROOT / jid
    with lock:
        jobs[jid]["state"] = "running"
        try:
            info = splat.train(d / "data", d / "out", backend=BACKEND, steps=steps)
            if not info:
                raise RuntimeError("no trainer configured")
            jobs[jid].update(state="done", info=info)
        except Exception:  # noqa: BLE001
            jobs[jid].update(state="failed", error=traceback.format_exc()[-4000:])


@app.post("/jobs")
async def create(request: Request, steps: int = 15000, authorization: str | None = Header(None)):
    auth(authorization)
    jid = secrets.token_hex(8)
    d = ROOT / jid / "data"
    d.mkdir(parents=True)
    with tarfile.open(fileobj=io.BytesIO(await request.body()), mode="r:gz") as tf:
        tf.extractall(d, filter="data")
    jobs[jid] = {"state": "queued"}
    threading.Thread(target=run, args=(jid, max(1000, min(steps, 60000))), daemon=True).start()
    return {"id": jid}


@app.get("/jobs/{jid}")
def status(jid: str, authorization: str | None = Header(None)):
    auth(authorization)
    if jid not in jobs:
        raise HTTPException(404)
    return jobs[jid]


@app.get("/jobs/{jid}/result.ply")
def result(jid: str, authorization: str | None = Header(None)):
    auth(authorization)
    f = ROOT / jid / "out" / "scene.ply"
    if jobs.get(jid, {}).get("state") != "done" or not f.exists():
        raise HTTPException(404)
    return FileResponse(f)


@app.delete("/jobs/{jid}")
def delete(jid: str, authorization: str | None = Header(None)):
    auth(authorization)
    jobs.pop(jid, None)
    shutil.rmtree(ROOT / jid, ignore_errors=True)
    return {"ok": True}


@app.get("/health")
def health():
    return {"ok": True, "backend": BACKEND, "jobs": sum(j["state"] in ("queued", "running") for j in jobs.values())}
