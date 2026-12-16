"""Walkthru API server.

Every module in app/routers/ that defines `router` (a FastAPI APIRouter) is included automatically,
so other parts of the product (e.g. designs and furniture in routers/designs.py) plug in without
editing this file. Static front ends are served when present:
  /app/   the web app   (web/dist, or web/ if it has an index.html)
  /       the marketing site (site/dist, or site/)
Interactive API docs: /docs
"""
from __future__ import annotations

import importlib
import logging
import pkgutil
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text

from app import config, routers
from app.db import engine
from app.jobs import start_inline_worker, stop_inline_worker

log = logging.getLogger("walkthru")
REPO = Path(__file__).resolve().parent.parent.parent


@asynccontextmanager
async def lifespan(_: FastAPI):
    engine()  # create tables
    if config.settings.inline_worker:
        start_inline_worker()
    yield
    stop_inline_worker()


def static_dir(name: str) -> Path | None:
    for d in (REPO / name / "dist", REPO / name):
        if (d / "index.html").is_file():
            return d
    return None


def create_app() -> FastAPI:
    app = FastAPI(title="Walkthru API", version="1.0", lifespan=lifespan)
    app.add_middleware(CORSMiddleware, allow_origins=config.settings.cors_origins, allow_credentials=False,
                       allow_methods=["*"], allow_headers=["*"], expose_headers=["Upload-Offset"])

    @app.get("/api/v1/health", tags=["meta"])
    def health():
        with engine().connect() as c:
            c.execute(text("select 1"))
        return {"ok": True, "storage": config.settings.storage}

    for mod in sorted(m.name for m in pkgutil.iter_modules(routers.__path__)):
        module = importlib.import_module(f"app.routers.{mod}")
        if hasattr(module, "router"):
            app.include_router(module.router)

    web = static_dir("web")
    if web:
        app.mount("/app", StaticFiles(directory=web, html=True), name="web")
    site = static_dir("site")
    if site:
        app.mount("/", StaticFiles(directory=site, html=True), name="site")
    return app


app = create_app()
