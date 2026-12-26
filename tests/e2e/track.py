"""Project Tracker: the map, editing from the map and the panel, the source, projects, layouts.

    python track.py [--only render,panel,drag,connect,keys,arrows,source,projects,layout]

Each test starts from a fresh browser context, so it begins with the sample project.
"""
from __future__ import annotations

import re

from harness import Report, Watch, overflow, run

PAGE = "/featured/tools/track/index.html"


def open_page(browser, base, viewport=None, theme="light"):
    ctx = browser.new_context(viewport=viewport or {"width": 1440, "height": 900}, accept_downloads=True)
    ctx.add_init_script(f"localStorage.setItem('site-theme', '{theme}')")
    page = ctx.new_page()
    watch = Watch(page)
    page.goto(base + PAGE)
    page.wait_for_function("window.__track && window.__track.state.doc")
    page.wait_for_timeout(200)
    return page, watch


def text(page):
    return page.evaluate("window.__track.state.text")


def line(page, ident):
    return next((l for l in text(page).split("\n") if l.startswith(ident + ":")), "")


def sel(page):
    return page.evaluate("window.__track.state.sel")


def node(page, ident):
    return page.locator(f'.fl-node[data-id="{ident}"]')


def center(page, ident):
    b = node(page, ident).bounding_box()
    return b["x"] + b["width"] / 2, b["y"] + b["height"] / 2


def drag(page, x, y, x2, y2, steps=10):
    page.mouse.move(x, y)
    page.mouse.down()
    for i in range(1, steps + 1):
        page.mouse.move(x + (x2 - x) * i / steps, y + (y2 - y) * i / steps)
    page.mouse.up()
    page.wait_for_timeout(150)


def handle(page, ident):
    node(page, ident).hover()
    b = page.locator(f'.fl-node[data-id="{ident}"] .fl-handle').bounding_box()
    return b["x"] + b["width"] / 2, b["y"] + b["height"] / 2


def empty_spot(page):
    """A point on the map well below every step."""
    c = page.locator("#canvas").bounding_box()
    return c["x"] + c["width"] * 0.5, c["y"] + c["height"] - 110


def editor_selection(page):
    return page.evaluate("(() => { const t = document.querySelector('#ed-text'); return t.value.slice(t.selectionStart, t.selectionEnd); })()")


def test_render(browser, base, r: Report):
    page, watch = open_page(browser, base)
    d = page.evaluate("(() => { const d = window.__track.state.doc; return { nodes: d.nodes.length, edges: d.edges.length, labels: d.edges.filter(e => e.label).length, errors: d.errors.length }; })()")
    r.check("sample parses cleanly", d["errors"] == 0, d)
    r.check("every step is drawn", page.locator(".fl-node").count() == d["nodes"])
    r.check("every arrow is drawn", page.locator(".fl-edge:not(.temp)").count() == d["edges"], page.locator(".fl-edge:not(.temp)").count())
    r.check("arrow labels are drawn", page.locator(".fl-label").count() == d["labels"])
    r.check("status shows on the cards", "st-blocked" in node(page, "push").get_attribute("class") and "卡住" in node(page, "push").inner_text())
    r.check("a dropped plan stays on the map", "st-dropped" in node(page, "web").get_attribute("class"))
    r.check("arrows out of done steps are marked", page.locator(".fl-edge.walked").count() >= 3)
    legend = page.locator("#legend").inner_text().replace("\n", " ")
    r.check("legend counts", "进行中 2" in legend and "进度 25%" in legend, legend)
    r.check("overview lists doing and blocked", page.locator("#pane-details .tk-list li").count() >= 3)
    vis = page.evaluate("""(() => { const c = document.querySelector('#canvas').getBoundingClientRect();
      return [...document.querySelectorAll('.fl-node')].every(n => { const b = n.getBoundingClientRect(); return b.left >= c.left && b.right <= c.right && b.top >= c.top && b.bottom <= c.bottom; }); })()""")
    r.check("the whole map fits on first view", vis)
    k = page.evaluate("window.__track.state.view.k")
    page.click("#zoom-in")
    r.check("zoom in", page.evaluate("window.__track.state.view.k") > k)
    page.click("#zoom-fit")
    r.check("fit", abs(page.evaluate("window.__track.state.view.k") - k) < 0.01)
    r.check("no errors", not watch.errors, watch.errors)
    page.context.close()


def test_panel(browser, base, r: Report):
    page, watch = open_page(browser, base)
    node(page, "push").click()
    r.check("click selects", "sel" in node(page, "push").get_attribute("class"))
    r.check("panel shows the step", page.input_value('[data-f="title"]') == "推送通知")
    page.click('[data-status="done"]')
    r.check("status button changes one line", line(page, "push") == "push: 推送通知 [done]", line(page, "push"))
    page.fill('[data-f="title"]', "Push and email")
    r.check("title field changes the line", line(page, "push") == "push: Push and email [done]")
    r.check("card redraws", "Push and email" in node(page, "push").inner_text())
    page.fill('[data-f="note"]', "Approved on Dec 26.\nShipped.")
    r.check("note field writes indented lines", "push: Push and email [done]\n  Approved on Dec 26.\n  Shipped." in text(page))
    page.select_option('[data-f="connect"]', "launch")
    r.check("draw an arrow from the panel", "push -> launch" in text(page))
    page.click('.tk-chip[data-go="launch"] [data-unlink]')
    r.check("remove an arrow from the panel", "push -> launch" not in text(page))
    n0 = page.locator(".fl-node").count()
    page.click('[data-act="next"]')
    new = sel(page)["id"]
    r.check("next step adds a step and an arrow", page.locator(".fl-node").count() == n0 + 1 and f"push -> {new}" in text(page), new)
    r.check("its title is ready to type", page.evaluate("document.activeElement.dataset.f") == "title")
    page.keyboard.type("Email campaign")
    page.keyboard.press("Enter")
    r.check("typed title is saved", line(page, new).startswith(f"{new}: Email campaign"), line(page, new))
    node(page, "beta").click()
    page.click('#pane-details [data-act="delete"]')
    r.check("delete keeps the chain", "beta" not in page.evaluate("[...window.__track.state.doc.byId.keys()]") and "app -> store" in text(page))
    page.click("#undo")
    r.check("undo brings it back", "app -> beta -> store -> launch" in text(page))
    page.reload()
    page.wait_for_function("window.__track && window.__track.state.doc")
    r.check("survives a reload", "Email campaign" in text(page) and "Push and email" in text(page))
    r.check("no errors", not watch.errors, watch.errors)
    page.context.close()


def test_drag(browser, base, r: Report):
    page, watch = open_page(browser, base)
    before = node(page, "brief").bounding_box()
    x, y = center(page, "launch")
    drag(page, x, y, x, y + 120)
    r.check("a dragged step gets a place", re.fullmatch(r"launch: 正式上线 \[todo\] @-?\d+,-?\d+", line(page, "launch")), line(page, "launch"))
    r.check("the others get their places too, so nothing jumps", all("@" in line(page, i) for i in ["brief", "design", "api", "beta"]))
    after = node(page, "brief").bounding_box()
    r.check("the others stay where they were", abs(before["x"] - after["x"]) < 1 and abs(before["y"] - after["y"]) < 1)
    t0 = text(page)
    ly = line(page, "launch").split(",")[-1]
    x, y = center(page, "launch")
    drag(page, x, y, x + 60, y)
    changed = [l for l in text(page).split("\n") if l not in t0.split("\n")]
    r.check("a second drag changes only that line", len(changed) == 1 and changed[0].startswith("launch:") and changed[0].endswith("," + ly), changed)
    page.click("#tidy")
    places = lambda: len(re.findall(r" @-?\d+,-?\d+$", text(page), re.M))
    r.check("tidy up removes all places", places() == 0, places())
    page.click("#undo")
    r.check("undo tidy", places() == 9, places())
    t0 = text(page)
    node(page, "api").click()
    r.check("a click is not a drag", text(page) == t0)
    c = page.locator("#canvas").bounding_box()
    v0 = page.evaluate("window.__track.state.view.x")
    drag(page, c["x"] + 30, c["y"] + 30, c["x"] + 130, c["y"] + 30)
    r.check("dragging the background pans", abs(page.evaluate("window.__track.state.view.x") - v0 - 100) < 2 and text(page) == t0)
    r.check("no errors", not watch.errors, watch.errors)
    page.context.close()


def test_connect(browser, base, r: Report):
    page, watch = open_page(browser, base)
    hx, hy = handle(page, "web")
    tx, ty = center(page, "launch")
    drag(page, hx, hy, tx, ty)
    r.check("drag the dot to a step: an arrow", "web -> launch" in text(page))
    r.check("the new arrow is selected", (sel(page) or {}).get("type") == "edge")
    n0 = page.locator(".fl-node").count()
    hx, hy = handle(page, "launch")
    ex, ey = empty_spot(page)
    drag(page, hx, hy, ex, ey)
    new = (sel(page) or {}).get("id")
    r.check("drag the dot to an empty spot: a next step", page.locator(".fl-node").count() == n0 + 1 and f"launch -> {new}" in text(page), new)
    b = node(page, new).bounding_box()
    r.check("the new step is where it was dropped", abs(b["x"] - ex) < 40 and abs(b["y"] + b["height"] / 2 - ey) < 40, (b, ex, ey))
    page.keyboard.press("Escape")
    hx, hy = handle(page, "brief")
    drag(page, hx, hy, hx + 10, hy + 5)
    r.check("a tiny drag adds nothing", page.locator(".fl-node").count() == n0 + 1)
    r.check("no errors", not watch.errors, watch.errors)
    page.context.close()


def test_keys(browser, base, r: Report):
    page, watch = open_page(browser, base)
    n0 = page.locator(".fl-node").count()
    ex, ey = empty_spot(page)
    page.mouse.dblclick(ex, ey)
    page.wait_for_timeout(150)
    r.check("double-click adds a step there", page.locator(".fl-node").count() == n0 + 1)
    page.keyboard.type("Hotfix")
    page.keyboard.press("Enter")
    first = sel(page)["id"]
    r.check("and its title is typed", line(page, first).startswith(f"{first}: Hotfix [todo] @"), line(page, first))
    page.keyboard.press("Tab")
    nxt = sel(page)["id"]
    r.check("Tab adds the next step", nxt != first and f"{first} -> {nxt}" in text(page))
    page.keyboard.press("Enter")
    node(page, nxt).click()
    page.keyboard.press("Delete")
    r.check("Delete removes it", nxt not in text(page))
    page.keyboard.press("Control+z")
    r.check("Ctrl+Z undoes", f"{first} -> {nxt}" in text(page))
    page.keyboard.press("Control+Shift+z")
    r.check("Ctrl+Shift+Z redoes", nxt not in text(page))
    node(page, first).click()
    page.keyboard.press("4")
    r.check("4 marks it done", line(page, first).startswith(f"{first}: Hotfix [done]"), line(page, first))
    page.keyboard.press("3")
    r.check("3 marks it blocked", "[blocked]" in line(page, first) and page.locator(f'.fl-node[data-id="{first}"].st-blocked').count() == 1)
    page.keyboard.press("Escape")
    r.check("Escape clears the selection", sel(page) is None)
    page.keyboard.press("?")
    page.wait_for_selector("#help-text h2", timeout=5000)
    r.check("? opens the guide", page.evaluate("document.querySelector('#help-dialog').open"))
    page.keyboard.press("Escape")
    r.check("no errors", not watch.errors, watch.errors)
    page.context.close()


def test_arrows(browser, base, r: Report):
    page, watch = open_page(browser, base)
    page.click(".fl-label")
    r.check("click a label: its arrow", page.input_value('[data-f="label"]') == "审核需要")
    page.fill('[data-f="label"]', "for the review")
    r.check("label field changes the line", "push -> store: for the review" in text(page))
    page.click('[data-act="reverse"]')
    r.check("reverse", "store -> push: for the review" in text(page) and "push -> store" not in text(page))
    page.click('#pane-details [data-act="delete"]')
    r.check("delete an arrow", "store -> push" not in text(page) and page.locator(".fl-label").count() == 0)
    page.click("#undo")
    page.click("#undo")
    r.check("undo delete and reverse", "push -> store: for the review" in text(page))
    page.keyboard.press("Escape")
    hit = page.evaluate("""(() => { const p = document.querySelector('.fl-hit[data-from="app"][data-to="push"]');
      const m = p.getPointAtLength(p.getTotalLength() / 2), ctm = p.getScreenCTM(); return [m.x * ctm.a + ctm.e, m.y * ctm.d + ctm.f]; })()""")
    page.mouse.click(*hit)
    r.check("click an arrow: it is selected", sel(page) == {"type": "edge", "from": "app", "to": "push"}, sel(page))
    r.check("no errors", not watch.errors, watch.errors)
    page.context.close()


def test_source(browser, base, r: Report):
    page, watch = open_page(browser, base)
    page.click('[data-tab="source"]')
    r.check("source shows the text", page.input_value("#ed-text") == text(page))
    page.fill("#ed-text", text(page) + "\nqa: QA pass [doing]\nbeta -> qa\n")
    page.wait_for_timeout(100)
    r.check("typing draws at once", node(page, "qa").count() == 1 and "st-doing" in node(page, "qa").get_attribute("class"))
    page.fill("#ed-text", text(page) + "oops\n")
    page.wait_for_timeout(100)
    r.check("a bad line is listed", page.locator("#diags .error").count() == 1 and page.locator("#diag-badge").is_visible())
    r.check("the rest still draws", node(page, "qa").count() == 1)
    page.click("#diags .error")
    r.check("clicking the problem selects its line", editor_selection(page) == "oops", editor_selection(page))
    page.fill("#ed-text", text(page).replace("oops\n", ""))
    page.wait_for_timeout(100)
    r.check("problem gone", page.locator("#diags .ok").count() == 1)
    idx = text(page).index("push:") + 3
    page.evaluate(f"(() => {{ const t = document.querySelector('#ed-text'); t.focus(); t.setSelectionRange({idx}, {idx}); t.dispatchEvent(new MouseEvent('click', {{ bubbles: true }})); }})()")
    r.check("the caret on a step's line selects it", (sel(page) or {}).get("id") == "push")
    page.click('[data-tab="details"]')
    node(page, "app").click()
    page.click('[data-act="show-source"]')
    r.check("show in source selects its line", editor_selection(page).startswith("app: 开发 App"), editor_selection(page))
    r.check("no errors", not watch.errors, watch.errors)
    page.context.close()


def test_projects(browser, base, r: Report):
    page, watch = open_page(browser, base)
    page.once("dialog", lambda d: d.accept("Kitchen remodel"))
    page.click("#doc-menu summary")
    page.click('[data-act="new"]')
    page.wait_for_timeout(150)
    r.check("new project", text(page).startswith("# Kitchen remodel") and page.locator(".fl-node").count() == 1)
    r.check("listed in the project menu", page.locator("#doc-select option").count() == 2)
    page.fill('[data-f="project-title"]', "Kitchen")
    r.check("rename from the overview", text(page).startswith("# Kitchen\n") and "Kitchen" in page.locator("#doc-select").inner_text())
    with page.expect_download() as dl:
        page.click("#doc-menu summary")
        page.click('[data-act="export"]')
    r.check("download .track", dl.value.suggested_filename == "kitchen.track", dl.value.suggested_filename)
    page.select_option("#doc-select", index=1)
    r.check("switch back to the sample", "# 手机 App 1.0" in text(page))
    page.reload()
    page.wait_for_function("window.__track && window.__track.state.doc")
    r.check("projects are kept", page.locator("#doc-select option").count() == 2)
    page.once("dialog", lambda d: d.accept())
    page.click("#doc-menu summary")
    page.click('[data-act="delete"]')
    page.wait_for_timeout(150)
    r.check("delete a project", page.locator("#doc-select option").count() == 1)
    page.click("#help-btn")
    page.wait_for_selector("#help-text h2", timeout=5000)
    r.check("help button opens the guide", "三分钟上手" in page.inner_text("#help-text") and page.locator("#help-foot").is_hidden())
    page.click('[data-help="agent"]')
    page.wait_for_function("document.querySelector('#help-text').textContent.includes('解析规则')", timeout=5000)
    r.check("agent guide tab", page.locator("#help-text table").count() >= 4 and page.locator("#help-foot").is_visible())
    page.keyboard.press("Escape")
    page.click('[data-tab="source"]')
    page.click('#pane-source [data-act="agent-guide"]')
    page.wait_for_function("document.querySelector('#help-dialog').open && document.querySelector('#help-dialog').dataset.which === 'agent'", timeout=5000)
    r.check("source pane opens the agent guide", True)
    page.keyboard.press("Escape")
    page.click('[data-tab="details"]')
    page.click('#pane-details [data-act="help"]')
    page.wait_for_function("document.querySelector('#help-dialog').open && document.querySelector('#help-dialog').dataset.which === 'guide'", timeout=5000)
    r.check("overview links to the guide", True)
    page.keyboard.press("Escape")
    r.check("no errors", not watch.errors, watch.errors)
    page.context.close()


def test_layout(browser, base, r: Report):
    for name, vp, theme in [("dark", {"width": 1280, "height": 800}, "dark"), ("phone", {"width": 390, "height": 844}, "light")]:
        page, watch = open_page(browser, base, viewport=vp, theme=theme)
        r.check(f"{name}: no sideways scrolling", overflow(page) <= 0, overflow(page))
        h = page.locator(".tk-toolbar").bounding_box()["height"]
        r.check(f"{name}: toolbar is one row", h < 60, h)
        k = page.evaluate("window.__track.state.view.k")
        r.check(f"{name}: readable zoom", k >= 0.5, k)
        if name == "phone":
            vis = page.evaluate("""(() => { const c = document.querySelector('#canvas').getBoundingClientRect();
              return [...document.querySelectorAll('.fl-node.st-doing, .fl-node.st-blocked')].some(n => { const b = n.getBoundingClientRect(); return b.left >= c.left && b.right <= c.right; }); })()""")
            r.check("phone: opens on the work in progress", vis)
        page.click('[data-tab="source"]')
        r.check(f"{name}: source editor shows", page.locator("#ed-text").is_visible())
        r.check(f"{name}: no errors", not watch.errors, watch.errors)
        page.context.close()


TESTS = {"render": test_render, "panel": test_panel, "drag": test_drag, "connect": test_connect, "keys": test_keys,
         "arrows": test_arrows, "source": test_source, "projects": test_projects, "layout": test_layout}


def main(browser, base, only):
    results = []
    for name, fn in TESTS.items():
        if only and name not in only:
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
