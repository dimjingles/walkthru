"""Draw a clean 2D floor plan (SVG) of each level from the house model, for listing pages and print."""
from __future__ import annotations

import math
from html import escape

PX = 14          # pixels per foot
PAD = 40
GAP = 60         # between levels


def _fmt_ft(v: float) -> str:
    ft = int(v)
    inch = round((v - ft) * 12)
    if inch == 12:
        ft, inch = ft + 1, 0
    return f"{ft}′{inch}″"


def svg(house: dict) -> str:
    levels = [L for L in house["levels"] if L["walls"]]
    boxes = []
    for L in levels:
        xs = [p for w in L["walls"] for p in (w["a"][0], w["b"][0])]
        ds = [p for w in L["walls"] for p in (w["a"][1], w["b"][1])]
        boxes.append((min(xs), min(ds), max(xs), max(ds)))
    width = max((b[2] - b[0] for b in boxes), default=10) * PX + 2 * PAD
    height = sum((b[3] - b[1]) * PX + GAP for b in boxes) + 2 * PAD
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width:.0f} {height:.0f}" '
           f'font-family="Helvetica, Arial, sans-serif" font-size="12">',
           f'<rect width="100%" height="100%" fill="#fff"/>']
    y0 = PAD
    for L, (x0, d0, x1, d1) in zip(levels, boxes):
        ox, oy = PAD - x0 * PX, y0 + 22 - d0 * PX

        def P(x, d):
            return ox + x * PX, oy + d * PX

        out.append(f'<text x="{PAD}" y="{y0 + 12}" font-size="15" font-weight="600" fill="#222">{escape(L["name"])}</text>')
        for f in L["floors"]:
            fx0, fd0, fx1, fd1 = f["rect"]
            a, b = P(fx0, fd0), P(fx1, fd1)
            out.append(f'<rect x="{a[0]:.1f}" y="{a[1]:.1f}" width="{b[0] - a[0]:.1f}" height="{b[1] - a[1]:.1f}" fill="#f6f3ee"/>')
        for w in L["walls"]:
            ax, ad = w["a"]
            bx, bd = w["b"]
            length = math.hypot(bx - ax, bd - ad) or 1
            ux, ud = (bx - ax) / length, (bd - ad) / length
            cuts = sorted((o["at"], o["at"] + o["w"], o) for o in w.get("open", []))
            cur = 0.0
            t = max(3.0, w.get("t", 0.4) * PX)
            for s, e, o in cuts + [(length, length, None)]:
                if s > cur:
                    p, q = P(ax + ux * cur, ad + ud * cur), P(ax + ux * s, ad + ud * s)
                    out.append(f'<line x1="{p[0]:.1f}" y1="{p[1]:.1f}" x2="{q[0]:.1f}" y2="{q[1]:.1f}" '
                               f'stroke="#2b2b2b" stroke-width="{t:.1f}" stroke-linecap="square"/>')
                if o is not None:
                    p, q = P(ax + ux * s, ad + ud * s), P(ax + ux * e, ad + ud * e)
                    if o["type"] == "window":
                        out.append(f'<line x1="{p[0]:.1f}" y1="{p[1]:.1f}" x2="{q[0]:.1f}" y2="{q[1]:.1f}" '
                                   f'stroke="#6b9ac4" stroke-width="{t:.1f}"/>')
                        out.append(f'<line x1="{p[0]:.1f}" y1="{p[1]:.1f}" x2="{q[0]:.1f}" y2="{q[1]:.1f}" '
                                   f'stroke="#fff" stroke-width="1.2"/>')
                    elif o["type"] == "door":
                        r = (e - s) * PX
                        nx, nd = -ud, ux  # swing into one side
                        tip = P(ax + ux * s + nx * (e - s), ad + ud * s + nd * (e - s))
                        out.append(f'<line x1="{p[0]:.1f}" y1="{p[1]:.1f}" x2="{tip[0]:.1f}" y2="{tip[1]:.1f}" stroke="#888" stroke-width="1.2"/>')
                        out.append(f'<path d="M{tip[0]:.1f} {tip[1]:.1f} A{r:.1f} {r:.1f} 0 0 {1 if ux * nd - ud * nx < 0 else 0} '
                                   f'{q[0]:.1f} {q[1]:.1f}" fill="none" stroke="#aaa" stroke-width="1" stroke-dasharray="3 3"/>')
                cur = max(cur, e)
        for r in house.get("rooms", []):
            if r.get("level") != L["id"]:
                continue
            x, d = r.get("label") or r["at"]
            p = P(x, d)
            out.append(f'<text x="{p[0]:.1f}" y="{p[1]:.1f}" text-anchor="middle" font-size="13" font-weight="600" '
                       f'fill="#333">{escape(r["name"])}</text>')
        # overall size
        a, b = P(x0, d1), P(x1, d1)
        out.append(f'<text x="{(a[0] + b[0]) / 2:.1f}" y="{b[1] + 22:.1f}" text-anchor="middle" fill="#777">'
                   f'{_fmt_ft(x1 - x0)} × {_fmt_ft(d1 - d0)}</text>')
        y0 += (d1 - d0) * PX + GAP + 22
    out.append(f'<text x="{width - PAD:.0f}" y="{height - 12:.0f}" text-anchor="end" fill="#aaa" font-size="11">'
               f'Measured with LiDAR · approximate</text></svg>')
    return "\n".join(out)
