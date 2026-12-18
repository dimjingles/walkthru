"""Stand-in splat trainer for tests and demos on machines without a GPU: turns the LiDAR depth + photos of
a nerfstudio dataset straight into small round splats (no optimisation). The result is a coarse,
point-cloud-looking scene in the same world space a real trainer would produce, so the rest of the
pipeline (compression, alignment, viewer) can be checked.

    WALKTHRU_SPLAT_BACKEND=command WALKTHRU_SPLAT_CMD="python tests/fake_trainer.py {data} {out}"
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from pipeline.splat import SH_C0, write_ply  # noqa: E402


def main(data: Path, out: Path, step: int = 6) -> None:
    tf = json.loads((data / "transforms.json").read_text())
    xyz, rgb = [], []
    for f in tf["frames"]:
        if "depth_file_path" not in f:
            continue
        w, h = f["depth_w"], f["depth_h"]
        d = np.fromfile(data / f["depth_file_path"], "<f4").reshape(h, w)
        img = np.asarray(Image.open(data / f["file_path"]).convert("RGB").resize((w, h)))
        sx, sy = w / f["w"], h / f["h"]
        fx, fy, cx, cy = f["fl_x"] * sx, f["fl_y"] * sy, f["cx"] * sx, f["cy"] * sy
        v, u = np.mgrid[0:h:step, 0:w:step]
        z = d[v, u]
        ok = (z > 0.2) & (z < 6)
        u, v, z = u[ok], v[ok], z[ok]
        cam = np.stack([(u - cx) / fx * z, -(v - cy) / fy * z, -z, np.ones_like(z)], 1)
        M = np.array(f["transform_matrix"])
        xyz.append((cam @ M.T)[:, :3])
        rgb.append(img[v, u] / 255.0)
    xyz, rgb = np.concatenate(xyz).astype(np.float32), np.concatenate(rgb).astype(np.float32)
    n = len(xyz)
    g = {"xyz": xyz, "dc": (rgb - 0.5) / SH_C0, "opacity": np.full(n, 4.0, np.float32),
         "scale": np.full((n, 3), np.log(0.03), np.float32), "rot": np.tile(np.float32([1, 0, 0, 0]), (n, 1))}
    out.mkdir(parents=True, exist_ok=True)
    write_ply(out / "point_cloud.ply", g)
    print(f"wrote {n} splats")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
