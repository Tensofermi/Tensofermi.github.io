"""Shared helpers for the browser tests: a local static server, a Chromium launcher, error capture,
and a way to hand an API key to the pages without writing it anywhere.

The key is read from an environment variable and injected into each page's sessionStorage by an init
script, so it exists only in this process and the test browser's memory: never on disk, in a save,
an export or a screenshot.
"""
from __future__ import annotations

import contextlib
import functools
import http.server
import json
import os
import socket
import threading
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(os.environ.get("E2E_OUT", "/tmp/site-e2e"))


# --- static server -------------------------------------------------------------------------------
class _QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):  # keep test output readable
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


@contextlib.contextmanager
def site(base: str | None = None):
    """Yield a base URL: the given one (e.g. the live site), or a local server on the repo root."""
    if base:
        yield base.rstrip("/")
        return
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    handler = functools.partial(_QuietHandler, directory=str(ROOT))
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    try:
        yield f"http://127.0.0.1:{port}"
    finally:
        httpd.shutdown()


# --- browser -------------------------------------------------------------------------------------
def launch(p):
    """Chromium with optional extras for machines without system libraries (see tests/README.md)."""
    env = dict(os.environ)
    if os.environ.get("E2E_LD_LIBRARY_PATH"):
        env["LD_LIBRARY_PATH"] = os.environ["E2E_LD_LIBRARY_PATH"]
    args = ["--no-sandbox", "--disable-dev-shm-usage"] + os.environ.get("E2E_CHROMIUM_ARGS", "").split()
    return p.chromium.launch(args=[a for a in args if a], env=env)


class Watch:
    """Collects page errors, console errors and failed requests for one page."""

    def __init__(self, page, ignore=()):
        self.errors: list[str] = []
        self.ignore = ignore
        page.on("pageerror", lambda e: self._add("pageerror: " + str(e)))
        page.on("console", lambda m: m.type == "error" and self._add("console: " + m.text))
        page.on("response", lambda r: r.status >= 400 and self._add(f"HTTP {r.status} {r.url}"))
        page.on("requestfailed", lambda r: self._add(f"failed {r.url} {r.failure}"))

    def _add(self, text):
        if not any(i in text for i in self.ignore):
            self.errors.append(text[:300])


def overflow(page) -> int:
    return page.evaluate("document.documentElement.scrollWidth - innerWidth")


# --- connections ---------------------------------------------------------------------------------
def key_from_env(name="DEEPSEEK_API_KEY") -> str:
    key = os.environ.get(name, "").strip()
    if not key:
        raise SystemExit(f"Set {name} to run the live tests.")
    return key


def seed_connection(context, *, key: str, provider="deepseek", model="deepseek-flash", base_url="https://api.deepseek.com",
                    profile_id="e2e-deepseek"):
    """Every page in this context starts with one saved, active connection whose key is in sessionStorage."""
    profile = {"id": profile_id, "provider": provider, "baseUrl": base_url, "model": model, "label": "", "updatedAt": 0}
    script = (
        "(() => { try {"
        f"localStorage.setItem('llm.profiles.v1', {json.dumps(json.dumps([profile]))});"
        f"localStorage.setItem('llm.active.v1', {json.dumps(profile_id)});"
        f"sessionStorage.setItem('llm.key.' + {json.dumps(profile_id)}, {json.dumps(key)});"
        "} catch (e) {} })();"
    )
    context.add_init_script(script)
    return profile


def assert_no_key(text: str, key: str, where: str):
    assert key not in text, f"the API key leaked into {where}"


# --- results -------------------------------------------------------------------------------------
class Report:
    def __init__(self, name):
        self.name = name
        self.rows: list[tuple[str, bool, str]] = []
        self.started = time.time()

    def check(self, label, ok, detail=""):
        self.rows.append((label, bool(ok), str(detail)))
        print(("  PASS " if ok else "  FAIL ") + label + (f" — {detail}" if detail else ""), flush=True)
        return ok

    @property
    def ok(self):
        return all(r[1] for r in self.rows)

    def summary(self):
        bad = [r for r in self.rows if not r[1]]
        took = time.time() - self.started
        print(f"{self.name}: {len(self.rows) - len(bad)}/{len(self.rows)} checks passed in {took:.0f} s", flush=True)
        return not bad


def run(main):
    """Common entry point: parse --base, start the site and the browser, call main(browser, base)."""
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", help="test this URL instead of a local server, e.g. https://tensofermi.github.io")
    ap.add_argument("--only", help="comma-separated test names")
    args = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    with site(args.base) as base, sync_playwright() as p:
        browser = launch(p)
        try:
            ok = main(browser, base, set(filter(None, (args.only or "").split(","))))
        finally:
            browser.close()
    raise SystemExit(0 if ok else 1)
