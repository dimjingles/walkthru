#!/usr/bin/env python3
"""Assemble the static marketing site.

Pages live in src/*.html. Each starts with a front-matter block:

    ---
    title: Page title
    description: One sentence for search and link previews.
    nav: home            (which nav link is current: home, realtors, design, pricing, or blank)
    ---

and uses {{header}}, {{footer}} and {{cta}} where the shared pieces go. The built pages are written
next to this file (website/*.html) so the folder can be deployed as is. Run:  python3 build.py
"""
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent
SRC = ROOT / "src"
SITE_URL = "https://walkthru.example"  # TODO: set to the real domain before launch
PRODUCT = "Walkthru"                   # working name; change here and in src/ once the name is decided
DEMO_URL = "https://claude.ai/artifact/5Xq2CFJB86aegDzSFdtQHS"  # live sample tour; swap for the web app's /t/<id> link

LOGO = """<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="9" fill="#15202b"/><path d="M8 15.5 16 9l8 6.5V24H8z" fill="none" stroke="#f6f2ea" stroke-width="1.9" stroke-linejoin="round"/><path d="M12.5 24v-4.2c0-1.9 1.6-3.4 3.5-3.4s3.5 1.5 3.5 3.4V24" fill="none" stroke="#c38b32" stroke-width="1.9" stroke-linecap="round"/></svg>"""

NAV = [("home", "/", "Product"), ("realtors", "/realtors.html", "For realtors"), ("design", "/design.html", "Design studio"), ("pricing", "/pricing.html", "Pricing")]

HEAD = """<!DOCTYPE html>
<html lang="en" class="no-js">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>{title}</title>
<meta name="description" content="{description}">
<link rel="canonical" href="{site}{path}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="{product}">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{description}">
<meta property="og:url" content="{site}{path}">
<meta property="og:image" content="{site}/assets/img/og.jpg">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#f6f2ea">
<link rel="icon" href="/assets/img/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Figtree:wght@400;500;600;700&family=Fraunces:ital,opsz,wght@0,9..144,400;0,9..144,500;1,9..144,400;1,9..144,500&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/assets/css/site.css">
<script src="/assets/js/site.js" defer></script>
{extra_head}</head>
<body>
<a class="skip" href="#main">Skip to content</a>
"""


def header(current):
    cur = ' aria-current="page"'
    links = "".join(f'<a href="{href}"{cur if key == current else ""}>{label}</a>' for key, href, label in NAV)
    return f"""<header class="site-header" data-open="false">
  <nav class="nav wrap" aria-label="Main">
    <a class="logo" href="/" aria-label="{PRODUCT} home">{LOGO}<span>{PRODUCT}</span></a>
    <div class="nav-links" id="nav-links">{links}<a class="btn btn-primary mobile-only" href="/#get-started">Get early access</a></div>
    <div class="nav-cta"><a class="btn btn-ghost" href="{DEMO_URL}" target="_blank" rel="noopener">See a live tour</a><a class="btn btn-primary" href="/#get-started">Get early access</a></div>
    <button class="nav-toggle" aria-expanded="false" aria-controls="nav-links" aria-label="Menu"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>
  </nav>
</header>
"""


FOOTER = f"""<footer class="site-footer">
  <div class="wrap">
    <div class="foot-grid">
      <div>
        <a class="logo" href="/">{LOGO}<span>{PRODUCT}</span></a>
        <p class="muted small" style="max-width:30em;margin-top:14px">Scan a home with an iPhone. Share a walkable 3D tour anyone can furnish and redesign, on any screen.</p>
      </div>
      <div><h4>Product</h4><ul><li><a href="/#tour">3D tours</a></li><li><a href="/design.html">Design studio</a></li><li><a href="/design.html#directory">Item directory</a></li><li><a href="/#capture">Capture app</a></li><li><a href="{DEMO_URL}" target="_blank" rel="noopener">Live sample tour</a></li></ul></div>
      <div><h4>Who it's for</h4><ul><li><a href="/realtors.html">Realtors and brokerages</a></li><li><a href="/design.html#homeowners">Homeowners and buyers</a></li><li><a href="/design.html#designers">Designers and stagers</a></li><li><a href="/pricing.html">Pricing</a></li></ul></div>
      <div><h4>Company</h4><ul><li><a href="/#get-started">Early access</a></li><li><a href="/pricing.html#faq">FAQ</a></li><li><a href="/privacy.html">Privacy</a></li><li><a href="/terms.html">Terms</a></li></ul></div>
    </div>
    <div class="foot-base"><span>© <span data-year>2026</span> {PRODUCT}. All rights reserved.</span><span>Made for people who sell, buy and dream up homes.</span></div>
  </div>
</footer>
</body>
</html>
"""

CTA = f"""<section id="get-started">
  <div class="wrap">
    <div class="cta-box reveal">
      <div>
        <p class="eyebrow">Early access</p>
        <h2>Bring your next listing <em>to life.</em></h2>
        <p>We're onboarding a small group of realtors, stagers and designers before launch. Your first three tours are free, and founding members keep their price for life.</p>
      </div>
      <form class="form" data-waitlist action="/api/waitlist" method="post" novalidate>
        <div class="row2">
          <label>Name<input name="name" autocomplete="name" placeholder="Jordan Lee" maxlength="120"></label>
          <label>Work email<input name="email" type="email" autocomplete="email" placeholder="you@brokerage.com" required maxlength="200"></label>
        </div>
        <div class="row2">
          <label>I'm a…<select name="role"><option value="realtor">Realtor or agent</option><option value="brokerage">Brokerage or team lead</option><option value="designer">Designer or stager</option><option value="homeowner">Homeowner or buyer</option><option value="other">Something else</option></select></label>
          <label>Listings a year<select name="volume"><option value="">Choose one</option><option>1 to 10</option><option>11 to 30</option><option>31 to 100</option><option>More than 100</option></select></label>
        </div>
        <input type="hidden" name="plan" value="">
        <label class="hp" aria-hidden="true">Leave this empty<input name="company_site" tabindex="-1" autocomplete="off"></label>
        <button class="btn btn-brass" type="submit">Request early access</button>
        <p class="form-msg" role="status" aria-live="polite"></p>
        <p class="fine">We'll only use your email to contact you about {PRODUCT}. See our <a href="/privacy.html">privacy policy</a>.</p>
      </form>
    </div>
  </div>
</section>
"""


def build():
    for src in sorted(SRC.glob("*.html")):
        text = src.read_text()
        m = re.match(r"---\n(.*?)\n---\n", text, re.S)
        meta = dict(line.split(": ", 1) for line in m.group(1).splitlines() if ": " in line) if m else {}
        body = text[m.end():] if m else text
        path = "/" if src.stem == "index" else f"/{src.name}"
        extra = '<meta name="robots" content="noindex">\n' if meta.get("noindex") == "yes" else ""
        page = HEAD.format(title=meta.get("title", PRODUCT), description=meta.get("description", ""), site=SITE_URL,
                           path=path, product=PRODUCT, extra_head=extra)
        body = body.replace("{{header}}", header(meta.get("nav", ""))).replace("{{footer}}", FOOTER)
        body = body.replace("{{cta}}", CTA).replace("{{demo}}", DEMO_URL).replace("{{product}}", PRODUCT)
        out = page + body
        if "{{footer}}" not in text:
            out += "</body>\n</html>\n"
        (ROOT / src.name).write_text(out)
        print("built", src.name)
    urls = [p for p in sorted(SRC.glob("*.html")) if p.stem not in ("404", "privacy", "terms")]
    sitemap = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    sitemap += [f"  <url><loc>{SITE_URL}{'/' if p.stem == 'index' else '/' + p.name}</loc></url>" for p in urls]
    sitemap.append("</urlset>")
    (ROOT / "sitemap.xml").write_text("\n".join(sitemap) + "\n")
    (ROOT / "robots.txt").write_text(f"User-agent: *\nAllow: /\nSitemap: {SITE_URL}/sitemap.xml\n")


if __name__ == "__main__":
    build()
