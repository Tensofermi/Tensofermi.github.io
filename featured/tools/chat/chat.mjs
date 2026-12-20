// Trajectory Lab · Chat — branching conversations with any connected model.
// A conversation is a tree of messages; the "head" picks the path that is shown and sent.
import { h, uid, fmtInt, fmtTime, markdown, openStore, readLegacy, download, pickFile, slug, toast, openInSlate, toATIF } from './lab-kit.mjs?v=20261221a';
import { openConnectDialog, store as connections, providerById } from '/js/llm/connect.mjs?v=20261221a';
import { selectedToolDefinitions, openToolPreferences, toolPreferences, resolveToolCall } from '/featured/trajectory-lab/agent-tools.mjs?v=20261220a';

const $ = id => document.getElementById(id);
const db = openStore('trajectory-lab-chat-v2', 'conversations');
const PREFS = 'trajectory-lab:chat-prefs';
const MAX_TOOL_ROUNDS = 8;
const DEFAULT_SYSTEM = 'You are a helpful assistant.';

const STARTERS = [
  ['Think a problem through', 'Take a complicated idea apart', 'I’d like to analyse a problem with you. First help me clarify the motivation, the key assumptions and the possible trade-offs.\n\nThe problem: '],
  ['Write something', 'Find a more precise wording', 'Please polish this passage so it reads naturally and clearly while keeping my meaning:\n\n'],
  ['Code together', 'From idea to implementation', 'I want to build a feature. First discuss the design with me — when it applies and what it costs — then write the code step by step.\n\nFeature: '],
];

const state = { convs: new Map(), currentId: null, view: 'chat', busy: null, search: '', live: null };
const prefs = Object.assign({ system: DEFAULT_SYSTEM, maxTokens: 4096, reasoning: 'default', temperature: null, showReasoning: true }, readPrefs());
function readPrefs() { try { return JSON.parse(localStorage.getItem(PREFS)) || {}; } catch { return {}; } }
function savePrefs() { try { localStorage.setItem(PREFS, JSON.stringify(prefs)); } catch { /* ignore */ } }

// --- model of a conversation ------------------------------------------------------------------
function newConversation() {
  const now = Date.now();
  return { id: uid(), title: 'New chat', titleCustom: false, pinned: false, createdAt: now, updatedAt: now,
    system: prefs.system, profileId: null, maxTokens: prefs.maxTokens, reasoning: prefs.reasoning, temperature: prefs.temperature,
    nodes: {}, head: null };
}

const current = () => state.convs.get(state.currentId) || null;
const children = (conv, id) => Object.values(conv.nodes).filter(n => n.parentId === id).sort((a, b) => a.createdAt - b.createdAt);

function pathTo(conv, id) {
  const out = [];
  for (let n = conv.nodes[id]; n; n = conv.nodes[n.parentId]) out.unshift(n);
  return out;
}

function latestLeaf(conv, id) {
  let node = conv.nodes[id];
  for (;;) {
    const kids = children(conv, node.id);
    if (!kids.length) return node.id;
    node = kids.reduce((a, b) => (a.touchedAt || a.createdAt) >= (b.touchedAt || b.createdAt) ? a : b);
  }
}

function touch(conv, id) {
  const now = Date.now();
  for (let n = conv.nodes[id]; n; n = conv.nodes[n.parentId]) n.touchedAt = now;
}

function profileFor(conv) {
  return (conv.profileId && connections.getProfile(conv.profileId)) || connections.activeProfile();
}

function modelLabel(conv) {
  const p = profileFor(conv);
  return p ? `${providerById(p.provider).label} · ${p.model}` : 'Connect a model';
}

/** Messages for the API along a path ending at `endId` (inclusive). */
function requestMessages(conv, endId) {
  const msgs = [];
  if (conv.system?.trim()) msgs.push({ role: 'system', content: conv.system });
  for (const n of pathTo(conv, endId)) {
    if (n.role === 'user') { msgs.push({ role: 'user', content: n.content }); continue; }
    for (const turn of n.toolTurns || []) {
      msgs.push({ role: 'assistant', content: turn.content || '', toolCalls: turn.calls, reasoning_content: turn.reasoning || undefined });
      for (const r of turn.results) msgs.push({ role: 'tool', toolCallId: r.callId, content: r.content });
    }
    if (n.content || !(n.toolTurns || []).length) msgs.push({ role: 'assistant', content: n.content });
  }
  return msgs;
}

const wireMessages = msgs => msgs.map(m => {
  const out = { role: m.role, content: m.content };
  if (m.toolCalls) out.tool_calls = m.toolCalls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments } }));
  if (m.toolCallId) out.tool_call_id = m.toolCallId;
  if (m.reasoning_content) out.reasoning_content = m.reasoning_content;
  return out;
});

async function persist(conv) {
  conv.updatedAt = Date.now();
  try { await db.put(conv); } catch (e) { toast('Could not save to this browser: ' + e.message, 'error'); }
}

// --- legacy and imported data ------------------------------------------------------------------
function fromLegacy(old) {
  const nodes = {};
  let prev = null;
  for (const m of old.messages || []) {
    const parentId = m.parentId === undefined ? prev : m.parentId;
    nodes[m.id] = {
      id: m.id, parentId, role: m.role === 'USER' ? 'user' : 'assistant', content: m.content || '', reasoning: m.reasoningContent || '',
      model: m.modelName || old.model || null, createdAt: m.createdAtMillis || Date.now(), status: m.status === 'STREAMING' ? 'stopped' : (m.error ? 'error' : 'done'),
      error: m.error, usage: (m.inputTokens != null || m.outputTokens != null) ? { input: m.inputTokens ?? null, output: m.outputTokens ?? null } : null,
      toolTurns: (m.toolTurns || []).map(t => ({ content: t.content || '', reasoning: t.reasoning || '',
        calls: (t.calls || []).map(c => ({ id: c.id, name: c.function?.name || c.name, arguments: c.function?.arguments ?? c.arguments ?? '{}' })),
        results: (t.results || []).map(r => ({ callId: r.callId, content: r.content, ok: r.success !== false })) })),
    };
    prev = m.id;
  }
  return { id: old.id || uid(), title: old.title || 'Imported chat', titleCustom: !!old.isTitleCustomized, pinned: !!old.isPinned,
    createdAt: old.createdAtMillis || Date.now(), updatedAt: old.updatedAtMillis || Date.now(), system: old.systemPrompt ?? DEFAULT_SYSTEM,
    profileId: null, maxTokens: prefs.maxTokens, reasoning: 'default', temperature: null, nodes, head: old.activeHeadId ?? prev,
    legacyModel: old.model ? `${old.providerId || 'model'} · ${old.model}` : null };
}

function validConversation(c) {
  return c && typeof c === 'object' && typeof c.id === 'string' && c.nodes && typeof c.nodes === 'object'
    && Object.values(c.nodes).every(n => n && typeof n.id === 'string' && ['user', 'assistant'].includes(n.role) && typeof n.content === 'string');
}

function conversationsFromFile(data) {
  if (data?.format === 'trajectory-lab-chat/2' && Array.isArray(data.conversations)) return data.conversations.filter(validConversation);
  if (Array.isArray(data?.conversations)) return data.conversations.map(fromLegacy);   // older Chat exports
  if (data?.version === 1 && Array.isArray(data.messages)) return [fromLegacy({ messages: data.messages, title: 'Older conversation' })];
  return [];
}

// --- generation ------------------------------------------------------------------------------------
async function clientFor(conv) {
  const p = profileFor(conv);
  let client = p && connections.clientFor(p);
  if (!client) {
    const conn = await openConnectDialog({ purpose: 'Chat needs a model. Requests go from this page straight to the provider.', profileId: p?.id });
    if (!conn) return null;
    if (conv.profileId && conv.profileId !== conn.profile.id) conv.profileId = conn.profile.id;
    client = conn.client;
  }
  return { client, profile: connections.getProfile(conv.profileId) || connections.activeProfile() };
}

async function generate(conv, userNodeId) {
  if (state.busy) return;
  const resolved = await clientFor(conv);
  if (!resolved) { render(); return; }
  const { client, profile } = resolved;
  const tools = toolPreferences();
  const toolDefs = selectedToolDefinitions(tools.enabled).map(t => ({ name: t.function.name, description: t.function.description, parameters: t.function.parameters }));
  const node = { id: uid(), parentId: userNodeId, role: 'assistant', content: '', reasoning: '', toolTurns: [], model: client.model,
    provider: profile ? providerById(profile.provider).label : '', createdAt: Date.now(), status: 'streaming', usage: null };
  conv.nodes[node.id] = node;
  conv.head = node.id;
  touch(conv, node.id);
  const controller = new AbortController();
  state.busy = { convId: conv.id, nodeId: node.id, controller };
  render();
  const started = Date.now();
  const usage = { input: 0, output: 0, cachedInput: 0 };
  let sawUsage = false;
  try {
    let messages = requestMessages(conv, userNodeId);
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      let text = '';
      let reasoning = '';
      const req = { messages, maxTokens: conv.maxTokens || undefined, tools: toolDefs.length ? toolDefs : undefined };
      if (conv.reasoning && conv.reasoning !== 'default') req.reasoning = conv.reasoning;
      if (conv.temperature != null && conv.temperature !== '') req.temperature = Number(conv.temperature);
      const result = await client.chat(req, {
        signal: controller.signal,
        onEvent: e => {
          if (e.type === 'text') { text += e.delta; node.content = text; }
          else if (e.type === 'reasoning') { reasoning += e.delta; node.reasoning = (node.toolTurns.map(t => t.reasoning).filter(Boolean).join('\n\n') + (reasoning ? '\n\n' + reasoning : '')).trim(); }
          else return;
          paintLive();
        },
      });
      if (result.usage) {
        sawUsage = true;
        usage.input += result.usage.input || 0; usage.output += result.usage.output || 0; usage.cachedInput += result.usage.cachedInput || 0;
      }
      node.model = result.model || node.model;
      node.finish = result.finish;
      if (!result.toolCalls.length || round === MAX_TOOL_ROUNDS) {
        node.content = result.text;
        node.reasoning = [...node.toolTurns.map(t => t.reasoning), result.reasoning].filter(Boolean).join('\n\n');
        break;
      }
      const turn = { content: result.text, reasoning: result.reasoning, calls: result.toolCalls, results: [] };
      node.toolTurns.push(turn);
      node.content = '';
      paintLive();
      const enabled = new Set(tools.enabled);
      for (const call of result.toolCalls) {
        const r = await resolveToolCall({ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments } }, tools.mode, enabled, controller.signal);
        turn.results.push({ callId: r.callId, content: r.content, ok: r.success !== false });
        paintLive();
      }
      messages = [...messages, { role: 'assistant', content: turn.content, toolCalls: turn.calls, reasoning_content: turn.reasoning || undefined },
        ...turn.results.map(r => ({ role: 'tool', toolCallId: r.callId, content: r.content }))];
    }
    node.status = 'done';
    if (node.finish === 'length') node.note = 'The reply hit the output limit. Raise “Max output tokens” in Settings and regenerate.';
  } catch (error) {
    if (error.code === 'cancelled' || controller.signal.aborted) node.status = 'stopped';
    else { node.status = 'error'; node.error = error.message; }
  } finally {
    node.latencyMs = Date.now() - started;
    if (sawUsage) node.usage = usage;
    state.busy = null;
    state.live = null;
    if (!conv.titleCustom && conv.title === 'New chat') {
      const first = pathTo(conv, node.id).find(n => n.role === 'user');
      if (first) conv.title = first.content.replace(/\s+/g, ' ').trim().slice(0, 60) || 'New chat';
    }
    await persist(conv);
    render();
  }
}

async function send(text) {
  const conv = current() || createAndSelect();
  if (!text.trim() || state.busy) return;
  const node = { id: uid(), parentId: conv.head, role: 'user', content: text, createdAt: Date.now() };
  conv.nodes[node.id] = node;
  conv.head = node.id;
  touch(conv, node.id);
  $('input').value = '';
  autosize();
  await persist(conv);
  render();
  await generate(conv, node.id);
}

async function regenerate(nodeId) {
  const conv = current();
  const node = conv.nodes[nodeId];
  if (!node || state.busy) return;
  await generate(conv, node.parentId);
}

async function editUser(nodeId, text) {
  const conv = current();
  const old = conv.nodes[nodeId];
  if (!text.trim() || state.busy) return;
  const node = { id: uid(), parentId: old.parentId, role: 'user', content: text, createdAt: Date.now() };
  conv.nodes[node.id] = node;
  conv.head = node.id;
  touch(conv, node.id);
  await persist(conv);
  render();
  await generate(conv, node.id);
}

function switchSibling(nodeId, step) {
  const conv = current();
  const node = conv.nodes[nodeId];
  const sibs = children(conv, node.parentId ?? null);
  const i = sibs.findIndex(s => s.id === nodeId);
  const next = sibs[(i + step + sibs.length) % sibs.length];
  conv.head = latestLeaf(conv, next.id);
  touch(conv, conv.head);
  persist(conv);
  render();
}

function goTo(nodeId, exact = false) {
  const conv = current();
  conv.head = exact ? nodeId : latestLeaf(conv, nodeId);
  touch(conv, conv.head);
  persist(conv);
  render();
}

// --- conversations list -----------------------------------------------------------------------------
function createAndSelect() {
  const blank = [...state.convs.values()].find(c => !Object.keys(c.nodes).length);
  if (blank) { state.currentId = blank.id; return blank; }
  const conv = newConversation();
  state.convs.set(conv.id, conv);
  state.currentId = conv.id;
  return conv;   // saved with its first message
}

function pruneBlank() {
  for (const c of [...state.convs.values()]) {
    if (c.id !== state.currentId && !Object.keys(c.nodes).length) { state.convs.delete(c.id); db.remove(c.id); }
  }
}

function selectConversation(id) {
  if (state.busy) state.busy.controller.abort();
  state.currentId = id;
  pruneBlank();
  try { localStorage.setItem('trajectory-lab:chat-current', id); } catch { /* ignore */ }
  document.body.classList.remove('wb-side-open');
  render();
}

async function deleteConversation(id) {
  const conv = state.convs.get(id);
  if (!conv || !confirm(`Delete “${conv.title}”? This cannot be undone.`)) return;
  state.convs.delete(id);
  await db.remove(id);
  if (state.currentId === id) state.currentId = sortedConversations()[0]?.id || null;
  render();
}

function renameConversation(id) {
  const conv = state.convs.get(id);
  const title = prompt('Name this chat', conv.title);
  if (title == null || !title.trim()) return;
  conv.title = title.trim().slice(0, 120);
  conv.titleCustom = true;
  persist(conv); render();
}

function sortedConversations() {
  return [...state.convs.values()].sort((a, b) => (b.pinned - a.pinned) || (b.updatedAt - a.updatedAt));
}

// --- rendering ------------------------------------------------------------------------------------
function render() {
  renderList();
  const conv = current();
  $('chat-title').textContent = conv ? conv.title : 'New chat';
  $('model').textContent = conv ? modelLabel(conv) : modelLabel({});
  $('model').classList.toggle('is-missing', !(conv ? profileFor(conv) : connections.activeProfile()));
  const tools = toolPreferences();
  $('tools').textContent = tools.enabled.length ? `Tools · ${tools.enabled.length}` : 'Tools · off';
  document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.view === state.view)));
  $('thread').hidden = state.view !== 'chat';
  $('tree').hidden = state.view !== 'tree';
  $('send').hidden = !!state.busy;
  $('stop').hidden = !state.busy;
  $('more').classList.toggle('is-disabled', !conv || !conv.head);
  if (state.view === 'chat') renderThread(conv); else renderTree(conv);
  const head = conv?.head && conv.nodes[conv.head];
  const branching = head && children(conv, head.id).length > 0;
  $('branch-note').hidden = !branching;
  if (branching) $('branch-note').textContent = 'You are continuing from an earlier message. Sending starts a new branch here; the other branches stay in the tree.';
}

function renderList() {
  const q = state.search.trim().toLowerCase();
  const items = sortedConversations().filter(c => !q || c.title.toLowerCase().includes(q)
    || Object.values(c.nodes).some(n => n.content.toLowerCase().includes(q)));
  $('chat-list').replaceChildren(...items.map(c => h('li', { class: c.id === state.currentId ? 'is-current' : '' },
    h('button', { type: 'button', class: 'wb-list-main', onclick: () => selectConversation(c.id) },
      h('span', { class: 'wb-list-title', text: (c.pinned ? '★ ' : '') + c.title }),
      h('span', { class: 'wb-list-meta', text: `${fmtTime(c.updatedAt)} · ${Object.keys(c.nodes).length} msgs` })),
    h('details', { class: 'wb-menu wb-list-menu' },
      h('summary', { 'aria-label': 'Chat actions', text: '⋯' }),
      h('div', { class: 'wb-menu-body' },
        h('button', { type: 'button', text: c.pinned ? 'Unpin' : 'Pin', onclick: () => { c.pinned = !c.pinned; persist(c); render(); } }),
        h('button', { type: 'button', text: 'Rename', onclick: () => renameConversation(c.id) }),
        h('button', { type: 'button', class: 'is-danger', text: 'Delete', onclick: () => deleteConversation(c.id) }))))));
  $('list-empty').hidden = items.length > 0;
}

function usageLine(n) {
  const bits = [];
  if (n.model) bits.push(n.model);
  if (n.usage) bits.push(`${fmtInt(n.usage.input)} in · ${fmtInt(n.usage.output)} out` + (n.usage.cachedInput ? ` · ${fmtInt(n.usage.cachedInput)} cached` : ''));
  if (n.latencyMs) bits.push((n.latencyMs / 1000).toFixed(1) + ' s');
  return bits.join(' · ');
}

function siblingSwitch(conv, n) {
  const sibs = children(conv, n.parentId ?? null);
  if (sibs.length < 2) return null;
  const i = sibs.findIndex(s => s.id === n.id);
  return h('span', { class: 'wb-sibs' },
    h('button', { type: 'button', class: 'icon', 'aria-label': 'Previous branch', text: '‹', onclick: () => switchSibling(n.id, -1), disabled: !!state.busy }),
    h('span', { text: `${i + 1} / ${sibs.length}` }),
    h('button', { type: 'button', class: 'icon', 'aria-label': 'Next branch', text: '›', onclick: () => switchSibling(n.id, 1), disabled: !!state.busy }));
}

function copy(text, what) {
  navigator.clipboard?.writeText(text).then(() => toast(what + ' copied.'), () => toast('Copy failed.', 'error'));
}

function toolTrace(turns) {
  if (!turns?.length) return null;
  return h('div', { class: 'wb-tools' }, turns.map(t => t.calls.map(c => {
    const r = t.results.find(x => x.callId === c.id);
    return h('details', { class: 'wb-tool' + (r && !r.ok ? ' is-failed' : '') },
      h('summary', {}, h('b', { text: c.name }), h('code', { text: c.arguments.length > 80 ? c.arguments.slice(0, 80) + '…' : c.arguments }), h('span', { text: r ? (r.ok ? 'returned' : 'failed') : 'running…' })),
      h('pre', { text: 'arguments ' + c.arguments + (r ? '\n\nresult ' + r.content : '') }));
  })));
}

function messageEl(conv, n) {
  const busy = state.busy?.nodeId === n.id;
  if (n.role === 'user') {
    const body = h('div', { class: 'wb-user-text', text: n.content });
    const el = h('article', { class: 'wb-msg wb-msg-user', 'data-id': n.id },
      body,
      h('div', { class: 'wb-msg-actions' },
        siblingSwitch(conv, n),
        h('button', { type: 'button', class: 'wb-link', text: 'Copy', onclick: () => copy(n.content, 'Question') }),
        h('button', { type: 'button', class: 'wb-link', text: 'Edit', disabled: !!state.busy, onclick: () => startEdit(el, n) }),
        h('button', { type: 'button', class: 'wb-link', text: 'Branch here', title: 'Continue from this message; the next message starts a new branch', disabled: !!state.busy, onclick: () => goTo(n.id, true) })));
    return el;
  }
  const content = h('div', { class: 'wb-md' });
  content.innerHTML = markdown(n.content) || (busy ? '' : '<p class="wb-faint">(no text)</p>');
  const reasoning = n.reasoning && prefs.showReasoning ? h('details', { class: 'wb-reasoning', open: busy && !n.content },
    h('summary', { text: busy && !n.content ? 'Thinking…' : 'Reasoning' }), h('div', { class: 'wb-reasoning-text', text: n.reasoning })) : null;
  const status = n.status === 'error' ? h('p', { class: 'wb-error', text: n.error || 'The request failed.' })
    : n.status === 'stopped' ? h('p', { class: 'wb-faint', text: 'Stopped.' }) : n.note ? h('p', { class: 'wb-warn', text: n.note }) : null;
  return h('article', { class: 'wb-msg wb-msg-assistant' + (busy ? ' is-live' : ''), 'data-id': n.id },
    h('div', { class: 'wb-msg-head' }, h('span', { class: 'wb-avatar', 'aria-hidden': 'true' }), h('span', { class: 'wb-meta', text: busy ? (n.model || '') + ' · writing…' : usageLine(n) })),
    reasoning, toolTrace(n.toolTurns), content, status,
    busy ? null : h('div', { class: 'wb-msg-actions' },
      siblingSwitch(conv, n),
      h('button', { type: 'button', class: 'wb-link', text: 'Copy', onclick: () => copy(n.content, 'Reply') }),
      h('button', { type: 'button', class: 'wb-link', text: 'Regenerate', disabled: !!state.busy, onclick: () => regenerate(n.id) }),
      h('button', { type: 'button', class: 'wb-link', text: 'Branch here', disabled: !!state.busy, onclick: () => goTo(n.id, true) }),
      h('button', { type: 'button', class: 'wb-link', text: 'Open in Slate', onclick: () => openPathInSlate(n.id) })));
}

function startEdit(el, n) {
  const area = h('textarea', { class: 'wb-edit', value: n.content, rows: Math.min(12, n.content.split('\n').length + 1) });
  const form = h('form', { class: 'wb-edit-form', onsubmit: e => { e.preventDefault(); editUser(n.id, area.value); } },
    area, h('div', { class: 'wb-msg-actions' },
      h('span', { class: 'wb-faint', text: 'Saving creates a new branch; the original stays.' }),
      h('button', { type: 'button', class: 'btn secondary', text: 'Cancel', onclick: () => render() }),
      h('button', { type: 'submit', class: 'btn primary', text: 'Save and send' })));
  el.replaceWith(h('article', { class: 'wb-msg wb-msg-user is-editing' }, form));
  area.focus();
}

function renderThread(conv) {
  const thread = $('thread');
  if (!conv || !conv.head) {
    thread.replaceChildren(h('div', { class: 'wb-empty' },
      h('h2', { text: 'Start with a message' }),
      h('p', { text: 'Every edit or regeneration becomes a branch. Switch between branches on any message, or see the whole tree in Tree view.' }),
      h('div', { class: 'wb-starters' }, STARTERS.map(([t, d, p]) => h('button', { type: 'button', class: 'wb-starter', onclick: () => { $('input').value = p; autosize(); $('input').focus(); } },
        h('b', { text: t }), h('span', { text: d })))),
      h('p', { class: 'wb-faint', text: 'Chats are stored in this browser. Keys never leave this page except in requests to your provider.' })));
    return;
  }
  const stick = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 120;
  thread.replaceChildren(h('div', { class: 'wb-thread-inner' }, pathTo(conv, conv.head).map(n => messageEl(conv, n))));
  state.live = thread.querySelector('.is-live');
  if (stick || state.busy) thread.scrollTop = thread.scrollHeight;
}

let livePending = false;
function paintLive() {
  if (livePending) return;
  livePending = true;
  requestAnimationFrame(() => {
    livePending = false;
    const conv = current();
    if (!state.busy || !conv || conv.id !== state.busy.convId || state.view !== 'chat') return;
    const n = conv.nodes[state.busy.nodeId];
    const old = $('thread').querySelector(`[data-id="${n.id}"]`);
    const thread = $('thread');
    const stick = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 160;
    if (old) old.replaceWith(messageEl(conv, n));
    if (stick) thread.scrollTop = thread.scrollHeight;
  });
}

// Tree: depth on x, leaves stacked on y; the current path is highlighted.
function renderTree(conv) {
  const box = $('tree');
  if (!conv || !Object.keys(conv.nodes).length) { box.replaceChildren(h('p', { class: 'wb-empty-line', text: 'No messages yet.' })); return; }
  const onPath = new Set(conv.head ? pathTo(conv, conv.head).map(n => n.id) : []);
  const pos = new Map();
  let row = 0;
  const DX = 210, DY = 58, W = 180, H = 42;
  function place(id, depth) {
    const kids = children(conv, id);
    if (!kids.length) { pos.set(id, { x: depth, y: row++ }); return; }
    kids.forEach(k => place(k.id, depth + 1));
    const ys = kids.map(k => pos.get(k.id).y);
    pos.set(id, { x: depth, y: (Math.min(...ys) + Math.max(...ys)) / 2 });
  }
  children(conv, null).forEach(r => place(r.id, 0));
  const maxX = Math.max(...[...pos.values()].map(p => p.x));
  const width = (maxX + 1) * DX + 40, height = row * DY + 30;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('width', width); svg.setAttribute('height', height);
  svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Conversation tree');
  const X = p => 20 + p.x * DX, Y = p => 15 + p.y * DY;
  for (const n of Object.values(conv.nodes)) {
    if (!n.parentId || !pos.has(n.parentId)) continue;
    const a = pos.get(n.parentId), b = pos.get(n.id);
    const path = document.createElementNS(ns, 'path');
    const x1 = X(a) + W, y1 = Y(a) + H / 2, x2 = X(b), y2 = Y(b) + H / 2, mx = (x1 + x2) / 2;
    path.setAttribute('d', `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`);
    path.setAttribute('class', 'wb-edge' + (onPath.has(n.id) ? ' is-on' : ''));
    svg.append(path);
  }
  for (const n of Object.values(conv.nodes)) {
    const p = pos.get(n.id);
    if (!p) continue;
    const g = document.createElementNS(ns, 'g');
    g.setAttribute('class', `wb-node is-${n.role}` + (onPath.has(n.id) ? ' is-on' : '') + (n.id === conv.head ? ' is-head' : ''));
    g.setAttribute('transform', `translate(${X(p)},${Y(p)})`);
    g.setAttribute('tabindex', '0');
    g.setAttribute('role', 'button');
    const text = n.content.replace(/\s+/g, ' ').trim() || (n.toolTurns?.length ? '(tool calls)' : '(empty)');
    g.setAttribute('aria-label', `${n.role}: ${text.slice(0, 80)}`);
    const rect = document.createElementNS(ns, 'rect');
    rect.setAttribute('width', W); rect.setAttribute('height', H); rect.setAttribute('rx', 8);
    const t1 = document.createElementNS(ns, 'text');
    t1.setAttribute('x', 10); t1.setAttribute('y', 16); t1.setAttribute('class', 'wb-node-role');
    t1.textContent = n.role === 'user' ? 'User' : (n.model || 'Assistant');
    const t2 = document.createElementNS(ns, 'text');
    t2.setAttribute('x', 10); t2.setAttribute('y', 32);
    t2.textContent = text.length > 26 ? text.slice(0, 25) + '…' : text;
    const title = document.createElementNS(ns, 'title');
    title.textContent = text.slice(0, 400);
    g.append(title, rect, t1, t2);
    const go = () => { goTo(n.id); state.view = 'chat'; render(); };
    g.addEventListener('click', go);
    g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    svg.append(g);
  }
  const branches = Object.values(conv.nodes).filter(n => !children(conv, n.id).length).length;
  box.replaceChildren(h('p', { class: 'wb-tree-caption', text: `${Object.keys(conv.nodes).length} messages · ${branches} path${branches > 1 ? 's' : ''}. Click a message to open its latest path.` }), h('div', { class: 'wb-tree-scroll' }, svg));
}

// --- exports ---------------------------------------------------------------------------------------
function pathATIF(conv, endId = conv.head) {
  const turns = [];
  if (conv.system?.trim()) turns.push({ source: 'system', message: conv.system });
  for (const n of pathTo(conv, endId)) {
    if (n.role === 'user') { turns.push({ source: 'user', message: n.content, timestamp: n.createdAt }); continue; }
    for (const t of n.toolTurns || []) turns.push({ source: 'agent', message: t.content || '', reasoning: t.reasoning, toolCalls: t.calls, results: t.results, model: n.model, timestamp: n.createdAt });
    if (n.content || !(n.toolTurns || []).length) turns.push({ source: 'agent', message: n.content, reasoning: (n.toolTurns || []).length ? '' : n.reasoning, model: n.model, usage: n.usage, timestamp: n.createdAt });
  }
  const tools = selectedToolDefinitions(toolPreferences().enabled);
  const models = [...new Set(pathTo(conv, endId).filter(n => n.role === 'assistant').map(n => n.model).filter(Boolean))];
  return toATIF({ sessionId: conv.id + ':' + endId, agentName: 'Trajectory Lab Chat', modelName: models.join(', ') || modelLabel(conv), tools, turns,
    notes: 'One path through a branching Chat conversation, exported from the browser. API keys are not included.' });
}

function openPathInSlate(endId) {
  const conv = current();
  const p = profileFor(conv);
  openInSlate({ title: conv.title, model: conv.nodes[endId]?.model || p?.model || 'unknown', provider: p?.provider || 'unknown',
    messages: wireMessages(requestMessages(conv, endId)), tools: selectedToolDefinitions(toolPreferences().enabled), effort: conv.reasoning, from: 'chat' });
}

// --- settings dialog ---------------------------------------------------------------------------------
function openSettings() {
  const conv = current() || createAndSelect();
  const profiles = connections.listProfiles();
  const d = $('settings-dialog');
  $('set-connection').replaceChildren(h('option', { value: '', text: 'Default connection' + (connections.activeProfile() ? ` (${connections.describe(connections.activeProfile())})` : '') }),
    ...profiles.map(p => h('option', { value: p.id, text: connections.describe(p) })));
  $('set-connection').value = conv.profileId || '';
  $('set-system').value = conv.system ?? '';
  $('set-max').value = conv.maxTokens || '';
  $('set-reasoning').value = conv.reasoning || 'default';
  $('set-temp').value = conv.temperature ?? '';
  $('set-show-reasoning').checked = prefs.showReasoning;
  $('set-default').checked = false;
  d.showModal();
}

function saveSettings(e) {
  e.preventDefault();
  const conv = current();
  conv.profileId = $('set-connection').value || null;
  conv.system = $('set-system').value;
  conv.maxTokens = Math.max(1, Math.min(1_000_000, Number($('set-max').value) || 4096));
  conv.reasoning = $('set-reasoning').value;
  const t = $('set-temp').value.trim();
  conv.temperature = t === '' ? null : Math.max(0, Math.min(2, Number(t)));
  prefs.showReasoning = $('set-show-reasoning').checked;
  if ($('set-default').checked) Object.assign(prefs, { system: conv.system, maxTokens: conv.maxTokens, reasoning: conv.reasoning, temperature: conv.temperature });
  savePrefs();
  persist(conv);
  $('settings-dialog').close();
  toast('Settings saved.');
  render();
}

// --- wiring ----------------------------------------------------------------------------------------
function autosize() {
  const t = $('input');
  t.style.height = 'auto';
  t.style.height = Math.min(260, t.scrollHeight) + 'px';
}

function bind() {
  $('new-chat').addEventListener('click', () => { if (state.busy) return; createAndSelect(); state.view = 'chat'; render(); $('input').focus(); });
  $('search').addEventListener('input', () => { state.search = $('search').value; renderList(); });
  $('composer').addEventListener('submit', e => { e.preventDefault(); send($('input').value); });
  $('input').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send($('input').value); }
  });
  $('input').addEventListener('input', autosize);
  $('stop').addEventListener('click', () => state.busy?.controller.abort());
  $('model').addEventListener('click', async () => {
    const conv = current();
    const conn = await openConnectDialog({ purpose: 'Choose the model for this chat.', profileId: conv?.profileId || undefined });
    if (conn && conv) { conv.profileId = conn.profile.id; persist(conv); }
    render();
  });
  $('settings').addEventListener('click', openSettings);
  $('settings-form').addEventListener('submit', saveSettings);
  $('settings-cancel').addEventListener('click', () => $('settings-dialog').close());
  $('tools').addEventListener('click', async () => { await openToolPreferences(); render(); });
  document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => { state.view = b.dataset.view; render(); }));
  $('toggle-side').addEventListener('click', e => { e.stopPropagation(); document.body.classList.toggle('wb-side-open'); });
  document.querySelector('.wb-main').addEventListener('click', e => {
    if (document.body.classList.contains('wb-side-open') && e.target !== $('toggle-side')) { e.preventDefault(); document.body.classList.remove('wb-side-open'); }
  }, true);
  $('export-atif').addEventListener('click', () => { const c = current(); if (!c?.head) return; download(`${slug(c.title)}.atif.json`, JSON.stringify(pathATIF(c), null, 2)); closeMenus(); });
  $('open-slate').addEventListener('click', () => { closeMenus(); if (current()?.head) openPathInSlate(current().head); });
  $('export-chat').addEventListener('click', () => { const c = current(); if (!c) return; download(`${slug(c.title)}.chat.json`, JSON.stringify({ format: 'trajectory-lab-chat/2', conversations: [c] }, null, 2)); closeMenus(); });
  $('rename').addEventListener('click', () => { closeMenus(); if (current()) renameConversation(state.currentId); });
  $('delete').addEventListener('click', () => { closeMenus(); if (current()) deleteConversation(state.currentId); });
  $('export-all').addEventListener('click', () => {
    download('trajectory-lab-chats.json', JSON.stringify({ format: 'trajectory-lab-chat/2', exportedAt: new Date().toISOString(), conversations: sortedConversations() }, null, 2));
    toast('Exported. The file does not include any API key.');
  });
  $('import').addEventListener('click', async () => {
    const file = await pickFile();
    if (!file) return;
    if (file.error) return toast(file.error, 'error');
    const list = conversationsFromFile(file.data);
    if (!list.length) return toast('No conversations found in that file.', 'error');
    for (const c of list) { if (state.convs.has(c.id)) c.id = uid(); state.convs.set(c.id, c); await persist(c); }
    state.currentId = list[0].id;
    toast(`Imported ${list.length} conversation${list.length > 1 ? 's' : ''}.`);
    render();
  });
  document.addEventListener('click', e => { if (!e.target.closest('.wb-menu')) closeMenus(); });
  connections.onChange(() => render());
}

function closeMenus() { document.querySelectorAll('.wb-menu[open]').forEach(m => m.removeAttribute('open')); }

async function init() {
  bind();
  let list = await db.all().catch(() => []);
  if (!list.length) {
    const legacy = await readLegacy('llm-app-chat-v1', 'records', ['workspace']);
    const old = legacy.workspace?.conversations || [];
    if (old.length) {
      list = old.filter(c => (c.messages || []).length).map(fromLegacy);
      for (const c of list) await db.put(c);
      if (list.length) toast(`Brought over ${list.length} chat${list.length > 1 ? 's' : ''} from the previous version.`);
    }
  }
  for (const c of list) {
    for (const n of Object.values(c.nodes)) if (n.status === 'streaming') n.status = 'stopped';
    state.convs.set(c.id, c);
  }
  let saved = null;
  try { saved = localStorage.getItem('trajectory-lab:chat-current'); } catch { /* ignore */ }
  state.currentId = state.convs.has(saved) ? saved : sortedConversations()[0]?.id || null;
  if (!(await db.persistent())) toast('Browser storage is unavailable: chats live only in this page. Export a backup before leaving.', 'error');
  render();
  if (!connections.activeProfile()) openConnectDialog({ purpose: 'Chat talks to the model you connect. Pick any provider; the key stays in this browser.', skipLabel: 'Not now' }).then(render);
}

init();
