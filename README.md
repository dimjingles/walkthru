# Walkthru (prototype)

Realtors scan a home with an iPhone; clients get a walkable 3D tour they can furnish and redesign.
Plan: https://claude.ai/artifact/QBETP7KsEv3J3risAd3JF9

```
ios/       iPhone capture app (SwiftUI + RoomPlan + ARKit), iOS 17+, needs a LiDAR iPhone
server/    upload API, processing pipeline, and the web tour viewer
```

## What works today

- **Capture app (written, not yet built on a device).** Listings, room-by-room RoomPlan scanning in one
  shared ARSession, ~2 posed photos a second with LiDAR depth while scanning, live coaching
  (photo count, % of the room seen, "slow down", "too dark"), rooms stitched into one house with
  StructureBuilder, upload to the server.
- **Server (tested).** Accepts the phone's upload, converts the RoomPlan scan into the same editable
  house model the 30 Caroline viewer uses, prepares the posed photos as a nerfstudio/gsplat
  `transforms.json` plus a LiDAR point cloud, and serves a shareable tour at `/tours/<id>/`.
- **Not yet:** splat training (needs a GPU box; set `WALKTHRU_SPLAT_CMD`), a splat walk mode in the
  viewer, accounts, cloud storage.

## Run the server on your Mac

```
cd server
python3 -m venv .venv && .venv/bin/pip install fastapi uvicorn
.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000
```
Open http://localhost:8000 for the listing dashboard. Tests: `.venv/bin/pip install pytest httpx && .venv/bin/python -m pytest`.

Try the converter without a phone:
```
python3 tests/make_fixture.py /tmp/structure.json
PYTHONPATH=. python3 pipeline/roomplan_to_house.py /tmp/structure.json -o /tmp/house-data.js --name "Test"
```

## Build the iPhone app

1. `brew install xcodegen`, then in `ios/`: `xcodegen` (creates Walkthru.xcodeproj).
2. Open it in Xcode, pick your Apple ID team under Signing & Capabilities, plug in the iPhone, Run.
   A free Apple ID works for testing (the app expires after 7 days); TestFlight needs the $99 program.
3. In the app, set "Test server" to your Mac's address on the same Wi-Fi, e.g. `http://192.168.1.20:8000`.
4. New listing, scan each room ("Room done" after each), then "Finish and upload".
   Scan all rooms without leaving the listing screen so they share one coordinate frame.

## What the phone uploads

```
listing.json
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
