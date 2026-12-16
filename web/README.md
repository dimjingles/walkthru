# Walkthru web app

The desktop and phone app for everything outside the scanning app: listings, the 3D tour, the design studio,
the item directory, and the page clients open from a share link. Plain ES modules, no build step; the API server
serves it at `/app/` and the client page at `/s/<share token>`.

## Run it

```
cd server
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
.venv/bin/python -m tools.seed_demo          # demo account with the 30 Caroline Avenue model
.venv/bin/uvicorn app.main:app --port 8000
```
Open http://localhost:8000/app/ and sign in as `demo@walkthru.app` / `walkthru-demo`.

## What's in it

| Screen | What it does |
|---|---|
| Listings (`#/`) | Cards with status, price, beds/baths/sq ft; search and status filters; new listing. |
| Listing (`#/listings/<id>`) | 3D tour (walk, dollhouse, measure, photos when present), switch between designs or empty rooms, rooms list, details, designs with totals, client link on/off, settings and delete. Polls while a scan is processing. |
| Design studio (`#/listings/<id>/studio/<design>`) | Paste a product link: name, price, photo, size and type are read from the page (schema.org, Open Graph, dimension text), you check them, then "Add to room" puts the piece in that room at its real size. Drag pieces in the 3D view, R / Shift+R rotates, plan view for arranging. Inspector for price, quantity, status, room, type, size, colours, height off the floor, notes. Several designs per listing (duplicate to compare), budget bar, CSV shopping list, save the view as a picture, undo delete. |
| Item directory (`#/items`, and each listing's Items tab) | Every item across homes and designs: photo, room, design, status (editable), qty, unit price, subtotal, product link. Search, filters, sortable columns, totals by room and by type, ordered vs still to buy, CSV and print. |
| Share page (`/s/<token>`) | No sign-in. The tour, listing details, agent contact, and each design the agent shared as a shoppable list with prices and links. |

## How the pieces talk

- API: `/api/v1` (Bearer token in `localStorage`). Designs and items are in `server/app/routers/designs.py`;
  the link reader is `server/app/product_import.py`.
- 3D: `server/viewer/` in an iframe with `?embed=1`. The app sends the model with `postMessage` (no token in URLs)
  and then `setItems`, `select`, `place`, `focus`, `setMode`... The viewer reports `selected`, `moved`, `placed`.
  The protocol is at the end of `server/viewer/app.js`.
- Furniture from links is drawn by `type: 'product'` builders in the viewer from category + size (inches in the
  API, feet in the model). Hand-built pieces (like the Pelham chandelier's scalloped shade) use `item.viewer`.
- Product photos go through `/api/v1/img` so the viewer can use them as textures (art, rugs); only photos of
  items someone added are proxied.

## Known limits

- Big stores (West Elm, Wayfair, RH) often block automated page reads. The app then keeps the link, takes a
  name from the URL and asks for price and size; nothing is lost.
- Furniture shapes are generic per type (a sofa looks like a sofa at the right size and colour, not the exact
  model). Real 3D models per product (GLB/USDZ from retailers that publish them) are the next step.
- Room for a moved piece is the nearest room label; scanned rooms with outlines would make this exact.
