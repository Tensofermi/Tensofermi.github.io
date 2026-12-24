"""Project Tracker: drawing, editing from the chart, the inspector and the source, the board, and the agent.

    python track.py                        # all tests against a local server (the agent is mocked)
    python track.py --only agent_live      # the agent against a real model (needs DEEPSEEK_API_KEY)

Each test starts from a fresh browser context, so it begins with the sample project.
"""
from __future__ import annotations

import json
import os
import re

from harness import Report, Watch, overflow, run, seed_connection

PAGE = "/featured/tools/track/index.html"


def open_page(browser, base, viewport=None, theme="light", init=None):
    ctx = browser.new_context(viewport=viewport or {"width": 1440, "height": 900}, accept_downloads=True)
    ctx.add_init_script(f"localStorage.setItem('site-theme', '{theme}')")
    if init:
        init(ctx)
    page = ctx.new_page()
    watch = Watch(page)
    page.goto(base + PAGE)
    page.wait_for_function("window.__track && window.__track.state.doc")
    page.wait_for_timeout(200)
    return page, watch


def text(page):
    return page.evaluate("window.__track.state.text")


def line_of(page, ident):
    return next((l for l in text(page).split("\n") if re.match(rf"^\w+ {re.escape(ident)}( |$)", l)), "")


def item(page, ident):
    return page.evaluate("id => { const n = window.__track.state.doc.byId.get(id); return n && { s: n.s, e: n.e, state: n.state, lane: n.lane, title: n.title }; }", ident)


def drag(page, selector, dx):
    box = page.locator(selector).bounding_box()
    x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    for i in range(1, 9):
        page.mouse.move(x + dx * i / 8, y)
    page.mouse.up()
    page.wait_for_timeout(150)


def test_render(browser, base, r: Report):
    page, watch = open_page(browser, base)
    doc = page.evaluate("(() => { const d = window.__track.state.doc; return { nodes: d.nodes.length, events: d.events.length, lanes: d.lanes.length, diags: d.diags.filter(x => x.level !== 'info').length }; })()")
    r.check("sample parses cleanly", doc["diags"] == 0, doc)
    r.check("every step and milestone is drawn", page.locator(".tk-item").count() == doc["nodes"], page.locator(".tk-item").count())
    r.check("every event is drawn", page.locator(".tk-ev").count() == doc["events"])
    r.check("every lane has a label", page.locator(".tk-lane-label[data-id]").count() == doc["lanes"])
    r.check("dependency arrows are drawn", page.locator(".tk-edge").count() >= 12, page.locator(".tk-edge").count())
    r.check("blocked step is hatched and flagged", page.locator('.tk-item[data-id="sync"].st-blocked .tk-blk').count() == 1)
    r.check("slip shows on the bar", "+5d" in page.locator('.tk-item[data-id="sync"] .tk-label').text_content())
    r.check("dropped lane is greyed", page.locator('.tk-lane-label.ls-dropped').count() == 1)
    r.check("summary strip reports the finish slip", "+3 d" in page.locator("#strip").inner_text(), page.locator("#strip").inner_text())
    r.check("today is in view", page.evaluate("(() => { const s = document.querySelector('.tk-scroll'); const t = document.querySelector('.tk-today').getBoundingClientRect(); const b = s.getBoundingClientRect(); return t.left > b.left + 190 && t.left < b.right; })()"))
    page.click('.tk-ev[data-id="northwind"]')
    r.check("selecting an event highlights what it hit", page.locator(".tk-hit").count() >= 2, page.locator(".tk-hit").count())
    page.click('[data-zoom="8"]')
    r.check("month zoom narrows the chart", page.evaluate("window.__track.state.dayW") == 8)
    page.click('[data-zoom="22"]')
    r.check("no errors", not watch.errors, watch.errors)
    page.context.close()


def test_chart_edits(browser, base, r: Report):
    page, watch = open_page(browser, base)
    before = item(page, "perf")
    drag(page, '.tk-item[data-id="perf"] .tk-bar', 2 * 22)
    r.check("dragging a follower adds waiting time", "after=sync+2" in line_of(page, "perf"), line_of(page, "perf"))
    r.check("…and moves it two days", item(page, "perf")["s"] == before["s"] + 2)
    r.check("…and moves what waits for it", item(page, "store")["s"] >= before["e"] + 2)
    drag(page, '.tk-item[data-id="spec"] .tk-bar', -22)
    r.check("dragging a dated step rewrites start and records the plan", "start=2026-11-30" in line_of(page, "spec") and "plan=2026-12-01..2026-12-04" in line_of(page, "spec"), line_of(page, "spec"))
    handle = page.locator('.tk-item[data-id="launch"] .tk-handle')
    box = handle.bounding_box()
    page.mouse.move(box["x"] + 5, box["y"] + 10)
    page.mouse.down()
    for i in range(1, 6):
        page.mouse.move(box["x"] + 5 + 22 * i / 5, box["y"] + 10)
    page.mouse.up()
    page.wait_for_timeout(150)
    r.check("dragging the right edge stretches a step", "days=5" in line_of(page, "launch") and "plan=" in line_of(page, "launch"), line_of(page, "launch"))
    page.click('.tk-item[data-id="perf"] .tk-bar')
    r.check("a click selects", page.locator("#pane-details .tk-title").input_value() == "Load test")
    page.keyboard.press("Escape")
    page.keyboard.press("Control+z")
    page.keyboard.press("Control+z")
    page.keyboard.press("Control+z")
    r.check("undo three times restores the sample", "after=sync days=3" in line_of(page, "perf") and "start=2026-12-01" in line_of(page, "spec"), line_of(page, "perf"))
    page.keyboard.press("Control+Shift+z")
    r.check("redo", "after=sync+2" in line_of(page, "perf"))
    r.check("no errors", not watch.errors, watch.errors)
    page.context.close()


def test_inspector(browser, base, r: Report):
    page, watch = open_page(browser, base)
    page.click('.tk-item[data-id="sync"] .tk-bar')
    title = page.locator("#pane-details .tk-title")
    title.fill("Sync engine v2")
    title.press("Enter")
    page.wait_for_timeout(100)
    r.check("title edit writes one line", line_of(page, "sync").startswith('step sync "Sync engine v2" after=auth'), line_of(page, "sync"))
    page.click('[data-set="pri"][data-v="P0"]')
    r.check("priority swap", "pri=P0" in line_of(page, "sync"))
    page.fill("#new-block", "Waiting for staging")
    page.click('[data-act="block-add"]')
    blocks = [l for l in text(page).split("\n") if l.startswith("block ") and "on=sync" in l]
    r.check("blocker added after the step's other blockers", len(blocks) == 2 and blocks[0].startswith("block ci ") and "since=2026-12-24" in blocks[-1], blocks)
    page.locator('[data-act="resolve"]').first.click()
    r.check("resolve sets until", "until=2026-12-24" in line_of(page, "ci"), line_of(page, "ci"))
    page.locator('[data-act="resolve"]').first.click()
    r.check("with both resolved the step is doing again", item(page, "sync")["state"] == "doing")
    page.fill("#delay-n", "3")
    page.click('[data-act="delay"]')
    r.check("delay keeps following auth", "after=auth+3" in line_of(page, "sync"), line_of(page, "sync"))
    page.click('[data-act="next"]')
    new_id = page.evaluate("window.__track.state.sel")
    r.check("next step follows the selected one", f"lane=core after=sync days=3" in line_of(page, new_id), line_of(page, new_id))
    page.keyboard.type("Hardening")
    page.keyboard.press("Enter")
    r.check("new step's title is focused and saved", 'step %s "Hardening"' % new_id in text(page), line_of(page, new_id))
    page.click('[data-act="branch"]')
    lanes = [l for l in text(page).split("\n") if l.startswith("lane ")]
    sel = page.evaluate("window.__track.state.sel")
    r.check("branch makes a lane and a step that waits for the source", len(lanes) == 7 and f"after={new_id}" in line_of(page, sel), (lanes[-1], line_of(page, sel)))
    page.keyboard.press("Enter")
    page.click('.tk-item[data-id="store"] .tk-bar')
    page.click("#add-event")
    ev = page.evaluate("window.__track.state.sel")
    r.check("event logged today against the selection", "date=2026-12-24 kind=change hits=store" in line_of(page, ev), line_of(page, ev))
    page.click('[data-set="kind"][data-v="incident"]')
    r.check("event kind", "kind=incident" in line_of(page, ev))
    page.click('.tk-item[data-id="offline"] .tk-bar')
    page.once("dialog", lambda d: d.accept())
    page.click('#pane-details [data-act="delete"]')
    r.check("delete keeps the chain: store now waits for ui and auth", re.search(r"after=perf,ui,auth|after=ui,auth,perf|after=perf,ui,auth", line_of(page, "store")) is not None or ("ui" in line_of(page, "store") and "auth" in line_of(page, "store")), line_of(page, "store"))
    r.check("delete removed the hit from events", " hits=sso " in line_of(page, "northwind"), line_of(page, "northwind"))
    page.reload()
    page.wait_for_function("window.__track && window.__track.state.doc")
    r.check("changes survive a reload", 'step sync "Sync engine v2"' in text(page))
    r.check("no errors", not watch.errors, watch.errors)
    page.context.close()


def test_source(browser, base, r: Report):
    page, watch = open_page(browser, base)
    page.click('[data-tab="source"]')
    page.evaluate("""() => { const ta = document.querySelector('#ed-text'); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }""")
    page.keyboard.type('\nstep extra "Extra work" lane=release after=ga days=2')
    page.wait_for_timeout(450)
    r.check("typing in the source draws the new step", page.locator('.tk-item[data-id="extra"]').count() == 1)
    r.check("highlight layer matches the text", page.evaluate("document.querySelector('#ed-hl').children.length === document.querySelector('#ed-text').value.split('\\n').length"))
    page.keyboard.type('\nstep bad "Bad" after=nope')
    page.wait_for_timeout(450)
    r.check("a broken reference is reported, the rest still draws", page.locator("#diag-badge").is_visible() and page.locator('.tk-item[data-id="bad"]').count() == 1, page.locator("#diags").inner_text()[:200])
    page.locator("#diags button.error").first.click()
    r.check("clicking a problem selects that line's item", page.evaluate("window.__track.state.sel") == "bad")
    page.click('.tk-item[data-id="sync"] .tk-bar')
    r.check("selecting in the chart marks the line in the source", page.locator("#ed-hl .ln.sel").inner_text().startswith("step sync"))
    page.locator("#ed-hl .ln").nth(7).scroll_into_view_if_needed()
    box = page.locator("#ed-hl .ln").nth(7).bounding_box()
    page.mouse.click(box["x"] + 60, box["y"] + 6)
    r.check("clicking a source line selects its item", page.evaluate("window.__track.state.sel") == "spec", page.evaluate("window.__track.state.sel"))
    r.check("no errors", not watch.errors, watch.errors)
    page.context.close()


def test_board(browser, base, r: Report):
    page, watch = open_page(browser, base)
    page.click('[data-view="board"]')
    r.check("four columns", page.locator(".tk-col").count() == 4)
    r.check("blocked column holds the blocked step", page.locator('.tk-col[data-col="blocked"] .tk-card').count() == 1)
    page.drag_and_drop('.tk-card[data-goto="perf"]', '.tk-col[data-col="doing"]')
    page.wait_for_timeout(150)
    r.check("dragging a card changes its status", "status=doing" in line_of(page, "perf"), line_of(page, "perf"))
    page.drag_and_drop('.tk-card[data-goto="sync"]', '.tk-col[data-col="doing"]')
    r.check("a blocked card cannot leave while blocked", item(page, "sync")["state"] == "blocked" and page.evaluate("window.__track.state.sel") == "ci")
    with page.expect_download() as dl:
        page.click("#doc-menu summary")
        page.click('[data-act="json"]')
    data = json.loads(open(dl.value.path()).read())
    r.check("resolved JSON download", data["format"] == "project-track/1" and data["finish"] == "2027-01-02", data.get("finish"))
    with page.expect_download() as dl:
        page.click("#doc-menu summary")
        page.click('[data-act="export"]')
    r.check(".track download is the source", open(dl.value.path()).read() == text(page))
    r.check("no errors", not watch.errors, watch.errors)
    page.context.close()


def mock_reply(plan: str) -> str:
    fixed = re.sub(r"^(block ci .*)$", r"\1 until=2026-12-24", plan, flags=re.M)
    return "CI is fixed: the blocker is resolved today.\n```track\n" + fixed.rstrip() + "\n```"


def test_agent(browser, base, r: Report):
    seen = {}
    page, watch = open_page(browser, base, init=lambda ctx: seed_connection(ctx, key="sk-test-not-real"))

    def handle(route):
        body = json.loads(route.request.post_data or "{}")
        seen["body"] = body
        user = body["messages"][-1]["content"]
        plan = user.split("```track\n", 1)[1].split("\n```", 1)[0]
        route.fulfill(status=200, content_type="application/json", body=json.dumps({
            "id": "x", "model": "deepseek-flash", "choices": [{"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": mock_reply(plan)}}],
            "usage": {"prompt_tokens": 3000, "completion_tokens": 900, "total_tokens": 3900}}))
    page.route("https://api.deepseek.com/**", handle)
    page.click('[data-tab="agent"]')
    page.wait_for_selector("#agent-connect")
    r.check("shows the saved connection", "DeepSeek" in page.locator("#agent-conn").inner_text(), page.locator("#agent-conn").inner_text())
    page.fill("#agent-input", "CI is working again since today.")
    page.click("#agent-send")
    page.wait_for_selector("#agent-apply", timeout=15000)
    system = seen["body"]["messages"][0]["content"]
    r.check("the prompt carries the format and its rules", "Rules for agents" in system and "```track" in system)
    r.check("diff shows exactly one changed line", page.locator(".tk-diff .add").count() == 1 and page.locator(".tk-diff .del").count() == 1)
    page.click("#agent-apply")
    r.check("applied", "until=2026-12-24" in line_of(page, "ci") and item(page, "sync")["state"] == "doing")
    page.keyboard.press("Control+z")
    r.check("undo reverts the agent's edit", "until=" not in line_of(page, "ci"))
    r.check("no errors", not watch.errors, watch.errors)
    page.context.close()


def test_agent_live(browser, base, r: Report):
    key = os.environ.get("DEEPSEEK_API_KEY", "").strip()
    if not key:
        r.check("DEEPSEEK_API_KEY is set", False, "skipped")
        return
    page, watch = open_page(browser, base, init=lambda ctx: seed_connection(ctx, key=key))
    page.click('[data-tab="agent"]')
    page.fill("#agent-input", "CI is working again since today. Store review was rejected because the privacy form is missing: add a blocker for it and 3 more days to the review.")
    page.click("#agent-send")
    page.wait_for_selector("#agent-apply, .tk-reply", timeout=240000)
    page.wait_for_function("!document.querySelector('#agent-send').disabled", timeout=240000)
    ok = page.locator("#agent-apply").count() == 1
    r.check("the model proposed a change", ok, page.locator("#agent-result").inner_text()[:300])
    if not ok:
        return
    page.click("#agent-apply")
    t = text(page)
    diags = page.evaluate("window.__track.state.doc.diags.filter(d => d.level === 'error').map(d => d.message)")
    r.check("result parses without errors", not diags, diags)
    r.check("CI blocker resolved", "until=" in line_of(page, "ci"), line_of(page, "ci"))
    store = [l for l in t.split("\n") if l.startswith("block ") and "on=store" in l]
    r.check("new blocker on the store review", len(store) == 1, store)
    r.check("store review is 3 days longer", item(page, "store")["e"] - item(page, "store")["s"] == 8, line_of(page, "store"))
    r.check("untouched lines kept", line_of(page, "spec") == 'step spec "API spec" start=2026-12-01 days=4 status=done owner=Lin')
    r.check("no errors", not watch.errors, watch.errors)
    page.context.close()


def test_layout(browser, base, r: Report):
    for name, vp, theme in [("dark", {"width": 1280, "height": 800}, "dark"), ("phone", {"width": 390, "height": 844}, "light")]:
        page, watch = open_page(browser, base, viewport=vp, theme=theme)
        r.check(f"{name}: no sideways scrolling", overflow(page) <= 0, overflow(page))
        page.click('[data-view="board"]')
        r.check(f"{name}: board has no sideways page scroll", overflow(page) <= 0, overflow(page))
        page.click('[data-view="timeline"]')
        page.click('[data-tab="source"]')
        r.check(f"{name}: source editor shows", page.locator("#ed-text").is_visible())
        page.click("#doc-menu summary")
        page.click('[data-act="format"]')
        page.wait_for_selector("#format-text table", timeout=5000)
        r.check(f"{name}: format reference opens", page.locator("#format-text table").count() >= 1)
        page.keyboard.press("Escape")
        r.check(f"{name}: no errors", not watch.errors, watch.errors)
        page.context.close()


TESTS = {"render": test_render, "chart": test_chart_edits, "inspector": test_inspector, "source": test_source,
         "board": test_board, "agent": test_agent, "layout": test_layout}
LIVE = {"agent_live": test_agent_live}


def main(browser, base, only):
    results = []
    for name, fn in {**TESTS, **LIVE}.items():
        if (only and name not in only) or (not only and name in LIVE):
            continue
        print(f"== {name}", flush=True)
        r = Report(name)
        try:
            fn(browser, base, r)
        except Exception as e:
            r.check("ran without an exception", False, str(e)[:400])
        results.append(r.summary())
    return all(results)


if __name__ == "__main__":
    run(main)
