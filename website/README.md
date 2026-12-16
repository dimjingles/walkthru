# Walkthru marketing website

Static site (plain HTML, CSS and a little JS; no framework). "Walkthru" is a working name: change `PRODUCT` in `build.py`
plus the page titles in `src/` when the name is decided.

```
src/*.html            page sources: front matter + {{header}} {{footer}} {{cta}} {{demo}} {{product}}
build.py              assembles src/ into the deployable pages in this folder, plus sitemap.xml and robots.txt
assets/css/site.css   all styles
assets/js/site.js     nav, scroll reveals, tour tabs, design-studio demo, directory filters, pricing toggle, form
assets/img/           product imagery (see "Imagery")
functions/api/waitlist.js   Cloudflare Pages Function behind the early-access form
_headers              security and cache headers for Cloudflare Pages
tools/                scripts that made the imagery
```

## Edit and preview

```
python3 build.py                      # after editing anything in src/ or build.py
python3 -m http.server 8000           # then open http://localhost:8000
```
Edit `src/`, not the built `*.html` files; the build overwrites them. Commit both.

## Deploy (Cloudflare Pages)

1. Create a Pages project from this repo. Root directory `website`, build command `python3 build.py`, output directory `.`
2. Create a KV namespace and bind it to the project as `WAITLIST` (Settings > Functions > KV namespace bindings).
   Without it the form answers "Sign-ups are not switched on yet".
3. Optional: add an environment variable `NOTIFY_WEBHOOK` (for example a Slack incoming webhook) to get a message per sign-up.
4. Set `SITE_URL` in `build.py` to the real domain (used for canonical links, Open Graph and the sitemap).

Read sign-ups with `wrangler kv key list --binding WAITLIST` or in the Cloudflare dashboard. Keys are `signup:<email>`.

## Before launch

- `DEMO_URL` in `build.py` points the "See a live tour" buttons at the public 30 Caroline artifact. Swap it for the web app's
  tour link once the web app is hosted (and decide whether to use the 30 Caroline house publicly at all).
- Pricing, plan limits and add-ons are proposals from the product plan, not decisions.
- The copy describes the planned product (lead capture, analytics, MLS links, store-link import, renovations). Trim anything
  that won't be ready at launch.
- Store names in the design-studio examples are made up (`*.example`) on purpose.
- `privacy.html` and `terms.html` are drafts marked for legal review and are `noindex`.

## Imagery

All product images come from the 30 Caroline model in the project files, not from listing photos:
- `hero, kitchen, living, living-wide, dining, bedroom, phone-room .webp`: perspective crops of the ray-traced 360° room
  renders (`3d-model/pano/*.jpg`) made with `tools/pano-crop.py`.
- `plan-main.svg`, `plan-measure.svg`: drawn from `house-data.js` with
  `node tools/plan-svg.js house-data.js main out.svg [measure]`.
Re-render real screenshots of the web app here once it has a stable look.
