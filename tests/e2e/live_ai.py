"""Live tests of the AI pages with a real DeepSeek key.

    DEEPSEEK_API_KEY=sk-... python tests/e2e/live_ai.py [--base URL] [--only connect,werewolf,...]

Each test drives the real page in Chromium against the real API and checks what a user would see.
They cost a little: a 6-seat Werewolf game is roughly 60–120 calls on deepseek-flash.
"""
from __future__ import annotations

import json
import re
import time

from harness import OUT, Report, Watch, assert_no_key, key_from_env, overflow, run, seed_connection

MODEL = "deepseek-flash"
CJK = re.compile(r"[\u4e00-\u9fff]")


def storage_dump(page):
    return page.evaluate("JSON.stringify({ local: {...localStorage}, session: {...sessionStorage} })")


# --- connect dialog --------------------------------------------------------------------------------
def test_connect(browser, base, key, r: Report):
    """A first visit opens the Chinese connect dialog; list models, test, save; the key stays in this tab."""
    ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    page = ctx.new_page()
    w = Watch(page)
    page.goto(base + "/featured/werewolf/")
    dialog = page.locator("dialog.llm-dialog")
    dialog.wait_for(timeout=15000)
    r.check("connect dialog opens on first visit", dialog.is_visible())
    r.check("dialog is in Chinese on the Werewolf page", "连接模型" in dialog.inner_text(), dialog.locator("h2").inner_text())
    page.select_option("#llm-provider", "deepseek")
    page.fill("#llm-key", key)
    dialog.get_by_role("button", name="拉取列表").click()
    page.wait_for_function("document.querySelector('.llm-status')?.dataset.tone", timeout=30000)
    status = page.locator(".llm-status").inner_text()
    r.check("model list loads from DeepSeek", "共有" in status, status)
    options = page.eval_on_selector_all("#llm-models option", "els => els.map(e => e.value)")
    r.check(f"list contains {MODEL}", MODEL in options, ", ".join(options))
    page.fill("#llm-model", MODEL)
    dialog.get_by_role("button", name="测试").click()
    page.wait_for_function("['good','bad'].includes(document.querySelector('.llm-status')?.dataset.tone) && !document.querySelector('.llm-status').textContent.includes('正在')", timeout=60000)
    status = page.locator(".llm-status").inner_text()
    r.check("test message gets an answer", "已连接" in status, status)
    dialog.get_by_role("button", name="保存并使用").click()
    dialog.wait_for(state="detached", timeout=5000)
    dump = json.loads(storage_dump(page))
    local_text = json.dumps(dump["local"])
    r.check("connection saved", MODEL in local_text)
    r.check("key is not in localStorage", key not in local_text)
    r.check("key is in sessionStorage", key in json.dumps(dump["session"]))
    r.check("setup shows the connection", MODEL in page.locator("#conn-line").inner_text(), page.locator("#conn-line").inner_text())
    r.check("no page errors", not w.errors, w.errors[:3])
    ctx.close()


# --- werewolf ----------------------------------------------------------------------------------------
def test_werewolf(browser, base, key, r: Report, size=9):
    """A whole all-AI game on deepseek-flash: finishes, speaks Chinese, no fallbacks or leaks."""
    ctx = browser.new_context(viewport={"width": 1400, "height": 950}, accept_downloads=True)
    seed_connection(ctx, key=key, model=MODEL)
    page = ctx.new_page()
    w = Watch(page)
    page.goto(base + "/featured/werewolf/")
    page.locator("#start").wait_for()
    r.check("no connect dialog when a connection is ready", page.locator("dialog.llm-dialog").count() == 0)
    page.click("[data-mode=watch]")
    page.click(f"[data-size='{size}']")
    page.click("[data-agents=model]")
    page.click("#start")
    page.locator("#game").wait_for()
    page.select_option("#speed", "fast")
    t0 = time.time()
    retries = 0
    last = ""
    while time.time() - t0 < 1800:
        status = page.locator("#status-main").inner_text()
        if "获胜" in status:
            break
        if page.locator("#trouble").is_visible():
            text = page.locator("#trouble-text").inner_text()
            r.check(f"model error during the game (retry {retries + 1})", False, text)
            retries += 1
            if retries > 3:
                break
            page.click("#trouble-retry")
        line = status + " · " + page.locator("#status-sub").inner_text()
        if line != last:
            print(f"    [{time.time() - t0:5.0f}s] {line}", flush=True)
            last = line
        time.sleep(3)
    took = time.time() - t0
    final = page.locator("#status-main").inner_text()
    r.check("game finishes", "获胜" in final, f"{final} after {took:.0f} s")
    speeches = page.eval_on_selector_all(".ww-say:not(.is-draft) .ww-say-text", "els => els.map(e => e.textContent)")
    spoken = [s for s in speeches if s and s != "（过）"]
    zh = [s for s in spoken if len(CJK.findall(s)) >= max(4, len(s) // 4)]
    r.check("speeches are Chinese", spoken and len(zh) == len(spoken), f"{len(zh)}/{len(spoken)} Chinese; e.g. {spoken[:1]}")
    english = [s for s in spoken if re.search(r"\b(the|and|vote|wolf|seer)\b", s, re.I)]
    r.check("no English in speeches", not english, english[:2])
    caption = page.locator("#stats caption").inner_text() if page.locator("#stats caption").count() else ""
    cells = page.eval_on_selector_all("#stats tbody tr td", "els => els.map(e => e.textContent)")
    r.check("usage table shows calls", "次调用" in caption, caption)
    fallbacks = int(cells[5]) if len(cells) > 5 and cells[5].isdigit() else -1
    calls = int(cells[1]) if len(cells) > 1 and cells[1].isdigit() else 0
    r.check("model replies parse (fallbacks ≤ 3% of calls)", 0 <= fallbacks <= max(1, calls * 0.03), f"{fallbacks} fallbacks in {calls} calls")
    notes = page.eval_on_selector_all(".ww-note", "els => els.length")
    r.check("private notes are revealed at the end", notes > 0, f"{notes} note blocks")
    with page.expect_download() as d:
        page.click("#export-json")
    exported = open(d.value.path(), encoding="utf-8").read()
    with page.expect_download() as d2:
        page.click("#export-md")
    md = open(d2.value.path(), encoding="utf-8").read()
    r.check("exports have no key", key not in exported and key not in md)
    r.check("Markdown export is Chinese", "人局" in md and "身份" in md, md[:60])
    data = json.loads(exported)
    (OUT / f"werewolf-{size}.json").write_text(exported, encoding="utf-8")
    r.check("JSON export carries the trace", len(data.get("trace", [])) > 10, f"{len(data.get('trace', []))} trace rows")
    for t in data.get("trace", []):
        if t.get("fallback"):
            print(f"    fallback at {t.get('when')} seat {t.get('seat')}: {t.get('fallback')}")
    saved = json.loads(storage_dump(page))
    assert_no_key(json.dumps(saved["local"]), key, "localStorage (game save)")
    r.check("no page errors", not w.errors, w.errors[:3])
    page.screenshot(path=str(OUT / "werewolf-final.png"), full_page=False)
    print(f"    usage: {caption}; {took:.0f} s")
    ctx.close()


def test_werewolf_human(browser, base, key, r: Report):
    """Play seat 1 against the model: speak and vote when asked; the model answers in Chinese."""
    ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    seed_connection(ctx, key=key, model=MODEL)
    page = ctx.new_page()
    w = Watch(page)
    page.goto(base + "/featured/werewolf/")
    page.click("[data-mode=play]")
    page.click("[data-size='6']")
    page.click("[data-agents=model]")
    page.select_option("#role", "villager")
    page.click("#start")
    page.locator("#game").wait_for()
    page.select_option("#speed", "fast")
    acted = {"speak": 0, "vote": 0}
    t0 = time.time()
    while time.time() - t0 < 900 and (acted["speak"] < 1 or acted["vote"] < 1):
        if page.locator("#trouble").is_visible():
            r.check("no model error", False, page.locator("#trouble-text").inner_text())
            break
        if "获胜" in page.locator("#status-main").inner_text():
            break
        if page.locator("#turn").is_visible():
            title = page.locator("#turn-title").inner_text()
            if page.locator("#speech-form").is_visible():
                page.fill("#speech", "我是村民。我觉得前面发言最少的人最可疑，大家注意一下票型。")
                page.click("#speech-form button[type=submit]")
                acted["speak"] += 1
                print("    spoke:", title, flush=True)
            elif page.locator("#choice").is_visible():
                page.locator("#choices button").first.click()
                page.click("#choice-ok")
                acted["vote"] += 1
                print("    chose:", title, flush=True)
        time.sleep(1.5)
    r.check("the human seat gets a speech turn", acted["speak"] >= 1)
    r.check("the human seat gets a vote", acted["vote"] >= 1)
    mine = page.eval_on_selector_all(".ww-say", "els => els.filter(e => e.querySelector('b')?.textContent === '你').length")
    r.check("your speech appears in the record as 你", mine >= 1)
    r.check("your role card is shown", "村民" in page.locator("#you").inner_text())
    r.check("no page errors", not w.errors, w.errors[:3])
    r.check("no horizontal overflow", overflow(page) <= 0)
    ctx.close()


# --- chat ---------------------------------------------------------------------------------------------
TOOLS_PREF = "localStorage.setItem('trajectory-lab:tools', JSON.stringify({ mode: 'automatic', enabled: ['add_numbers', 'date_difference'] }))"
ATIF_DIR = OUT / "atif"


def wait_chat_idle(page, timeout=120):
    page.wait_for_function("!document.querySelector('.wb-msg-assistant.is-live') && !document.querySelector('#stop:not([hidden]):not([disabled])')", timeout=timeout * 1000)


def send_chat(page, text, timeout=180):
    """Send a message and wait for a new, finished assistant reply."""
    before = page.locator(".wb-msg-assistant").count()
    page.fill("#input", text)
    page.click("#send")
    page.wait_for_function(f"document.querySelectorAll('.wb-msg-assistant').length > {before}", timeout=20000)
    wait_chat_idle(page, timeout)


def last_answer(page):
    return page.locator(".wb-msg-assistant").last


def test_chat(browser, base, key, r: Report):
    """Send, stream, regenerate into a branch, call a browser tool, export ATIF, reload, open in Slate."""
    ctx = browser.new_context(viewport={"width": 1280, "height": 900}, accept_downloads=True)
    seed_connection(ctx, key=key, model=MODEL)
    ctx.add_init_script(f"(() => {{ try {{ if (!localStorage.getItem('trajectory-lab:tools')) {TOOLS_PREF}; }} catch (e) {{}} }})();")
    page = ctx.new_page()
    w = Watch(page)
    page.goto(base + "/featured/tools/chat/")
    page.locator("#input").wait_for()
    r.check("no connect dialog when a connection is ready", page.locator("dialog.llm-dialog").count() == 0)
    send_chat(page, "用一句话介绍蒙特卡洛方法。")
    a1 = last_answer(page)
    text1 = a1.locator(".wb-md").inner_text()
    meta = a1.locator(".wb-meta").inner_text()
    r.check("answer streams in", len(text1) > 10 and CJK.search(text1), text1[:60])
    r.check("meta shows model and usage", MODEL in meta and " in " in meta and " out" in meta, meta)
    a1.get_by_role("button", name="Regenerate").click()
    page.wait_for_function("[...document.querySelectorAll('.wb-sibs span')].some(s => s.textContent.trim() === '2 / 2')", timeout=20000)
    wait_chat_idle(page)
    sibs = last_answer(page).locator(".wb-sibs span").inner_text() if last_answer(page).locator(".wb-sibs").count() else ""
    r.check("regenerate makes a second branch", sibs.strip() == "2 / 2", sibs)
    send_chat(page, "请用计算器工具计算 123456 乘以 789，并告诉我结果。")
    a3 = last_answer(page)
    tool_summary = a3.locator(".wb-tool summary").all_inner_texts()
    r.check("the model calls the calculator", any("add_numbers" in t and "returned" in t for t in tool_summary), tool_summary)
    answer = a3.locator(".wb-md").inner_text().replace(",", "").replace("，", "")
    r.check("the tool result reaches the answer", "97406784" in answer, answer[:80])
    page.click("#more")
    with page.expect_download() as d:
        page.click("#export-atif")
    ATIF_DIR.mkdir(parents=True, exist_ok=True)
    atif_path = ATIF_DIR / "chat.json"
    d.value.save_as(str(atif_path))
    raw = atif_path.read_text(encoding="utf-8")
    assert_no_key(raw, key, "the Chat ATIF export")
    atif = json.loads(raw)
    steps = atif.get("steps", [])
    r.check("ATIF export is well formed", atif.get("schema_version", "").startswith("ATIF") and len(steps) >= 4, f"{atif.get('schema_version')} · {len(steps)} steps")
    r.check("ATIF keeps the tool call", any(s.get("tool_calls") for s in steps))
    page.reload()
    page.locator(".wb-msg-assistant").first.wait_for(timeout=10000)
    r.check("conversation survives a reload", page.locator(".wb-msg-assistant").count() >= 2)
    r.check("no page errors", not w.errors, w.errors[:3])
    page.click("#more")
    page.click("#open-slate")
    page.wait_for_url("**/trajectory-lab/**", timeout=10000)
    page.wait_for_function("document.querySelector('#messages')?.value.includes('97406784') || document.querySelector('#messages')?.value.includes('123456')", timeout=15000)
    r.check("Open in Slate carries the messages", True)
    ctx.close()


# --- browser tools --------------------------------------------------------------------------------------
TOOL_CASES = {
    "add_numbers": ({"a": 2, "b": 10, "operation": "power"}, "1024"),
    "convert_units": ({"value": 100, "from": "C", "to": "F"}, "212"),
    "current_time": ({"timezone": "Asia/Shanghai"}, "Asia/Shanghai"),
    "date_difference": ({"start_date": "2024-02-28", "end_date": "2024-03-01"}, "2"),
    "text_stats": ({"text": "你好 world"}, "characters"),
    "inspect_json": ({"json": "{\"a\":[1,2]}"}, "object"),
    "roll_dice": ({"count": 2, "sides": 6}, "rolls"),
    "web_search": ({"query": "Monte Carlo method", "limit": 2}, "http"),
    "search_publications": ({"query": "Finite-size scaling of the high-dimensional Ising model", "limit": 2}, "10."),
    "convert_currency": ({"amount": 100, "from": "USD", "to": "CNY"}, "CNY"),
    "wiki_search": ({"query": "蒙特卡罗方法", "language": "zh"}, "http"),
    "current_weather": ({"city": "Hefei"}, "temperature"),
}


def test_tools(browser, base, key, r: Report):
    """Every browser tool runs with sample arguments (the network ones call their public APIs)."""
    ctx = browser.new_context()
    page = ctx.new_page()
    page.goto(base + "/featured/tools/chat/")
    results = page.evaluate("""async cases => {
      const t = await import('/featured/trajectory-lab/agent-tools.mjs?v=20261222a');
      const out = {};
      for (const [name, args] of Object.entries(cases)) {
        const call = { id: 'c-' + name, type: 'function', function: { name, arguments: JSON.stringify(args) } };
        const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 20000);
        try { out[name] = await t.resolveToolCall(call, 'automatic', new Set([name]), ctl.signal); }
        catch (e) { out[name] = { success: false, content: String(e) }; }
        clearTimeout(timer);
      }
      return out;
    }""", {k: v[0] for k, v in TOOL_CASES.items()})
    for name, (_, expect) in TOOL_CASES.items():
        res = results.get(name, {})
        content = res.get("content", "")
        r.check(f"tool {name}", res.get("success") and expect in content, content[:140])
    ctx.close()


# --- mulit ----------------------------------------------------------------------------------------------
def run_template(page, title, task, r: Report, timeout=300):
    page.click("#templates")
    page.locator("#template-list .wb-template", has_text=title).click()
    if task is not None:
        page.fill("#task", task)
        page.dispatch_event("#task", "input")
    page.click("#run-all")
    page.wait_for_function("['Finished.'].includes(document.querySelector('#run-status')?.textContent) || !document.querySelector('#run-error')?.hidden",
                           timeout=timeout * 1000)
    status = page.locator("#run-status").inner_text()
    error = page.locator("#run-error").inner_text() if page.locator("#run-error").is_visible() else ""
    done = page.locator(".wb-call:not(.is-skipped):not(.is-error)").count()
    skipped = page.locator(".wb-call.is-skipped").count()
    r.check(f"“{title}” runs to the end", status == "Finished." and not error, f"{status} {error}".strip())
    return done, skipped


def test_mulit(browser, base, key, r: Report):
    """Run three templates on the real model; check parallel, conditional and private-material behaviour."""
    ctx = browser.new_context(viewport={"width": 1280, "height": 900}, accept_downloads=True)
    seed_connection(ctx, key=key, model=MODEL)
    page = ctx.new_page()
    w = Watch(page)
    page.goto(base + "/featured/tools/mulit/")
    page.locator("#run-all").wait_for()
    r.check("no connect dialog when a connection is ready", page.locator("dialog.llm-dialog").count() == 0)
    done, _ = run_template(page, "Evidence pooling", None, r)
    r.check("evidence pooling makes three calls", done == 3, f"{done} calls")
    final = page.locator(".wb-call").last.locator(".wb-call-body").inner_text()
    r.check("the aggregator answers", len(final) > 20, final[:80])
    with page.expect_download() as d:
        page.click("#export-run")
    ATIF_DIR.mkdir(parents=True, exist_ok=True)
    path = ATIF_DIR / "mulit.json"
    d.value.save_as(str(path))
    raw = path.read_text(encoding="utf-8")
    assert_no_key(raw, key, "the Mulit ATIF export")
    atif = json.loads(raw)
    r.check("run exports as ATIF", atif.get("schema_version", "").startswith("ATIF") and len(atif.get("steps", [])) >= 4, f"{len(atif.get('steps', []))} steps")
    done, skipped = run_template(page, "Router", "我的笔记本电脑开机后屏幕一直黑屏，风扇在转，怎么办？", r)
    r.check("the router skips the specialists that do not match", skipped >= 1 and done >= 2, f"{done} answered, {skipped} skipped")
    done, skipped = run_template(page, "Writer and reviewer", "写一段 80 字以内的中文简介，介绍伊辛模型。", r)
    r.check("writer and reviewer complete", done >= 2, f"{done} calls, {skipped} skipped")
    r.check("no page errors", not w.errors, w.errors[:3])
    ctx.close()


# --- slate ----------------------------------------------------------------------------------------------
def slate_generate(page, model_id, messages, r: Report, label, max_tokens=300, agent=False):
    page.evaluate("document.querySelector('#messages').closest('details').open = true")
    page.select_option("#model", model_id)
    page.dispatch_event("#model", "change")
    page.fill("#messages", json.dumps(messages, ensure_ascii=False))
    page.dispatch_event("#messages", "input")
    page.fill("#max-tokens", str(max_tokens))
    page.dispatch_event("#max-tokens", "change")
    page.wait_for_timeout(800)
    page.click("#agent-run" if agent else "#generate")
    page.wait_for_function("(() => { const s = document.querySelector('#generation-status').textContent; return /^(Done|Agent turn complete|Call failed|The connection closed|The call finished)/.test(s); })()", timeout=180000)
    status = page.locator("#generation-status").inner_text()
    out = page.locator("#message-output").inner_text()
    ok = status.startswith(("Done", "Agent turn complete"))
    r.check(label, ok, status[:160])
    return status, out


def test_slate(browser, base, key, r: Report):
    """The DeepSeek reference model (token-level rebuild), a connection model, and an agent turn with a tool."""
    ctx = browser.new_context(viewport={"width": 1440, "height": 950})
    seed_connection(ctx, key=key, model=MODEL)
    ctx.add_init_script(f"(() => {{ try {{ {TOOLS_PREF}; }} catch (e) {{}} }})();")
    page = ctx.new_page()
    w = Watch(page)
    page.goto(base + "/featured/trajectory-lab/")
    page.wait_for_function("document.querySelectorAll('#model option').length > 1", timeout=20000)
    options = page.eval_on_selector_all("#model option", "els => els.map(e => e.value)")
    ref = next((o for o in options if o.startswith("deepseek-official/")), None)
    conn = next((o for o in options if o.startswith("conn:")), None)
    r.check("model menu lists the reference model and the saved connection", ref and conn, ", ".join(options))
    status, out = slate_generate(page, ref, [{"role": "user", "content": "用一句话说明什么是蒙特卡洛方法。"}], r, "reference model generates")
    r.check("reference answer is Chinese", CJK.search(out), out[:60])
    r.check("local token count matches API usage", "differs from API usage" not in status, status[-120:])
    tokens = page.locator("#token-grid > *").count()
    r.check("the slate shows the rebuilt tokens", tokens > 10, f"{tokens} tokens")
    status, out = slate_generate(page, conn, [{"role": "user", "content": "说出三种常见的排序算法，用中文顿号分隔。"}], r, "connection model generates")
    r.check("connection answer arrives", len(out) > 4, out[:60])
    status, out = slate_generate(page, ref, [{"role": "user", "content": "请用计算器工具计算 123456 乘以 789。"}], r,
                                 "agent turn with a browser tool", agent=True)
    msgs = page.locator("#messages").input_value()
    r.check("the tool result is in the next draft", "97406784" in msgs.replace(",", ""), msgs[-160:])
    r.check("no page errors", not w.errors, w.errors[:3])
    ctx.close()


# --- archive ----------------------------------------------------------------------------------------------
def test_archive(browser, base, key, r: Report):
    """The Archive opens the sample and the ATIF files exported by Chat and Mulit in this run."""
    ctx = browser.new_context(viewport={"width": 1440, "height": 950})
    page = ctx.new_page()
    w = Watch(page)
    page.goto(base + "/featured/trajectory-lab/trajectory.html")
    page.click("#sample")
    page.wait_for_function("document.querySelector('#schema-chip')?.textContent.includes('sample')", timeout=20000)
    r.check("sample opens", True, page.locator("#schema-chip").inner_text())
    for name in ("chat", "mulit"):
        path = ATIF_DIR / f"{name}.json"
        if not path.exists():
            r.check(f"{name} export available", False, "run the chat and mulit tests first")
            continue
        page.set_input_files("#file", str(path))
        page.wait_for_function("document.querySelector('#schema-chip')?.textContent.includes('local')", timeout=20000)
        page.wait_for_timeout(800)
        counts = page.locator("#counts").inner_text()
        notice = page.locator("#notice").inner_text()
        items = page.locator("#stream > *").count()
        r.check(f"{name} ATIF opens", items > 0 and "error" not in notice.lower(), f"{counts} · {items} items · {notice[:80]}")
    r.check("no page errors", not w.errors, w.errors[:3])
    ctx.close()


TESTS = {
    "connect": test_connect,
    "tools": test_tools,
    "chat": test_chat,
    "mulit": test_mulit,
    "slate": test_slate,
    "archive": test_archive,
    "werewolf_human": test_werewolf_human,
    "werewolf": test_werewolf,
}


def main(browser, base, only):
    key = key_from_env()
    results = []
    for name, fn in TESTS.items():
        if only and name not in only:
            continue
        print(f"== {name}", flush=True)
        r = Report(name)
        try:
            fn(browser, base, key, r)
        except Exception as e:  # report and go on to the next test
            msg = str(e).replace(key, "[key]")
            r.check("ran without an exception", False, msg[:400])
        results.append(r.summary())
    return all(results)


if __name__ == "__main__":
    run(main)
