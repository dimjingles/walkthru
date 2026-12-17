import json

from app.product_import import guess_category, name_from_url, parse_dimensions, parse_product_html, vendor_from_host
from tests.conftest import signup

HOUSE = {"name": "Test house", "levels": [{"id": "main", "name": "Main floor", "y": 0, "h": 9, "walls": [], "furniture": []}],
         "rooms": [{"name": "Living room", "level": "main", "at": [5, 5]}], "stairs": [], "myFurniture": []}


def ready_listing(client, h, address="12 Main St"):
    from app.db import Listing, session
    from app.storage import store
    lid = client.post("/api/v1/listings", headers=h, json={"address": address}).json()["id"]
    store().write_bytes(f"listings/{lid}/out/tour/house.json", json.dumps(HOUSE).encode())
    with session() as s:
        s.get(Listing, lid).status = "ready"
        s.commit()
    return lid


def test_designs_items_and_directory(client):
    h = signup(client)
    lid = ready_listing(client, h)
    ds = client.get(f"/api/v1/listings/{lid}/designs", headers=h).json()
    assert len(ds["designs"]) == 1 and "sofa" in ds["categories"]
    did = ds["designs"][0]["id"]

    r = client.post(f"/api/v1/designs/{did}/items", headers=h, json={
        "name": "Pelham chandelier", "url": "https://www.westelm.ca/products/pelham-scalloped-chandelier-41-f1222/",
        "vendor": "West Elm", "price": 1299, "category": "pendant", "size_in": [41, 10.8, 7.2], "room": "Dining room",
        "level": "main", "at": [5.4, 18.6], "face": 90, "color": "#efe4cc", "image_url": "https://assets.weimgs.com/x.jpg"})
    assert r.status_code == 201, r.text
    chand = r.json()
    assert chand["placed"] and chand["subtotal"] == 1299 and chand["image"].startswith("/api/v1/img?u=")
    sofa = client.post(f"/api/v1/designs/{did}/items", headers=h, json={"name": "Sofa", "category": "sofa", "price": 2000, "qty": 1}).json()
    assert sofa["size_in"] == [84, 38, 34] and not sofa["placed"]
    assert client.post(f"/api/v1/designs/{did}/items", headers=h, json={"category": "spaceship"}).status_code == 422

    # move, rotate, re-price
    r = client.patch(f"/api/v1/items/{sofa['id']}", headers=h, json={"level": "main", "at": [6, 7], "face": 270, "qty": 2})
    assert r.json()["placed"] and r.json()["face"] == -90 and r.json()["subtotal"] == 4000

    d = client.get(f"/api/v1/designs/{did}", headers=h).json()
    assert d["totals"]["total"] == 5299 and d["totals"]["placed"] == 2 and d["totals"]["by_room"]["Unassigned"] == 4000

    house = client.get(f"/api/v1/designs/{did}/house", headers=h).json()
    mf = {m["id"]: m for m in house["myFurniture"]}
    assert mf[chand["id"]]["type"] == "product" and abs(mf[chand["id"]]["size"][0] - 41 / 12) < 1e-3
    assert mf[chand["id"]]["color"] == 0xefe4cc

    # duplicate design, then the directory sees both
    d2 = client.post(f"/api/v1/designs/{did}/duplicate", headers=h).json()
    assert d2["totals"]["count"] == 2 and d2["shared"] is False
    allit = client.get("/api/v1/items", headers=h).json()
    assert allit["totals"]["count"] == 4 and allit["items"][0]["listing_address"] == "12 Main St"
    assert client.get("/api/v1/items?q=pelham", headers=h).json()["totals"]["count"] == 2

    csv = client.get(f"/api/v1/designs/{did}/items.csv", headers=h)
    assert csv.status_code == 200 and "Pelham chandelier" in csv.text and "5299.00" in csv.text

    # unplace and delete
    assert client.patch(f"/api/v1/items/{sofa['id']}", headers=h, json={"unplace": True}).json()["placed"] is False
    assert client.delete(f"/api/v1/items/{sofa['id']}", headers=h).status_code == 204
    assert client.get(f"/api/v1/designs/{did}", headers=h).json()["totals"]["count"] == 1


def test_other_users_cannot_see_designs(client):
    h = signup(client)
    lid = ready_listing(client, h)
    did = client.get(f"/api/v1/listings/{lid}/designs", headers=h).json()["designs"][0]["id"]
    item = client.post(f"/api/v1/designs/{did}/items", headers=h, json={"name": "Lamp", "category": "floorLamp"}).json()
    h2 = signup(client, "other@example.com")
    assert client.get(f"/api/v1/designs/{did}", headers=h2).status_code == 404
    assert client.patch(f"/api/v1/items/{item['id']}", headers=h2, json={"name": "x"}).status_code == 404
    assert client.get(f"/api/v1/listings/{lid}/designs", headers=h2).status_code == 404
    assert client.get("/api/v1/items", headers=h2).json()["totals"]["count"] == 0


def test_public_designs(client):
    h = signup(client)
    lid = ready_listing(client, h)
    did = client.get(f"/api/v1/listings/{lid}/designs", headers=h).json()["designs"][0]["id"]
    client.post(f"/api/v1/designs/{did}/items", headers=h, json={"name": "Rug", "category": "rug", "notes": "private note",
                                                                 "level": "main", "at": [3, 3], "price": 400})
    hidden = client.post(f"/api/v1/listings/{lid}/designs", headers=h, json={"name": "Private idea", "shared": False}).json()
    tok = client.post(f"/api/v1/listings/{lid}/share", headers=h).json()["share_token"]
    pub = client.get(f"/api/v1/public/{tok}/designs").json()["designs"]
    assert [d["name"] for d in pub] == ["Design 1"] and "notes" not in pub[0]["items"][0]
    assert len(client.get(f"/api/v1/public/{tok}/designs/{did}/house").json()["myFurniture"]) == 1
    assert client.get(f"/api/v1/public/{tok}/designs/{hidden['id']}/house").status_code == 404


def test_image_proxy_is_not_open(client):
    assert client.get("/api/v1/img?u=https://example.com/a.jpg").status_code == 404
    assert client.get("/api/v1/img?u=http://127.0.0.1/a.jpg").status_code in (400, 404)


def test_import_rejects_private_addresses(client):
    h = signup(client)
    for u in ("http://127.0.0.1/admin", "http://localhost:8000/", "http://169.254.169.254/latest/meta-data", "file:///etc/passwd"):
        r = client.post("/api/v1/import/product", headers=h, json={"url": u})
        assert r.status_code == 400 or r.json().get("fetched") is False, (u, r.text)


PAGE = """<html><head><title>Harmony Sofa | West Elm</title>
<meta property="og:title" content="Harmony Sofa (82&quot;)">
<meta property="og:image" content="//assets.weimgs.com/weimgs/rk/images/wcm/products/202452/0003/harmony-sofa-82-z.jpg">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[
 {"@type":"BreadcrumbList","itemListElement":[{"@type":"ListItem","position":1,"name":"Furniture"},{"@type":"ListItem","position":2,"name":"Sofas"}]},
 {"@type":"Product","name":"Harmony Sofa (82\\")","brand":{"@type":"Brand","name":"West Elm"},"sku":"H1234",
  "image":["https://assets.weimgs.com/a.jpg","https://assets.weimgs.com/b.jpg"],
  "color":"Performance Velvet, Olive",
  "offers":{"@type":"AggregateOffer","lowPrice":"2,899.00","highPrice":"3,499.00","priceCurrency":"CAD"}}]}</script>
</head><body><h1>Harmony Sofa</h1><ul><li>Overall: 82"w x 39"d x 34"h.</li><li>Seat height: 19"</li></ul></body></html>"""


def test_parse_product_page():
    p = parse_product_html(PAGE, "https://www.westelm.ca/products/harmony-sofa-82-h1234/")
    assert p["name"] == 'Harmony Sofa (82")' and p["vendor"] == "West Elm" and p["sku"] == "H1234"
    assert p["price"] == 2899.0 and p["currency"] == "CAD"
    assert p["image_url"] == "https://assets.weimgs.com/a.jpg" and len(p["images"]) == 3
    assert p["size_in"] == [82.0, 39.0, 34.0] and p["category"] == "sofa"
    assert p["color_name"].startswith("Performance Velvet") and p["color"] is not None


def test_parse_og_only_page():
    page = """<meta property="og:title" content="Round Brass Mirror"><meta property="product:price:amount" content="149.99">
    <meta property="product:price:currency" content="USD"><meta property="og:image" content="https://x.example/m.jpg">
    <p>Dimensions: 30" diameter x 1.5" depth</p>"""
    p = parse_product_html(page, "https://www.cb2.com/round-brass-mirror/s123")
    assert p["price"] == 149.99 and p["category"] == "mirror" and p["image_url"] == "https://x.example/m.jpg"


def test_helpers():
    assert parse_dimensions('Dimensions: 41"W x 10.8"D x 7.2"H')[0] == [41.0, 10.8, 7.2]
    assert parse_dimensions("Size 213 x 97 x 86 cm")[0] == [83.86, 38.19, 33.86]
    assert parse_dimensions("8' x 10' area rug")[0] == [96.0, 120.0, 0.5]
    assert parse_dimensions('Diameter: 36", Height: 16"')[0] == [36.0, 36.0, 16.0]
    assert guess_category("Pelham Scalloped Chandelier 41") == "pendant"
    assert guess_category("Andes 3-Piece Chaise Sectional") == "sectional"
    assert guess_category("Mid-Century Nightstand") == "nightstand"
    assert guess_category("Slope Leather Dining Chair") == "chair"
    assert name_from_url("https://www.westelm.ca/products/pelham-scalloped-chandelier-41-f1222/") == "Pelham Scalloped Chandelier 41"
    assert vendor_from_host("www.westelm.ca") == "West Elm" and vendor_from_host("www.crateandbarrel.com") == "Crate & Barrel"


def test_spec_tables_and_details(client):
    from app.product_import import parse_product_html
    page = """<html><head><title>Lounge chair | Shop</title>
    <script type="application/ld+json">{"@type": "Product", "name": "Lars Lounge Chair", "brand": {"name": "Shop"},
      "material": "Oak, boucle", "offers": {"price": "899.00", "priceCurrency": "CAD", "availability": "https://schema.org/InStock"},
      "additionalProperty": [{"name": "Seat height", "value": "17 in"}]}</script></head>
    <body><table><tr><th>Overall dimensions</th><td>30"W x 33"D x 29"H</td></tr><tr><th>Assembly</th><td>None required</td></tr>
    <tr><th>Random</th><td>skip me</td></tr></table></body></html>"""
    out = parse_product_html(page, "https://shop.example/products/lars")
    assert out["price"] == 899 and out["materials"] == "Oak, boucle" and out["availability"] == "In Stock"
    assert out["specs"]["Seat height"] == "17 in" and out["specs"]["Assembly"] == "None required" and "Random" not in out["specs"]
    assert out["size_in"] == [30, 33, 29] and out["category"] == "armchair"

    h = signup(client)
    lid = ready_listing(client, h)
    did = client.get(f"/api/v1/listings/{lid}/designs", headers=h).json()["designs"][0]["id"]
    it = client.post(f"/api/v1/designs/{did}/items", headers=h, json={"name": "Lars", "category": "armchair", "details": {
        "materials": "Oak, boucle", "specs": {"Seat height": "17 in"}, "images": ["https://cdn.example/a.jpg", "javascript:alert(1)"],
        "junk": "dropped"}}).json()
    assert it["details"]["materials"] == "Oak, boucle" and it["details"]["images"] == ["https://cdn.example/a.jpg"]
    assert "junk" not in it["details"] and it["details"]["photos"][0].startswith("/api/v1/img?u=")
    csv_text = client.get(f"/api/v1/designs/{did}/items.csv", headers=h).text
    assert "Materials" in csv_text and "Oak, boucle" in csv_text
