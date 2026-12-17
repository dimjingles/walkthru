"""Read a furniture product page and pull out what the design tool needs.

    import_product("https://www.westelm.ca/products/pelham-scalloped-chandelier-41-f1222/")
    -> {"url", "name", "vendor", "price", "currency", "image_url", "images", "sku", "description",
        "category", "size_in": [w, d, h] | None, "dims_text", "color_name", "warnings": [...]}

Sources, best first: schema.org Product JSON-LD, Open Graph / product meta tags, microdata, then the page text
(dimension strings like 41"W x 10.8"D x 7.2"H or 213 x 97 x 86 cm). Many big retailers block automated requests;
then we still return what the URL itself tells us (vendor from the domain, a name from the slug) and the app asks
the user to fill in the rest. Only the standard library is used.
"""
from __future__ import annotations

import gzip
import html
import ipaddress
import json
import re
import socket
import urllib.error
import urllib.parse
import urllib.request
import zlib
from html.parser import HTMLParser
from typing import Any, Optional

MAX_BYTES = 4 * 1024 * 1024
TIMEOUT = 10
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) "
      "Chrome/131.0 Safari/537.36")

KNOWN_VENDORS = {
    "westelm": "West Elm", "potterybarn": "Pottery Barn", "rh": "RH", "restorationhardware": "RH",
    "crateandbarrel": "Crate & Barrel", "cb2": "CB2", "ikea": "IKEA", "wayfair": "Wayfair", "article": "Article",
    "structube": "Structube", "eq3": "EQ3", "hm": "H&M Home", "zarahome": "Zara Home", "anthropologie": "Anthropologie",
    "urbanoutfitters": "Urban Outfitters", "target": "Target", "amazon": "Amazon", "homedepot": "The Home Depot",
    "lowes": "Lowe's", "allmodern": "AllModern", "jossandmain": "Joss & Main", "birchlane": "Birch Lane",
    "burrow": "Burrow", "floyd": "Floyd", "hermanmiller": "Herman Miller", "dwr": "Design Within Reach",
    "roveconcepts": "Rove Concepts", "castlery": "Castlery", "interiordefine": "Interior Define", "joybird": "Joybird",
    "serenaandlily": "Serena & Lily", "mcgeeandco": "McGee & Co", "lulu andgeorgia": "Lulu and Georgia",
    "luluandgeorgia": "Lulu and Georgia", "schoolhouse": "Schoolhouse", "rejuvenation": "Rejuvenation",
    "arhaus": "Arhaus", "ballarddesigns": "Ballard Designs", "worldmarket": "World Market", "kirklands": "Kirkland's",
    "homesense": "HomeSense", "bouclair": "Bouclair", "thebay": "Hudson's Bay", "costco": "Costco",
    "walmart": "Walmart", "overstock": "Overstock", "etsy": "Etsy", "lumens": "Lumens", "ylighting": "YLighting",
    "louispoulsen": "Louis Poulsen", "muuto": "Muuto", "hay": "HAY", "vitra": "Vitra", "knoll": "Knoll",
    "ruggable": "Ruggable", "loloirugs": "Loloi", "jaipurliving": "Jaipur Living", "minted": "Minted",
    "society6": "Society6", "juniperprint": "Juniper Print Shop", "theframery": "The Framery",
}

# category -> words that point to it (checked against name, breadcrumbs and URL). Order matters: first match wins.
CATEGORY_WORDS: list[tuple[str, tuple[str, ...]]] = [
    ("sectional", ("sectional", "l-shaped sofa", "chaise sofa", "modular sofa")),
    ("pendant", ("chandelier", "pendant", "ceiling light", "flush mount", "semi-flush", "lantern")),
    ("wallLight", ("sconce", "wall light", "wall lamp")),
    ("floorLamp", ("floor lamp", "arc lamp", "torchiere")),
    ("tableLamp", ("table lamp", "desk lamp", "lamp")),
    ("rug", ("rug", "runner", "carpet")),
    ("mirror", ("mirror",)),
    ("art", ("wall art", "art print", "framed print", "canvas", "poster", "print", "painting", "photograph", "artwork")),
    ("curtains", ("curtain", "drape", "drapery", "window panel")),
    ("plant", ("plant", "tree", "fiddle leaf", "olive tree", "planter")),
    ("bed", ("bed frame", "platform bed", "upholstered bed", "canopy bed", "bunk bed", "daybed", " bed")),
    ("nightstand", ("nightstand", "night stand", "bedside table", "bedside")),
    ("dresser", ("dresser", "chest of drawers", "tallboy", "lowboy")),
    ("diningTable", ("dining table", "kitchen table", "extension table")),
    ("coffeeTable", ("coffee table", "cocktail table")),
    ("sideTable", ("side table", "end table", "accent table", "c-table", "drink table")),
    ("console", ("console table", "console", "entryway table", "sofa table")),
    ("desk", ("desk", "writing table", "workstation")),
    ("sideboard", ("sideboard", "buffet", "credenza", "media console", "media cabinet", "tv stand", "media unit", "cabinet",
                   "storage", "hutch")),
    ("bookcase", ("bookcase", "bookshelf", "shelving", "etagere", "shelf")),
    ("stool", ("bar stool", "counter stool", "barstool", "stool")),
    ("bench", ("bench",)),
    ("ottoman", ("ottoman", "pouf", "footstool")),
    ("armchair", ("armchair", "accent chair", "lounge chair", "club chair", "swivel chair", "recliner", "glider",
                  "rocking chair", "chaise")),
    ("chair", ("dining chair", "side chair", "office chair", "desk chair", "chair")),
    ("sofa", ("sofa", "couch", "loveseat", "settee", "sleeper")),
    ("tv", ("television", " tv ", "oled", "qled")),
    ("appliance", ("refrigerator", "fridge", "range", "dishwasher", "washer", "dryer", "oven", "microwave", "freezer")),
]

# typical sizes in inches [width, depth, height] when the page doesn't say
DEFAULT_SIZE_IN = {
    "sofa": [84, 38, 34], "sectional": [112, 70, 34], "armchair": [32, 34, 32], "chair": [19, 22, 32],
    "stool": [17, 17, 26], "ottoman": [30, 22, 17], "bench": [48, 16, 18], "coffeeTable": [48, 24, 16],
    "sideTable": [20, 20, 22], "diningTable": [72, 38, 30], "desk": [54, 24, 30], "console": [60, 16, 31],
    "bed": [64, 86, 48], "nightstand": [22, 17, 24], "dresser": [60, 20, 32], "sideboard": [70, 18, 30],
    "bookcase": [36, 14, 76], "tv": [57, 3, 33], "floorLamp": [16, 16, 64], "tableLamp": [14, 14, 24],
    "pendant": [24, 24, 18], "wallLight": [6, 8, 12], "art": [24, 1.5, 32], "mirror": [30, 1.5, 36],
    "rug": [96, 120, 0.5], "plant": [24, 24, 60], "curtains": [50, 3, 96], "appliance": [30, 30, 70],
    "decor": [10, 10, 12],
}

COLOR_WORDS = {
    "white": 0xf2f0ea, "ivory": 0xeee6d3, "cream": 0xece2cc, "linen": 0xe6dccb, "oatmeal": 0xd8ccb6, "beige": 0xd8c8ad,
    "natural": 0xd2b48c, "sand": 0xcbb795, "taupe": 0x9c8b7a, "greige": 0xb3a999, "stone": 0xb8b0a3, "gray": 0x9a9a9a,
    "grey": 0x9a9a9a, "charcoal": 0x40444a, "slate": 0x5b6570, "black": 0x232323, "ebony": 0x2a2220, "navy": 0x243552,
    "blue": 0x4a6a93, "indigo": 0x34436b, "teal": 0x2f6f6f, "green": 0x5f7d5a, "olive": 0x6b6b3a, "sage": 0x9aa98b,
    "emerald": 0x1f6b4f, "yellow": 0xd8b440, "mustard": 0xc39a32, "ochre": 0xb8862f, "orange": 0xc96a32,
    "rust": 0xa04c2c, "terracotta": 0xb5603f, "cognac": 0x9a5a2c, "caramel": 0xa86e3c, "tan": 0xb08a5e,
    "brown": 0x6b4a33, "chocolate": 0x4a3020, "red": 0xa33a32, "burgundy": 0x6b2230, "pink": 0xd9a1a0,
    "blush": 0xe2b8ad, "purple": 0x6b4f7a, "walnut": 0x6a4a32, "oak": 0xc49a6c, "white oak": 0xcfae84,
    "acacia": 0xa0703f, "mango": 0x9d7448, "teak": 0x9a6a3c, "pine": 0xd8b98a, "cherry": 0x8a4a2e, "espresso": 0x3a2820,
    "brass": 0xb08d57, "gold": 0xc5a05a, "bronze": 0x6e5638, "copper": 0xb87333, "nickel": 0xb8b8b2, "chrome": 0xc8ccd0,
    "silver": 0xc0c0c0, "marble": 0xe8e6e1, "travertine": 0xd9ccb3, "concrete": 0xa8a6a0, "rattan": 0xc8a670,
    "cane": 0xd0b27a, "jute": 0xb89a6a, "velvet": 0x5a6a5a, "boucle": 0xece6da, "leather": 0x8a5a36,
}


class ImportError_(Exception):
    pass


# ───────────────────────── fetching (with SSRF guard) ─────────────────────────

def _check_host(host: str) -> None:
    if not host:
        raise ImportError_("That link has no web address")
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror:
        raise ImportError_("Couldn't find that website")
    for info in infos:
        ip = ipaddress.ip_address(info[4][0].split("%")[0])
        if not ip.is_global or ip.is_multicast:
            raise ImportError_("That address isn't a public website")


def check_url(url: str) -> str:
    url = (url or "").strip()
    if not re.match(r"^https?://", url, re.I):
        url = "https://" + url
    p = urllib.parse.urlsplit(url)
    if p.scheme.lower() not in ("http", "https") or p.username or p.password:
        raise ImportError_("Paste a link that starts with http:// or https://")
    if p.port not in (None, 80, 443):
        raise ImportError_("Only standard web ports are supported")
    return urllib.parse.urlunsplit((p.scheme.lower(), p.netloc, p.path or "/", p.query, ""))


class _Redirects(urllib.request.HTTPRedirectHandler):
    max_redirections = 5

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        newurl = check_url(urllib.parse.urljoin(req.full_url, newurl))
        _check_host(urllib.parse.urlsplit(newurl).hostname or "")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_opener = urllib.request.build_opener(_Redirects)


def fetch(url: str, accept: str = "text/html,application/xhtml+xml,*/*;q=0.8", max_bytes: int = MAX_BYTES) -> tuple[bytes, str, str]:
    """GET a public URL. Returns (body, content_type, final_url)."""
    url = check_url(url)
    _check_host(urllib.parse.urlsplit(url).hostname or "")
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": accept, "Accept-Language": "en-CA,en;q=0.9",
                                               "Accept-Encoding": "gzip, deflate"})
    try:
        with _opener.open(req, timeout=TIMEOUT) as r:
            body = r.read(max_bytes + 1)
            if len(body) > max_bytes:
                raise ImportError_("That page is too large to read")
            enc = (r.headers.get("Content-Encoding") or "").lower()
            if enc == "gzip":
                body = gzip.decompress(body)
            elif enc == "deflate":
                body = zlib.decompress(body)
            return body, r.headers.get("Content-Type", ""), r.geturl()
    except urllib.error.HTTPError as e:
        raise ImportError_(f"The store answered {e.code}" + (" (it blocks automatic reading)" if e.code in (401, 403, 429) else ""))
    except (urllib.error.URLError, TimeoutError, socket.timeout) as e:
        raise ImportError_("Couldn't reach that website") from e


# ───────────────────────── parsing ─────────────────────────

class _PageParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.meta: dict[str, str] = {}
        self.ld: list[str] = []
        self.title = ""
        self.itemprops: dict[str, str] = {}
        self.text: list[str] = []
        self.imgs: list[str] = []
        self._in: Optional[str] = None
        self._skip = 0
        self.specs: list[tuple[str, str]] = []   # (label, value) from <th>/<td> and <dt>/<dd> pairs
        self._cell: Optional[str] = None
        self._buf = ""
        self._key = ""

    def handle_starttag(self, tag, attrs):
        a = {k.lower(): (v or "") for k, v in attrs}
        if tag == "meta":
            key = (a.get("property") or a.get("name") or a.get("itemprop") or "").lower()
            if key and "content" in a and key not in self.meta:
                self.meta[key] = a["content"]
        elif tag == "script" and "ld+json" in a.get("type", "").lower():
            self._in = "ld"
            self.ld.append("")
        elif tag in ("script", "style", "noscript", "svg"):
            self._skip += 1
        elif tag == "title":
            self._in = "title"
        if a.get("itemprop") and tag != "meta":
            v = a.get("content") or a.get("src") or a.get("href")
            if v and a["itemprop"].lower() not in self.itemprops:
                self.itemprops[a["itemprop"].lower()] = v
        if tag == "img" and len(self.imgs) < 40:
            src = a.get("src") or a.get("data-src") or ""
            if src and not src.startswith("data:"):
                self.imgs.append(src)
        if tag in ("th", "dt", "td", "dd") and not self._skip:
            self._close_cell()
            self._cell = "k" if tag in ("th", "dt") else "v"
            self._buf = ""
        if tag == "tr":
            self._close_cell()
            self._key = ""
        if tag in ("br", "li", "p", "div", "tr", "td", "dd", "dt", "h1", "h2", "h3", "span") and self.text:
            self.text.append("\n" if tag != "span" else " ")

    def _close_cell(self):
        t = " ".join(self._buf.split())
        if self._cell == "k":
            self._key = t[:60]
        elif self._cell == "v" and self._key and t and len(self.specs) < 60:
            self.specs.append((self._key.rstrip(":"), t[:200]))
            self._key = ""
        self._cell, self._buf = None, ""

    def handle_endtag(self, tag):
        if tag in ("th", "dt", "td", "dd", "table", "dl"):
            self._close_cell()
        if tag == "script" and self._in == "ld":
            self._in = None
        elif tag in ("script", "style", "noscript", "svg"):
            self._skip = max(0, self._skip - 1)
        elif tag == "title" and self._in == "title":
            self._in = None

    def handle_data(self, data):
        if self._in == "ld":
            self.ld[-1] += data
        elif self._in == "title":
            self.title += data
        elif not self._skip and len(self.text) < 20000:
            if self._cell:
                self._buf += " " + data
            t = data.strip()
            if t:
                self.text.append(t)


def _walk_ld(node: Any, out: list[dict]) -> None:
    if isinstance(node, list):
        for n in node:
            _walk_ld(n, out)
    elif isinstance(node, dict):
        if "@graph" in node:
            _walk_ld(node["@graph"], out)
        out.append(node)
        for k in ("mainEntity", "itemListElement", "hasVariant", "isVariantOf"):
            if k in node:
                _walk_ld(node[k], out)


def _types(n: dict) -> set[str]:
    t = n.get("@type", [])
    return {x.lower() for x in (t if isinstance(t, list) else [t]) if isinstance(x, str)}


def _first(v: Any) -> Any:
    while isinstance(v, list):
        if not v:
            return None
        v = v[0]
    return v


def _list(v: Any) -> list:
    return v if isinstance(v, list) else [] if v is None else [v]


# spec-table rows worth keeping
SPEC_KEYS = re.compile(r"dimension|size|overall|width|depth|height|length|diameter|seat|arm|leg|clearance|weight|capacity|"
                       r"material|fabric|upholster|fill|cushion|frame|wood|finish|colou?r|assembly|care|warranty|"
                       r"bulb|wattage|cord|canopy|chain|shade|pile|backing|origin|made in|construction|style|collection", re.I)


def _text(v: Any) -> str:
    v = _first(v)
    if isinstance(v, dict):
        v = v.get("name") or v.get("@value") or v.get("url") or v.get("contentUrl") or ""
    return html.unescape(str(v)).strip() if v is not None else ""


def _price(v: Any) -> Optional[float]:
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v) if v > 0 else None
    s = str(v).replace("\u00a0", " ")
    m = re.search(r"(\d[\d,\s]*(?:\.\d{1,2})?)", s)
    if not m:
        return None
    num = m.group(1).replace(" ", "")
    if re.search(r",\d{2}$", num) and "." not in num:   # 1.299,00 style
        num = num.replace(".", "").replace(",", ".")
    num = num.replace(",", "")
    try:
        f = float(num)
    except ValueError:
        return None
    return f if f > 0 else None


def _offer(offers: Any) -> tuple[Optional[float], str]:
    """Lowest price among schema.org Offer / AggregateOffer entries."""
    best: tuple[Optional[float], str] = (None, "")
    for o in (offers if isinstance(offers, list) else [offers]):
        if not isinstance(o, dict):
            continue
        spec = o.get("priceSpecification")
        spec = _first(spec) if isinstance(spec, list) else spec
        spec = spec if isinstance(spec, dict) else {}
        p = _price(o.get("price") or o.get("lowPrice") or spec.get("price"))
        cur = _text(o.get("priceCurrency") or spec.get("priceCurrency"))
        if p is None and "offers" in o:
            p, cur = _offer(o["offers"])
        if p is not None and (best[0] is None or p < best[0]):
            best = (p, cur)
    return best


_UNIT_IN = {"in": 1.0, "inch": 1.0, "inches": 1.0, '"': 1.0, "”": 1.0, "″": 1.0, "''": 1.0, "inc": 1.0,
            "cm": 1 / 2.54, "mm": 1 / 25.4, "m": 100 / 2.54, "ft": 12.0, "feet": 12.0, "'": 12.0, "’": 12.0}
_UNECE = {"INH": 1.0, "CMT": 1 / 2.54, "MMT": 1 / 25.4, "MTR": 100 / 2.54, "FOT": 12.0}


def _qv(v: Any) -> Optional[float]:
    """schema.org QuantitativeValue (or '41 in') -> inches."""
    v = _first(v)
    if v is None:
        return None
    if isinstance(v, dict):
        n = _price(v.get("value"))
        unit = str(v.get("unitCode") or v.get("unitText") or "in")
        k = _UNECE.get(unit.upper(), _UNIT_IN.get(unit.lower(), 1.0))
        return n * k if n else None
    m = re.match(r"\s*([\d.]+)\s*([a-z\"'”″’]*)", str(v), re.I)
    if not m:
        return None
    try:
        return float(m.group(1)) * _UNIT_IN.get(m.group(2).lower() or "in", 1.0)
    except ValueError:
        return None


NUM = r"(\d+(?:\.\d+)?(?:\s+\d/\d)?|\d+/\d+)"
UNIT = r"(?:\s*(?:in(?:ch(?:es)?)?\.?|cm|mm|\"|”|″|''))?"


def _num(s: str) -> float:
    s = s.strip()
    if " " in s and "/" in s:
        whole, frac = s.split()
        a, b = frac.split("/")
        return float(whole) + float(a) / float(b)
    if "/" in s:
        a, b = s.split("/")
        return float(a) / float(b)
    return float(s)


def parse_dimensions(text: str) -> tuple[Optional[list[float]], str]:
    """Find a W x D x H style dimension string. Returns ([w, d, h] in inches, matched text)."""
    t = text.replace("\u00d7", "x").replace("\u00a0", " ")
    # 1) labelled: 41"W x 10.8"D x 7.2"H, W 84" x D 38" x H 34", Width: 84 in ... Height: 34 in
    labelled = re.compile(
        r"(?:(?P<l1>width|w|depth|d|length|l|height|h|dia(?:meter)?)\.?\s*[:=]?\s*" + NUM + UNIT + r"|" + NUM + UNIT +
        r"\s*(?P<l2>width|w|depth|d|length|l|height|h|dia(?:meter)?)\b\.?)", re.I)
    for chunk in re.split(r"[\n|]", t):
        found: dict[str, float] = {}
        for m in labelled.finditer(chunk):
            lab = (m.group("l1") or m.group("l2") or "").lower()
            val = m.group(2) if m.group("l1") else m.group(3)
            try:
                v = _num(val)
            except (ValueError, ZeroDivisionError, TypeError):
                continue
            key = {"width": "w", "w": "w", "length": "w", "l": "w", "depth": "d", "d": "d", "height": "h", "h": "h",
                   "dia": "dia", "diameter": "dia"}.get(lab)
            if key and key not in found:
                found[key] = v
        if "dia" in found:
            found.setdefault("w", found["dia"])
            found.setdefault("d", found["dia"])
        if len([k for k in ("w", "d", "h") if k in found]) >= 2:
            k = 1 / 2.54 if re.search(r"\bcm\b", chunk, re.I) and not re.search(r"\bin\b|\"|”", chunk) else 1.0
            w, d, h = found.get("w"), found.get("d"), found.get("h")
            if w and d and not h and re.search(r"\brug\b", t, re.I):
                h = 0.5
            if w and (d or h):
                return [round(w * k, 2), round((d or 2) * k, 2), round((h or 2) * k, 2)], chunk.strip()[:160]
    # 2) bare triple: 84 x 38 x 34 in  /  213 x 97 x 86 cm
    m = re.search(NUM + r"\s*" + r"(?:in|cm|\"|”)?\s*x\s*" + NUM + r"\s*(?:in|cm|\"|”)?\s*x\s*" + NUM + r"\s*(in(?:ches)?|cm|mm|\"|”)?",
                  t, re.I)
    if m:
        try:
            vals = [_num(m.group(i)) for i in (1, 2, 3)]
        except (ValueError, ZeroDivisionError):
            vals = []
        if vals:
            unit = (m.group(4) or "").lower()
            k = 1 / 2.54 if unit == "cm" else 1 / 25.4 if unit == "mm" else 1.0
            return [round(v * k, 2) for v in vals], m.group(0)[:160]
    # 3) rugs: 8' x 10'
    m = re.search(r"(\d+(?:\.\d+)?)\s*['’]\s*(?:(\d+)\s*[\"”])?\s*x\s*(\d+(?:\.\d+)?)\s*['’]\s*(?:(\d+)\s*[\"”])?", t)
    if m:
        w = float(m.group(1)) * 12 + float(m.group(2) or 0)
        d = float(m.group(3)) * 12 + float(m.group(4) or 0)
        return [w, d, 0.5], m.group(0)[:160]
    return None, ""


def guess_category(*texts: str) -> str:
    hay = " " + " ".join(t.lower() for t in texts if t) + " "
    hay = re.sub(r"[-_/]+", " ", hay)
    for cat, words in CATEGORY_WORDS:
        for w in words:
            if re.search(r"(?<![a-z])" + re.escape(w.strip()) + r"s?(?![a-z])", hay):
                return cat
    return "decor"


def guess_color(*texts: str) -> tuple[str, Optional[int]]:
    hay = " ".join(t.lower() for t in texts if t)
    best = None
    for word, hexv in COLOR_WORDS.items():
        m = re.search(r"(?<![a-z])" + re.escape(word) + r"(?![a-z])", hay)
        if m and (best is None or m.start() < best[0]):
            best = (m.start(), word, hexv)
    return (best[1], best[2]) if best else ("", None)


def vendor_from_host(host: str) -> str:
    host = (host or "").lower().removeprefix("www.").removeprefix("shop.")
    parts = host.split(".")
    key = parts[0] if parts else ""
    if key in KNOWN_VENDORS:
        return KNOWN_VENDORS[key]
    return key.replace("-", " ").title() if key else ""


def name_from_url(url: str) -> str:
    path = urllib.parse.urlsplit(url).path.strip("/").split("/")
    slug = max((p for p in path if not re.fullmatch(r"[\w]{0,3}|products?|p|ip|dp|item|shop|en|ca|us", p, re.I)),
               key=lambda p: p.count("-"), default="")
    slug = re.sub(r"\.(html?|php|aspx?)$", "", slug)
    slug = re.sub(r"[-_](?:[a-z]?\d{4,}|[a-z]\d+[a-z0-9]*)$", "", slug, flags=re.I)   # trailing SKU like -f1222
    words = [w for w in re.split(r"[-_]+", slug) if w]
    return " ".join(w if w.isupper() else w.capitalize() for w in words)[:200]


def _abs(url: str, base: str) -> str:
    if not url:
        return ""
    url = html.unescape(url.strip())
    if url.startswith("//"):
        return "https:" + url
    return urllib.parse.urljoin(base, url)


def parse_product_html(page: str, url: str) -> dict:
    p = _PageParser()
    try:
        p.feed(page)
    except Exception:  # broken HTML still gives us what was parsed so far
        pass
    nodes: list[dict] = []
    for raw in p.ld:
        try:
            _walk_ld(json.loads(raw.strip().rstrip(";")), nodes)
        except (ValueError, RecursionError):
            continue
    product = next((n for n in nodes if _types(n) & {"product", "productgroup", "individualproduct"}), None)
    crumbs = []
    for n in nodes:
        if "breadcrumblist" in _types(n):
            for el in n.get("itemListElement", []) or []:
                if isinstance(el, dict):
                    crumbs.append(_text(el.get("name") or el.get("item")))
    m = p.meta
    out: dict[str, Any] = {"url": url, "name": "", "vendor": "", "price": None, "currency": "", "image_url": "",
                           "images": [], "sku": "", "description": "", "category": "", "size_in": None,
                           "dims_text": "", "color_name": "", "color": None, "warnings": [],
                           "materials": "", "specs": {}, "availability": ""}
    if product:
        out["materials"] = ", ".join(dict.fromkeys(_text(x) for x in _list(product.get("material")) if _text(x)))[:200]
        for prop in _list(product.get("additionalProperty")):
            if isinstance(prop, dict) and _text(prop.get("name")) and _text(prop.get("value")):
                out["specs"][_text(prop.get("name"))[:60]] = _text(prop.get("value"))[:200]
        offers = _first(product.get("offers"))
        if isinstance(offers, dict) and offers.get("availability"):
            out["availability"] = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", _text(offers.get("availability")).rsplit("/", 1)[-1])
        out["name"] = _text(product.get("name"))
        out["vendor"] = _text(product.get("brand") or product.get("manufacturer"))
        out["sku"] = _text(product.get("sku") or product.get("mpn") or product.get("productID"))
        out["description"] = _text(product.get("description"))[:1500]
        imgs = product.get("image")
        for im in (imgs if isinstance(imgs, list) else [imgs]):
            s = _text(im)
            if s:
                out["images"].append(_abs(s, url))
        price, cur = _offer(product.get("offers"))
        if price is None and isinstance(product.get("hasVariant"), list):
            for v in product["hasVariant"]:
                if isinstance(v, dict):
                    price, cur = _offer(v.get("offers"))
                    if price is not None:
                        break
        out["price"], out["currency"] = price, cur
        out["color_name"] = _text(product.get("color"))
        dims = [_qv(product.get(k)) for k in ("width", "depth", "height")]
        if dims[0] and (dims[1] or dims[2]):
            out["size_in"] = [round(dims[0], 2), round(dims[1] or 2, 2), round(dims[2] or 2, 2)]
            out["dims_text"] = "from product data"
        if not out["category"]:
            out["category_hint"] = _text(product.get("category"))
    out["name"] = out["name"] or html.unescape(m.get("og:title") or m.get("twitter:title") or p.itemprops.get("name") or p.title).strip()
    out["name"] = re.sub(r"\s*[|\-–—]\s*[^|\-–—]{2,40}$", "", out["name"]) if len(out["name"]) > 30 and not product else out["name"]
    out["vendor"] = out["vendor"] or html.unescape(m.get("product:brand") or m.get("og:brand") or m.get("og:site_name") or "")
    if out["price"] is None:
        tw = m.get("twitter:data1") if (m.get("twitter:label1") or "").lower() == "price" else None
        out["price"] = _price(m.get("product:price:amount") or m.get("og:price:amount") or p.itemprops.get("price") or tw)
        out["currency"] = out["currency"] or m.get("product:price:currency") or m.get("og:price:currency") or p.itemprops.get("pricecurrency", "")
    for k in ("og:image:secure_url", "og:image", "twitter:image", "image"):
        if m.get(k):
            out["images"].append(_abs(m[k], url))
    if p.itemprops.get("image"):
        out["images"].append(_abs(p.itemprops["image"], url))
    out["description"] = out["description"] or html.unescape(m.get("og:description") or m.get("description") or "")[:1500]
    seen, imgs = set(), []
    for i in out["images"]:
        if i and i not in seen and re.match(r"^https?://", i):
            seen.add(i)
            imgs.append(i)
    out["images"] = imgs[:8]
    out["image_url"] = imgs[0] if imgs else ""
    body = "\n".join(p.text)
    p._close_cell()
    for k, v in p.specs:
        if len(out["specs"]) >= 24:
            break
        if SPEC_KEYS.search(k) and k not in out["specs"]:
            out["specs"][k] = v
    if not out["materials"]:
        mat = next((v for k, v in out["specs"].items() if re.search(r"material|fabric|upholster|frame|wood|finish", k, re.I)), "")
        out["materials"] = mat[:200]
    spec_text = "\n".join(f"{k}: {v}" for k, v in out["specs"].items() if re.search(r"dimension|size|overall|width|depth|height|diameter", k, re.I))
    if not out["size_in"] and spec_text:
        size, dims_text = parse_dimensions(spec_text)
        if size and all(0.2 <= v <= 400 for v in size[:2]):
            out["size_in"], out["dims_text"] = size, dims_text
    if not out["size_in"]:
        size, dims_text = parse_dimensions(out["description"] + "\n" + body)
        if size and all(0.2 <= v <= 400 for v in size[:2]):
            out["size_in"], out["dims_text"] = size, dims_text
    out["category"] = guess_category(out["name"], " ".join(crumbs), out.pop("category_hint", "") or "",
                                     urllib.parse.urlsplit(url).path)
    if not out["color_name"]:
        out["color_name"], _ = guess_color(out["name"], out["description"][:300])
    out["color"] = guess_color(out["color_name"])[1] if out["color_name"] else None
    return out


def finish(out: dict, url: str) -> dict:
    host = urllib.parse.urlsplit(url).hostname or ""
    if not out.get("vendor"):
        out["vendor"] = vendor_from_host(host)
    if not out.get("name"):
        out["name"] = name_from_url(url) or "New item"
        out["warnings"].append("name")
    if not out.get("category"):
        out["category"] = guess_category(out["name"], urllib.parse.urlsplit(url).path)
    if out.get("price") is None:
        out["warnings"].append("price")
    if not out.get("size_in"):
        out["size_in"] = list(DEFAULT_SIZE_IN.get(out["category"], DEFAULT_SIZE_IN["decor"]))
        out["size_estimated"] = True
        out["warnings"].append("size")
    else:
        out["size_estimated"] = False
    if not out.get("image_url"):
        out["warnings"].append("image")
    if not out.get("currency"):
        tld = host.rsplit(".", 1)[-1]
        out["currency"] = {"ca": "CAD", "uk": "GBP", "au": "AUD", "eu": "EUR", "de": "EUR", "fr": "EUR"}.get(tld, "USD")
    out["currency"] = (out["currency"] or "USD").upper()[:3]
    return out


def _strip_html(s: str) -> str:
    s = re.sub(r"<(br|/p|/li|/div)[^>]*>", "\n", s or "", flags=re.I)
    return html.unescape(re.sub(r"<[^>]+>", " ", s)).replace("\u00a0", " ").strip()


def shopify_product(url: str) -> Optional[dict]:
    """Many direct-to-consumer furniture stores run on Shopify, which serves every product as JSON at <product url>.js."""
    parts = urllib.parse.urlsplit(url)
    m = re.search(r"(/(?:[\w-]+/)?products/[^/?#]+)", parts.path)
    if not m:
        return None
    try:
        body, ctype, _ = fetch(f"{parts.scheme}://{parts.netloc}{m.group(1)}.js", accept="application/json", max_bytes=2 * 1024 * 1024)
        d = json.loads(body.decode("utf-8", "replace"))
    except (ImportError_, ValueError):
        return None
    if not isinstance(d, dict) or not d.get("title"):
        return None
    variants = d.get("variants") or []
    vid = urllib.parse.parse_qs(parts.query).get("variant", [None])[0]
    v = next((x for x in variants if str(x.get("id")) == str(vid)), variants[0] if variants else {})
    price = (v.get("price") if v else None) or d.get("price")
    desc = _strip_html(d.get("description") or "")
    out = {"name": d.get("title", ""), "vendor": d.get("vendor", ""), "price": (price / 100) if isinstance(price, (int, float)) and price else None,
           "sku": (v or {}).get("sku") or "", "description": desc[:1500],
           "images": [_abs(i, url) for i in (d.get("images") or [])][:8], "variant": (v or {}).get("title") or "",
           "type": d.get("type") or "", "tags": d.get("tags") or []}
    size, dims_text = parse_dimensions(desc)
    if size:
        out["size_in"], out["dims_text"] = size, dims_text
    return out


def _merge(out: dict, extra: dict, keys=("name", "vendor", "price", "currency", "sku", "description", "dims_text",
                                          "color_name", "materials", "availability")) -> None:
    for k in keys:
        if extra.get(k) not in (None, "", []) and not out.get(k):
            out[k] = extra[k]
    for i in extra.get("images") or []:
        if isinstance(i, str) and re.match(r"^https://", i) and i not in out["images"]:
            out["images"].append(i)
    if extra.get("size_in") and not out.get("size_in"):
        out["size_in"] = extra["size_in"]
    for k, v in (extra.get("specs") or {}).items():
        if isinstance(k, str) and isinstance(v, (str, int, float)) and len(out["specs"]) < 24:
            out["specs"].setdefault(k[:60], str(v)[:200])


def import_product(url: str, use_ai: bool = True) -> dict:
    """Fetch and parse a product page. Never raises for blocked pages: returns what the URL tells us + `error`.
    Gaps are filled from the store's Shopify JSON when it has one, then (if configured) by Claude reading the page."""
    url = check_url(url)
    try:
        body, ctype, final = fetch(url)
        charset = re.search(r"charset=([\w-]+)", ctype or "")
        page = body.decode(charset.group(1) if charset else "utf-8", errors="replace")
        out = parse_product_html(page, final)
        out["url"] = url
        out["fetched"] = True
    except ImportError_ as e:
        out = {"url": url, "name": "", "vendor": "", "price": None, "currency": "", "image_url": "", "images": [],
               "sku": "", "description": "", "category": "", "size_in": None, "dims_text": "", "color_name": "",
               "color": None, "warnings": [], "fetched": False, "error": str(e), "materials": "", "specs": {}, "availability": ""}
    if out.get("price") is None or not out.get("size_in"):
        sh = shopify_product(url)
        if sh:
            _merge(out, sh)
            out["fetched"] = True
            out.pop("error", None)
            if not out.get("category"):
                out["category"] = guess_category(out["name"], sh.get("type", ""), " ".join(sh.get("tags", [])[:10]))
    if use_ai and (out.get("price") is None or not out.get("size_in") or not out.get("fetched")):
        from app import product_ai
        found = product_ai.read_product(url, sorted(DEFAULT_SIZE_IN)) if product_ai.enabled() else None
        if found:
            w, d, h = (found.get(k) for k in ("width_in", "depth_in", "height_in"))
            if isinstance(w, (int, float)) and w > 0 and (d or h):
                found["size_in"] = [round(float(w), 2), round(float(d or 2), 2), round(float(h or 2), 2)]
            found["price"] = _price(found.get("price"))
            had_category = bool(out.get("category")) and out.get("category") != "decor"
            _merge(out, found)
            if not had_category and found.get("category") in DEFAULT_SIZE_IN:
                out["category"] = found["category"]
            out["ai"] = True
            out["sources"] = [u for u in (found.get("source_urls") or []) if isinstance(u, str) and u.startswith("https://")][:5]
            out["fetched"] = True
            out.pop("error", None)
    imgs = list(dict.fromkeys(i for i in out["images"] if i))[:8]
    out["images"], out["image_url"] = imgs, out.get("image_url") or (imgs[0] if imgs else "")
    if out.get("color_name") and out.get("color") is None:
        out["color"] = guess_color(out["color_name"])[1]
    return finish(out, url)
