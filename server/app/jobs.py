"""Processing queue backed by the jobs table.

`enqueue` adds a job; workers call `run_next`, which claims the oldest queued job atomically,
runs the pipeline in a scratch folder, publishes the results to storage and updates the listing.
Failures retry up to settings.job_attempts times, then mark the listing failed with the reason.
Run workers with `python -m app.worker` (one per GPU box); locally the API starts one in a thread.
"""
from __future__ import annotations

import json
import logging
import tempfile
import threading
import traceback
from datetime import timedelta
from pathlib import Path
from typing import Optional

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app import config
from app.db import Job, Listing, now, session
from app.listings_common import out_prefix, raw_prefix
from app.storage import store

log = logging.getLogger("walkthru.jobs")
STALE = timedelta(hours=2)  # a running job older than this is assumed dead and retried


def enqueue(db: Session, listing: Listing, kind: str = "process") -> Job:
    pending = db.scalar(select(Job).where(Job.listing_id == listing.id, Job.state.in_(("queued", "running"))))
    if pending:
        return pending
    j = Job(listing_id=listing.id, kind=kind)
    db.add(j)
    listing.status = "processing"
    listing.error = ""
    db.commit()
    wake.set()
    return j


def claim(db: Session) -> Optional[Job]:
    # requeue jobs whose worker died
    db.execute(update(Job).where(Job.state == "running", Job.started_at < now() - STALE).values(state="queued"))
    db.commit()
    for j in db.scalars(select(Job).where(Job.state == "queued").order_by(Job.id).limit(5)):
        res = db.execute(update(Job).where(Job.id == j.id, Job.state == "queued")
                         .values(state="running", started_at=now(), attempts=Job.attempts + 1))
        db.commit()
        if res.rowcount == 1:
            db.refresh(j)
            return j
    return None


def run_next() -> bool:
    """Run one job if there is one. Returns True if a job ran."""
    from pipeline.process import process  # heavy imports stay out of the API path

    with session() as db:
        j = claim(db)
        if not j:
            return False
        l = db.get(Listing, j.listing_id)
        if l is None:
            j.state = "failed"
            db.commit()
            return True

        def progress(step: str) -> None:
            j.step = step
            db.commit()

        try:
            with tempfile.TemporaryDirectory(prefix="walkthru-") as tmp:
                s = store()
                raw = s.checkout(raw_prefix(l.id), Path(tmp) / "raw")
                out = Path(tmp) / "out"
                result = process(raw, out, title=l.title or l.address, splat_backend=config.settings.splat_backend or None,
                                 progress=progress)
                s.publish(out, out_prefix(l.id))
            l.summary = result
            l.status = "ready"
            l.error = ""
            l.model_version = (l.model_version or 0) + 1
            if result.get("cover"):
                l.cover_path = f"out/{result['cover']}"
            if not l.sqft and result.get("sqft"):
                l.sqft = result["sqft"]
            j.state, j.step, j.finished_at = "done", "done", now()
        except Exception as e:  # noqa: BLE001 - every failure must land on the listing
            log.exception("job %s failed", j.id)
            j.log = (j.log + "\n" + traceback.format_exc())[-20000:]
            if j.attempts < config.settings.job_attempts and not isinstance(e, ValueError):
                j.state = "queued"
            else:
                j.state, j.finished_at = "failed", now()
                l.status = "failed"
                l.error = str(e) if isinstance(e, ValueError) else "Processing failed; we'll look into it"
        db.commit()
        return True


wake = threading.Event()
_thread: Optional[threading.Thread] = None
_stop = threading.Event()


def _loop() -> None:
    while not _stop.is_set():
        try:
            ran = run_next()
        except Exception:  # noqa: BLE001
            log.exception("worker loop error")
            ran = False
        if not ran:
            wake.wait(5)
            wake.clear()


def start_inline_worker() -> None:
    global _thread
    if _thread is None or not _thread.is_alive():
        _stop.clear()
        _thread = threading.Thread(target=_loop, name="walkthru-worker", daemon=True)
        _thread.start()


def stop_inline_worker() -> None:
    _stop.set()
    wake.set()


def status_json(l: Listing) -> str:
    return json.dumps({"status": l.status, "error": l.error})
