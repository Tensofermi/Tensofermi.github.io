// The shared "Connect a model" dialog. Usage:
//   const conn = await openConnectDialog({ purpose: 'AI players need a model.', skipLabel: 'Play with local bots' });
//   if (conn) conn.client.chat({...})          // null when the user skipped or closed
//   const conn = await ensureConnection({...})  // reuses the active connection without asking, if it is complete

import { PROVIDERS, PROVIDER_GROUPS, CORS_NOTES, providerById } from './providers.mjs';
import { LLMError, createClient } from './client.mjs';
import * as store from './store.mjs';

let cssLoaded = false;
function loadCss() {
  if (cssLoaded || typeof document === 'undefined') return;
  cssLoaded = true;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('./connect.css?v=20261220b', import.meta.url).href;
  document.head.append(link);
}

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.filter(c => c != null));
  return el;
}

function isDark(theme) {
  if (theme === 'dark') return true;
  if (theme === 'light') return false;
  const attr = document.documentElement.dataset.theme;
  if (attr) return attr === 'dark';
  return matchMedia('(prefers-color-scheme: dark)').matches;
}

export function ensureConnection(options = {}) {
  const profile = store.activeProfile();
  const client = profile && store.clientFor(profile);
  if (client) return Promise.resolve({ profile, client });
  return openConnectDialog(options);
}

export function openConnectDialog({
  title = 'Connect a model', purpose = '', skipLabel = '', theme = 'auto', profileId,
} = {}) {
  loadCss();
  return new Promise(resolve => {
    let settled = false;
    let controller = null;
    const finish = value => {
      if (settled) return;
      settled = true;
      controller?.abort();
      dialog.close();
      dialog.remove();
      resolve(value);
    };

    // --- fields -----------------------------------------------------------------------------
    const providerSelect = h('select', { id: 'llm-provider' });
    for (const group of PROVIDER_GROUPS) {
      const og = h('optgroup', { label: group });
      for (const p of PROVIDERS.filter(x => x.group === group)) og.append(h('option', { value: p.id, text: p.label }));
      providerSelect.append(og);
    }
    const baseInput = h('input', { id: 'llm-base', type: 'url', spellcheck: 'false', autocomplete: 'off', placeholder: 'https://…/v1' });
    const keyInput = h('input', { id: 'llm-key', type: 'password', spellcheck: 'false', autocomplete: 'off', placeholder: 'Paste your API key' });
    const showKey = h('button', { type: 'button', class: 'llm-ghost', text: 'Show', 'aria-controls': 'llm-key' });
    const remember = h('input', { id: 'llm-remember', type: 'checkbox' });
    const modelInput = h('input', { id: 'llm-model', spellcheck: 'false', autocomplete: 'off', list: 'llm-models', placeholder: 'Model ID, e.g. from “Load list”' });
    const modelList = h('datalist', { id: 'llm-models' });
    const loadModels = h('button', { type: 'button', class: 'llm-ghost', text: 'Load list' });
    const providerNote = h('p', { class: 'llm-note' });
    const keyLink = h('a', { target: '_blank', rel: 'noopener noreferrer', text: 'Get a key ↗' });
    const status = h('p', { class: 'llm-status', role: 'status' });
    const testBtn = h('button', { type: 'button', class: 'llm-button', text: 'Test' });
    const saveBtn = h('button', { type: 'submit', class: 'llm-button llm-primary', text: 'Save and use' });
    const skipBtn = skipLabel ? h('button', { type: 'button', class: 'llm-button llm-quiet', text: skipLabel }) : null;

    let editingId = '';
    const setStatus = (text, tone = '') => { status.textContent = text; status.dataset.tone = tone; };

    function fillFrom(profile) {
      editingId = profile?.id || '';
      providerSelect.value = profile?.provider || 'deepseek';
      baseInput.value = profile?.baseUrl || providerById(providerSelect.value).baseUrl;
      modelInput.value = profile?.model || '';
      keyInput.value = profile ? store.keyFor(profile.id) : '';
      remember.checked = profile ? store.isRemembered(profile.id) : false;
      modelList.replaceChildren();
      describeProvider();
      setStatus('');
    }

    function describeProvider() {
      const p = providerById(providerSelect.value);
      providerNote.textContent = [CORS_NOTES[p.cors], p.note].filter(Boolean).join(' ');
      providerNote.dataset.tone = p.cors === 'relay' ? 'warn' : '';
      keyLink.hidden = !p.keyUrl;
      if (p.keyUrl) keyLink.href = p.keyUrl;
      keyInput.placeholder = p.keyOptional ? 'API key (optional for this service)' : 'Paste your API key';
    }

    function draftClient() {
      return createClient({ provider: providerSelect.value, baseUrl: baseInput.value, model: modelInput.value, key: keyInput.value });
    }

    function busy(on) {
      for (const b of [testBtn, saveBtn, loadModels]) b.disabled = on;
    }

    providerSelect.addEventListener('change', () => {
      baseInput.value = providerById(providerSelect.value).baseUrl;
      modelInput.value = '';
      modelList.replaceChildren();
      describeProvider();
      setStatus('');
    });
    showKey.addEventListener('click', () => {
      const hidden = keyInput.type === 'password';
      keyInput.type = hidden ? 'text' : 'password';
      showKey.textContent = hidden ? 'Hide' : 'Show';
    });
    loadModels.addEventListener('click', async () => {
      controller?.abort(); controller = new AbortController();
      busy(true); setStatus('Loading the model list…');
      try {
        const ids = await draftClient().listModels({ signal: controller.signal });
        modelList.replaceChildren(...ids.map(id => h('option', { value: id })));
        setStatus(ids.length ? `${ids.length} models available. Pick one in the Model field.` : 'The service returned an empty list; type the model ID yourself.', ids.length ? 'good' : '');
        if (ids.length) modelInput.focus();
      } catch (e) {
        setStatus(e instanceof LLMError ? e.message : 'Could not load the list: ' + e.message, 'bad');
      } finally { busy(false); }
    });
    testBtn.addEventListener('click', async () => {
      controller?.abort(); controller = new AbortController();
      busy(true); setStatus('Sending a short test message…');
      try {
        const r = await draftClient().test({ signal: controller.signal });
        const said = r.text.trim().slice(0, 60);
        setStatus(`Connected · ${r.model} answered in ${(r.latencyMs / 1000).toFixed(1)} s${said ? ': “' + said + '”' : ''}.`, 'good');
      } catch (e) {
        setStatus(e instanceof LLMError ? e.message : 'Test failed: ' + e.message, 'bad');
      } finally { busy(false); }
    });
    skipBtn?.addEventListener('click', () => finish(null));

    // --- saved connections ------------------------------------------------------------------
    const savedList = h('ul', { class: 'llm-saved' });
    const savedBlock = h('section', { class: 'llm-saved-block' }, h('h3', { text: 'Saved connections' }), savedList);
    function renderSaved() {
      const profiles = store.listProfiles();
      savedBlock.hidden = !profiles.length;
      const active = store.activeId();
      savedList.replaceChildren(...profiles.map(p => {
        const ready = !!store.clientFor(p);
        const use = h('button', { type: 'button', class: 'llm-ghost', text: ready ? 'Use' : 'Edit' });
        use.addEventListener('click', () => {
          if (ready) { store.setActive(p.id); finish({ profile: p, client: store.clientFor(p) }); }
          else { fillFrom(p); setStatus('This tab has no key for that connection yet. Enter it below.', 'warn'); keyInput.focus(); }
        });
        const edit = h('button', { type: 'button', class: 'llm-ghost', text: 'Edit' });
        edit.addEventListener('click', () => fillFrom(p));
        const del = h('button', { type: 'button', class: 'llm-ghost llm-danger', text: 'Delete', 'aria-label': 'Delete ' + store.describe(p) });
        del.addEventListener('click', () => { store.removeProfile(p.id); if (editingId === p.id) fillFrom(null); renderSaved(); });
        return h('li', { class: p.id === active ? 'is-active' : '' },
          h('span', { class: 'llm-saved-name' }, h('b', { text: providerById(p.provider).label }), h('span', { text: p.model || 'no model' })),
          h('span', { class: 'llm-saved-state', text: ready ? (p.id === active ? 'In use' : 'Ready') : 'Needs key' }),
          h('span', { class: 'llm-saved-actions' }, use, ready ? edit : null, del));
      }));
    }

    // --- layout -----------------------------------------------------------------------------
    const field = (label, control, ...extra) => h('label', { class: 'llm-field' }, h('span', { class: 'llm-label', text: label }), control, ...extra);
    const form = h('form', { method: 'dialog', class: 'llm-form' },
      h('header', { class: 'llm-head' },
        h('div', {}, h('h2', { text: title }), purpose ? h('p', { class: 'llm-purpose', text: purpose }) : null),
        h('button', { type: 'button', class: 'llm-close', 'aria-label': 'Close', text: '×', onclick: () => finish(null) })),
      savedBlock,
      h('section', { class: 'llm-new' },
        h('h3', { text: 'Connection' }),
        field('Provider', providerSelect),
        field('Address', baseInput),
        providerNote,
        h('div', { class: 'llm-field' },
          h('span', { class: 'llm-label' }, 'API key ', keyLink),
          h('div', { class: 'llm-row' }, keyInput, showKey),
          h('label', { class: 'llm-check' }, remember, h('span', { text: 'Remember on this device (otherwise forgotten when the tab closes)' }))),
        h('div', { class: 'llm-field' },
          h('span', { class: 'llm-label', text: 'Model' }),
          h('div', { class: 'llm-row' }, modelInput, loadModels), modelList)),
      h('p', { class: 'llm-privacy', text: 'Requests go straight from your browser to the provider; nothing passes through this site. Keys are never put in saves or exports.' }),
      status,
      h('footer', { class: 'llm-foot' }, skipBtn, h('span', { class: 'llm-spacer' }), testBtn, saveBtn));

    form.addEventListener('submit', event => {
      event.preventDefault();
      let client;
      try { client = draftClient(); } catch (e) { setStatus(e.message, 'bad'); return; }
      if (!client.model) { setStatus('Choose a model first.', 'bad'); modelInput.focus(); return; }
      if (!client.hasKey && !providerById(providerSelect.value).keyOptional) { setStatus('Enter an API key first.', 'bad'); keyInput.focus(); return; }
      const profile = store.saveProfile({ id: editingId, provider: providerSelect.value, baseUrl: baseInput.value, model: modelInput.value },
        { key: keyInput.value.trim(), remember: remember.checked });
      store.setActive(profile.id);
      finish({ profile, client: store.clientFor(profile) });
    });

    const dialog = h('dialog', { class: 'llm-dialog' + (isDark(theme) ? ' llm-dark' : ''), 'aria-label': title }, form);
    dialog.addEventListener('cancel', event => { event.preventDefault(); finish(null); });
    document.body.append(dialog);
    renderSaved();
    fillFrom(profileId ? store.getProfile(profileId) : null);
    dialog.showModal();
    (store.listProfiles().length ? savedList.querySelector('button') : providerSelect)?.focus({ preventScroll: true });
  });
}

export { store, providerById };
