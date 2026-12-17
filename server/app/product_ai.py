"""Optional: ask Claude to read a product page when the store blocks our own request or leaves gaps.

Big furniture retailers often refuse automated requests (403) or render prices with JavaScript, so the plain parser
in product_import.py gets little. When an Anthropic API key is configured, this module asks Claude, with Anthropic's
server-side web fetch and web search tools, to open the page (or find the same product) and return the details as
JSON. It is off unless ANTHROPIC_API_KEY (or another credential the SDK reads) is set and the `anthropic` package is
installed; set WALKTHRU_PRODUCT_AI=0 to turn it off anyway. Only the product URL is sent, never anything about the user.
"""
from __future__ import annotations

import json
import logging
import os
import re
from typing import Any, Optional

log = logging.getLogger("walkthru.product_ai")

MODEL = os.environ.get("WALKTHRU_PRODUCT_AI_MODEL", "claude-opus-5-5")

PROMPT = """Read this furniture or home-decor product page and report the product's details.

URL: {url}

Open the URL with web_fetch. If the page cannot be read or lacks details, search the web for the same product
(same store and product name) and use the store's own listing or the manufacturer's spec sheet. Do not guess:
leave a field null when no source states it. Prefer the store's current regular price for the default variant.

Answer with only one JSON object, no prose, with these keys:
{{
  "name": string, "vendor": string (the store or brand), "price": number|null, "currency": "CAD"|"USD"|...|null,
  "sku": string|null, "category": one of {categories},
  "width_in": number|null, "depth_in": number|null, "height_in": number|null   (overall size in inches; convert cm),
  "dims_text": string|null (the size as the page writes it),
  "color_name": string|null, "materials": string|null, "description": string|null (2 to 3 sentences, plain text),
  "specs": object of short label -> value pairs from the spec table (seat height, weight, assembly, care...),
  "images": array of up to 4 https image URLs of the product,
  "availability": string|null, "source_urls": array of the pages you used
}}"""


def enabled() -> bool:
    if os.environ.get("WALKTHRU_PRODUCT_AI", "1").lower() in ("0", "false", "no", "off"):
        return False
    if not (os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN")):
        return False
    try:
        import anthropic  # noqa: F401
    except ImportError:
        return False
    return True


def _json_from(text: str) -> Optional[dict]:
    m = re.search(r"\{.*\}", text, re.S)
    if not m:
        return None
    try:
        v = json.loads(m.group(0))
    except ValueError:
        return None
    return v if isinstance(v, dict) else None


def read_product(url: str, categories: list[str]) -> Optional[dict]:
    """Returns the details Claude found, or None (not configured, refused, or nothing usable)."""
    if not enabled():
        return None
    import anthropic

    client = anthropic.Anthropic(timeout=90.0)
    messages: list[dict[str, Any]] = [{"role": "user", "content": PROMPT.format(url=url, categories=", ".join(categories))}]
    tools = [
        {"type": "web_fetch_20260318", "name": "web_fetch", "max_uses": 3},
        {"type": "web_search_20260318", "name": "web_search", "max_uses": 3},
    ]
    try:
        for _ in range(4):   # server tools can pause a long turn; continue it a few times
            r = client.beta.messages.create(
                model=MODEL, max_tokens=16000, tools=tools, messages=messages,
                output_config={"effort": "low"},
                betas=["server-side-fallback-2026-07-01"], fallbacks="default",
            )
            if r.stop_reason == "pause_turn":
                messages.append({"role": "assistant", "content": r.content})
                continue
            break
    except anthropic.APIStatusError as e:
        log.warning("product AI: API error %s for %s", e.status_code, url)
        return None
    except anthropic.APIConnectionError:
        log.warning("product AI: connection error for %s", url)
        return None
    if r.stop_reason == "refusal":
        return None
    text = "".join(b.text for b in r.content if getattr(b, "type", "") == "text")
    data = _json_from(text)
    if not data:
        return None
    return data
