"""Build the hosted preview: the whole web app running in the browser with no server (demo data, mock API).

    python3 web/build_preview.py [out_dir]      # default: web/preview/

Publish every file in the output folder as one static site (it is what the "Walkthru preview" artifact serves).
"""
import json
import re
import shutil
import sys
from pathlib import Path

WEB = Path(__file__).resolve().parent
REPO = WEB.parent
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else WEB / "preview"

if OUT.exists():
    shutil.rmtree(OUT)
OUT.mkdir(parents=True)
for d in ("css", "js", "img"):
    shutil.copytree(WEB / d, OUT / d)
html = (WEB / "index.html").read_text()
html = html.replace('"/app/', '"')
html = html.replace("<title>Walkthru</title>", "<title>Walkthru preview</title>\n<meta name=\"claude:search\" content=\"A preview of the Walkthru web app: "
                    "walk through a 3D model of a house, furnish it with products from store links, track every item and its price, "
                    "draw a floor plan to make a new home, and share a client page. Looks like a real estate and interior design tool.\">")
html = html.replace('<script type="module"', '<script>window.WALKTHRU_DEMO = true;</script>\n<script type="module"')
(OUT / "index.html").write_text(html)

viewer = REPO / "server" / "viewer"
(OUT / "viewer").mkdir()
for f in ("index.html", "app.js"):
    shutil.copy(viewer / f, OUT / "viewer" / f)
for d in ("vendor", "tex", "art"):
    if (viewer / d).is_dir():
        shutil.copytree(viewer / d, OUT / "viewer" / d)
(OUT / "demo").mkdir()
shutil.copy(REPO / "server" / "demo" / "30-caroline.json", OUT / "demo" / "30-caroline.json")
n = sum(1 for p in OUT.rglob("*") if p.is_file())
print(f"preview: {n} files in {OUT}")
