"""Create a demo account with the 30 Caroline Avenue model, ready to furnish.

    cd server && python -m tools.seed_demo            # demo@walkthru.app / walkthru-demo
    python -m tools.seed_demo --email you@x.com --password '...'

Safe to run twice: it reuses the account and replaces the demo listing's model.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import select  # noqa: E402

from app.auth import hash_password  # noqa: E402
from app.db import Listing, User, session  # noqa: E402
from app.routers.designs import Design, DesignItem  # noqa: E402
from app.storage import store  # noqa: E402

HOUSE = Path(__file__).resolve().parent.parent / "demo" / "30-caroline.json"
ADDRESS = "30 Caroline Avenue, Toronto"

# A starting furnishing plan. The chandelier is the real West Elm piece already chosen for the house;
# the rest are generic placeholders (no links, example prices) to show how a plan looks.
PLAN = [
    dict(name='West Elm Pelham scalloped chandelier (41")', vendor="West Elm", category="pendant", room="Dining room",
         url="https://www.westelm.ca/products/pelham-scalloped-chandelier-41-f1222/", size_in=[41, 10.8, 7.2],
         color="#efe4cc", accent="#b08d57", finish="Antique brass, ivory linen", level="main", at=[5.4, 18.6], face=90,
         status="shortlist", viewer={"type": "scallopPendant", "bottom": 5.5, "size": [3.42, 0.9, 0.6]},
         notes="Only the 41\" length is published; depth, shade height and hanging height are estimates."),
    dict(name="Three-seat sofa (placeholder)", category="sofa", room="Living room", size_in=[84, 37, 33], color="#8f9a88",
         price=2400, level="main", at=[9.0, 12.6], face=180, notes="Example price. Swap for a real product link."),
    dict(name="Round coffee table (placeholder)", category="coffeeTable", room="Living room", size_in=[36, 36, 16],
         color="#c9a77a", accent="#2a2a2a", price=650, level="main", at=[9.0, 9.4], viewer={"round": True},
         notes="Example price."),
    dict(name="Wool area rug 8x10 (placeholder)", category="rug", room="Living room", size_in=[96, 120, 0.5],
         color="#d8cfc0", accent="#7a6a5a", price=900, level="main", at=[8.6, 10.2], notes="Example price."),
]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--email", default="demo@walkthru.app")
    ap.add_argument("--password", default="walkthru-demo")
    a = ap.parse_args()
    house = json.loads(HOUSE.read_text())
    with session() as s:
        u = s.scalar(select(User).where(User.email == a.email))
        if not u:
            u = User(email=a.email, name="Demo Agent", password_hash=hash_password(a.password), brokerage="Walkthru Realty")
            s.add(u)
            s.flush()
        l = s.scalar(select(Listing).where(Listing.owner_id == u.id, Listing.address == ADDRESS))
        if not l:
            l = Listing(owner_id=u.id, address=ADDRESS, title="30 Caroline Avenue", beds=3, baths=2.5, sqft=1980,
                        description="Three-level semi-detached house in Leslieville. Modelled from the listing video, "
                                    "photos and a hand-measured floor plan.", status="ready")
            s.add(l)
            s.flush()
        l.status = "ready"
        l.rooms = [{"name": r["name"]} for r in house.get("rooms", []) if r.get("level") != "site"]
        l.model_version = (l.model_version or 0) + 1
        store().write_bytes(f"listings/{l.id}/out/tour/house.json", json.dumps(house).encode())
        if not s.scalar(select(Design).where(Design.listing_id == l.id)):
            d = Design(listing_id=l.id, name="Our furniture", currency="CAD", budget=12000)
            for n, it in enumerate(PLAN):
                d.items.append(DesignItem(listing_id=l.id, position=n, currency="CAD", **it))
            s.add(d)
            s.add(Design(listing_id=l.id, name="Empty canvas", currency="CAD", position=1, shared=False))
        s.commit()
        print(f"Demo ready: sign in as {a.email} / {a.password}; listing {l.id}")


if __name__ == "__main__":
    main()
