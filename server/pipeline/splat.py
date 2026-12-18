"""Gaussian splat training: one interface, several places to run it.

    train(dataset_dir, out_dir, backend=..., steps=...) -> {"ply": Path, "splats": int, ...}

`dataset_dir` holds transforms.json + images/ (nerfstudio format, made by frames_to_nerfstudio from
the phone's posed photos). Backends, chosen with WALKTHRU_SPLAT_BACKEND:

  brush      Brush (github.com/ArthurBrussee/brush): one binary, runs on Apple GPUs (Metal), NVIDIA,
             AMD. Default for vince's MacBook. Binary from WALKTHRU_BRUSH (default "brush").
  opensplat  OpenSplat (github.com/pierotofy/OpenSplat): Metal or CUDA. Binary from WALKTHRU_OPENSPLAT.
  command    any trainer: WALKTHRU_SPLAT_CMD with {data}, {out}, {steps} placeholders; must leave a .ply in {out}.
  remote     a GPU server running gpu_worker (server/gpu_worker/): the dataset is sent there, trained,
             and the .ply comes back. WALKTHRU_GPU_URL + WALKTHRU_GPU_TOKEN. Use for customers
             (RunPod, Modal, Lambda, any NVIDIA box).
  none       skip training (the tour shows the floor-plan model only).

After training the result is converted to a compact .splat file for the web viewer (about 5x smaller
than the .ply) and checked against the LiDAR points so it lines up with the floor-plan model.
"""
from __future__ import annotations

import json
import os
import shlex
import shutil
import subprocess
import tarfile
import tempfile
import time
import urllib.request
from pathlib import Path
from typing import Callable, Optional

import numpy as np

STEPS = int(os.environ.get("WALKTHRU_SPLAT_STEPS", "15000"))
POLL_SECONDS = float(os.environ.get("WALKTHRU_GPU_POLL", "10"))


def backend_from_env() -> str:
    b = os.environ.get("WALKTHRU_SPLAT_BACKEND", "")
    if b:
        return b
    if os.environ.get("WALKTHRU_SPLAT_CMD"):
        return "command"
    if os.environ.get("WALKTHRU_GPU_URL"):
        return "remote"
    return "none"


def train(data: Path, out: Path, backend: Optional[str] = None, steps: int = STEPS,
          log: Callable[[str], None] = print) -> Optional[dict]:
    backend = backend or backend_from_env()
    if backend == "none":
        return None
    out.mkdir(parents=True, exist_ok=True)
    work = out / "train"
    work.mkdir(exist_ok=True)
    t0 = time.time()
    if backend == "brush":
        brush = os.environ.get("WALKTHRU_BRUSH", "brush")
        cmd = [brush, str(data), "--total-steps", str(steps), "--export-every", str(steps),
               "--export-path", str(work), "--export-name", "splat_{iter}.ply"]
        _run(cmd, log)
    elif backend == "opensplat":
        exe = os.environ.get("WALKTHRU_OPENSPLAT", "opensplat")
        _run([exe, str(data), "-n", str(steps), "-o", str(work / "splat.ply")], log)
    elif backend == "command":
        tpl = os.environ["WALKTHRU_SPLAT_CMD"]
        _run(shlex.split(tpl.format(data=data, out=work, steps=steps)), log)
    elif backend == "remote":
        _remote(data, work, steps, log)
    else:
        raise ValueError(f"unknown splat backend {backend!r}")

    plys = sorted(work.rglob("*.ply"), key=lambda p: p.stat().st_mtime)
    if not plys:
        raise RuntimeError("the splat trainer finished without writing a .ply file")
    ply = out / "scene.ply"
    shutil.move(str(plys[-1]), ply)
    shutil.rmtree(work, ignore_errors=True)
    g = read_ply(ply)
    info = {"backend": backend, "steps": steps, "seconds": round(time.time() - t0), "splats": int(len(g["xyz"]))}
    fix = align_to_cameras(g, data)
    if fix:
        info["alignment"] = fix
    write_splat(g, out / "scene.splat")
    info["ply"] = "scene.ply"
    info["web"] = "scene.splat"
    info["web_bytes"] = (out / "scene.splat").stat().st_size
    (out / "splat.json").write_text(json.dumps(info, indent=1))
    return info


def _run(cmd: list[str], log: Callable[[str], None]) -> None:
    log("running: " + " ".join(shlex.quote(c) for c in cmd))
    p = subprocess.run(cmd, capture_output=True, text=True)
    if p.returncode != 0:
        raise RuntimeError(f"splat trainer failed ({p.returncode}): {(p.stderr or p.stdout)[-3000:]}")


# ---------------------------------------------------------------- remote GPU worker

def _remote(data: Path, work: Path, steps: int, log: Callable[[str], None]) -> None:
    url = os.environ["WALKTHRU_GPU_URL"].rstrip("/")
    token = os.environ.get("WALKTHRU_GPU_TOKEN", "")
    hdr = {"Authorization": f"Bearer {token}"}
    with tempfile.TemporaryDirectory() as tmp:
        tgz = Path(tmp) / "dataset.tgz"
        with tarfile.open(tgz, "w:gz") as tf:
            tf.add(data / "transforms.json", "transforms.json")
            tf.add(data / "images", "images")
            if (data / "depth").exists():
                tf.add(data / "depth", "depth")
            if (data / "sparse_lidar.ply").exists():
                tf.add(data / "sparse_lidar.ply", "sparse_lidar.ply")
        req = urllib.request.Request(f"{url}/jobs?steps={steps}", data=tgz.read_bytes(), method="POST",
                                     headers={**hdr, "Content-Type": "application/gzip"})
        job = json.loads(urllib.request.urlopen(req, timeout=600).read())
    jid = job["id"]
    log(f"remote job {jid} started")
    while True:
        time.sleep(POLL_SECONDS)
        st = json.loads(urllib.request.urlopen(urllib.request.Request(f"{url}/jobs/{jid}", headers=hdr), timeout=60).read())
        if st["state"] == "done":
            break
        if st["state"] == "failed":
            raise RuntimeError("remote splat training failed: " + st.get("error", "")[-2000:])
    with urllib.request.urlopen(urllib.request.Request(f"{url}/jobs/{jid}/result.ply", headers=hdr), timeout=600) as r, \
            open(work / "splat.ply", "wb") as fh:
        shutil.copyfileobj(r, fh)
    urllib.request.urlopen(urllib.request.Request(f"{url}/jobs/{jid}", headers=hdr, method="DELETE"), timeout=60)


# ---------------------------------------------------------------- files

PLY_TYPES = {"float": "f4", "float32": "f4", "double": "f8", "uchar": "u1", "uint8": "u1", "int": "i4", "uint": "u4"}


def read_ply(path: Path) -> dict:
    """Read a standard 3DGS .ply (binary little endian) into arrays."""
    with open(path, "rb") as fh:
        header, props, n = [], [], 0
        while True:
            line = fh.readline().decode("ascii", "replace").strip()
            header.append(line)
            if line.startswith("element vertex"):
                n = int(line.split()[2])
            elif line.startswith("property") and n:
                _, t, name = line.split()[:3]
                props.append((name, PLY_TYPES[t]))
            elif line == "end_header":
                break
        if "binary_little_endian" not in " ".join(header):
            raise ValueError("only binary little-endian .ply is supported")
        v = np.frombuffer(fh.read(n * np.dtype(props).itemsize), dtype=np.dtype(props), count=n)
    names = v.dtype.names
    g = {"xyz": np.stack([v["x"], v["y"], v["z"]], 1).astype(np.float32)}
    if "f_dc_0" in names:
        g["dc"] = np.stack([v["f_dc_0"], v["f_dc_1"], v["f_dc_2"]], 1).astype(np.float32)
        g["opacity"] = v["opacity"].astype(np.float32)
        g["scale"] = np.stack([v["scale_0"], v["scale_1"], v["scale_2"]], 1).astype(np.float32)
        g["rot"] = np.stack([v["rot_0"], v["rot_1"], v["rot_2"], v["rot_3"]], 1).astype(np.float32)
    return g


def write_ply(path: Path, g: dict) -> None:
    n = len(g["xyz"])
    cols = [("x", g["xyz"][:, 0]), ("y", g["xyz"][:, 1]), ("z", g["xyz"][:, 2])]
    for i in range(3):
        cols.append((f"f_dc_{i}", g["dc"][:, i]))
    cols.append(("opacity", g["opacity"]))
    for i in range(3):
        cols.append((f"scale_{i}", g["scale"][:, i]))
    for i in range(4):
        cols.append((f"rot_{i}", g["rot"][:, i]))
    arr = np.zeros(n, dtype=[(c, "f4") for c, _ in cols])
    for c, a in cols:
        arr[c] = a
    head = "ply\nformat binary_little_endian 1.0\nelement vertex %d\n" % n
    head += "".join(f"property float {c}\n" for c, _ in cols) + "end_header\n"
    with open(path, "wb") as fh:
        fh.write(head.encode())
        fh.write(arr.tobytes())


SH_C0 = 0.28209479177387814


def write_splat(g: dict, path: Path) -> None:
    """antimatter15 .splat: 32 bytes per splat (position, scale, RGBA, rotation), sorted big and opaque
    first so a partly downloaded file already looks right. Readable by Spark and most web viewers."""
    xyz, scale = g["xyz"], np.exp(g["scale"])
    rgb = np.clip((0.5 + SH_C0 * g["dc"]) * 255, 0, 255)
    alpha = np.clip(1 / (1 + np.exp(-g["opacity"])) * 255, 0, 255)
    q = g["rot"] / np.maximum(np.linalg.norm(g["rot"], axis=1, keepdims=True), 1e-8)
    order = np.argsort(-(scale.prod(1) * alpha))
    n = len(xyz)
    out = np.zeros(n, dtype=[("p", "3f4"), ("s", "3f4"), ("c", "4u1"), ("r", "4u1")])
    out["p"] = xyz[order]
    out["s"] = scale[order]
    out["c"] = np.concatenate([rgb, alpha[:, None]], 1)[order].astype(np.uint8)
    out["r"] = np.clip(q[order] * 128 + 128, 0, 255).astype(np.uint8)
    path.write_bytes(out.tobytes())


def camera_positions(data: Path) -> np.ndarray:
    tf = json.loads((data / "transforms.json").read_text())
    return np.array([[f["transform_matrix"][r][3] for r in range(3)] for f in tf["frames"]], dtype=np.float32)


def align_to_cameras(g: dict, data: Path) -> Optional[dict]:
    """Some trainers re-centre and re-scale the scene. The cameras came from ARKit in metres, so if the
    splat's centre or size is far from the cameras', move it back (uniform scale + shift; no rotation,
    since every trainer we use keeps the input's axes)."""
    cams = camera_positions(data)
    if len(cams) < 3:
        return None
    pts = g["xyz"]
    keep = g["opacity"] > 0 if "opacity" in g else np.ones(len(pts), bool)
    core = pts[keep]
    lo, hi = np.percentile(core, 5, 0), np.percentile(core, 95, 0)
    inside = ((cams >= lo - 1) & (cams <= hi + 1)).all(1).mean()
    if inside > 0.8:
        return None  # already in ARKit metres
    # cameras sit inside the room: match the camera spread to the splat's camera-sized core
    c_mid, c_size = np.median(cams, 0), np.linalg.norm(np.percentile(cams, 90, 0) - np.percentile(cams, 10, 0))
    p_mid = np.median(core, 0)
    p_size = np.linalg.norm(np.percentile(core, 75, 0) - np.percentile(core, 25, 0))
    if p_size <= 0 or c_size <= 0:
        return None
    s = float(c_size / p_size) * 0.5
    g["xyz"] = (pts - p_mid) * s + c_mid
    g["scale"] = g["scale"] + np.log(s)
    return {"scale": s, "note": "splat re-centred onto the camera path"}
