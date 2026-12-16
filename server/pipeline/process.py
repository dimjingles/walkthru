"""Process one uploaded listing:

  raw/                       what the phone uploaded (structure.json, rooms/*/room.json, frames, depth)
  tour/house-data.js         editable floor-plan model for the web viewer
  splat/transforms.json      posed photos ready for Gaussian splat training
  splat/scene.ply            the trained splat (only when a GPU trainer is configured)
  status.json                progress, shown on the listing page

Splat training runs only when WALKTHRU_SPLAT_CMD is set, e.g. on a GPU box:
  WALKTHRU_SPLAT_CMD='python simple_trainer.py default --data_dir {data} --result_dir {out} --max_steps 15000'
(gsplat's examples/simple_trainer.py). In the prototype the cloud container has no GPU, so this
step is skipped and the tour shows the floor-plan model only.
"""
from __future__ import annotations

import json
import os
import shlex
import subprocess
import time
from pathlib import Path

from . import frames_to_nerfstudio, roomplan_to_house


def set_status(root: Path, **kw) -> dict:
    p = root / "status.json"
    st = json.loads(p.read_text()) if p.exists() else {}
    st.update(kw, updated=time.time())
    p.write_text(json.dumps(st, indent=1))
    return st


def process(root: Path) -> dict:
    raw = root / "raw"
    meta = json.loads((root / "listing.json").read_text())
    set_status(root, state="processing", step="floor plan")
    (root / "tour").mkdir(exist_ok=True)

    # 1. editable model from RoomPlan
    structure = raw / "structure.json"
    if structure.exists():
        data = roomplan_to_house.load(structure)
    else:
        rooms = sorted(raw.glob("rooms/*/room.json"))
        if not rooms:
            return set_status(root, state="failed", error="No RoomPlan scan was uploaded")
        data = roomplan_to_house.merge([roomplan_to_house.load(p) for p in rooms])
    house = roomplan_to_house.convert(data, meta.get("address") or "Scanned home")
    (root / "tour" / "house-data.js").write_text(roomplan_to_house.to_js(house))
    summary = {"levels": len(house["levels"]), "walls": sum(len(L["walls"]) for L in house["levels"]),
               "items": sum(len(L["furniture"]) for L in house["levels"]), "rooms": len(house["rooms"])}

    # 2. posed photos for the photoreal tour
    set_status(root, step="preparing photos", model=summary)
    try:
        splat_info = frames_to_nerfstudio.build(raw, root / "splat")
    except ValueError as e:
        splat_info = {"frames": 0, "note": str(e)}

    # 3. splat training (GPU only)
    cmd = os.environ.get("WALKTHRU_SPLAT_CMD")
    if cmd and splat_info.get("frames"):
        set_status(root, step="training photoreal scene", photos=splat_info)
        out = root / "splat" / "result"
        r = subprocess.run(shlex.split(cmd.format(data=root / "splat", out=out)), capture_output=True, text=True)
        if r.returncode != 0:
            return set_status(root, state="failed", error="splat training failed", log=r.stderr[-4000:])
        splat_info["trained"] = True
    else:
        splat_info["trained"] = False
        splat_info["why"] = "no GPU trainer configured" if not cmd else "no photo frames"

    return set_status(root, state="ready", step="done", model=summary, photos=splat_info)
