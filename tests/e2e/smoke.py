"""Smoke test of every page linked from the site: loads in light, dark and phone layouts with no
script errors, no failed requests and no sideways scrolling. No API key needed.

    python tests/e2e/smoke.py [--base URL] [--only light,dark,mobile]

With E2E_DUMP_TEXT=1 it also writes every page's small print (text under 14 px, hints, captions,
tags) to $E2E_OUT/small-text.md for proofreading.
"""
from __future__ import annotations

import os
import re

from harness import OUT, Report, Watch, overflow, run, ROOT

MODES = {"light": (1366, 900, "light"), "dark": (1366, 900, "dark"), "mobile": (390, 844, "light")}
# Requests that can fail without being our bug: third-party counters, the visitor-stats endpoint.
IGNORE = ("visitor", "busuanzi", "favicon")

SMALL_TEXT_JS = r"""() => {
  const seen = new Set(), out = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode, el = node.parentElement;
    const text = node.textContent.replace(/\s+/g, ' ').trim();
    if (!el || text.length < 2 || seen.has(text)) continue;
    if (el.closest('script,style,noscript,svg,[hidden],dialog:not([open]),template')) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const size = parseFloat(cs.fontSize);
    const small = size < 14 || /hint|note|caption|tag|meta|muted|kicker|sub|small|foot/i.test(el.className + ' ' + el.tagName);
    if (!small) continue;
    seen.add(text);
    out.push(`${Math.round(size)}px <${el.tagName.toLowerCase()}${el.className ? '.' + String(el.className).split(' ')[0] : ''}> ${text}`);
  }
  for (const el of document.querySelectorAll('[title],[aria-label],[placeholder]')) {
    for (const a of ['title', 'aria-label', 'placeholder']) {
      const v = el.getAttribute(a);
      if (v && !seen.has(v)) { seen.add(v); out.push(`@${a} <${el.tagName.toLowerCase()}> ${v}`); }
    }
  }
  return out;
}"""


def pages():
    """Every local page linked from featured.html, plus the four top pages."""
    html = (ROOT / "featured.html").read_text(encoding="utf-8")
    links = ["/index.html", "/notes.html", "/featured.html", "/contact.html"]
    for href in re.findall(r'href="(/?featured/[^"#?]+)"', html):
        path = "/" + href.lstrip("/")
        if path.endswith("/"):
            path += "index.html"
        if path not in links and (ROOT / path.lstrip("/")).exists():
            links.append(path)
    return links


def main(browser, base, only):
    r = Report("smoke")
    dump = os.environ.get("E2E_DUMP_TEXT") == "1"
    texts: dict[str, list[str]] = {}
    for mode, (w, h, scheme) in MODES.items():
        if only and mode not in only:
            continue
        ctx = browser.new_context(viewport={"width": w, "height": h}, color_scheme=scheme)
        # Keep connect dialogs from covering the pages: pretend the visitor chose "not now".
        ctx.add_init_script("try { localStorage.setItem('werewolf.prefs.v3', JSON.stringify({ agents: 'bot' })); } catch (e) {}")
        for path in pages():
            page = ctx.new_page()
            watch = Watch(page, ignore=IGNORE)
            try:
                page.goto(base + path, wait_until="load", timeout=45000)
                page.wait_for_timeout(1500)
                ov = overflow(page)
                ok = not watch.errors and ov <= 1
                r.check(f"{mode} {path}", ok, "; ".join(watch.errors[:2]) + (f" overflow {ov}px" if ov > 1 else ""))
                if dump and mode == "light":
                    texts[path] = page.evaluate(SMALL_TEXT_JS)
            except Exception as e:
                r.check(f"{mode} {path}", False, str(e)[:200])
            page.close()
        ctx.close()
    if dump:
        lines = []
        for path, items in texts.items():
            lines += [f"\n## {path}", *items]
        (OUT / "small-text.md").write_text("\n".join(lines), encoding="utf-8")
        print(f"small print written to {OUT / 'small-text.md'}")
    return r.summary()


if __name__ == "__main__":
    run(main)
