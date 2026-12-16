"""Build a synthetic RoomPlan scan (walkthru-structure JSON) of a small two-room apartment, in the
same shape the iPhone app writes, so the pipeline can be tested without a phone. The apartment is
deliberately rotated 30 degrees and offset in the ARKit world, as a real scan would be."""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

YAW = math.radians(30)
OFFSET = (2.3, -0.1, -4.0)  # floor is 0.1 m below the ARKit origin


def world(x: float, y: float, z: float):
    c, s = math.cos(YAW), math.sin(YAW)
    return (x * c + z * s + OFFSET[0], y + OFFSET[1], -x * s + z * c + OFFSET[2])


def frame(cx, cy, cz, ux, uz):
    """Element frame: local x along (ux, uz) in apartment coords, y up."""
    wx = world(cx, cy, cz)
    o = world(0, 0, 0)
    tip = world(ux, 0, uz)
    ax = (tip[0] - o[0], 0.0, tip[2] - o[2])
    zx = (-ax[2], 0.0, ax[0])  # z = x cross y, a right-handed frame like ARKit
    t = [ax[0], 0, ax[2], 0, 0, 1, 0, 0, zx[0], 0, zx[2], 0, wx[0], wx[1], wx[2], 1]
    return {"center": list(wx), "xAxis": list(ax), "transform": t}


def wall(i, p, q, h=2.6):
    (x0, z0), (x1, z1) = p, q
    L = math.hypot(x1 - x0, z1 - z0)
    d = frame((x0 + x1) / 2, h / 2, (z0 + z1) / 2, (x1 - x0) / L, (z1 - z0) / L)
    return {**d, "id": f"W{i}", "width": L, "height": h, "category": "wall", "story": 0}


def on_wall(kind, i, w, along, width, bottom, height):
    """An opening `along` metres from the wall's start, centred."""
    ux, uz = w["_dir"]
    x, z = w["_p"][0] + ux * along, w["_p"][1] + uz * along
    d = frame(x, bottom + height / 2, z, ux, uz)
    return {**d, "id": f"{kind[0].upper()}{i}", "parent": w["id"], "width": width, "height": height,
            "category": kind, "story": 0}


def obj(cat, x, z, size, face_dx=0.0, face_dz=1.0):
    d = frame(x, size[1] / 2, z, face_dz, -face_dx)  # local +z = facing direction
    return {**d, "id": f"O-{cat}-{x}", "category": cat, "size": list(size), "story": 0}


def build() -> dict:
    # Apartment coords (metres): x 0..9.5 left to right, z 0..4.5 front (street) to back... front is z = 0
    pts = {"w1": ((0, 0), (9.5, 0)), "w2": ((9.5, 0), (9.5, 4.5)), "w3": ((9.5, 4.5), (0, 4.5)),
           "w4": ((0, 4.5), (0, 0)), "w5": ((6.0, 0), (6.0, 4.5))}
    walls = []
    for i, (k, (p, q)) in enumerate(pts.items()):
        w = wall(i + 1, p, q)
        L = math.hypot(q[0] - p[0], q[1] - p[1])
        w["_p"], w["_dir"] = p, ((q[0] - p[0]) / L, (q[1] - p[1]) / L)
        walls.append(w)
    W = {w["id"]: w for w in walls}
    windows = [on_wall("window", 1, W["W1"], 1.8, 1.5, 0.9, 1.3), on_wall("window", 2, W["W1"], 4.2, 1.5, 0.9, 1.3),
               on_wall("window", 3, W["W1"], 7.75, 1.2, 0.9, 1.3)]
    doors = [on_wall("door", 1, W["W5"], 3.3, 0.85, 0.0, 2.05), on_wall("door", 2, W["W3"], 8.0, 0.9, 0.0, 2.05)]
    floors = [{**frame(4.75, 0, 2.25, 1, 0), "id": "F1", "width": 9.5, "height": 4.5, "category": "floor", "story": 0}]
    objects = [obj("sofa", 2.5, 0.6, (2.2, 0.85, 0.95), 0, 1), obj("table", 2.6, 1.6, (1.1, 0.45, 0.6)),
               obj("table", 4.6, 3.0, (1.6, 0.76, 0.9)), obj("refrigerator", 5.55, 4.1, (0.8, 1.8, 0.75), 0, -1),
               obj("stove", 4.0, 4.15, (0.76, 0.92, 0.65), 0, -1), obj("bed", 7.75, 2.8, (1.55, 0.6, 2.05), 0, -1),
               obj("storage", 9.15, 1.2, (1.2, 0.8, 0.5), -1, 0)]
    sections = [{"label": "livingRoom", "center": list(world(3, 0, 1.5)), "story": 0},
                {"label": "kitchen", "center": list(world(4.5, 0, 3.6)), "story": 0},
                {"label": "bedroom", "center": list(world(7.75, 0, 2.2)), "story": 0}]
    for w in walls:
        del w["_p"], w["_dir"]
    return {"format": "walkthru-structure", "version": 1, "units": "m", "up": "y", "walls": walls,
            "doors": doors, "windows": windows, "openings": [], "floors": floors, "objects": objects,
            "sections": sections}


if __name__ == "__main__":
    Path(sys.argv[1]).write_text(json.dumps(build(), indent=1))
