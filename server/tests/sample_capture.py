"""Make a sample phone capture without a phone: the synthetic apartment from make_fixture.py is rendered
in the tour viewer (headless Chromium) from ~150 camera positions, and saved exactly as the iPhone app
saves a scan: structure.json, rooms/<room>/frames.jsonl, frames/*.jpg (960x720) and depth/*.bin
(256x192 float32 metres, like LiDAR). Camera poses are written in ARKit world space, so the whole
pipeline (photos -> transforms.json -> splat training -> alignment with the floor-plan model) is
exercised end to end.

    python tests/sample_capture.py <out folder> [--frames-per-room 48]

Needs node with the `playwright` package and a local copy of three r128 (THREE_JS env, default
the npm package found next to playwright or /tmp/npm3/node_modules/three/build/three.min.js).
"""
from __future__ import annotations

import argparse
import base64
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))

from make_fixture import build  # noqa: E402
from pipeline import roomplan_to_house  # noqa: E402

FT = roomplan_to_house.FT
W, H, DW, DH, FOV = 960, 720, 256, 192, 62.0

RENDER_JS = r"""
const { chromium } = require('playwright');
const [dir, three, posesFile, outFile] = process.argv.slice(2);
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
  await page.route(/^https?:\/\//, r => {
    const u = r.request().url();
    if (u.includes('three.min.js') && u.includes('cdnjs')) return r.fulfill({ path: three, contentType: 'text/javascript' });
    if (u.startsWith('http://local/')) return r.continue();
    return r.abort();
  });
  page.on('pageerror', e => console.error('page error', e.message));
  await page.goto('http://local/index.html').catch(() => {});
  await page.waitForFunction(() => window.__house && window.__house.camera, null, { timeout: 60000 });
  await page.waitForTimeout(1500);
  const poses = JSON.parse(require('fs').readFileSync(posesFile, 'utf8'));
  const out = await page.evaluate(({ poses, W, H, DW, DH, FOV }) => {
    const T = THREE, h = window.__house, R = h.renderer, cam = h.camera, scene = h.scene;
    window.requestAnimationFrame = () => 0;            // stop the viewer's own loop
    R.setPixelRatio(1); R.setSize(W, H, false);
    cam.fov = FOV; cam.aspect = W / H; cam.near = 0.2; cam.far = 300; cam.updateProjectionMatrix();
    cam.matrixAutoUpdate = true;
    const depthMat = new T.ShaderMaterial({
      vertexShader: 'varying float vz; void main(){ vec4 p = modelViewMatrix * vec4(position,1.0); vz = -p.z; gl_Position = projectionMatrix * p; }',
      fragmentShader: 'varying float vz; void main(){ float m = clamp(vz / 3.28084 / 16.0, 0.0, 0.99999); vec3 e = fract(m * vec3(1.0, 255.0, 65025.0)); e -= e.yzz * vec3(1.0/255.0, 1.0/255.0, 0.0); gl_FragColor = vec4(e, 1.0); }',
      side: T.DoubleSide, toneMapped: false });
    const rt = new T.WebGLRenderTarget(DW, DH, { minFilter: T.NearestFilter, magFilter: T.NearestFilter });
    const buf = new Uint8Array(DW * DH * 4);
    const m = new T.Matrix4(), s = new T.Vector3();
    R.shadowMap.needsUpdate = true;
    const frames = [];
    for (const p of poses) {
      m.fromArray(p); m.decompose(cam.position, cam.quaternion, s); cam.updateMatrixWorld(true);
      R.setRenderTarget(null); R.render(scene, cam);
      const jpg = R.domElement.toDataURL('image/jpeg', 0.9);
      const bg = scene.background, fog = scene.fog; scene.background = null; scene.fog = null;
      scene.overrideMaterial = depthMat; R.setRenderTarget(rt); R.setClearColor(0x000000, 1); R.clear();
      const tm = R.toneMapping; R.toneMapping = T.NoToneMapping;
      R.render(scene, cam); R.readRenderTargetPixels(rt, 0, 0, DW, DH, buf);
      R.toneMapping = tm; scene.overrideMaterial = null; scene.background = bg; scene.fog = fog; R.setRenderTarget(null);
      let bin = ''; for (let i = 0; i < buf.length; i += 8192) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 8192));
      frames.push({ jpg, depth: btoa(bin) });
    }
    return frames;
  }, { poses, W: 960, H: 720, DW: 256, DH: 192, FOV: 62.0 });
  require('fs').writeFileSync(outFile, JSON.stringify(out));
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
"""


def three_path() -> str:
    for p in [os.environ.get("THREE_JS", ""), "/tmp/npm3/node_modules/three/build/three.min.js"]:
        if p and Path(p).exists():
            return p
    raise SystemExit("set THREE_JS to a three r128 three.min.js (npm i three@0.128.0)")


def camera_path(house: dict, per_room: int) -> list[tuple[str, np.ndarray]]:
    """Camera-to-scene matrices (feet, three.js axes): for each room, slow turns on two rings at chest and
    head height, the way the app coaches realtors to sweep a room."""
    out = []
    level_y = {L["id"]: L["y"] for L in house["levels"]}
    for r in house["rooms"]:
        x0, d0 = r["at"]
        y0 = level_y.get(r["level"], 0)
        for i in range(per_room):
            ring = i % 2
            a = 2 * math.pi * i / per_room
            rad = 1.2 + ring * 1.0
            px, pd = x0 + rad * math.cos(a * 0.5), d0 + rad * math.sin(a * 0.5)
            py = y0 + (4.4 if ring else 5.4)
            yaw = -a + math.pi / 2 * ring
            pitch = math.radians(-12 if ring else 4)
            # three.js camera looks down -z; yaw about +y then pitch about local x
            cy, sy, cp, sp = math.cos(yaw), math.sin(yaw), math.cos(pitch), math.sin(pitch)
            Ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
            Rx = np.array([[1, 0, 0], [0, cp, -sp], [0, sp, cp]])
            M = np.eye(4)
            M[:3, :3] = Ry @ Rx
            M[:3, 3] = [px, py, -pd]
            out.append((r["name"], M))
    return out


def scene_to_arkit(M_wm: np.ndarray, C: np.ndarray) -> np.ndarray:
    """Invert worldToModel (scale FT, rotation, shift) for a camera pose."""
    R = M_wm[:3, :3] / FT
    t = M_wm[:3, 3]
    P = np.eye(4)
    P[:3, :3] = R.T @ C[:3, :3]
    P[:3, 3] = R.T @ (C[:3, 3] - t) / FT
    return P


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("out", type=Path)
    ap.add_argument("--frames-per-room", type=int, default=48)
    a = ap.parse_args()
    out: Path = a.out
    scan = build()
    house = roomplan_to_house.convert(scan, "Sample apartment")
    M_wm = np.array(house["source"]["worldToModel"], dtype=float).reshape(4, 4).T  # column-major -> rows
    poses = camera_path(house, a.frames_per_room)

    with tempfile.TemporaryDirectory() as tmp:
        site = Path(tmp) / "site"
        shutil.copytree(HERE.parent / "viewer", site)
        (site / "house-data.js").write_text(roomplan_to_house.to_js(house))
        js = (site / "app.js").read_text()
        js = js.replace("window.__house = { scene: scene,", "window.__house = { camera: camera, renderer: renderer, scene: scene,")
        (site / "app.js").write_text(js)
        # serve the copy through playwright's router by rewriting http://local/ to files
        runner = Path(tmp) / "render.js"
        runner.write_text(RENDER_JS.replace("if (u.startsWith('http://local/')) return r.continue();",
                                            "if (u.startsWith('http://local/')) { const f = require('path').join(dir, u.slice(13).split('?')[0]); "
                                            "return require('fs').existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404, body: '' }); }"))
        (Path(tmp) / "poses.json").write_text(json.dumps([list(M.T.flatten()) for _, M in poses]))
        env = dict(os.environ)
        env.setdefault("NODE_PATH", subprocess.run(["npm", "root", "-g"], capture_output=True, text=True).stdout.strip())
        subprocess.run(["node", str(runner), str(site), three_path(), str(Path(tmp) / "poses.json"), str(Path(tmp) / "frames.json")],
                       check=True, env=env)
        rendered = json.loads((Path(tmp) / "frames.json").read_text())

    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    (out / "structure.json").write_text(json.dumps(scan, indent=1))
    fy = (H / 2) / math.tan(math.radians(FOV) / 2)
    logs: dict[str, list] = {}
    for n, ((room, C), fr) in enumerate(zip(poses, rendered)):
        folder = out / "rooms" / room.lower().replace(" ", "-")
        (folder / "frames").mkdir(parents=True, exist_ok=True)
        (folder / "depth").mkdir(exist_ok=True)
        name = f"{n:06d}"
        (folder / "frames" / f"{name}.jpg").write_bytes(base64.b64decode(fr["jpg"].split(",", 1)[1]))
        rgba = np.frombuffer(base64.b64decode(fr["depth"]), dtype=np.uint8).reshape(DH, DW, 4).astype(np.float64) / 255
        depth = (rgba[..., 0] + rgba[..., 1] / 255 + rgba[..., 2] / 65025) * 16.0
        depth = np.flipud(depth).astype("<f4")  # GL rows start at the bottom
        (folder / "depth" / f"{name}.bin").write_bytes(depth.tobytes())
        P = scene_to_arkit(M_wm, C)
        logs.setdefault(folder.name, []).append({
            "index": n, "file": f"frames/{name}.jpg", "timestamp": n * 0.5, "width": W, "height": H,
            "transform": [float(v) for v in P.T.flatten()],  # column major, like simd_float4x4
            "fx": fy, "fy": fy, "cx": W / 2, "cy": H / 2, "exposure": 0.0, "ambientLumens": 800,
            "depth": {"file": f"depth/{name}.bin", "width": DW, "height": DH, "format": "float32_m"},
        })
    for room, rows in logs.items():
        (out / "rooms" / room / "frames.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows))
    print(json.dumps({"frames": len(rendered), "rooms": list(logs), "out": str(out)}))


if __name__ == "__main__":
    main()
