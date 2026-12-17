from tests.conftest import signup

HOUSE = {"name": "Drawn", "levels": [{"id": "main", "name": "Main floor", "y": 0, "h": 9, "gap": 1,
         "walls": [{"id": "w1", "a": [0, 0], "b": [10, 0], "t": 0.6, "ext": True, "out": [0, -1],
                    "open": [{"at": 2, "w": 3, "type": "window", "sill": 3, "head": 7}]}],
         "floors": [{"rect": [0, 0, 10, 12], "mat": "oak"}], "ceilings": [{"rect": [0, 0, 10, 12]}], "furniture": []}],
         "rooms": [{"name": "Living room", "level": "main", "at": [5, 6]}], "stairs": [], "myFurniture": []}
PLAN = {"version": 1, "levels": [{"id": "L1", "name": "Main floor", "h": 9, "rooms": [{"id": "r1", "name": "Living room", "rect": [0, 0, 10, 12]}],
        "openings": [], "stairs": []}]}


def test_draw_plan_makes_listing_ready(client):
    h = signup(client)
    lid = client.post("/api/v1/listings", headers=h, json={"address": "1 Plan St"}).json()["id"]
    assert client.get(f"/api/v1/listings/{lid}/plan", headers=h).json() == {"plan": None}
    r = client.put(f"/api/v1/listings/{lid}/plan", headers=h, json={"plan": PLAN, "house": HOUSE, "sqft": 120})
    assert r.status_code == 200, r.text
    l = r.json()
    assert l["status"] == "ready" and l["model_version"] == 1 and l["rooms"][0]["name"] == "Living room" and l["sqft"] == 120
    assert client.get(f"/api/v1/listings/{lid}/plan", headers=h).json()["plan"]["levels"][0]["rooms"][0]["name"] == "Living room"
    assert client.get(f"/api/v1/listings/{lid}/model", headers=h).json()["levels"][0]["walls"][0]["out"] == [0, -1]
    # designs work on a drawn home
    assert client.get(f"/api/v1/listings/{lid}/designs", headers=h).status_code == 200

    bad = dict(HOUSE, levels=[dict(HOUSE["levels"][0], walls=[{"a": [0, "x"], "b": [1, 1]}])])
    assert client.put(f"/api/v1/listings/{lid}/plan", headers=h, json={"plan": PLAN, "house": bad}).status_code == 422
    assert client.put(f"/api/v1/listings/{lid}/plan", headers=h, json={"plan": PLAN, "house": dict(HOUSE, levels=[])}).status_code == 422
    # someone else's listing
    h2 = signup(client, "other@example.com")
    assert client.put(f"/api/v1/listings/{lid}/plan", headers=h2, json={"plan": PLAN, "house": HOUSE}).status_code == 404
    assert client.get(f"/api/v1/listings/{lid}/plan", headers=h2).status_code == 404
