import importlib
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))


@pytest.fixture()
def client(tmp_path, monkeypatch):
    """A fresh server with its own empty database and storage, jobs run on demand (no thread)."""
    monkeypatch.setenv("WALKTHRU_DATA", str(tmp_path))
    monkeypatch.setenv("WALKTHRU_INLINE_WORKER", "0")
    monkeypatch.setenv("WALKTHRU_PUBLIC_URL", "http://testserver")
    monkeypatch.delenv("DATABASE_URL", raising=False)
    from app import config, db, storage
    config.reload_settings()
    db.reset_engine()
    storage.reset_store()
    import app.main as m
    importlib.reload(m)
    with TestClient(m.app) as c:
        c.data_dir = tmp_path
        yield c
    db.reset_engine()


def signup(c, email="agent@example.com"):
    r = c.post("/api/v1/auth/signup", json={"email": email, "password": "correct horse", "name": "Ada Agent"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}
