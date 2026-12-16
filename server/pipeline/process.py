"""Process one uploaded listing folder into everything the tour needs.

  raw/  (input, what the phone uploaded)
    structure.json            whole house from StructureBuilder (preferred)
    rooms/*/room.json         per-room scans (used when the house couldn't be stitched)
    rooms/*/frames.jsonl, frames/*.jpg, depth/*.bin
    house.usdz
  out/  (output)
    tour/house.json           editable model (window.HOUSE format)
    tour/house-data.js        the same, as the viewer loads it
    floorplan.svg             2D plan with room names and sizes
    cover.jpg                 the sharpest wide photo, for listing cards
    house.usdz                copied through for Quick Look / AR
    splat/transforms.json     posed photos for Gaussian splat training
    splat/scene.ply           trained splat (only when a trainer command is configured)
"""
from __future__ import annotations

import hashlib
import json
import shlex
import shutil
import subprocess
from pathlib import Path
from typing import Callable, Optional

from pipeline import floorplan, frames_to_nerfstudio, roomplan_to_house


def _noop(_: str) -> None:
    pass


def load_scan(raw: Path) -> tuple[dict, list[str]]:
    warnings: list[str] = []
    structure = raw / "structure.json"
    if structure.exists():
        return roomplan_to_house.load(structure), warnings
    rooms, seen = [], set()
    for p in sorted(raw.glob("rooms/*/room.json")):
        digest = hashlib.sha256(p.read_bytes()).hexdigest()
        if digest not in seen:          # the same scan twice (e.g. demo rooms) would be merged on top of itself
            seen.add(digest)
            rooms.append(p)
    if not rooms:
        raise ValueError("No room scans were uploaded. Scan at least one room and upload again.")
    if len(rooms) > 1:
        warnings.append("Rooms were scanned in separate sessions, so their positions may not line up exactly.")
    return roomplan_to_house.merge([roomplan_to_house.load(p) for p in rooms]), warnings


def pick_cover(raw: Path) -> Optional[Path]:
    """A level, well-lit frame from the middle of the biggest room's scan."""
    best, best_score = None, -1.0
    for log in raw.glob("rooms/*/frames.jsonl"):
        lines = [json.loads(x) for x in log.read_text().splitlines() if x.strip()]
        for f in lines[len(lines) // 4: len(lines) * 3 // 4 or None]:
            t = f["transform"]
            level = 1 - abs(t[9])               # camera's forward axis has little vertical tilt
            light = min(1.0, (f.get("ambientLumens") or 500) / 1000)
            score = level * 2 + light + len(lines) / 1000
            p = log.parent / f["file"]
            if score > best_score and p.exists():
                best, best_score = p, score
    return best


def process(raw: Path, out: Path, title: str = "Scanned home", splat_cmd: str = "",
            progress: Callable[[str], None] = _noop) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    (out / "tour").mkdir(exist_ok=True)

    progress("Building the floor plan model")
    scan, warnings = load_scan(raw)
    house = roomplan_to_house.convert(scan, title)
    warnings += house["source"].get("warnings", [])
    (out / "tour" / "house.json").write_text(json.dumps(house))
    (out / "tour" / "house-data.js").write_text(roomplan_to_house.to_js(house))
    (out / "floorplan.svg").write_text(floorplan.svg(house))

    summary: dict = {
        "levels": len(house["levels"]),
        "walls": sum(len(L["walls"]) for L in house["levels"]),
        "items": sum(len(L["furniture"]) for L in house["levels"]),
        "rooms": [r["name"] for r in house["rooms"]],
        "sqft": house["source"]["sqft"],
        "floorplan": "floorplan.svg",
        "model": "tour/house.json",
    }
    if (raw / "house.usdz").exists():
        shutil.copyfile(raw / "house.usdz", out / "house.usdz")
        summary["usdz"] = "house.usdz"

    cover = pick_cover(raw)
    if cover:
        shutil.copyfile(cover, out / "cover.jpg")
        summary["cover"] = "cover.jpg"

    progress("Preparing photos for the photoreal tour")
    try:
        photos = frames_to_nerfstudio.build(raw, out / "splat", copy_images=bool(splat_cmd))
    except ValueError:
        photos = {"frames": 0}
        warnings.append("No photos were uploaded, so only the floor plan model is available.")
    summary["photos"] = photos["frames"]

    summary["splat"] = False
    if splat_cmd and photos["frames"] >= 20:
        progress("Training the photoreal scene (about 20 to 40 minutes)")
        result = out / "splat" / "result"
        cmd = splat_cmd.format(data=out / "splat", out=result)
        r = subprocess.run(shlex.split(cmd), capture_output=True, text=True)
        if r.returncode != 0:
            raise RuntimeError("splat training failed: " + r.stderr[-2000:])
        plys = sorted(result.rglob("*.ply"), key=lambda p: p.stat().st_mtime)
        if plys:
            shutil.copyfile(plys[-1], out / "splat" / "scene.ply")
            summary["splat"] = True
        shutil.rmtree(result, ignore_errors=True)
    elif photos["frames"] and photos["frames"] < 20:
        warnings.append("Too few photos for a photoreal tour; scan rooms more slowly next time.")

    # the training copy of the photos is only needed by the trainer
    shutil.rmtree(out / "splat" / "images", ignore_errors=True)
    shutil.rmtree(out / "splat" / "depth", ignore_errors=True)
    summary["warnings"] = warnings
    progress("Done")
    return summary
