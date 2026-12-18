import hashlib
import json
import struct

from app.jobs import run_next
from tests.conftest import signup
from tests.make_fixture import build


def files_for_room(n=24):
    """A scanned room as the phone uploads it: room.json, frames.jsonl, jpgs, depth."""
    files = {"rooms/1-living-room/room.json": json.dumps(build()).encode()}
    lines = []
    for i in range(n):
        name = f"{i:06d}"
        files[f"rooms/1-living-room/frames/{name}.jpg"] = b"\xff\xd8" + bytes([i]) * 100
        files[f"rooms/1-living-room/depth/{name}.bin"] = struct.pack("<48f", *([2.0] * 48))
        t = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.1 * i, 1.4, 0, 1]
        lines.append(json.dumps({"index": i, "file": f"frames/{name}.jpg", "width": 1920, "height": 1440,
                                 "transform": t, "fx": 1500, "fy": 1500, "cx": 960, "cy": 720, "ambientLumens": 800,
                                 "depth": {"file": f"depth/{name}.bin", "width": 8, "height": 6}}))
    files["rooms/1-living-room/frames.jsonl"] = "\n".join(lines).encode()
    return files


def manifest(files):
    return [{"path": p, "size": len(b), "sha256": hashlib.sha256(b).hexdigest()} for p, b in files.items()]


def test_auth(client):
    h = signup(client)
    assert client.get("/api/v1/me", headers=h).json()["email"] == "agent@example.com"
    assert client.post("/api/v1/auth/signup", json={"email": "agent@example.com", "password": "another one"}).status_code == 409
    assert client.post("/api/v1/auth/login", json={"email": "agent@example.com", "password": "wrong pass"}).status_code == 401
    tok = client.post("/api/v1/auth/login", json={"email": "Agent@Example.com", "password": "correct horse"}).json()["token"]
    h2 = {"Authorization": f"Bearer {tok}"}
    assert client.patch("/api/v1/me", headers=h2, json={"brokerage": "Acme Realty"}).json()["brokerage"] == "Acme Realty"
    client.post("/api/v1/auth/logout", headers=h2)
    assert client.get("/api/v1/me", headers=h2).status_code == 401
    assert client.get("/api/v1/listings").status_code == 401


def test_full_flow(client):
    h = signup(client)
    l = client.post("/api/v1/listings", headers=h, json={"address": "12 Main St", "price": 899000, "beds": 2}).json()
    lid = l["id"]
    assert l["status"] == "draft" and l["price"] == 899000

    files = files_for_room()
    up = client.post(f"/api/v1/listings/{lid}/uploads", headers=h,
                     json={"files": manifest(files), "rooms": [{"name": "Living room"}]}).json()
    uid = up["upload_id"]
    assert up["received_bytes"] == 0

    # send one file in two pieces, the rest whole
    first, big = next(iter(files.items()))
    half = len(big) // 2
    r = client.put(f"/api/v1/uploads/{uid}/files/{first}", headers={**h, "Content-Range": f"bytes 0-{half - 1}/{len(big)}"},
                   content=big[:half])
    assert r.json()["received"] == half
    # a wrong offset is refused and tells the client where to resume
    r = client.put(f"/api/v1/uploads/{uid}/files/{first}", headers={**h, "Content-Range": f"bytes 0-{len(big) - 1}/{len(big)}"},
                   content=big)
    assert r.status_code == 409 and r.headers["Upload-Offset"] == str(half)
    client.put(f"/api/v1/uploads/{uid}/files/{first}", headers={**h, "Content-Range": f"bytes {half}-{len(big) - 1}/{len(big)}"},
               content=big[half:])
    # completing early lists what's missing
    assert client.post(f"/api/v1/uploads/{uid}/complete", headers=h).status_code == 409
    # re-posting the manifest resumes the same upload
    assert client.post(f"/api/v1/listings/{lid}/uploads", headers=h, json={"files": manifest(files)}).json()["upload_id"] == uid
    for p, b in list(files.items())[1:]:
        assert client.put(f"/api/v1/uploads/{uid}/files/{p}", headers=h, content=b).status_code == 200
    r = client.post(f"/api/v1/uploads/{uid}/complete", headers=h)
    assert r.status_code == 200, r.text
    assert r.json()["listing"]["status"] == "processing"

    assert run_next() is True
    l = client.get(f"/api/v1/listings/{lid}", headers=h).json()
    assert l["status"] == "ready", l
    assert l["summary"]["rooms"] == ["Living room", "Kitchen", "Bedroom"]
    assert l["summary"]["photos"] == 24 and l["summary"]["splat"] is False
    assert l["sqft"] and 400 < l["sqft"] < 520
    assert l["job"]["state"] == "done"

    model = client.get(f"/api/v1/listings/{lid}/model", headers=h).json()
    assert model["levels"][0]["walls"] and model["name"] == "12 Main St"
    assert client.get(f"/api/v1/listings/{lid}/files/floorplan.svg", headers=h).text.startswith("<svg")
    assert client.get(f"/api/v1/listings/{lid}/cover.jpg", headers=h).status_code == 200
    tf = client.get(f"/api/v1/listings/{lid}/files/splat/transforms.json", headers=h).json()
    assert len(tf["frames"]) == 24

    # owner tour page and data
    assert client.get(f"/tours/{lid}/", headers=h).status_code == 200
    assert client.get(f"/tours/{lid}/house-data.js").status_code == 404          # private, no token
    assert "window.HOUSE" in client.get(f"/tours/{lid}/house-data.js", headers=h).text

    # the viewer_url carries a signed key, so the owner's link opens in any browser with no sign-in
    from urllib.parse import parse_qs, urlsplit
    from app.listings_common import view_key
    key = parse_qs(urlsplit(l["viewer_url"]).query)["key"][0]
    page = client.get(f"/tours/{lid}/?key={key}").text
    assert f'src="house-data.js?key={key}"' in page
    assert "window.HOUSE" in client.get(f"/tours/{lid}/house-data.js?key={key}").text
    assert client.get(f"/tours/{lid}/house-data.js?key={view_key('someotherid')}").status_code == 404
    assert client.get(f"/tours/{lid}/house-data.js?key={view_key(lid, at=0)}").status_code == 404   # expired
    assert 'src="house-data.js"' in client.get(f'/tours/{lid}/?key="><script>x</script>').text      # not echoed

    # sharing
    s = client.post(f"/api/v1/listings/{lid}/share", headers=h).json()
    tok = s["share_token"]
    assert s["url"] == f"http://testserver/s/{tok}"
    pub = client.get(f"/api/v1/public/{tok}").json()
    assert pub["address"] == "12 Main St" and "share_token" not in pub and pub["agent"]["name"] == "Ada Agent"
    assert client.get(f"/api/v1/public/{tok}/model").status_code == 200
    assert "window.HOUSE" in client.get(f"/t/{tok}/house-data.js").text
    assert client.get(f"/t/{tok}/").status_code == 200
    client.delete(f"/api/v1/listings/{lid}/share", headers=h)
    assert client.get(f"/api/v1/public/{tok}").status_code == 404

    # someone else can't see it
    h2 = signup(client, "other@example.com")
    assert client.get(f"/api/v1/listings/{lid}", headers=h2).status_code == 404
    assert client.get("/api/v1/listings", headers=h2).json()["listings"] == []

    # delete removes files too
    assert client.delete(f"/api/v1/listings/{lid}", headers=h).status_code == 204
    assert not (client.data_dir / "listings" / lid).exists()


def test_bad_uploads(client):
    h = signup(client)
    lid = client.post("/api/v1/listings", headers=h, json={}).json()["id"]
    bad = [{"path": "../../etc/passwd", "size": 3}]
    assert client.post(f"/api/v1/listings/{lid}/uploads", headers=h, json={"files": bad}).status_code == 422
    files = {"rooms/1-a/room.json": b"{}"}
    m = manifest(files)
    uid = client.post(f"/api/v1/listings/{lid}/uploads", headers=h, json={"files": m}).json()["upload_id"]
    assert client.put(f"/api/v1/uploads/{uid}/files/rooms/1-a/other.json", headers=h, content=b"x").status_code == 404
    assert client.put(f"/api/v1/uploads/{uid}/files/rooms/1-a/room.json", headers=h, content=b"{}{}").status_code == 413
    # damaged file: checksum mismatch -> must resend
    client.put(f"/api/v1/uploads/{uid}/files/rooms/1-a/room.json", headers=h, content=b"[]")
    r = client.post(f"/api/v1/uploads/{uid}/complete", headers=h)
    assert r.status_code == 422
    assert client.get(f"/api/v1/uploads/{uid}", headers=h).json()["files"][0]["received"] == 0


def test_failed_processing_is_reported(client):
    h = signup(client)
    lid = client.post("/api/v1/listings", headers=h, json={}).json()["id"]
    files = {"rooms/1-a/notes.txt": b"no scan here"}
    uid = client.post(f"/api/v1/listings/{lid}/uploads", headers=h, json={"files": manifest(files)}).json()["upload_id"]
    client.put(f"/api/v1/uploads/{uid}/files/rooms/1-a/notes.txt", headers=h, content=b"no scan here")
    client.post(f"/api/v1/uploads/{uid}/complete", headers=h)
    run_next()
    l = client.get(f"/api/v1/listings/{lid}", headers=h).json()
    assert l["status"] == "failed" and "No room scans" in l["error"]


def test_health(client):
    assert client.get("/api/v1/health").json()["ok"] is True


TINY_TRAINER = """
import sys, numpy as np
sys.path.insert(0, {root!r})
from pipeline.splat import write_ply
n = 500
rng = np.random.default_rng(1)
g = dict(xyz=rng.uniform([0, 0, -1], [3, 2.6, 1], (n, 3)).astype('f4'), dc=np.zeros((n, 3), 'f4'),
         opacity=np.ones(n, 'f4'), scale=np.full((n, 3), -4, 'f4'), rot=np.tile(np.float32([1, 0, 0, 0]), (n, 1)))
import pathlib; out = pathlib.Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
write_ply(out / 'point_cloud.ply', g)
"""


def test_photoreal_tour(client, tmp_path, monkeypatch):
    """With a trainer configured, processing makes a splat and the photoreal page serves it."""
    from pathlib import Path
    script = tmp_path / "tiny_trainer.py"
    script.write_text(TINY_TRAINER.format(root=str(Path(__file__).resolve().parent.parent)))
    monkeypatch.setenv("WALKTHRU_SPLAT_BACKEND", "command")
    import sys
    monkeypatch.setenv("WALKTHRU_SPLAT_CMD", f"{sys.executable} {script} {{data}} {{out}}")
    h = signup(client)
    lid = client.post("/api/v1/listings", headers=h, json={"address": "5 Splat Rd"}).json()["id"]
    files = files_for_room()
    uid = client.post(f"/api/v1/listings/{lid}/uploads", headers=h, json={"files": manifest(files)}).json()["upload_id"]
    for p, b in files.items():
        client.put(f"/api/v1/uploads/{uid}/files/{p}", headers=h, content=b)
    assert client.post(f"/api/v1/uploads/{uid}/complete", headers=h).status_code == 200
    assert run_next() is True
    l = client.get(f"/api/v1/listings/{lid}", headers=h).json()
    assert l["status"] == "ready", l
    assert l["summary"]["splat"] is True and l["summary"]["splat_info"]["splats"] == 500
    assert l["photoreal_url"].startswith(f"http://testserver/photoreal/{lid}/?key=")

    key = l["photoreal_url"].split("key=")[1]
    assert "splat.js" in client.get(f"/photoreal/{lid}/").text
    assert client.get(f"/photoreal/{lid}/vendor/spark.module.min.js").status_code == 200
    assert client.get(f"/photoreal/{lid}/../app/config.py").status_code == 404
    assert client.get(f"/photoreal/{lid}/data/scene.splat").status_code == 404          # private, no key
    body = client.get(f"/photoreal/{lid}/data/scene.splat?key={key}").content
    assert len(body) == 500 * 32
    model = client.get(f"/photoreal/{lid}/data/house.json", headers=h).json()
    assert len(model["source"]["worldToModel"]) == 16

    tok = client.post(f"/api/v1/listings/{lid}/share", headers=h).json()["share_token"]
    pub = client.get(f"/api/v1/public/{tok}").json()
    assert pub["photoreal_url"] == f"http://testserver/photoreal/t/{tok}/" and pub["splat_url"] is None
    assert len(client.get(f"/photoreal/t/{tok}/data/scene.splat").content) == 500 * 32
    assert client.get(f"/photoreal/t/{tok}/").status_code == 200
