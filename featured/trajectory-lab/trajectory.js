/*
 * Trajectory mode: read an ATIF archive through the S/U/R/M/T/O notation.
 *
 * Deliberate limits, mirrored by the server (atif_view.py):
 *  - the archive sequence is not a request's visible context; the V(k) view
 *    only renders messages captured for that exact request;
 *  - no token counting per block, so no token sums are shown for blocks;
 *  - every capture read on the server is hash-verified, and this page shows the
 *    verification result instead of hiding it.
 */
"use strict";

const $ = (id) => document.getElementById(id);

const SYMBOLS = {
  S: { label: "Initial prefix", tag: "prefix", color: "var(--format)" },
  U: { label: "User-side input", tag: "input", color: "var(--prompt)" },
  R: { label: "Reasoning", tag: "reason", color: "var(--cot)" },
  M: { label: "Assistant content", tag: "text", color: "var(--message)" },
  T: { label: "Tool call", tag: "call", color: "var(--call)" },
  O: { label: "Tool result", tag: "return", color: "var(--observation)" },
  C: { label: "Compaction", tag: "cut", color: "var(--warn)" },
  "?": { label: "Unrecognised source", tag: "unknown", color: "var(--danger)" },
};

const STATES = {
  rendered: { label: "Rendered text", note: "Readable segments of the model context; this view does not decide the training loss mask", cls: "neutral" },
  condition: { label: "Condition", note: "Condition only, no loss", cls: "neutral" },
  target: { label: "Supervised target", note: "ATIF declares this step trainable", cls: "target" },
  ignored: { label: "Not trained", note: "ATIF declares trainable=false, failed or incomplete", cls: "bad" },
  summary: { label: "Summary", note: "Compaction summary text, not a training target", cls: "summary" },
  unknown: { label: "Undeclared", note: "ATIF provides no call_kind/trainable", cls: "neutral" },
  control: { label: "Control", note: "Compaction boundary, not a prompt block", cls: "control" },
};

const SUBSCRIPT = "₀₁₂₃₄₅₆₇₈₉";
const STAGE = { policy: "policy", compaction: "compaction", summary: "summary" };
const PREVIEW_LOADING = new Set();

const state = {
  token: null, view: null, sourceKind: null,
  selected: null, mode: "archive", query: "", searchResults: null, symbols: new Set(),
  firstBlock: 0, rendered: 0, batch: 24,
  activeRequest: null, requestPage: 0, requestTab: "messages", requests: new Map(),
  rawHref: null, filename: null, prefixRequest: 0, archiveView: null, modelView: null,
  contextKey: null, contextId: null, contextStart: 0, referenceRequest: 0,
  analysis: null, analysisKinds: new Set(),
};

function notation(symbol, index) {
  const digits = String(index).split("").map((d) => SUBSCRIPT[Number(d)]).join("");
  return symbol === "S" ? (index === 0 ? "S" : "S" + digits) : symbol + digits;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function notice(message, kind) {
  const box = $("notice");
  box.textContent = message;
  box.className = "notice" + (kind ? " " + kind : "");
}

async function api(path) {
  return trajectorySource.query(path);
}

function bytes(value) {
  if (!(value >= 0)) return "—";
  if (value < 1024) return value + " B";
  if (value < 1024 * 1024) return (value / 1024).toFixed(1) + " KiB";
  return (value / 1024 / 1024).toFixed(2) + " MiB";
}

function count(value) {
  return typeof value === "number" ? value.toLocaleString("en-US") : "—";
}

function keyChip(key, options = {}) {
  const block = state.view && state.view.blocks.find((item) => item.key === key);
  if (!block) {
    const chip = el("span", "key", key);
    return chip;
  }
  const chip = el("button", "key" + (options.dropped ? " dropped" : ""), notation(block.symbol, block.index));
  chip.title = block.title + " · " + block.chars + " chars";
  chip.onclick = (event) => {
    if (event && event.stopPropagation) event.stopPropagation();
    openBlock(key);
  };
  return chip;
}

function appendChecked(list, checks) {
  for (const check of checks || []) {
    const ok = check.ok;
    const row = el("li", ok === true ? "ok" : ok === false ? "bad" : "neutral");
    row.append(el("b", "", ok === true ? "✓" : ok === false ? "✗" : "·"));
    const detail = check.detail ? " (" + check.detail + ")" : "";
    row.append(el("span", "", check.label + detail));
    list.append(row);
  }
}

function textBlock(text, options = {}) {
  const pre = el("pre", "blk-text" + (options.dim ? " dim" : ""));
  if (state.query && text) appendHighlighted(pre, text, state.query);
  else pre.textContent = text || "";
  pre.title = "Click to expand / collapse";
  pre.onclick = () => pre.classList.toggle("open");
  return pre;
}

function appendHighlighted(parent, text, query) {
  const lower = text.toLowerCase();
  const needle = query.toLowerCase();
  let cursor = 0;
  let at = lower.indexOf(needle);
  while (at !== -1) {
    if (at > cursor) parent.append(document.createTextNode(text.slice(cursor, at)));
    parent.append(el("mark", "mark", text.slice(at, at + needle.length)));
    cursor = at + needle.length;
    at = lower.indexOf(needle, cursor);
  }
  if (cursor < text.length) parent.append(document.createTextNode(text.slice(cursor)));
}

/* ------------------------------------------------------------------ loading */

let inputVersion = 0;
let folderFiles = [];

async function openSource(load, label) {
  const version = ++inputVersion;
  notice(label);
  try {
    const payload = await load();
    if (version === inputVersion) show(payload);
  } catch (error) {
    if (version === inputVersion) notice("Load failed: " + error.message, "error");
  }
}

function openFile(file, files = []) {
  if (file) openSource(() => trajectorySource.open(file, files), "Reading the local file " + file.name + " …");
}

function loadFolder(files) {
  folderFiles = files;
  const select = $("library-select");
  const choices = files.filter((file) => /\.json$/i.test(file.name)
    && !file.webkitRelativePath.split("/").includes("captures"));
  const placeholder = el("option", "", "Choose an ATIF in the folder…");
  placeholder.value = "";
  select.replaceChildren(placeholder);
  for (const file of choices) {
    const option = el("option", "", file.webkitRelativePath);
    option.value = String(files.indexOf(file));
    select.append(option);
  }
  $("library-label").hidden = !choices.length;
  if (choices.length === 1) {
    select.value = String(files.indexOf(choices[0]));
    openFile(choices[0], files);
  } else {
    notice(choices.length ? "Choose an ATIF JSON in the folder; capture files are read when the matching round is opened."
      : "The folder has no ATIF JSON to choose.");
  }
}

function loadSample() {
  openSource(() => trajectorySource.sample(), "Loading the synthetic sample…");
}

/* -------------------------------------------------------------------- render */

function contextChoices(choices, current = "all") {
  const select = $("context-selection");
  select.replaceChildren(...choices.map((choice) => {
    const option = el("option", "", choice.label);
    option.value = choice.value;
    return option;
  }));
  select.value = current;
}

function show(payload) {
  state.token = payload.token;
  state.view = payload;
  state.archiveView = payload;
  state.analysis = payload.analysis || null;
  state.modelView = null;
  state.contextKey = null;
  state.contextId = null;
  state.contextStart = 0;
  contextChoices(payload.context_choices);
  hideReferenceTokens();
  state.sourceKind = payload.source_kind;
  state.selected = null;
  state.rendered = 0;
  state.query = "";
  state.searchResults = null;
  state.symbols = new Set();
  state.activeRequest = null;
  state.requestPage = 0;
  state.requestTab = "messages";
  state.requests = new Map();
  state.prefixRequest += 1;
  $("filter").value = "";
  $("source-kind").textContent = (payload.source_kind === "sample" ? "Synthetic sample: " : "Local file: ") + (payload.meta.source || "");
  $("raw-link").hidden = false;
  state.rawHref = payload.raw_url;
  state.filename = payload.filename;
  $("raw-link").href = state.rawHref;
  $("raw-link").download = state.filename;

  $("requests").replaceChildren();
  $("request-body").replaceChildren(el("p", "empty", "Choose a request on the left."));

  const meta = payload.meta;
  const captures = meta.captures || {};
  const parts = [];
  parts.push((meta.agent && meta.agent.model_name) || "unknown model");
  parts.push(meta.steps + " steps");
  parts.push(payload.blocks.length + " blocks");
  if (meta.tool_definitions !== null && meta.tool_definitions !== undefined) parts.push(meta.tool_definitions + " function definitions");
  if ((meta.provider_tool_declarations || []).length) parts.push(meta.provider_tool_declarations.length + " provider declarations");
  if (captures.requests) parts.push(captures.requests + " request captures");
  if (meta.compactions) parts.push(meta.compactions + " compactions");
  $("meta-line").textContent = parts.join(" · ");
  const details = [];
  if (meta.final_metrics && meta.final_metrics.total_prompt_tokens) {
    details.push("Total input " + count(meta.final_metrics.total_prompt_tokens) + " tokens (ATIF total)");
  }
  if (meta.warnings && meta.warnings.length) details.push(meta.warnings.length + " warnings");
  $("meta-line").title = details.join("; ");
  $("schema-chip").textContent = (meta.schema || "ATIF") + (payload.source_kind === "sample" ? " · synthetic sample" : " · local");
  if (!captures.available) {
    notice("Loaded " + (meta.source || "ATIF") + ": no capture folder, so the request view shows only ATIF metadata.");
  } else if (!captures.requests) {
    notice("Loaded " + (meta.source || "ATIF") + ": there is a capture folder, but this trajectory has no request snapshots.", "");
  } else {
    notice("Loaded " + (meta.source || "ATIF") + ": " + captures.requests + " request snapshots; each SHA256 is checked when read.", "good");
  }
  switchMode("archive", true);
}

function renderLegend() {
  const counts = state.view.meta.counts || {};
  const box = $("counts");
  box.replaceChildren();
  for (const symbol of ["S", "U", "R", "M", "T", "O", "C", "?"]) {
    const value = counts[symbol] || 0;
    if (!value) continue;
    const button = el("button");
    button.style.setProperty("--sym", SYMBOLS[symbol].color);
    button.append(el("i"));
    button.append(document.createTextNode(symbol));
    const sup = el("sup", "", String(value));
    button.append(sup);
    button.title = SYMBOLS[symbol].label + ": " + value + " blocks; click to show only this kind";
    button.setAttribute("aria-pressed", state.symbols.has(symbol) ? "true" : "false");
    button.onclick = () => {
      if (state.symbols.has(symbol)) state.symbols.delete(symbol);
      else state.symbols.add(symbol);
      button.setAttribute("aria-pressed", state.symbols.has(symbol) ? "true" : "false");
      renderStream();
    };
    box.append(button);
  }
}

function renderToolDefinitions() {
  const panel = $("tools-panel");
  if (!panel) return;
  const meta = state.view.meta;
  const definitions = meta.tool_definitions_detail || [];
  const provider = meta.provider_tool_declarations || [];
  const usage = meta.tool_usage || {};
  const provenance = meta.tool_definitions_provenance || {};
  const rejected = provenance.rejected_undeclared_calls || [];
  panel.hidden = !definitions.length && !provider.length && !rejected.length;
  const list = $("tools-list");
  list.replaceChildren();
  if (panel.hidden) return;
  list.append(el("p", "hintline", provenance.evidence_label ||
    "Tool definitions declared in the file; they do not mean the historical server-rendered text has been verified."));
  for (const tool of definitions.concat(provider)) {
    const definition = tool.function || tool;
    const name = definition.name || tool.type || "tool";
    const details = el("details", "item");
    const calls = usage[name] || (name === "web_search" ? usage.web_search_call : 0) || 0;
    const summary = el("summary", "item-name", name + " · " + calls + " calls");
    details.append(el("p", "hintline", tool.type === "function" ? "Field: agent.tool_definitions" : "Extension field: agent.extra.provider_tool_declarations"));
    details.append(summary);
    if (tool.type === "web_search") details.append(el("p", "hintline", "Declares that server-side search is enabled; does not include the server’s internal tool parameter definitions."));
    if (definition.description) details.append(el("p", "hintline", definition.description));
    const pre = textBlock(JSON.stringify(tool, null, 2));
    pre.classList.add("open");
    details.append(pre);
    list.append(details);
  }
  for (const item of rejected) {
    list.append(el("p", "hintline", item.name + " · " + item.calls +
      " attempt(s) returned an unsupported call; the call record is kept and no tool definition is invented."));
  }
  if (provenance.source_tools_sha256) {
    const details = el("details", "item");
    details.append(el("summary", "item-name", "Definition source and filter basis"));
    details.append(textBlock(JSON.stringify(provenance, null, 2)));
    list.append(details);
  }
}

function renderBoundary() {
  const view = state.view;
  const notes = view.notes || {};
  const list = $("boundary-list");
  list.replaceChildren();
  for (const key of ["archive", "request", "tokens"]) {
    if (notes[key]) list.append(el("li", "", notes[key]));
  }
  if (view.meta.warnings && view.meta.warnings.length) {
    list.append(el("li", "", view.meta.warnings.length + " warnings; see “Evidence boundary”."));
  }
  const detail = $("boundary-detail");
  detail.replaceChildren();
  const intro = el("p", "", "This page offers three layers of evidence: the raw ATIF fields, the official-template rebuild, and the captured requests. Sequence H and the model context use the same rendered text; rebuild rules and unverified content are labelled clearly, and the page does not claim to have restored the tokens the server historically received.");
  detail.append(intro);
  const ul = el("ul");
  for (const key of ["archive", "request", "tokens", "narrative", "compaction"]) {
    if (notes[key]) ul.append(el("li", "", notes[key]));
  }
  ul.append(el("li", "", "Per-block token counts are never shown: adding up per-block tokenisations does not equal one request’s input length, and ATIF metrics belong only to requests."));
  ul.append(el("li", "", "The kept range, injected messages and summary text of a compaction all come from sidecar files; without a sidecar the page says plainly “cannot verify”."));
  ul.append(el("li", "", "The locally rebuilt token ID sequence is checked for its start and end markers and its length, but equal counts do not prove the tokens are identical."));
  if (view.meta.warnings && view.meta.warnings.length) {
    ul.append(el("li", "", "Warnings for this load: " + view.meta.warnings.join("; ")));
  }
  detail.append(ul);
  if (view.meta.captures && view.meta.captures.directory) {
    detail.append(el("p", "", "Capture folder: " + view.meta.captures.directory));
  }
}

function color(symbol) {
  return (SYMBOLS[symbol] || SYMBOLS.S).color;
}

function renderRibbon() {
  const ribbon = $("ribbon");
  ribbon.replaceChildren();
  if (!state.view) return;
  const blocks = state.view.blocks;
  const stride = Math.max(1, Math.ceil(blocks.length / 320));
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (i % stride && i !== blocks.length - 1 && block.symbol !== "C" && block.key !== state.selected) continue;
    if (block.symbol === "C") {
      const cut = el("button", "cut");
      cut.title = notation(block.symbol, block.index) + " · " + block.title;
      cut.setAttribute("aria-label", cut.title);
      cut.dataset.key = block.key;
      cut.onclick = () => openBlock(block.key);
      ribbon.append(cut);
      continue;
    }
    const button = el("button");
    button.style.setProperty("--sym", color(block.symbol));
    button.style.flexGrow = String(Math.max(1, Math.sqrt(Math.max(block.chars, 40))));
    button.title = notation(block.symbol, block.index) + " · " + block.title + " · " + block.chars + " chars";
    button.setAttribute("aria-label", button.title);
    button.dataset.key = block.key;
    button.onclick = () => openBlock(block.key);
    ribbon.append(button);
  }
}

function matches(block) {
  if (state.symbols.size && !state.symbols.has(block.symbol)) return false;
  if (!state.query) return true;
  if (state.searchResults) return state.searchResults.has(block.key);
  const needle = state.query.toLowerCase();
  if ((block.title || "").toLowerCase().includes(needle)) return true;
  if ((block.text || "").toLowerCase().includes(needle)) return true;
  return (block.items || []).some((item) => (item.text || "").toLowerCase().includes(needle)
    || (item.title || "").toLowerCase().includes(needle)
    || (item.name || "").toLowerCase().includes(needle));
}

function visibleBlocks() {
  return (state.view ? state.view.blocks : []).filter(matches);
}

function renderStream(start = 0) {
  const stream = $("stream");
  stream.replaceChildren();
  state.firstBlock = start;
  state.rendered = start;
  if (!state.view) {
    $("stream-more").hidden = true;
    return;
  }
  $("stream-empty").hidden = true;
  const blocks = visibleBlocks();
  // Small archives render in one pass; long ones append in batches.
  state.batch = blocks.length <= 80 ? Math.max(blocks.length, 1) : 24;
  if (!blocks.length) {
    $("stream").append(el("li", "empty-state", "No matching blocks. Clear the search or click the selected symbol to remove the filter."));
    $("stream-more").hidden = true;
    return;
  }
  appendBlocks();
}

function appendBlocks() {
  const blocks = visibleBlocks();
  const stream = $("stream");
  if (state.rendered - state.firstBlock >= 96) {
    renderStream(state.rendered);
    return;
  }
  const limit = Math.min(blocks.length, state.rendered + state.batch);
  for (let index = state.rendered; index < limit; index += 1) {
    stream.append(blockRow(blocks[index]));
  }
  state.rendered = limit;
  const more = $("stream-more");
  more.hidden = limit >= blocks.length && !state.firstBlock;
  $("prev-batch").hidden = !state.firstBlock;
  $("more").hidden = limit >= blocks.length;
  $("more-count").textContent = "Turn " + (state.firstBlock + 1) + "–" + limit + " of " + blocks.length + " blocks";
}

function blockRow(block) {
  if (block.symbol === "C") return compactionRow(block);
  const item = el("li", "blk");
  item.dataset.key = block.key;
  item.dataset.symbol = block.symbol;
  item.style.setProperty("--sym", color(block.symbol));
  if (state.selected === block.key) item.dataset.selected = "true";

  const gutter = el("div", "blk-gutter");
  const badge = el("div", "sym", notation(block.symbol, block.index));
  badge.append(el("small", "", SYMBOLS[block.symbol].tag));
  gutter.append(badge);

  const body = el("div", "blk-body");
  const head = el("div", "blk-head");
  head.append(el("span", "blk-title", block.title || SYMBOLS[block.symbol].label));
  const st = STATES[block.state] || STATES.unknown;
  const stateChip = el("span", "chip " + st.cls, st.label);
  stateChip.title = block.state_note || st.note;
  head.append(stateChip);
  if (block.request) {
    const chip = el("button", "chip", block.request);
    chip.title = "Open this request’s capture snapshot";
    chip.onclick = (event) => {
      event.stopPropagation();
      switchMode("v", true);
      openRequest(block.request);
    };
    head.append(chip);
  }
  for (const flag of block.flags || []) {
    const chip = el("span", "chip warn", flag.includes("model_visible") ? "has untrained returns" : "marked");
    chip.title = flag;
    head.append(chip);
  }
  if (block.compaction) {
    const chip = el("span", "chip summary", "→ " + block.compaction);
    chip.title = "This text is the summary source of compaction " + block.compaction + "";
    head.append(chip);
  }
  const meta = el("span", "blk-meta");
  const bits = [];
  if (block.step_id !== null && block.step_id !== undefined) bits.push("steps[" + block.step_id + "]");
  bits.push(count(block.chars) + " chars");
  if (block.call && block.call.prompt_tokens) bits.push("request " + count(block.call.prompt_tokens) + " tok");
  meta.textContent = bits.join(" · ");
  head.append(meta);
  body.append(head);

  if ((block.symbol === "T" || block.symbol === "O") && !block.rendered_context) {
    body.append(itemsList(block));
  } else {
    if (block.text) body.append(textBlock(block.text, { dim: block.symbol === "R" }));
    if (block.items && block.items.length) body.append(itemsList(block));
  }

  if (block.text) {
    const actions = el("div", "blk-actions");
    const full = el("button", "mini", "Expand / collapse text");
    full.onclick = (event) => {
      event.stopPropagation();
      const pre = body.querySelector(".blk-text");
      if (pre) pre.classList.toggle("open");
    };
    actions.append(full);
    if (block.truncated) {
      const need = el("button", "mini", "Load full text (" + count(block.chars) + " chars)");
      need.onclick = (event) => {
        event.stopPropagation();
        loadFullText(block.key);
      };
      actions.append(need);
    }
    body.append(actions);
  }

  item.append(gutter, body);
  item.onclick = () => select(block.key);
  return item;
}

function itemsList(block) {
  const list = el("div", "items");
  for (const item of block.items) {
    const details = el("details", "item");
    const summary = el("summary");
    const name = el("span", "item-name", item.name || item.title || (block.symbol === "O" ? "return" : "args"));
    summary.append(name);
    if (item.call_id) summary.append(el("span", "item-ref", item.call_id));
    if (item.model_visible === false) summary.append(el("span", "chip warn", "not trained"));
    if (item.harness_truncated) summary.append(el("span", "chip warn", "truncated"));
    const meta = el("span", "item-meta", count(item.chars) + " chars"
      + (item.raw_chars ? " · raw " + count(item.raw_chars) : ""));
    summary.append(meta);
    details.append(summary);
    if (item.text) details.append(textBlock(item.text));
    list.append(details);
  }
  return list;
}

async function loadFullText(key) {
  const view = state.view;
  const token = state.token;
  const loadKey = [token, view?.meta.model_context || "", key].join(":");
  if (PREVIEW_LOADING.has(loadKey) || !view) return;
  PREVIEW_LOADING.add(loadKey);
  try {
    const contextId = view.meta.model_context;
    const path = contextId ? "/api/atif/context/block?token=" + encodeURIComponent(state.token) + "&context=" + encodeURIComponent(contextId) + "&key=" + encodeURIComponent(key)
      : "/api/atif/text?token=" + encodeURIComponent(state.token) + "&keys=" + encodeURIComponent(key);
    const data = await api(path);
    if (state.token !== token || state.view !== view) return;
    const full = data.blocks && data.blocks[0];
    if (!full) throw new Error("The server did not return the full text");
    const block = state.view.blocks.find((item) => item.key === key);
    if (!block) return;
    block.text = full.text;
    block.truncated = false;
    block.items = full.items && full.items.length ? full.items : block.items;
    const node = blockNode(key);
    if (node) {
      const fresh = blockRow(block);
      node.replaceWith(fresh);
      if (state.selected === key) fresh.dataset.selected = "true";
      fresh.querySelector(".blk-text")?.classList.add("open");
    }
    if (state.selected === key) renderInspector();
    notice("Loaded " + key + "’s full text (" + count(full.chars) + " chars).", "good");
  } catch (error) {
    if (state.token === token) notice("Failed to load the full text: " + error.message, "error");
  } finally {
    PREVIEW_LOADING.delete(loadKey);
  }
}

function compactionRow(block) {
  const item = el("li", "cut-row");
  item.dataset.key = block.key;
  const card = el("div", "cut-card");
  if (state.selected === block.key) card.dataset.selected = "true";

  const head = el("div", "cut-head");
  head.append(el("span", "cut-badge", notation(block.symbol, block.index)));
  head.append(el("span", "cut-title", block.title));
  head.append(el("span", "chip control", "control boundary"));
  const meta = el("span", "blk-meta");
  meta.textContent = block.step_id !== null && block.step_id !== undefined ? "steps[" + block.step_id + "]" : "";
  head.append(meta);
  card.append(head);

  const notes = [];
  if (block.control_note) notes.push("Control note from the ATIF record (not model input): " + block.control_note);
  if (!block.before || block.before.messages === null) {
    notes.push(state.archiveView.meta.captures.available && block.references
      ? (block.captureChecked ? "The capture files needed for the compaction are missing or failed the check." : "Open this block to read and check the related capture files.")
      : "Only the ATIF-declared compaction boundary is available. Checking the kept range needs capture files.");
  }
  for (const note of notes) card.append(el("p", "blk-note", note));

  if (block.before && block.before.messages !== null) {
    const flow = el("div", "cut-flow");
    flow.append(box("Before compaction", block.before.messages + " messages"));
    flow.append(el("span", "arrow", "→"));
    flow.append(box("Kept", String((block.kept || []).length) + " messages"));
    flow.append(box("Dropped", String((block.dropped || []).length) + " messages"));
    flow.append(box("Injected", String((block.injected || []).length) + " messages"));
    if (block.after) flow.append(el("span", "arrow", "→"));
    if (block.after) flow.append(box("After compaction", block.after.messages + " messages"));
    card.append(flow);

    const grid = el("div", "cut-grid");
    grid.append(section("Kept originals (in actual order)", (block.before.blocks || []).filter((key) => (block.after.blocks || []).includes(key))));
    grid.append(section("No longer kept as originals", block.dropped_blocks || [], true));
    const injected = block.injected || [];
    grid.append(section("Injected messages", null, false, injected.length
      ? injected.map((entry) => (entry.role || "?") + " · " + count(entry.chars) + " chars, from the harness-wrapped summary").join("; ")
      : "none"));
    grid.append(summarySection(block));
    card.append(grid);

    const checks = el("ul", "checks");
    appendChecked(checks, block.checks || []);
    if (checks.children.length) card.append(checks);
  }
  if (state.archiveView.meta.captures.available) card.append(referenceRow(block));

  item.append(card);
  item.onclick = () => select(block.key);
  return item;
}

function box(label, value) {
  const node = el("span", "box");
  node.append(document.createTextNode(label + " "));
  node.append(el("b", "", value));
  return node;
}

function section(title, keys, dropped, text) {
  const node = el("section");
  node.append(el("h3", "", title));
  if (keys && keys.length) {
    const row = el("div", "keys");
    for (const key of keys) row.append(keyChip(key, { dropped }));
    node.append(row);
  } else if (keys) {
    node.append(el("p", "", "none"));
  }
  if (text) node.append(el("p", "", text));
  return node;
}

function summarySection(block) {
  const node = el("section");
  node.append(el("h3", "", "Summary Σ"));
  const row = el("div", "keys");
  if (block.summary_block) row.append(keyChip(block.summary_block));
  if (block.summary_chars) row.append(el("span", "item-meta", count(block.summary_chars) + " chars"));
  node.append(row);
  if (block.summary_matches === false) node.append(el("p", "", "✗ The summary text does not match summary.txt (see the check below)"));
  else if (block.summary_matches === null || block.summary_matches === undefined) {
    node.append(el("p", "", "summary.txt not read, cannot verify"));
  }
  return node;
}

function referenceRow(block) {
  const row = el("div", "blk-actions");
  const kinds = { prior_messages: "Pre-compaction messages", effective_messages: "Post-compaction messages", summary: "summary.txt", native_compaction_event: "Native event" };
  for (const [kind, label] of Object.entries(kinds)) {
    if (!(block.references || {})[kind]) continue;
    row.append(download("Download " + label, block.key + "." + kind));
  }
  return row;
}

/* ------------------------------------------------------------------ analysis */

const ANALYSIS_PART = {
  S: { label: "System prefix", color: "var(--format)" },
  U: { label: "User-side input", color: "var(--prompt)" },
  R: { label: "Reasoning", color: "var(--cot)" },
  M: { label: "Assistant content", color: "var(--message)" },
  T: { label: "Tool call", color: "var(--call)" },
  O: { label: "Tool result", color: "var(--observation)" },
  C: { label: "Compaction", color: "var(--warn)" },
  D: { label: "Tool definitions", color: "var(--accent)" },
  "?": { label: "Unrecognised", color: "var(--danger)" },
};

function share(part) {
  const value = (part || 0) * 100;
  return (value >= 10 ? value.toFixed(0) : value.toFixed(1)) + "%";
}

function emptyNote(text) {
  return el("p", "empty", text);
}

function metricCard(label, value, note) {
  const card = el("div");
  card.append(el("small", "", label));
  card.append(el("strong", "", value));
  if (note) card.append(el("span", "", note));
  return card;
}

function renderAnalysisKpi(data) {
  const box = $("an-kpi");
  box.replaceChildren();
  const kpi = data.kpi || {};
  box.append(metricCard("Generations", count(kpi.calls || 0), "/ " + (kpi.steps || 0) + " steps"));
  box.append(metricCard("Total input", count(kpi.prompt_total), "tokens · summed over calls"));
  box.append(metricCard("Peak context", count(kpi.prompt_peak), "tokens · single call"));
  box.append(metricCard("Total output", count(kpi.completion_total), "tokens"));
  box.append(metricCard("Cache hits", kpi.cache_rate === null || kpi.cache_rate === undefined ? "—" : share(kpi.cache_rate),
    kpi.cached_total ? count(kpi.cached_total) + " cached" : "not reported by ATIF"));
  box.append(metricCard("Reasoning output", count(kpi.reasoning_total), "tokens · share of output"));
}

function renderAnalysisComposition(data) {
  const box = $("an-composition");
  const note = $("an-composition-note");
  box.replaceChildren();
  const composition = data.composition || {};
  const parts = composition.parts || [];
  if (note) note.textContent = parts.length ? count(composition.total_chars) + " chars · counted per block, not a token breakdown" : "";
  if (!parts.length) {
    box.append(emptyNote("This trajectory has no blocks to count."));
    return;
  }
  const bar = el("div", "an-stack");
  for (const part of parts) {
    const meta = ANALYSIS_PART[part.key] || ANALYSIS_PART["?"];
    const segment = el("span");
    segment.style.flex = String(part.chars) + " 1 0";
    segment.style.background = meta.color;
    segment.title = meta.label + ": " + count(part.chars) + " chars · " + share(part.share) + " · " + (part.blocks || 0) + " blocks";
    bar.append(segment);
  }
  box.append(bar);
  const legend = el("div", "an-legend");
  for (const part of parts) {
    const meta = ANALYSIS_PART[part.key] || ANALYSIS_PART["?"];
    const row = el("div", "an-legend-row");
    const dot = el("i");
    dot.style.background = meta.color;
    row.append(dot);
    row.append(el("b", "", meta.label));
    row.append(el("span", "an-num", count(part.chars) + " chars"));
    row.append(el("span", "an-share", share(part.share)));
    row.append(el("span", "an-faint", (part.blocks || 0) + " blocks"));
    legend.append(row);
  }
  box.append(legend);
}

function renderAnalysisTrend(data) {
  const box = $("an-trend");
  const note = $("an-trend-note");
  box.replaceChildren();
  const trend = data.trend || {};
  const points = trend.points || [];
  if (!points.length) {
    if (note) note.textContent = "This ATIF has no metrics.prompt_tokens: nothing is zero-filled or estimated from the archive text.";
    box.append(emptyNote("There are no server counts to plot."));
    return;
  }
  const max = points.reduce((largest, point) => Math.max(largest, point.prompt), 1);
  const cuts = points.reduce((sum, point) => sum + (point.cuts || []).length, 0);
  if (note) {
    note.textContent = points.length + " generations · peak " + count(trend.peak) + " tokens · lowest " + count(trend.floor)
      + " · each bar is the prompt_tokens ATIF reports for that step"
      + (cuts ? " · " + cuts + " compaction boundaries" : "");
  }
  const track = el("div", "an-trend-track");
  points.forEach((point) => {
    const value = point.prompt;
    const column = el("button", "an-bar");
    const height = Math.max(2, Math.round((value / max) * 100));
    column.style.height = height + "%";
    column.dataset.step = String(point.step_id);
    const parts = [];
    parts.push("steps[" + point.position + "] · step " + point.step_id);
    parts.push("prompt " + count(point.prompt));
    if (point.stamp) parts.push(point.stamp);
    column.title = parts.join(" · ");
    if (point.blocks && point.blocks.length) {
      column.onclick = () => openBlock(point.blocks[point.blocks.length - 1]);
    }
    track.append(column);
    if ((point.cuts || []).length) {
      const mark = el("button", "an-cut", "✂");
      mark.title = "Compaction boundary " + point.cuts.join(", ") + " (before this generation)";
      mark.onclick = () => openBlock(point.cuts[0]);
      track.append(mark);
    } else {
      track.append(el("span", "an-gap"));
    }
  });
  box.append(track);
}

function renderAnalysisFiles(data) {
  const box = $("an-files");
  const note = $("an-files-note");
  box.replaceChildren();
  const files = data.files || [];
  if (note) {
    const added = files.reduce((sum, file) => sum + file.added, 0);
    const removed = files.reduce((sum, file) => sum + file.removed, 0);
    note.textContent = files.length ? files.length + " files · +" + count(added) + " / −" + count(removed) + " lines (read from patch headers)" : "";
  }
  if (!files.length) {
    box.append(emptyNote("No file writes can be read from the call arguments. Read and search commands are not counted here."));
    return;
  }
  const list = el("div", "an-rows");
  for (const file of files) {
    const row = el("div", "an-row");
    const name = file.path.split("/").pop() || file.path;
    const head = el("div", "an-row-head");
    const button = el("button", "an-path", name);
    button.title = file.path + (file.workdir ? "\nworkdir: " + file.workdir : "");
    head.append(button);
    for (const [op, value] of Object.entries(file.ops || {})) {
      head.append(el("span", "chip", ({
        add: "add", update: "update", delete: "delete", touch: "direct path", move: "move",
      }[op] || op) + " " + value));
    }
    head.append(el("span", "an-num good", "+" + count(file.added)));
    head.append(el("span", "an-num bad", "−" + count(file.removed)));
    head.append(el("span", "an-faint", "step " + (file.steps || []).join(", ")));
    row.append(head);
    const log = el("div", "an-log");
    log.hidden = true;
    for (const call of file.calls || []) {
      const line = el("div", "an-log-row");
      line.append(el("span", "an-faint", "step " + call.step_id));
      line.append(el("span", "", call.op));
      line.append(el("span", "an-num", "+" + count(call.added) + " / −" + count(call.removed)));
      if (call.move_to) line.append(el("span", "an-faint", "→ " + call.move_to));
      if (call.block) line.append(keyChip(call.block));
      log.append(line);
    }
    row.append(log);
    button.onclick = () => { log.hidden = !log.hidden; };
    list.append(row);
  }
  box.append(list);
}

function renderAnalysisCommands(data) {
  const box = $("an-commands");
  const note = $("an-commands-note");
  box.replaceChildren();
  const commands = data.commands || {};
  const runs = commands.runs || [];
  if (note) {
    note.textContent = runs.length
      ? commands.total + " calls · " + (commands.failed || 0) + " non-zero exits"
        + (commands.wall_total !== null && commands.wall_total !== undefined ? " · total " + commands.wall_total + " s (reported in the result header)" : "")
      : "";
  }
  if (!runs.length) {
    box.append(emptyNote("This trajectory has no shell calls."));
    return;
  }
  const programs = el("div", "an-programs");
  const top = (commands.programs || [])[0];
  const ceiling = top ? top.count : 1;
  for (const program of commands.programs || []) {
    const row = el("div", "an-program");
    row.append(el("b", "", program.name));
    const bar = el("span", "an-program-bar");
    const fill = el("i");
    fill.style.width = Math.max(3, Math.round((program.count / ceiling) * 100)) + "%";
    bar.append(fill);
    row.append(bar);
    row.append(el("span", "an-num", count(program.count)));
    programs.append(row);
  }
  box.append(programs);
  const list = el("div", "an-rows");
  for (const run of runs.slice(0, 80)) {
    const row = el("div", "an-run");
    const exit = run.exit === null || run.exit === undefined ? null : run.exit;
    const badge = el("span", "chip " + (exit === null ? "" : exit === 0 ? "ok" : "bad"),
      exit === null ? "exit ?" : "exit " + exit);
    row.append(el("span", "an-faint", "step " + run.step_id));
    row.append(el("b", "an-prog", run.program || "(empty)"));
    row.append(badge);
    if (run.wall !== null && run.wall !== undefined) row.append(el("span", "an-faint", run.wall + " s"));
    row.append(el("span", "an-cmd", run.cmd));
    if (run.block) row.append(keyChip(run.block));
    list.append(row);
  }
  box.append(list);
  if (runs.length > 80) box.append(el("p", "an-faint", "Only the first 80 calls are listed; the server kept " + runs.length + "."));
}

function renderAnalysisNetwork(data) {
  const box = $("an-network");
  const note = $("an-network-note");
  box.replaceChildren();
  const network = data.network || {};
  const searches = network.searches || [];
  const fetches = network.fetches || [];
  if (note) note.textContent = (network.search_total || 0) + " searches · " + (network.fetch_total || 0) + " fetches";
  if (!searches.length && !fetches.length) {
    box.append(emptyNote("This trajectory has no web_search / web_fetch calls."));
    return;
  }
  const grid = el("div", "an-two");
  const left = el("div");
  left.append(el("p", "sub", "Search terms"));
  if (!searches.length) left.append(emptyNote("none"));
  for (const item of searches) {
    const row = el("div", "an-query");
    row.append(el("span", "", item.query));
    row.append(el("span", "an-num", "×" + item.count));
    left.append(row);
  }
  const right = el("div");
  right.append(el("p", "sub", "Fetched sources"));
  if (!fetches.length) right.append(emptyNote("none"));
  for (const item of fetches) {
    const row = el("div", "an-query");
    row.append(el("span", "", item.host));
    row.append(el("span", "an-num", "×" + item.count));
    right.append(row);
  }
  grid.append(left);
  grid.append(right);
  box.append(grid);
}

function renderAnalysisEvents(data) {
  const chips = $("an-event-kinds");
  const box = $("an-events");
  chips.replaceChildren();
  box.replaceChildren();
  const events = data.events || {};
  const items = events.items || [];
  for (const kind of events.kinds || []) {
    const button = el("button", "", kind.label + (kind.count ? " " + kind.count : ""));
    button.setAttribute("aria-pressed", state.analysisKinds.has(kind.key) ? "true" : "false");
    button.title = "Show only “" + kind.label + "” events";
    button.onclick = () => {
      if (state.analysisKinds.has(kind.key)) state.analysisKinds.delete(kind.key);
      else state.analysisKinds.add(kind.key);
      renderAnalysisEvents(state.analysis);
    };
    chips.append(button);
  }
  const shown = state.analysisKinds.size ? items.filter((item) => state.analysisKinds.has(item.kind)) : items;
  if (!shown.length) {
    box.append(emptyNote(items.length ? "No events match the current filter." : "This trajectory has no ATIF-declared events."));
    return;
  }
  const list = el("div", "an-rows");
  for (const item of shown) {
    const row = el("div", "an-event");
    row.append(el("span", "an-faint", "step " + item.step_id));
    const label = (events.kinds || []).find((kind) => kind.key === item.kind);
    row.append(el("span", "chip " + (item.kind === "compact" ? "warn" : item.kind === "trunc" ? "bad" : ""), label ? label.label : item.kind));
    row.append(el("b", "", item.title || ""));
    row.append(el("span", "an-cmd", item.detail || ""));
    if (item.block) row.append(keyChip(item.block));
    list.append(row);
  }
  box.append(list);
}

function renderAnalysis() {
  const data = state.analysis;
  if (!data) {
    $("an-kpi").replaceChildren();
    for (const id of ["an-composition", "an-trend", "an-files", "an-commands", "an-network", "an-events"]) $(id).replaceChildren();
    $("an-events").append(emptyNote("No trajectory loaded yet."));
    return;
  }
  renderAnalysisKpi(data);
  renderAnalysisComposition(data);
  renderAnalysisTrend(data);
  renderAnalysisFiles(data);
  renderAnalysisCommands(data);
  renderAnalysisNetwork(data);
  renderAnalysisEvents(data);
}

/* --------------------------------------------------------------- interactions */

function select(key) {
  state.selected = key;
  for (const node of document.querySelectorAll(".blk, .cut-row")) {
    if (node.dataset.key === key) node.dataset.selected = "true";
    else delete node.dataset.selected;
  }
  for (const node of document.querySelectorAll(".ribbon button")) {
    if (node.dataset.key === key) node.setAttribute("aria-current", "true");
    else node.removeAttribute("aria-current");
  }
  renderInspector();
  const block = state.view.blocks.find((item) => item.key === key);
  if (block?.symbol === "C" && state.archiveView.meta.captures.available && block.references) {
    loadCompaction(block);
  } else if (block?.truncated || block?.items?.some((item) => item.truncated)) {
    loadFullText(key);
  }
}

async function loadCompaction(block) {
  if (block.captureLoading || block.captureChecked) return;
  const token = state.token;
  const view = state.view;
  block.captureLoading = true;
  try {
    const checked = await api("/api/atif/compaction?token=" + encodeURIComponent(token) + "&key=" + encodeURIComponent(block.key));
    Object.assign(block, checked, { captureChecked: true });
    if (state.token === token && state.view === view) {
      blockNode(block.key)?.replaceWith(blockRow(block));
      renderInspector();
    }
  } catch (error) {
    if (state.token === token) notice("Failed to read the compaction capture: " + error.message, "error");
  } finally {
    block.captureLoading = false;
  }
}

function blockNode(key) {
  return document.querySelector('#stream [data-key="' + key + '"]');
}

function openBlock(key) {
  const mode = state.view && state.view.meta.model_context ? "h" : "archive";
  if (state.mode !== mode) switchMode(mode, true);
  if (!state.view) return;
  const block = state.view.blocks.find((item) => item.key === key);
  if (!block) return;
  if (!matches(block)) {
    state.symbols = new Set();
    state.query = "";
    state.searchResults = null;
    $("filter").value = "";
    renderLegend();
    renderStream();
  }
  const blocks = visibleBlocks();
  const index = blocks.findIndex((item) => item.key === key);
  if (index >= state.rendered || index < state.firstBlock) {
    renderStream(Math.floor(index / state.batch) * state.batch);
  }
  select(key);
  const node = blockNode(key);
  if (node && node.scrollIntoView) node.scrollIntoView({ block: "center", behavior: "smooth" });
}

function renderInspector() {
  const panel = $("inspector");
  panel.replaceChildren();
  panel.append(el("h2", "", "Selected block"));
  panel.append(el("p", "sub", "PROVENANCE"));
  if (!state.view) {
    panel.append(el("p", "empty", "No trajectory loaded yet."));
    return;
  }
  const block = state.view.blocks.find((item) => item.key === state.selected);
  if (!block) {
    panel.append(el("p", "empty", "Click any block in the sequence: its field source, ATIF declaration and related requests appear here. Use j / k to move and Enter to expand or collapse."));
    return;
  }
  const dl = el("dl");
  const row = (name, value) => {
    dl.append(el("dt", "", name));
    const dd = el("dd");
    if (value && value.nodeType) dd.append(value);
    else dd.textContent = value === null || value === undefined || value === "" ? "—" : String(value);
    dl.append(dd);
  };
  row("Symbol", notation(block.symbol, block.index) + " · " + SYMBOLS[block.symbol].label);
  row("Title", block.title);
  const st = STATES[block.state] || STATES.unknown;
  row("State", st.label + " (" + (block.state_note || st.note) + ")");
  if (block.role) row(block.rendered_context ? "Semantic role" : "Raw role", block.role);
  if (block.step_id !== null && block.step_id !== undefined) row("step_id", String(block.step_id));
  if (block.order !== null && block.order !== undefined) row("Position E", "#" + block.order + " (text block " + (block.order + 1) + " after the initial prefix)");
  if (block.symbol !== "C") row("Length", count(block.chars) + " chars" + (block.truncated ? " (preview)" : ""));
  if (block.call) {
    const bits = [];
    if (block.call.request) bits.push(block.call.request);
    if (block.call.prompt_tokens) bits.push("input " + count(block.call.prompt_tokens) + " tok (server-reported)");
    if (block.call.completion_tokens) bits.push("output " + count(block.call.completion_tokens) + " tok");
    row("This call", bits.join(" · "));
  }
  if (block.provenance && block.provenance.length) row("Field source", block.provenance.join(" · "));
  if (block.flags && block.flags.length) row("marked", block.flags.join(" · "));
  if (block.symbol === "C") {
    row("Boundary", block.boundary);
    row("Before / after compaction", (block.before && block.before.messages !== null ? block.before.messages : "?") + " / "
      + (block.after && block.after.messages !== null ? block.after.messages : "?") + " messages");
    if (block.checks && block.checks.length) {
      const list = el("ul", "checks");
      appendChecked(list, block.checks);
      row("Check", list);
    }
  }
  panel.append(dl);
  const actions = el("div", "blk-actions");
  if (block.symbol !== "C" && block.truncated) {
    const load = el("button", "mini", "Load full text");
    load.onclick = () => loadFullText(block.key);
    actions.append(load);
  }
  if (block.request) {
    const open = el("button", "mini", "View in the request view: " + block.request);
    open.onclick = () => {
      switchMode("v", true);
      openRequest(block.request);
    };
    actions.append(open);
  }
  if (state.rawHref) {
    const raw = el("a", "mini", "Raw ATIF");
    raw.href = state.rawHref;
    raw.download = state.filename;
    actions.append(raw);
  }
  panel.append(actions);
}

/* -------------------------------------------------------------- request view */

function hideReferenceTokens() {
  state.referenceRequest++;
  $("reference-tokens").hidden = true;
  $("reference-token-panel").replaceChildren();
  $("reference-token-panel").hidden = true;
}

async function showReferenceTokens(start = 0) {
  if (!state.contextId) return;
  const panel = $("reference-token-panel");
  const request = ++state.referenceRequest;
  const token = state.token;
  const context = state.contextId;
  panel.hidden = false;
  panel.replaceChildren(el("p", "hintline", "Loading the tokenizer for the current window and tokenising…"));
  try {
    const page = await api("/api/atif/context/tokens?token=" + encodeURIComponent(token) +
      "&context=" + encodeURIComponent(context) + "&start=" + start);
    if (request !== state.referenceRequest) return;
    panel.replaceChildren(el("h2", "", "Reference tokenisation of the current window"),
      el("p", "hintline", "The DeepSeek V4.1 Flash tokenizer applied to the same rebuilt text. " + count(page.total) + " reference tokens in total."));
    const grid = el("div", "token-grid");
    const detail = el("p", "hintline", "Click a token to see its index, ID and character range.");
    for (const [i, item] of page.tokens.entries()) {
      const chip = el("button", "token format", item.piece.replaceAll("\n", "↵"));
      const label = "#" + (page.start + i) + " · ID " + item.id + " · chars " + item.offset.join("–");
      chip.title = label;
      chip.onclick = () => { detail.textContent = label; };
      grid.append(chip);
    }
    const buttons = el("div", "source-bar");
    const previous = el("button", "btn secondary", "Previous batch");
    previous.disabled = page.start === 0;
    previous.onclick = () => showReferenceTokens(page.start - 200);
    const next = el("button", "btn secondary", "Next batch");
    next.disabled = page.end >= page.total;
    next.onclick = () => showReferenceTokens(page.end);
    buttons.append(previous, el("span", "hint", page.start + "–" + page.end + " / " + count(page.total)), next);
    panel.append(grid, detail, buttons);
  } catch (error) {
    if (request === state.referenceRequest) panel.replaceChildren(el("p", "empty", "Reference tokenisation failed: " + error.message));
  }
}

async function loadTemplatePrefix(start = 0) {
  if (!state.archiveView || !state.token) return;
  const token = state.token;
  const thinking = $("prefix-thinking").checked ? "1" : "0";
  const effort = $("prefix-effort").value || "max";
  const selection = $("context-selection").value || "all";
  const format = $("context-format").value || "auto";
  const key = [token, thinking, effort, selection, format].join(":");
  const request = ++state.prefixRequest;
  hideReferenceTokens();
  const body = $("prefix-body");
  body.replaceChildren(el("p", "hintline", "Rendering the model context…"));
  try {
    const data = await api("/api/atif/context?token=" + encodeURIComponent(token) +
      "&thinking=" + thinking + "&effort=" + encodeURIComponent(effort) +
      "&selection=" + encodeURIComponent(selection) + "&format=" + format + "&start=" + start + "&limit=24000&view=" + (state.contextKey === key ? "0" : "1"));
    if (state.token !== token || request !== state.prefixRequest) return;
    if (data.view) state.modelView = data.view;
    state.contextId = data.id;
    state.contextKey = key; state.contextStart = data.start;
    contextChoices(data.choices, data.selection);
    const generic = data.profile?.format === "chat_messages";
    $("reference-tokens").hidden = generic;
    $("prefix-thinking-field").hidden = generic;
    $("prefix-effort-field").hidden = generic;
    body.replaceChildren(el("p", "hintline", generic
      ? "Message view of " + (data.profile.model_name || "this model") + ": " + data.profile.note + " Template rendering " + data.profile.template_reference + "."
      : "Rendered with the official DeepSeek V4.1 Flash template; the historical inputs have not been verified one by one. Initial System messages are merged; schema order name → description → parameters → strict."));
    if (data.selection === "all") body.append(el("p", "hintline", "The full window includes output the model already generated, so it is not the input of a single inference request. You can choose a “before generation” position."));
    if ((data.unrendered_provider_tools || []).length) {
      body.append(el("p", "hintline", "The context is incomplete: unresolved provider declarations were kept, and their server-side tool descriptions have not been added."));
      const unresolved = el("details", "item"); unresolved.append(el("summary", "item-name", "Unresolved provider declarations"));
      unresolved.append(textBlock(JSON.stringify(data.unrendered_provider_tools, null, 2))); body.append(unresolved);
    }
    const pre = textBlock(data.text); pre.classList.add("open"); body.append(pre);
    const evidence = el("details", "item"); evidence.append(el("summary", "item-name", "Text checks and rendering basis"));
    evidence.append(textBlock(JSON.stringify({ sha256: data.id, h_text_sha256: data.h_text_sha256,
      trace_text_invariance: data.trace_text_invariance, profile: data.profile, template: data.template,
      settings: data.settings, excluded_model_invisible_fields: data.excluded_model_invisible_fields }, null, 2))); body.append(evidence);
    $("context-pages").textContent = "Turn " + (Math.floor(data.start / data.page_size) + 1) + " / " + data.pages + " pages · chars " + data.start + "–" + data.end + " / " + data.total_characters;
    $("context-prev").disabled = data.start === 0; $("context-next").disabled = data.end >= data.total_characters;
    $("context-prev").onclick = () => loadTemplatePrefix(Math.max(0, data.start - data.page_size));
    $("context-next").onclick = () => loadTemplatePrefix(data.end);
    if (state.mode === "h" && state.modelView) {
      state.view = state.modelView;
      renderLegend(); renderBoundary(); renderToolDefinitions(); renderRibbon(); renderStream(); renderInspector();
      notice("Sequence H: readable segments that match the full model context character for character. The historical inputs have not been verified one by one; unresolved hosted declarations are still labelled separately.");
    }
  } catch (error) {
    if (state.token === token && request === state.prefixRequest) {
      body.replaceChildren(el("p", "empty", "Cannot build the model context: " + error.message));
      if (state.mode === "h") $("stream").replaceChildren(el("li", "empty-state", "Model context unavailable: " + error.message + ". Switch to the ATIF record to see the raw fields."));
    }
  }
}

function switchMode(mode, silent) {
  const previous = state.mode;
  state.mode = mode;
  if (mode !== previous && ["h", "archive"].includes(mode)) {
    state.query = "";
    state.searchResults = null;
    $("filter").value = "";
  }
  $("view-h").hidden = !["h", "archive"].includes(mode);
  $("view-v").hidden = mode !== "v";
  $("view-analysis").hidden = mode !== "analysis";
  $("view-prefix").hidden = mode !== "prefix";
  for (const [id, value] of [["tab-h", "h"], ["tab-v", "v"], ["tab-analysis", "analysis"], ["tab-prefix", "prefix"], ["tab-archive", "archive"]]) {
    if ($(id)) $(id).setAttribute("aria-selected", mode === value ? "true" : "false");
  }
  $("ribbon").hidden = !["h", "archive"].includes(mode);
  $("filter").hidden = !["h", "archive"].includes(mode);
  $("counts").hidden = !["h", "archive"].includes(mode);
  if (mode === "analysis") {
    state.view = state.archiveView;
    renderAnalysis();
    notice("Analysis: composition, trend, events and activity are all read directly from this ATIF; the trend plots only the server counts reported in metrics.");
  }
  if (mode === "archive" || mode === "v") {
    state.view = state.archiveView;
    if (state.view && mode === "archive") { renderLegend(); renderBoundary(); renderToolDefinitions(); renderRibbon(); renderStream(); renderInspector(); }
    if (mode === "v") renderRequestList();
    if (mode === "archive") notice("ATIF record: the raw field mapping, not presented as the model’s rendered context.");
  }
  if (mode === "h") {
    if (state.modelView) { state.view = state.modelView; renderLegend(); renderBoundary(); renderRibbon(); renderStream(); renderInspector(); }
    else $("stream").replaceChildren(el("li", "empty-state", "Building the model context…"));
  }
  if (["h", "prefix"].includes(mode) && !silent) loadTemplatePrefix(state.contextStart || 0);
}

function renderRequestList() {
  const list = $("requests");
  list.replaceChildren();
  if (!state.view) return;
  if (!state.view.requests.length) {
    list.append(el("li", "empty-state", "This trajectory has no captured requests. The ATIF events can still be read in “ATIF record”, but nothing can be claimed about the prefix any request actually saw."));
    $("request-body").replaceChildren(el("p", "empty", "No request snapshots to expand."));
    return;
  }
  const start = state.requestPage * 40;
  for (const request of state.view.requests.slice(start, start + 40)) {
    const item = el("li");
    const button = el("button");
    if (state.activeRequest === request.id) button.setAttribute("aria-current", "true");
    button.append(el("span", "q", "Q" + subscript(request.position)));
    button.append(el("span", "rid", request.id));
    const row = el("span", "row");
    const stage = el("span", "chip " + (request.stage === "summary" || request.stage === "compaction" ? "warn" : ""), STAGE[request.stage] || request.stage || "policy");
    row.append(stage);
    if (request.tokens_match === false) row.append(el("span", "chip bad", "count mismatch"));
    else if (request.server_prompt_tokens) row.append(el("span", "chip ok", count(request.server_prompt_tokens) + " tok"));
    button.append(row);
    button.onclick = () => openRequest(request.id);
    item.append(button);
    list.append(item);
  }
  if (state.view.requests.length > 40) {
    const controls = el("li", "source-bar");
    const previous = el("button", "btn secondary", "Previous batch");
    previous.disabled = !state.requestPage;
    previous.onclick = () => { state.requestPage--; renderRequestList(); };
    const next = el("button", "btn secondary", "Next batch");
    next.disabled = start + 40 >= state.view.requests.length;
    next.onclick = () => { state.requestPage++; renderRequestList(); };
    controls.append(previous, next);
    list.append(controls);
  }
}

function subscript(value) {
  return String(value).split("").map((d) => SUBSCRIPT[Number(d)] || d).join("");
}

async function openRequest(id) {
  const token = state.token;
  const index = state.archiveView.requests.findIndex((request) => request.id === id);
  if (index < 0) return;
  state.requestPage = Math.floor(index / 40);
  state.activeRequest = id;
  renderRequestList();
  const panel = $("request-body");
  const cached = state.requests.get(id);
  panel.replaceChildren(el("p", "empty", "Reading the capture snapshot of " + id + "…"));
  if (cached) {
    renderRequestPanel(cached);
    return;
  }
  try {
    const snapshot = await api("/api/atif/request?token=" + encodeURIComponent(state.token) + "&id=" + encodeURIComponent(id));
    if (token !== state.token) return;
    state.requests.set(id, snapshot);
    if (state.requests.size > 3) state.requests.delete(state.requests.keys().next().value);
    if (state.activeRequest === id) renderRequestPanel(snapshot);
  } catch (error) {
    if (token === state.token && state.activeRequest === id) panel.replaceChildren(el("p", "empty", "Read failed: " + error.message));
  }
}

function renderRequestPanel(snapshot) {
  const panel = $("request-body");
  panel.replaceChildren();
  const request = snapshot.request;
  const title = el("h2", "", "Q" + subscript(request.position) + " · " + request.id);
  panel.append(title);
  panel.append(el("p", "rid", "stage " + (request.stage || "policy") + (request.step_id !== null ? " · steps[" + request.step_id + "]" : "")));

  if (!snapshot.captures.available) {
    panel.append(el("p", "blk-note", snapshot.note || "This trajectory has no readable capture folder."));
    const stats = el("div", "stat-row");
    stats.append(stat("Message", request.messages, ""));
    stats.append(stat("Tool definitions", request.tools, ""));
    stats.append(stat("Server input", request.server_prompt_tokens, "tok"));
    panel.append(stats);
    panel.append(el("p", "blk-note", "The messages or rendered input of this request cannot be recovered from the ATIF declarations alone."));
    return;
  }

  const stats = el("div", "stat-row");
  stats.append(stat("Message", snapshot.messages.length, "messages"));
  stats.append(stat("Tool definitions", request.tools, "tools"));
  stats.append(stat("Server input", request.server_prompt_tokens, "tok"));
  stats.append(stat("Local rebuild", request.local_prompt_tokens, "tok", request.tokens_match === false));
  if (request.tokens_match === false) stats.append(stat("Difference", (request.tokens_delta > 0 ? "+" : "") + request.tokens_delta, "tok", true));
  panel.append(stats);

  if (snapshot.note && !snapshot.messages.length) panel.append(el("p", "blk-note", snapshot.note));
  if (request.tokens_match === false) {
    const warn = el("p", "blk-note", "Local rebuild " + count(request.local_prompt_tokens) + " ≠ server " + count(request.server_prompt_tokens)
      + " (" + (request.tokens_delta > 0 ? "+" : "") + count(request.tokens_delta) + "). When the counts differ, the local sequence cannot be treated as what the server received.");
    warn.style.setProperty("color", "var(--warn)");
    panel.append(warn);
  }

  const visible = el("div", "visible");
  visible.append(el("h3", "", "Visible context V(" + request.position + ")"));
  const row = el("div", "row");
  for (const entry of snapshot.visible) {
    if (entry.key) row.append(keyChip(entry.key));
    else {
      const chip = el("span", "key injected", (entry.injected_by || "C") + " injected");
      chip.title = entry.title || "Messages injected by a compaction";
      row.append(chip);
    }
  }
  visible.append(row);
  if (snapshot.unmatched.length) {
    visible.append(el("p", "note", snapshot.unmatched.length + " message(s) have no matching block in the archive sequence"
      + (snapshot.unmatched.some((item) => item.injected_by) ? "; those marked C were injected by a compaction" : "; they may be instructions added by this request") + "."));
  }
  panel.append(visible);

  if (snapshot.checks && snapshot.checks.length) {
    const checks = el("ul", "checks");
    appendChecked(checks, snapshot.checks);
    panel.append(checks);
  }

  const tabs = el("div", "inline-tabs");
  const options = [["messages", "Message"], ["prompt", "Rendered input P̂"]];
  if (snapshot.chat_request) options.push(["chat", "Chat request"]);
  if (snapshot.response) options.push(["response", "Response"]);
  options.push(["files", "Capture files"]);
  if (!options.some(([key]) => key === state.requestTab)) state.requestTab = "messages";
  for (const [key, label] of options) {
    const button = el("button", "", label);
    button.setAttribute("aria-selected", state.requestTab === key ? "true" : "false");
    button.onclick = () => {
      state.requestTab = key;
      renderRequestPanel(snapshot);
    };
    tabs.append(button);
  }
  tabs.append(el("span", "grow"));
  if (snapshot.prompt) tabs.append(download("Download rendered input", request.id + ".rendered_prompt"));
  if (snapshot.chat_request) tabs.append(download("Download Chat request", request.id + ".chat_request"));
  panel.append(tabs);

  if (state.requestTab === "messages") panel.append(messagesView(snapshot, request));
  if (state.requestTab === "prompt") panel.append(promptView(snapshot));
  if (state.requestTab === "chat") panel.append(preView(snapshot.chat_request.text, "Captured Chat request JSON"));
  if (state.requestTab === "response") panel.append(responseView(snapshot));
  if (state.requestTab === "files") panel.append(filesView(snapshot));
}

function stat(label, value, unit, bad) {
  const node = el("div", "stat" + (bad ? " bad" : ""));
  node.append(el("small", "", label));
  const strong = el("b", "", (typeof value === "number" ? count(value) : value === null || value === undefined ? "—" : String(value)));
  node.append(strong);
  if (unit) node.append(document.createTextNode(" " + unit));
  return node;
}

function download(label, ref) {
  const link = el("button", "mini", label);
  link.onclick = async (event) => {
    event.stopPropagation();
    const path = "/api/atif/file?token=" + encodeURIComponent(state.token) + "&ref=" + encodeURIComponent(ref);
    try { await trajectorySource.download(path); }
    catch (error) { notice("Failed to read the capture file: " + error.message, "error"); }
  };
  return link;
}

function messagesView(snapshot, request) {
  const box = el("div");
  box.append(el("h3", "", "Chat messages (as captured)"));
  if (!snapshot.messages.length) {
    box.append(el("p", "blk-note", snapshot.note || "This request has no decodable messages."));
    return box;
  }
  const list = el("ul", "msg-list");
  for (const message of snapshot.messages) {
    const row = el("li", "msg" + (message.matched ? "" : " unmatched"));
    const role = message.role || "?";
    const sym = role === "user" ? "U" : role === "system" ? "S" : role === "tool" ? "O" : "M";
    row.style.setProperty("--sym", color(sym));
    const head = el("div", "msg-head");
    head.append(el("span", "role " + role, role));
    for (const part of message.parts) head.append(keyChip(part.block));
    if (message.injected_by) {
      const chip = el("span", "chip warn", "" + message.injected_by + " injected");
      chip.title = "This message was written by a compaction that wrapped the summary; it is not a U step in the archive";
      head.append(chip);
    }
    const meta = el("span", "meta", "#" + message.index + " · " + count(message.chars) + " chars");
    head.append(meta);
    row.append(head);
    const pre = el("pre");
    const body = message.content || "";
    pre.textContent = body.length > 1600 ? body.slice(0, 1600) + "\n… (click to expand all)" : (body || "(empty content)");
    pre.onclick = () => {
      pre.classList.toggle("open");
      pre.textContent = pre.classList.contains("open") ? (body || "(empty content)") : (body.length > 1600 ? body.slice(0, 1600) + "\n… (click to expand all)" : (body || "(empty content)"));
    };
    row.append(pre);
    if (message.reasoning) {
      const details = el("details", "item");
      const summary = el("summary");
      summary.append(el("span", "item-name", "reasoning_content"));
      summary.append(el("span", "item-meta", count(message.reasoning.length) + " chars"));
      details.append(summary);
      details.append(textBlock(message.reasoning, { dim: true }));
      row.append(details);
    }
    if (!message.matched) {
      row.append(el("p", "why", message.injected_by
        ? "No matching U step in the archive: this message was injected after " + message.injected_by + " wrapped the summary."
        : "No matching block in the archive: it may be an instruction added by this request, and ATIF records no step for it."));
    }
    list.append(row);
  }
  box.append(list);
  if (request.messages !== snapshot.messages.length) {
    box.append(el("p", "blk-note", "ATIF declares " + request.messages + " messages; the captured request has " + snapshot.messages.length + "."));
  }
  return box;
}

function promptView(snapshot) {
  const box = el("div");
  if (!snapshot.prompt) {
    box.append(el("p", "empty", "This request has no captured rendered input."));
    return box;
  }
  box.append(el("h3", "", "Locally rebuilt rendered input P̂"));
  box.append(el("p", "blk-note", snapshot.prompt.note + " end: " + (snapshot.prompt.tail || "").slice(-40)));
  if (snapshot.token_ids) {
    box.append(el("p", "blk-note", "Local rebuild " + count(snapshot.token_ids.count) + " tokens; first IDs " + JSON.stringify(snapshot.token_ids.head)
      + ", last IDs " + JSON.stringify(snapshot.token_ids.tail) + "."));
    if (snapshot.token_ids.note) box.append(el("p", "blk-note", snapshot.token_ids.note));
  }
  box.append(preView(snapshot.prompt.text, null, 60));
  return box;
}

function responseView(snapshot) {
  const box = el("div");
  box.append(el("h3", "", "Captured model response"));
  box.append(el("p", "blk-note", "API response fields, without the server’s raw output token IDs; the interface adds no special tokens of its own."));
  box.append(preView(snapshot.response.text, null, 40));
  return box;
}

function preView(text, label, rows) {
  const box = el("div");
  if (label) box.append(el("h3", "", label));
  const pre = el("pre", "pre-box");
  pre.textContent = text;
  if (rows) pre.style.maxHeight = rows + "vh";
  box.append(pre);
  return box;
}

function filesView(snapshot) {
  const box = el("div");
  box.append(el("h3", "", "Capture files of this request"));
  const table = el("table", "file-table");
  const head = el("tr");
  for (const label of ["File", "SHA256 check", "Size", ""]) head.append(el("th", "", label));
  table.append(head);
  for (const file of snapshot.files) {
    const row = el("tr");
    row.append(el("td", "path", file.kind + " · " + file.path));
    const ok = el("td");
    ok.append(el("span", "chip " + (file.verified ? "ok" : "bad"), file.verified ? "✓ verified" : "✗ " + (file.error || "failed")));
    row.append(ok);
    row.append(el("td", "", bytes(file.bytes)));
    const action = el("td");
    if (file.verified) {
      action.append(download("Download", snapshot.request.id + "." + file.kind));
    }
    row.append(action);
    table.append(row);
  }
  box.append(table);
  box.append(el("p", "blk-note", "Each file is checked against the SHA256 recorded in ATIF; if one is missing or does not match, the page reports an error and does not substitute a rebuild."));
  return box;
}

/* --------------------------------------------------------------------- init */


let searchTimer;
function searchBlocks() {
  clearTimeout(searchTimer);
  state.query = $("filter").value.trim();
  state.searchResults = null;
  renderStream();
  const { token, query, view } = state;
  if (!query || !view?.blocks.some((block) => block.truncated || block.items?.some((item) => item.truncated))) return;
  searchTimer = setTimeout(async () => {
    try {
      const context = view.meta.model_context;
      const hits = await api("/api/atif/search?token=" + encodeURIComponent(token) + "&q=" + encodeURIComponent(query) +
        (context ? "&context=" + encodeURIComponent(context) : ""));
      if (state.query !== query || state.token !== token || state.view !== view) return;
      state.searchResults = new Set(hits);
      renderStream();
    } catch (error) {
      if (state.query === query && state.view === view) notice("Failed to find the full text: " + error.message, "error");
    }
  }, 180);
}

function init() {
  state.mode = "archive";
  $("tab-h").onclick = () => switchMode("h");
  $("tab-v").onclick = () => switchMode("v");
  if ($("tab-analysis")) $("tab-analysis").onclick = () => switchMode("analysis");
  if ($("tab-prefix")) $("tab-prefix").onclick = () => switchMode("prefix");
  if ($("tab-archive")) $("tab-archive").onclick = () => switchMode("archive");
  for (const id of ["prefix-thinking", "prefix-effort", "context-selection", "context-format"]) {
    if ($(id)) $(id).onchange = () => { state.contextKey = null; state.modelView = null; state.contextStart = 0; if (["h", "prefix"].includes(state.mode)) loadTemplatePrefix(); };
  }
  if ($("prefix-reload")) $("prefix-reload").onclick = () => { state.contextKey = null; state.modelView = null; loadTemplatePrefix(); };
  $("reference-tokens").onclick = () => showReferenceTokens();
  $("sample").onclick = loadSample;
  $("file").onchange = () => {
    openFile($("file").files[0]);
    $("file").value = "";
  };
  $("folder").onchange = () => {
    if ($("folder").files.length) loadFolder(Array.from($("folder").files));
    $("folder").value = "";
  };
  $("library-select").onchange = () => {
    if ($("library-select").value) openFile(folderFiles[Number($("library-select").value)], folderFiles);
  };
  $("more").onclick = () => appendBlocks();
  $("prev-batch").onclick = () => renderStream(Math.max(0, state.firstBlock - state.batch));
  $("filter").oninput = searchBlocks;
  $("boundary-open").onclick = () => $("boundary-dialog").showModal();

  document.addEventListener("keydown", (event) => {
    const tag = (event.target && event.target.tagName) || "";
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) {
      if (event.key === "Escape" && event.target === $("filter")) {
        $("filter").value = "";
        searchBlocks();
        $("filter").blur();
      }
      return;
    }
    if (event.key === "/") {
      event.preventDefault();
      $("filter").focus();
      return;
    }
    if (!state.view || !["h", "archive"].includes(state.mode)) return;
    const blocks = visibleBlocks();
    if (!blocks.length) return;
    const at = blocks.findIndex((block) => block.key === state.selected);
    if (event.key === "j" || event.key === "ArrowDown") {
      event.preventDefault();
      openBlock(blocks[Math.min(blocks.length - 1, at + 1 < 0 ? 0 : at + 1)].key);
    } else if (event.key === "k" || event.key === "ArrowUp") {
      event.preventDefault();
      openBlock(blocks[Math.max(0, at - 1 < 0 ? 0 : at - 1)].key);
    } else if (event.key === "Enter" && state.selected) {
      const node = blockNode(state.selected);
      const pre = node && node.querySelector(".blk-text");
      if (pre) pre.classList.toggle("open");
    } else if (event.key === "Escape") {
      state.query = "";
      state.searchResults = null;
      $("filter").value = "";
      state.symbols = new Set();
      renderLegend();
      renderStream();
    }
  });

  loadSample();
}

init();
