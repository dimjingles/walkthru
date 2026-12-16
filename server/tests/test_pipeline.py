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
