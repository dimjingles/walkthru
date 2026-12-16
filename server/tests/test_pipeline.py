import json
import struct
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from tests.make_fixture import build


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("WALKTHRU_DATA", str(tmp_path))
    import importlib

    import app.main as m
    importlib.reload(m)
    return TestClient(m.app), tmp_path


def fake_room(c, lid, room="1-living-room", n=3):
    """Upload a few posed frames with depth, as the phone would."""
    lines = []
    for i in range(n):
        name = f"{i:06d}"
        c.put(f"/api/listings/{lid}/files/rooms/{room}/frames/{name}.jpg", content=b"\xff\xd8fakejpeg")
        depth = struct.pack("<" + "f" * (8 * 6), *([2.0] * 48))
        c.put(f"/api/listings/{lid}/files/rooms/{room}/depth/{name}.bin", content=depth)
        t = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.1 * i, 1.4, 0, 1]
        lines.append(json.dumps({"index": i, "file": f"frames/{name}.jpg", "width": 1920, "height": 1440,
                                 "transform": t, "fx": 1500, "fy": 1500, "cx": 960, "cy": 720,
                                 "depth": {"file": f"depth/{name}.bin", "width": 8, "height": 6}}))
    c.put(f"/api/listings/{lid}/files/rooms/{room}/frames.jsonl", content="\n".join(lines).encode())


def test_upload_process_and_tour(client):
    c, data = client
    lid = c.post("/api/listings", json={"address": "Test apartment"}).json()["id"]
    r = c.put(f"/api/listings/{lid}/files/structure.json", content=json.dumps(build()).encode())
    assert r.status_code == 200
    fake_room(c, lid)
    assert c.post(f"/api/listings/{lid}/submit").status_code == 200

    st = c.get(f"/api/listings/{lid}").json()["status"]
    assert st["state"] == "ready", st
    assert st["model"] == {"levels": 1, "walls": 5, "items": 7, "rooms": 3}
    assert st["photos"]["frames"] == 3 and st["photos"]["trained"] is False

    tf = json.loads((data / lid / "splat" / "transforms.json").read_text())
    assert len(tf["frames"]) == 3 and tf["frames"][0]["transform_matrix"][0][3] == 0
    assert (data / lid / "splat" / "sparse_lidar.ply").exists()

    js = c.get(f"/tours/{lid}/house-data.js")
    assert js.status_code == 200 and "window.HOUSE" in js.text
    page = c.get(f"/tours/{lid}/")
    assert page.status_code == 200 and "app.js" in page.text
    assert c.get(f"/tours/{lid}/app.js").status_code == 200
    assert "Test apartment" in c.get("/").text


def test_rejects_path_traversal(client):
    c, _ = client
    lid = c.post("/api/listings", json={}).json()["id"]
    assert c.put(f"/api/listings/{lid}/files/../../etc/x", content=b"x").status_code in (400, 404)
    assert c.put(f"/api/listings/{lid}/files/a/%2e%2e/b", content=b"x").status_code in (400, 404)
    assert c.get("/api/listings/../../etc").status_code == 404


def test_converter_squares_up_rotated_scan():
    from pipeline.roomplan_to_house import convert
    h = convert(build(), "x")
    for w in h["levels"][0]["walls"]:
        assert w["a"][0] == w["b"][0] or w["a"][1] == w["b"][1], w  # every wall axis-aligned
    x0, d0, x1, d1 = h["levels"][0]["floors"][0]["rect"]
    assert abs((x1 - x0) - 9.5 * 3.28084) < 0.3 and abs((d1 - d0) - 4.5 * 3.28084) < 0.3
