# Walkthru (prototype)

Realtors scan a home with an iPhone; clients get a walkable 3D tour they can furnish and redesign.
Plan: https://claude.ai/artifact/QBETP7KsEv3J3risAd3JF9

```
ios/       iPhone capture app (SwiftUI + RoomPlan + ARKit), iOS 17+, needs a LiDAR iPhone
server/    upload API, processing pipeline, and the web tour viewer
```

## Parts

| Folder | What it is | Owner thread |
| --- | --- | --- |
| `ios/` | iPhone/iPad capture app (SwiftUI, RoomPlan, ARKit), iOS 17+ | scanning app + server |
| `server/` | FastAPI API, processing pipeline, worker | scanning app + server |
| `server/viewer/` | three.js walkable tour | web app |
| `web/` | web app and design tool, served at `/app/` | web app |
| `site/` | marketing site, served at `/` | marketing site |

## Capture app

- Sign in or create an account (or try it without one); server address under Settings.
- Listings with address, title, price, beds, baths and description, synced to the server.
- Room-by-room RoomPlan scanning in one shared ARSession; the world map is saved after each room, so a
  later visit relocalizes ("point at a room you already scanned") and new rooms still line up.
- While scanning: ~2 posed photos a second with LiDAR depth, live coverage bar, "slow down", "too dark",
  heat, storage and battery warnings, screen kept awake.
- Per-room quality score and warnings, 3D preview (Quick Look), rename, rescan, delete, reorder.
- Rooms stitched into one house with StructureBuilder before upload (falls back to per-room scans).
- Background, resumable upload: files are hashed, the server says what it already has, each file is a
  background URLSession task (continues when the app is closed), partly sent files resume with
  Content-Range, damaged files are re-sent, then processing starts. Optional cellular, optional
  photo cleanup after upload.
- Live processing status, open the tour, share link to clients.
- Devices without LiDAR (and the simulator) run in demo mode with a sample scan.

## Server

API docs at `/docs` when running. Main endpoints (all under `/api/v1`, Bearer token):

| Endpoint | Purpose |
| --- | --- |
| `POST auth/signup`, `POST auth/login`, `POST auth/logout`, `GET/PATCH me` | accounts |
| `GET/POST listings`, `GET/PATCH/DELETE listings/{id}` | listings and their details |
| `POST listings/{id}/uploads`, `PUT uploads/{uid}/files/{path}`, `GET uploads/{uid}`, `POST uploads/{uid}/complete` | resumable uploads |
| `GET listings/{id}/model`, `GET listings/{id}/files/{path}`, `GET listings/{id}/cover.jpg` | model, floor plan SVG, splat files, cover |
| `POST/DELETE listings/{id}/share`, `POST listings/{id}/reprocess` | share link, rerun processing |
| `GET public/{token}`, `GET public/{token}/model`, `GET public` | what clients see, no sign-in |

Client share page: `/s/{share_token}` (web app; embeds the tour). Bare tour: `/t/{share_token}/` (anyone with the link), `/tours/{id}/?key=...` (owner link from `viewer_url`, expires in 24 h), or public listings.

Processing (`server/pipeline/`): RoomPlan scan to editable house model (squares up the scan, merges
walls scanned from both sides, attaches doors and windows, furniture, named rooms, multi-floor),
2D floor plan SVG, cover photo pick, nerfstudio `transforms.json` with a coloured LiDAR point cloud, and
Gaussian splat training (see "Photoreal tour" below).
Jobs are queued in the database; failures retry up to 3 times and land on the listing with a reason.

Every module in `server/app/routers/` that defines `router` is included automatically.

### Run locally

```
cd server
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000      # API + an in-process worker
.venv/bin/python -m pytest                                       # tests
```

### Deploy

`docker compose up --build` runs the API, a separate worker and Postgres. Settings (environment):

| Variable | Default | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | SQLite in `WALKTHRU_DATA` | e.g. `postgresql+psycopg://user:pass@host/db` |
| `WALKTHRU_DATA` | `./data` | local files and SQLite |
| `WALKTHRU_STORAGE` | `local` | `s3` for Cloudflare R2 / S3 (`WALKTHRU_S3_BUCKET`, `WALKTHRU_S3_ENDPOINT`, AWS_* keys) |
| `WALKTHRU_SECRET` | key file in `WALKTHRU_DATA` | signs owners' tour links (`?key=`, 24 h) |
| `WALKTHRU_PUBLIC_URL` | `http://localhost:8000` | used in share links |
| `WALKTHRU_INLINE_WORKER` | `1` | `0` when running `python -m app.worker` separately |
| `WALKTHRU_SPLAT_BACKEND` | `none` | `brush`, `opensplat`, `command`, `remote` or `none` (see below) |
| `WALKTHRU_SPLAT_STEPS` | 15000 | training steps |
| `WALKTHRU_BRUSH` / `WALKTHRU_OPENSPLAT` | `brush` / `opensplat` | trainer binary paths |
| `WALKTHRU_SPLAT_CMD` | empty | any trainer: command with `{data}`, `{out}`, `{steps}` that leaves a `.ply` in `{out}` |
| `WALKTHRU_GPU_URL`, `WALKTHRU_GPU_TOKEN` | empty | GPU worker for `remote` |
| `WALKTHRU_CORS_ORIGINS` | localhost:3000,5173 | web app origins |
| `ANTHROPIC_API_KEY` | empty | optional; lets the furniture importer read product pages with Claude (`pip install anthropic`). Without it, import still works but reads less |
| `WALKTHRU_MAX_FILE_MB`, `WALKTHRU_MAX_LISTING_GB` | 200, 8 | upload limits |

## Photoreal tour (Gaussian splat)

The phone records posed photos (2 per second) with LiDAR depth while RoomPlan scans. ARKit already knows
every camera pose, so there is no COLMAP step: `pipeline/frames_to_nerfstudio.py` writes `transforms.json`
plus a coloured LiDAR seed cloud, and `pipeline/splat.py` trains with the configured backend, writes
`splat/scene.ply` (full quality, downloadable) and `splat/scene.splat` (about half the size, for the web),
and moves the splat back into ARKit metres if a trainer re-normalised it. `house.json` carries
`source.worldToModel`, the matrix from ARKit metres to the floor-plan model's space, so the splat, the
floor plan, measurements and furniture line up.

Backends:
- `brush`: [Brush](https://github.com/ArthurBrussee/brush), one binary, trains on Apple GPUs (Metal) and NVIDIA/AMD (Vulkan). Use on a MacBook.
- `opensplat`: [OpenSplat](https://github.com/pierotofy/OpenSplat), Metal or CUDA.
- `command`: anything else (gsplat, nerfstudio splatfacto) through `WALKTHRU_SPLAT_CMD`.
- `remote`: send the dataset to `server/gpu_worker` on a rented NVIDIA GPU (RunPod, Modal, Lambda). Build it with `docker build -f server/gpu_worker/Dockerfile .` and run it with `WORKER_TOKEN`; point `WALKTHRU_GPU_URL`/`WALKTHRU_GPU_TOKEN` at it.

Viewer: `server/splat-viewer/` (three.js 0.180 + [Spark](https://sparkjs.dev) 2.4, vendored) at
`/photoreal/{id}/?key=...` (the listing's `photoreal_url`) and `/photoreal/t/{share_token}/` for share links.
Walk with WASD or the on-screen pad, jump between rooms, and toggle the floor-plan lines to check alignment.

Try it without a phone: `python tests/sample_capture.py /tmp/sample` renders the test apartment in the
tour viewer (headless Chromium via node `playwright`, three r128 from npm in `THREE_JS`) into 150 posed
photos with depth, saved exactly like a phone scan. `tests/fake_trainer.py` is a no-GPU stand-in trainer
(depth points as splats) for checking the plumbing.

## Build the iPhone app

1. `brew install xcodegen`, then in `ios/`: `xcodegen` (creates Walkthru.xcodeproj).
2. Open it in Xcode, pick your team under Signing & Capabilities, plug in the device, Run.
   A free Apple ID works for testing (the app expires after 7 days); TestFlight needs the $99 program.
3. In the app's server settings, use your Mac's address on the same Wi-Fi, e.g. `http://192.168.1.20:8000`.

## What the phone uploads

```
structure.json            whole house (walkthru-structure v1: walls, doors, windows, openings, floors, objects, rooms)
house.usdz                the same, as a 3D file you can open on a Mac
rooms/1-kitchen/
  room.json               this room alone (walkthru-structure v1)
  capturedroom.json       Apple's full CapturedRoom encoding, kept for later
  room.usdz
  frames.jsonl            per photo: camera-to-world pose, intrinsics, exposure, depth file
  frames/000000.jpg       1920x1440 camera images
  depth/000000.bin        256x192 float32 LiDAR depth in metres
```
