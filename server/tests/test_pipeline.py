import copy

from pipeline import floorplan
from pipeline.roomplan_to_house import convert, merge
from tests.make_fixture import build


def test_converter_squares_up_rotated_scan():
    h = convert(build(), "x")
    for w in h["levels"][0]["walls"]:
        assert w["a"][0] == w["b"][0] or w["a"][1] == w["b"][1], w
    x0, d0, x1, d1 = h["levels"][0]["floors"][0]["rect"]
    assert abs((x1 - x0) - 9.5 * 3.28084) < 0.3 and abs((d1 - d0) - 4.5 * 3.28084) < 0.3
    kinds = sorted(o["type"] for w in h["levels"][0]["walls"] for o in w.get("open", []))
    assert kinds == ["door", "door", "window", "window", "window"]


def test_duplicate_walls_from_two_room_scans_are_merged():
    a = build()
    b = copy.deepcopy(a)
    for w in b["walls"]:            # the same walls seen again, 5 cm off, with new ids
        w["id"] += "-again"
        w["center"][0] += 0.05
    for o in b["doors"] + b["windows"]:
        o["parent"] += "-again"
        o["center"][0] += 0.05
    h = convert(merge([a, b]), "x")
    walls = h["levels"][0]["walls"]
    assert len(walls) == 5, walls
    doors = [o for w in walls for o in w.get("open", []) if o["type"] == "door"]
    assert len(doors) == 2


def test_floorplan_svg():
    s = floorplan.svg(convert(build(), "x"))
    assert s.startswith("<svg") and "Bedroom" in s and "Kitchen" in s and s.endswith("</svg>")


def test_identical_room_scans_are_loaded_once(tmp_path):
    import json
    from pipeline.process import load_scan
    for name in ("1-living-a1b2", "2-kitchen-c3d4"):
        d = tmp_path / "rooms" / name
        d.mkdir(parents=True)
        (d / "room.json").write_text(json.dumps(build()))
    scan, warnings = load_scan(tmp_path)
    assert len(scan["walls"]) == len(build()["walls"])
    assert not any("separate sessions" in w for w in warnings)


def test_world_to_model_matrix_maps_scan_onto_plan():
    """A wall corner in ARKit metres must land on the same spot in the viewer's scene (feet, z = -d)."""
    data = build()
    h = convert(data, "x")
    m = h["source"]["worldToModel"]
    w = data["walls"][0]
    ux, uz = w["xAxis"][0], w["xAxis"][2]
    x, y, z = w["center"][0] - ux * w["width"] / 2, w["center"][1] - w["height"] / 2, w["center"][2] - uz * w["width"] / 2
    tx = m[0] * x + m[4] * y + m[8] * z + m[12]
    ty = m[1] * x + m[5] * y + m[9] * z + m[13]
    tz = m[2] * x + m[6] * y + m[10] * z + m[14]
    a = h["levels"][0]["walls"][0]["a"]
    assert abs(tx - a[0]) < 0.2 and abs(-tz - a[1]) < 0.2 and abs(ty) < 0.05


def test_splat_files_round_trip_and_alignment(tmp_path):
    import json as _json
    import numpy as np
    from pipeline import splat
    n = 300
    rng = np.random.default_rng(0)
    g = dict(xyz=rng.uniform(-1, 1, (n, 3)).astype("f4"), dc=rng.normal(0, 1, (n, 3)).astype("f4"),
             opacity=rng.normal(0, 2, n).astype("f4"), scale=np.full((n, 3), -3.0, "f4"),
             rot=np.tile(np.float32([1, 0, 0, 0]), (n, 1)))
    splat.write_ply(tmp_path / "a.ply", g)
    back = splat.read_ply(tmp_path / "a.ply")
    assert np.allclose(back["xyz"], g["xyz"]) and np.allclose(back["dc"], g["dc"])
    splat.write_splat(back, tmp_path / "a.splat")
    raw = np.frombuffer((tmp_path / "a.splat").read_bytes(), dtype=[("p", "3f4"), ("s", "3f4"), ("c", "4u1"), ("r", "4u1")])
    assert len(raw) == n and np.allclose(sorted(raw["p"][:, 0]), sorted(g["xyz"][:, 0]))
    assert (raw["r"][:, 0] == 255).all()                              # identity rotation, w first

    # cameras walked a 4 m room in ARKit metres; a trainer that shrank the scene to a unit box gets moved back
    cams = [[[1, 0, 0, x], [0, 1, 0, 1.5], [0, 0, 1, z], [0, 0, 0, 1]] for x in np.linspace(5, 9, 6) for z in (-3, -1)]
    (tmp_path / "transforms.json").write_text(_json.dumps({"frames": [{"transform_matrix": c} for c in cams]}))
    small = dict(back)
    assert splat.align_to_cameras(small, tmp_path)["scale"] > 1
    assert abs(np.median(small["xyz"][:, 0]) - 7) < 0.5
    inside = dict(back, xyz=(back["xyz"] * 3 + np.float32([7, 1.5, -2])).astype("f4"))
    assert splat.align_to_cameras(inside, tmp_path) is None            # already in metres: untouched
