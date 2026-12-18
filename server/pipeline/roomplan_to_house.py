"""Turn a RoomPlan scan (walkthru-structure JSON from the iPhone app) into the editable house model
used by the web viewer (the same `window.HOUSE` format as the 30 Caroline model).

What it does:
  1. Squares the house up: finds the dominant wall direction and rotates so walls run along x and d.
  2. Converts metres to feet and shifts so the house starts at (0, 0).
  3. Walls become centre lines a -> b; doors, windows and openings are attached to their wall
     (by RoomPlan's parent id, or the nearest parallel wall) and measured from `a`.
  4. Floors become rectangles, RoomPlan's detected furniture and fixtures become viewer items.
  5. RoomPlan's room labels (kitchen, bedroom...) become named rooms you can jump to.

Usage:  python roomplan_to_house.py structure.json house-data.js [--name "12 Main St"]
"""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

FT = 3.28084
WALL_T = 0.4  # ft; RoomPlan walls have no thickness

# RoomPlan object category -> viewer item. size order in the viewer is [width, depth, height] (ft).
OBJECTS = {
    "sofa": dict(type="sofa", name="Sofa", color=0xB7B9BB),
    "bed": dict(type="bed", name="Bed", frame=0x8A6E52, headboard=0xD9D4CA, duvet=0xE8E4DC, pillows=0x9AA3A8),
    "chair": dict(type="chair", name="Chair", color=0x8B6B4E),
    "table": dict(type="diningTable", name="Table", color=0xC9A57A),
    "storage": dict(type="dresser", name="Storage", color=0xD9BD8B),
    "refrigerator": dict(type="fridge", name="Fridge"),
    "stove": dict(type="stove", name="Stove"),
    "oven": dict(type="stove", name="Oven"),
    "dishwasher": dict(type="counter", name="Dishwasher", front=0xB9BCC0),
    "sink": dict(type="counter", name="Sink cabinet", sink=True),
    "washerDryer": dict(type="appliance", name="Washer / dryer", kind="washer"),
    "toilet": dict(type="toilet", name="Toilet"),
    "bathtub": dict(type="tub", name="Bathtub"),
    "fireplace": dict(type="boxItem", name="Fireplace", color=0x6B6560),
    "television": dict(type="boxItem", name="Television", color=0x1B1B1D),
}
ROOM_LABELS = {
    "kitchen": "Kitchen", "bedroom": "Bedroom", "bathroom": "Bathroom",
    "livingRoom": "Living room", "diningRoom": "Dining room",
}
LEVEL_IDS = {-1: ("lower", "Lower level"), 0: ("main", "Main floor"), 1: ("second", "Second floor")}


def load(path: Path) -> dict:
    data = json.loads(path.read_text())
    if data.get("format") != "walkthru-structure":
        raise ValueError(f"{path} is not a walkthru-structure file")
    return data


def merge(structs: list[dict]) -> dict:
    """Combine per-room files when the phone could not stitch a whole-house structure."""
    out: dict = {"format": "walkthru-structure", "version": 1}
    for key in ("walls", "doors", "windows", "openings", "floors", "objects", "sections"):
        out[key] = [x for s in structs for x in s.get(key, [])]
    return out


def dominant_angle(walls: list[dict]) -> float:
    """Wall direction (mod 90 degrees), weighted by length, as an angle in the x/z plane."""
    sx = sy = 0.0
    for w in walls:
        ux, uz = w["xAxis"][0], w["xAxis"][2]
        a = math.atan2(uz, ux) * 4  # x4 folds the four right-angle directions together
        sx += math.cos(a) * w["width"]
        sy += math.sin(a) * w["width"]
    return math.atan2(sy, sx) / 4 if (sx or sy) else 0.0


class Plan:
    """World (metres, x/z) -> plan (feet, x/d), squared up and shifted to start at 0."""

    def __init__(self, walls: list[dict]):
        self.rot = -dominant_angle(walls)
        self.ox = self.od = 0.0
        pts = [p for w in walls for p in self.ends_raw(w)]
        if pts:
            self.ox = min(p[0] for p in pts) - WALL_T / 2
            self.od = min(p[1] for p in pts) - WALL_T / 2

    def world_to_model(self, base_y: float) -> list[float]:
        """4x4 matrix (column-major, three.js Matrix4.fromArray order) taking ARKit world metres to the
        viewer's scene (feet; x = plan x, y up from the main floor, z = -d). Photos, LiDAR points and the
        trained splat all live in ARKit world space, so this lines them up with the floor-plan model."""
        c, s = math.cos(self.rot), math.sin(self.rot)
        # x' = FT (x c - z s) - ox ;  y' = FT (y - base_y) ;  z' = FT (x s + z c) + od
        return [FT * c, 0, FT * s, 0,
                0, FT, 0, 0,
                -FT * s, 0, FT * c, 0,
                -self.ox, -FT * base_y, self.od, 1]

    def raw(self, x: float, z: float) -> tuple[float, float]:
        c, s = math.cos(self.rot), math.sin(self.rot)
        rx, rz = x * c - z * s, x * s + z * c
        return rx * FT, -rz * FT  # d grows away from the viewer's -z

    def pt(self, x: float, z: float) -> tuple[float, float]:
        px, pd = self.raw(x, z)
        return round(px - self.ox, 2), round(pd - self.od, 2)

    def ends_raw(self, s: dict):
        cx, cz = s["center"][0], s["center"][2]
        ux, uz = s["xAxis"][0], s["xAxis"][2]
        n = math.hypot(ux, uz) or 1
        h = s["width"] / 2
        return [self.raw(cx - ux / n * h, cz - uz / n * h), self.raw(cx + ux / n * h, cz + uz / n * h)]

    def ends(self, s: dict):
        return [(round(x - self.ox, 2), round(d - self.od, 2)) for x, d in self.ends_raw(s)]


def snap(v: float) -> float:
    return round(v * 20) / 20


def story_floor_heights(walls: list[dict]) -> dict[int, float]:
    out: dict[int, float] = {}
    for w in walls:
        st = w.get("story", 0)
        bottom = w["center"][1] - w["height"] / 2
        out[st] = min(out.get(st, bottom), bottom)
    return out


def convert(data: dict, name: str = "Scanned home") -> dict:
    walls_in = [w for w in data.get("walls", []) if w["width"] > 0.05]
    if not walls_in:
        raise ValueError("scan has no walls")
    plan = Plan(walls_in)
    floor_y = story_floor_heights(walls_in)
    base_y = floor_y.get(0, min(floor_y.values()))

    levels: dict[int, dict] = {}

    def level(story: int) -> dict:
        if story not in levels:
            lid, lname = LEVEL_IDS.get(story, (f"story{story}", f"Floor {story + 1}"))
            hs = [w["height"] for w in walls_in if w.get("story", 0) == story] or [2.6]
            h = round(max(hs) * FT, 2)
            levels[story] = dict(id=lid, name=lname, y=round((floor_y.get(story, base_y) - base_y) * FT, 2), h=h,
                                 gap=1, lights=[], floors=[], ceilings=[], walls=[], slabs=[], furniture=[])
        return levels[story]

    # walls
    wall_index: dict[str, tuple[dict, dict]] = {}
    for i, w in enumerate(walls_in):
        (ax, ad), (bx, bd) = plan.ends(w)
        # snap nearly-straight walls to exact axis lines so the viewer draws clean corners
        if abs(ax - bx) < 0.15:
            ax = bx = round((ax + bx) / 2, 2)
        if abs(ad - bd) < 0.15:
            ad = bd = round((ad + bd) / 2, 2)
        L = level(w.get("story", 0))
        hw = dict(id=f"w{i + 1}", a=[ax, ad], b=[bx, bd], t=WALL_T)
        wall_h = w["height"] * FT
        if wall_h < L["h"] - 0.3:
            hw["h"] = round(wall_h, 2)
        L["walls"].append(hw)
        wall_index[w.get("id", hw["id"])] = (hw, w)

    # walls scanned from both sides (one per room) come out as two parallel copies: merge them
    merged_away = merge_duplicate_walls(levels)
    for key, (hw, w) in list(wall_index.items()):
        if hw["id"] in merged_away:
            wall_index[key] = (merged_away[hw["id"]], w)

    # doors, windows, openings
    unplaced = 0
    for kind in ("doors", "windows", "openings"):
        for o in data.get(kind, []):
            hit = wall_index.get(o.get("parent", "")) or nearest_wall(o, wall_index.values(), plan)
            if not hit:
                unplaced += 1
                continue
            hw, w = hit
            (ox, od) = plan.pt(o["center"][0], o["center"][2])
            ax, ad = hw["a"]
            bx, bd = hw["b"]
            length = math.hypot(bx - ax, bd - ad) or 1
            along = ((ox - ax) * (bx - ax) + (od - ad) * (bd - ad)) / length
            width = o["width"] * FT
            at = max(0.0, min(length - width, along - width / 2))
            bottom = (o["center"][1] - o["height"] / 2 - floor_y.get(w.get("story", 0), base_y)) * FT
            op = dict(at=snap(at), w=snap(width), head=snap(bottom + o["height"] * FT))
            if kind == "windows":
                op.update(type="window", sill=snap(max(0.0, bottom)))
            elif kind == "doors":
                op.update(type="door", name="Door")
            else:
                op.update(type="opening")
            hw.setdefault("open", []).append(op)

    # the same door seen from both rooms: keep one
    for L in levels.values():
        for w in L["walls"]:
            ops = sorted(w.get("open", []), key=lambda o: o["at"])
            kept: list[dict] = []
            for o in ops:
                prev = kept[-1] if kept else None
                if prev and prev["type"] == o["type"] and o["at"] < prev["at"] + prev["w"] * 0.5:
                    prev["w"] = round(max(prev["at"] + prev["w"], o["at"] + o["w"]) - prev["at"], 2)
                    continue
                kept.append(o)
            if kept:
                w["open"] = kept

    # floors: rectangles around each floor surface (or one around all walls of a level)
    for f in data.get("floors", []):
        L = level(f.get("story", 0))
        r = rect_of(f, plan)
        if r:
            L["floors"].append(dict(rect=r, mat="oak"))
            L["ceilings"].append(dict(rect=r))
    for L in levels.values():
        if not L["floors"]:
            xs = [p for w in L["walls"] for p in (w["a"][0], w["b"][0])]
            ds = [p for w in L["walls"] for p in (w["a"][1], w["b"][1])]
            r = [min(xs), min(ds), max(xs), max(ds)]
            L["floors"].append(dict(rect=r, mat="oak"))
            L["ceilings"].append(dict(rect=r))
        # one ceiling light per ~150 sq ft of floor
        for fl in L["floors"]:
            x0, d0, x1, d1 = fl["rect"]
            L["lights"].append(dict(at=[round((x0 + x1) / 2, 2), round((d0 + d1) / 2, 2)], drop=0.8))

    # furniture and fixtures
    for o in data.get("objects", []):
        spec = OBJECTS.get(o["category"])
        if not spec:
            continue
        L = level(o.get("story", 0))
        x, d = plan.pt(o["center"][0], o["center"][2])
        w, h, dep = (v * FT for v in o["size"])
        item = dict(spec)
        item.update(at=[x, d], face=facing(o, plan))
        if item["type"] == "bed":
            item["size"] = [round(w, 2), round(dep, 2)]
        elif item["type"] == "sofa":
            item["size"] = [round(w, 2), round(dep, 2)]
        elif item["type"] in ("chair", "toilet"):
            pass
        else:
            item["size"] = [round(w, 2), round(dep, 2), round(h, 2)]
        if item["type"] == "diningTable" and h < 2.0:
            item.update(type="coffeeTable", name="Coffee table", size=[round(w, 2), round(dep, 2)])
        if item["type"] == "dresser" and h > 5:
            item.update(type="wardrobe", name="Tall storage")
        L["furniture"].append(item)

    # rooms you can jump to
    rooms = []
    seen: dict[str, int] = {}
    for s in data.get("sections", []):
        label = ROOM_LABELS.get(s["label"], "Room")
        seen[label] = seen.get(label, 0) + 1
        nm = label if seen[label] == 1 else f"{label} {seen[label]}"
        x, d = plan.pt(s["center"][0], s["center"][2])
        L = level(s.get("story", 0))
        rooms.append(dict(name=nm, level=L["id"], at=[x, d], look=0, label=[x, d]))
    if not rooms:
        for L in levels.values():
            x0, d0, x1, d1 = L["floors"][0]["rect"]
            rooms.append(dict(name=L["name"], level=L["id"], at=[round((x0 + x1) / 2, 2), round((d0 + d1) / 2, 2)], look=0,
                              label=[round((x0 + x1) / 2, 2), round((d0 + d1) / 2, 2)]))

    lowest = min(L["y"] for L in levels.values())
    xs = [p for L in levels.values() for w in L["walls"] for p in (w["a"][0], w["b"][0])]
    ds = [p for L in levels.values() for w in L["walls"] for p in (w["a"][1], w["b"][1])]
    fx0, fd0, fx1, fd1 = min(xs) - 0.5, min(ds) - 0.5, max(xs) + 0.5, max(ds) + 0.5
    area = sum((f["rect"][2] - f["rect"][0]) * (f["rect"][3] - f["rect"][1]) for L in levels.values() for f in L["floors"])
    n = len(levels)
    subtitle = f"{'One floor' if n == 1 else f'{n} floors'}, about {round(area, -1):,.0f} sq ft · from an iPhone scan"
    house = dict(
        name=name,
        source=dict(kind="roomplan", walls=len(walls_in), unplacedOpenings=unplaced, sqft=round(area),
                    worldToModel=plan.world_to_model(base_y),
                    warnings=([f"{unplaced} doors or windows could not be matched to a wall"] if unplaced else [])),
        colors=dict(wall=0xF4F2EE, exterior=0x7C8794, party=0x9A8F86, foundation=0x5A5F66, siding=0x9FAE8C,
                    trim=0xFFFFFF, cut=0x39424D, oak=0xD9B98A, slate=0x5B5F63, vinyl=0xCDB592, carpet=0xBDB9B1,
                    bathTile=0xE9E9E6, charcoal=0x3B3F46),
        levels=[levels[k] for k in sorted(levels)],
        stairs=[],
        subtitle=subtitle,
        site=dict(groundY=round(lowest - 0.6, 2), slabs=[], rails=[], furniture=[],
                  footprint=[[fx0, fd0], [fx0, fd1], [fx1, fd1], [fx1, fd0]], footprintRects=[[fx0, fd0, fx1, fd1]]),
        myFurniture=[],
        photoViews=[],
        measures=[],
        rooms=rooms,
    )
    return house


def merge_duplicate_walls(levels: dict) -> dict[str, dict]:
    """Merge axis-aligned walls that lie on the same line (within 0.8 ft) and overlap or touch.
    Returns {removed wall id: the wall it was merged into}."""
    gone: dict[str, dict] = {}
    for L in levels.values():
        keep: list[dict] = []
        for w in L["walls"]:
            horiz = w["a"][1] == w["b"][1]
            vert = w["a"][0] == w["b"][0]
            target = None
            if horiz or vert:
                ax = 1 if horiz else 0          # the coordinate that is constant along the wall
                run = 0 if horiz else 1
                lo, hi = sorted((w["a"][run], w["b"][run]))
                for k in keep:
                    if (horiz and k["a"][1] == k["b"][1]) or (vert and k["a"][0] == k["b"][0]):
                        if abs(k["a"][ax] - w["a"][ax]) < 0.8:
                            klo, khi = sorted((k["a"][run], k["b"][run]))
                            if lo <= khi + 0.3 and klo <= hi + 0.3:
                                target = k
                                break
            if target is None:
                keep.append(w)
                continue
            klo, khi = sorted((target["a"][run], target["b"][run]))
            nlo, nhi = min(lo, klo), max(hi, khi)
            line = round((target["a"][ax] + w["a"][ax]) / 2, 2)
            # openings are measured from `a`; shift the target's if its start moved
            shift = (klo - nlo) if (target["a"][run] <= target["b"][run]) else (nhi - khi)
            for op in target.get("open", []):
                op["at"] = round(op["at"] + shift, 2)
            a, b = [0.0, 0.0], [0.0, 0.0]
            a[ax] = b[ax] = line
            if target["a"][run] <= target["b"][run]:
                a[run], b[run] = nlo, nhi
            else:
                a[run], b[run] = nhi, nlo
            target["a"], target["b"] = a, b
            if "h" in target or "h" in w:
                target["h"] = max(target.get("h", L["h"]), w.get("h", L["h"]))
            gone[w["id"]] = target
        L["walls"] = keep
    return gone


def nearest_wall(o: dict, walls, plan: Plan):
    best, best_d = None, 0.35  # metres
    cx, cz = o["center"][0], o["center"][2]
    for hw, w in walls:
        if w.get("story", 0) != o.get("story", 0):
            continue
        ux, uz = w["xAxis"][0], w["xAxis"][2]
        n = math.hypot(ux, uz) or 1
        ux, uz = ux / n, uz / n
        ox, oz = o["xAxis"][0], o["xAxis"][2]
        if abs(ux * ox + uz * oz) / (math.hypot(ox, oz) or 1) < 0.9:
            continue  # not parallel
        dx, dz = cx - w["center"][0], cz - w["center"][2]
        along = dx * ux + dz * uz
        if abs(along) > w["width"] / 2:
            continue
        dist = abs(-dx * uz + dz * ux)
        if dist < best_d:
            best, best_d = (hw, w), dist
    return best


def rect_of(f: dict, plan: Plan):
    cx, cz = f["center"][0], f["center"][2]
    ux, uz = f["xAxis"][0], f["xAxis"][2]
    n = math.hypot(ux, uz) or 1
    ux, uz = ux / n, uz / n
    vx, vz = -uz, ux
    hw, hh = f["width"] / 2, f["height"] / 2
    if hw <= 0 or hh <= 0:
        return None
    pts = [plan.pt(cx + ux * a * hw + vx * b * hh, cz + uz * a * hw + vz * b * hh) for a in (-1, 1) for b in (-1, 1)]
    xs, ds = [p[0] for p in pts], [p[1] for p in pts]
    return [min(xs), min(ds), max(xs), max(ds)]


def facing(o: dict, plan: Plan) -> str:
    """Which way the item's front points. RoomPlan objects face along their local +z axis."""
    t = o.get("transform")
    if not t:
        return "front"
    zx, zz = t[8], t[10]
    x0, d0 = plan.raw(0, 0)
    x1, d1 = plan.raw(zx, zz)
    dx, dd = x1 - x0, d1 - d0
    if abs(dx) > abs(dd):
        return "right" if dx > 0 else "left"
    return "rear" if dd > 0 else "front"


def to_js(house: dict) -> str:
    body = json.dumps(house, indent=1)
    return ("/* Generated by walkthru roomplan_to_house.py from an iPhone RoomPlan scan.\n"
            "   Same format as the 30 Caroline model: feet, x left to right, d front to rear.\n"
            "   Edit freely: remove a wall, move an opening, swap an item. */\n"
            f"window.HOUSE = {body};\n")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("inputs", nargs="+", type=Path, help="structure.json, or several room.json files")
    ap.add_argument("-o", "--out", type=Path, required=True)
    ap.add_argument("--name", default="Scanned home")
    args = ap.parse_args()
    structs = [load(p) for p in args.inputs]
    data = structs[0] if len(structs) == 1 else merge(structs)
    args.out.write_text(to_js(convert(data, args.name)))


if __name__ == "__main__":
    main()
