"""Turn the photo frames the iPhone app recorded (frames.jsonl in each room folder) into a
nerfstudio-style transforms.json, the input that Gaussian splat trainers (gsplat, nerfstudio
splatfacto, Brush) accept.

Because ARKit already knows where the camera was for every frame, we skip COLMAP pose solving,
which is the slowest and most failure-prone step of the usual photo-to-splat pipeline. ARKit's
camera-to-world matrices use the same convention nerfstudio expects (camera looks down -z, +y up),
so they are copied as they are.

LiDAR depth maps are listed too (depth_file_path) so the trainer can use depth supervision, and a
sparse point cloud is written from them to seed the splats.

Usage:  python frames_to_nerfstudio.py <listing raw folder> <output folder>
"""
from __future__ import annotations

import argparse
import json
import shutil
import struct
from pathlib import Path
from typing import Optional


def read_frames(raw: Path) -> list[tuple[Path, dict]]:
    out = []
    for log in sorted(raw.glob("rooms/*/frames.jsonl")):
        room = log.parent
        for line in log.read_text().splitlines():
            if line.strip():
                out.append((room, json.loads(line)))
    return out


def matrix(flat: list[float]) -> list[list[float]]:
    """Column-major 16 floats -> row-major 4x4."""
    return [[flat[c * 4 + r] for c in range(4)] for r in range(4)]


def build(raw: Path, out: Path, copy_images: bool = True) -> dict:
    frames = read_frames(raw)
    if not frames:
        raise ValueError(f"no frames.jsonl under {raw}/rooms")
    (out / "images").mkdir(parents=True, exist_ok=True)
    (out / "depth").mkdir(exist_ok=True)
    w0, h0 = frames[0][1]["width"], frames[0][1]["height"]
    entries = []
    points: list[tuple[float, float, float]] = []
    for n, (room, f) in enumerate(frames):
        name = f"{n:06d}.jpg"
        src = room / f["file"]
        if copy_images and src.exists():
            shutil.copyfile(src, out / "images" / name)
        e = {
            "file_path": f"images/{name}",
            "transform_matrix": matrix(f["transform"]),
            "fl_x": f["fx"], "fl_y": f["fy"], "cx": f["cx"], "cy": f["cy"],
            "w": f["width"], "h": f["height"],
            "room": room.name,
        }
        d = f.get("depth")
        if d and (room / d["file"]).exists():
            dname = f"{n:06d}.bin"
            if copy_images:
                shutil.copyfile(room / d["file"], out / "depth" / dname)
            e["depth_file_path"] = f"depth/{dname}"
            e["depth_w"], e["depth_h"] = d["width"], d["height"]
            points += sample_points(room / d["file"], d["width"], d["height"], f, step=24, photo=src)
        entries.append(e)
    meta = {
        "camera_model": "OPENCV",
        "w": w0, "h": h0,
        "fl_x": frames[0][1]["fx"], "fl_y": frames[0][1]["fy"],
        "cx": frames[0][1]["cx"], "cy": frames[0][1]["cy"],
        "k1": 0, "k2": 0, "p1": 0, "p2": 0,
        "depth_unit_scale_factor": 1.0,
        "frames": entries,
    }
    if points:
        write_ply(out / "sparse_lidar.ply", points)
        meta["ply_file_path"] = "sparse_lidar.ply"
    (out / "transforms.json").write_text(json.dumps(meta, indent=1))
    return {"frames": len(entries), "points": len(points)}


def sample_points(path: Path, w: int, h: int, f: dict, step: int, photo: Optional[Path] = None) -> list[tuple]:
    """Back-project every `step`-th LiDAR pixel into world space, coloured from the photo (trainers seed
    splats from these, so colour helps them converge faster)."""
    data = path.read_bytes()
    if len(data) < w * h * 4:
        return []
    img = None
    if photo is not None and photo.exists():
        try:
            from PIL import Image
            img = Image.open(photo).convert("RGB").resize((w, h))
        except Exception:  # noqa: BLE001 - colour is a nice-to-have
            img = None
    # depth map is lower resolution than the photo; scale intrinsics to it
    sx, sy = w / f["width"], h / f["height"]
    fx, fy, cx, cy = f["fx"] * sx, f["fy"] * sy, f["cx"] * sx, f["cy"] * sy
    M = matrix(f["transform"])
    pts = []
    for v in range(0, h, step):
        for u in range(0, w, step):
            z = struct.unpack_from("<f", data, (v * w + u) * 4)[0]
            if not (0.2 < z < 6.0):
                continue
            # camera frame: x right, y up, looking down -z (image v grows downward)
            xc, yc, zc = (u - cx) / fx * z, -(v - cy) / fy * z, -z
            rgb = img.getpixel((u, v)) if img else (128, 128, 128)
            pts.append(tuple(M[r][0] * xc + M[r][1] * yc + M[r][2] * zc + M[r][3] for r in range(3)) + tuple(rgb))
    return pts


def write_ply(path: Path, pts: list[tuple]) -> None:
    with path.open("wb") as fh:
        fh.write(f"ply\nformat binary_little_endian 1.0\nelement vertex {len(pts)}\n"
                 "property float x\nproperty float y\nproperty float z\n"
                 "property uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n".encode())
        for p in pts:
            fh.write(struct.pack("<3f3B", *p))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("raw", type=Path)
    ap.add_argument("out", type=Path)
    args = ap.parse_args()
    print(build(args.raw, args.out))


if __name__ == "__main__":
    main()
