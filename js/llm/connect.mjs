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

// --- text ---------------------------------------------------------------------------------------
const TEXT = {
  en: {
    title: 'Connect a model', keyPh: 'Paste your API key', keyOptPh: 'API key (optional for this service)', show: 'Show', hide: 'Hide',
    modelPh: 'Model ID, e.g. from “Load list”', loadList: 'Load list', getKey: 'Get a key ↗', test: 'Test', save: 'Save and use',
    loading: 'Loading the model list…', listed: n => `${n} models available. Pick one in the Model field.`,
    emptyList: 'The service returned an empty list; type the model ID yourself.', listFailed: 'Could not load the list: ',
    testing: 'Sending a short test message…', connected: (m, s, said) => `Connected · ${m} answered in ${s} s${said ? ': “' + said + '”' : ''}.`,
    testFailed: 'Test failed: ', saved: 'Saved connections', use: 'Use', edit: 'Edit', del: 'Delete', noModel: 'no model',
    noKeyHere: 'This tab has no key for that connection yet. Enter it below.', inUse: 'In use', ready: 'Ready', needsKey: 'Needs key',
    close: 'Close', connection: 'Connection', provider: 'Provider', address: 'Address', apiKey: 'API key ', model: 'Model',
    remember: 'Remember on this device (otherwise forgotten when the tab closes)',
    privacy: 'Requests go straight from your browser to the provider; nothing passes through this site. Keys are never put in saves or exports.',
    chooseModel: 'Choose a model first.', enterKey: 'Enter an API key first.',
    groups: {}, cors: {}, notes: {},
  },
  zh: {
    title: '连接模型', keyPh: '粘贴你的 API Key', keyOptPh: 'API Key（这个服务可不填）', show: '显示', hide: '隐藏',
    modelPh: '模型 ID，可先点“拉取列表”', loadList: '拉取列表', getKey: '获取 Key ↗', test: '测试', save: '保存并使用',
    loading: '正在拉取模型列表…', listed: n => `共有 ${n} 个模型，请在“模型”一栏选择。`,
    emptyList: '服务返回了空列表，请自己填写模型 ID。', listFailed: '无法拉取列表：',
    testing: '正在发送一条简短的测试消息…', connected: (m, s, said) => `已连接 · ${m} 用时 ${s} 秒回复${said ? '：“' + said + '”' : ''}。`,
    testFailed: '测试失败：', saved: '已保存的连接', use: '使用', edit: '编辑', del: '删除', noModel: '未选模型',
    noKeyHere: '当前标签页还没有这个连接的 Key，请在下面填写。', inUse: '使用中', ready: '可用', needsKey: '需要 Key',
    close: '关闭', connection: '连接', provider: '服务商', address: '地址', apiKey: 'API Key ', model: '模型',
    remember: '在本设备上记住（否则关闭标签页后就会忘记）',
    privacy: '请求从你的浏览器直接发给服务商，不经过本站。Key 永远不会写进存档或导出文件。',
    chooseModel: '请先选择模型。', enterKey: '请先填写 API Key。',
    groups: { International: '海外', Gateways: '聚合平台', China: '国内', 'This computer': '本机', Custom: '自定义' },
    cors: {
      ok: '浏览器可以直接调用这个服务商。',
      relay: '这个服务商不允许浏览器直接调用，请把地址改成你自己的中转服务。',
      local: '运行在本机，服务端需要允许本页面的跨域请求。',
      unknown: '该服务需要允许浏览器跨域请求。',
    },
    notes: {
      ollama: '启动 Ollama 时把 OLLAMA_ORIGINS 设为本站地址，浏览器才能调用。',
      lmstudio: '在 LM Studio 的服务器设置里打开 “Enable CORS”。',
      custom: '任何兼容 OpenAI Chat Completions 格式的接口。',
    },
  },
};

const ERRORS_ZH = {
  auth: '服务拒绝了这个 API Key，或这个 Key 无权使用该模型。',
  not_found: '找不到模型或接口，请检查地址和模型名。',
  rate_limit: '被限流或额度用完，请稍后再试。',
  bad_request: '服务不接受这个请求。',
  server: '服务端出错。',
  timeout: '服务长时间没有响应。',
  cancelled: '已取消。',
  network: '网络请求失败（可能是网络不通，或服务不允许浏览器跨域调用）。',
};

/** A user-facing message for an error from the client, in the given language ('en' | 'zh'). */
export function errorText(error, lang = 'en') {
  if (lang !== 'zh' || !(error instanceof LLMError) || !ERRORS_ZH[error.code]) return error?.message || String(error);
  const status = error.status ? `（HTTP ${error.status}）` : '';
  const detail = error.detail ? ` 服务返回：${String(error.detail).slice(0, 200)}` : '';
  return ERRORS_ZH[error.code] + status + detail;
}

export function ensureConnection(options = {}) {
  const profile = store.activeProfile();
  const client = profile && store.clientFor(profile);
  if (client) return Promise.resolve({ profile, client });
  return openConnectDialog(options);
}

export function openConnectDialog({
  title, purpose = '', skipLabel = '', theme = 'auto', profileId, lang = 'en',
} = {}) {
  loadCss();
  const T = TEXT[lang] || TEXT.en;
  title ||= T.title;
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
      const og = h('optgroup', { label: T.groups[group] || group });
      for (const p of PROVIDERS.filter(x => x.group === group)) og.append(h('option', { value: p.id, text: p.label }));
      providerSelect.append(og);
    }
    const baseInput = h('input', { id: 'llm-base', type: 'url', spellcheck: 'false', autocomplete: 'off', placeholder: 'https://…/v1' });
    const keyInput = h('input', { id: 'llm-key', type: 'password', spellcheck: 'false', autocomplete: 'off', placeholder: T.keyPh });
    const showKey = h('button', { type: 'button', class: 'llm-ghost', text: T.show, 'aria-controls': 'llm-key' });
    const remember = h('input', { id: 'llm-remember', type: 'checkbox' });
    const modelInput = h('input', { id: 'llm-model', spellcheck: 'false', autocomplete: 'off', list: 'llm-models', placeholder: T.modelPh });
    const modelList = h('datalist', { id: 'llm-models' });
    const loadModels = h('button', { type: 'button', class: 'llm-ghost', text: T.loadList });
    const providerNote = h('p', { class: 'llm-note' });
    const keyLink = h('a', { target: '_blank', rel: 'noopener noreferrer', text: T.getKey });
    const status = h('p', { class: 'llm-status', role: 'status' });
    const testBtn = h('button', { type: 'button', class: 'llm-button', text: T.test });
    const saveBtn = h('button', { type: 'submit', class: 'llm-button llm-primary', text: T.save });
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
      providerNote.textContent = [T.cors[p.cors] || CORS_NOTES[p.cors], T.notes[p.id] || p.note].filter(Boolean).join(' ');
      providerNote.dataset.tone = p.cors === 'relay' ? 'warn' : '';
      keyLink.hidden = !p.keyUrl;
      if (p.keyUrl) keyLink.href = p.keyUrl;
      keyInput.placeholder = p.keyOptional ? T.keyOptPh : T.keyPh;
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
      showKey.textContent = hidden ? T.hide : T.show;
    });
    loadModels.addEventListener('click', async () => {
      controller?.abort(); controller = new AbortController();
      busy(true); setStatus(T.loading);
      try {
        const ids = await draftClient().listModels({ signal: controller.signal });
        modelList.replaceChildren(...ids.map(id => h('option', { value: id })));
        setStatus(ids.length ? T.listed(ids.length) : T.emptyList, ids.length ? 'good' : '');
        if (ids.length) modelInput.focus();
      } catch (e) {
        setStatus(e instanceof LLMError ? errorText(e, lang) : T.listFailed + e.message, 'bad');
      } finally { busy(false); }
    });
    testBtn.addEventListener('click', async () => {
      controller?.abort(); controller = new AbortController();
      busy(true); setStatus(T.testing);
      try {
        const r = await draftClient().test({ signal: controller.signal });
        const said = r.text.trim().slice(0, 60);
        setStatus(T.connected(r.model, (r.latencyMs / 1000).toFixed(1), said), 'good');
      } catch (e) {
        setStatus(e instanceof LLMError ? errorText(e, lang) : T.testFailed + e.message, 'bad');
      } finally { busy(false); }
    });
    skipBtn?.addEventListener('click', () => finish(null));

    // --- saved connections ------------------------------------------------------------------
    const savedList = h('ul', { class: 'llm-saved' });
    const savedBlock = h('section', { class: 'llm-saved-block' }, h('h3', { text: T.saved }), savedList);
    function renderSaved() {
      const profiles = store.listProfiles();
      savedBlock.hidden = !profiles.length;
      const active = store.activeId();
      savedList.replaceChildren(...profiles.map(p => {
        const ready = !!store.clientFor(p);
        const use = h('button', { type: 'button', class: 'llm-ghost', text: ready ? T.use : T.edit });
        use.addEventListener('click', () => {
          if (ready) { store.setActive(p.id); finish({ profile: p, client: store.clientFor(p) }); }
          else { fillFrom(p); setStatus(T.noKeyHere, 'warn'); keyInput.focus(); }
        });
        const edit = h('button', { type: 'button', class: 'llm-ghost', text: T.edit });
        edit.addEventListener('click', () => fillFrom(p));
        const del = h('button', { type: 'button', class: 'llm-ghost llm-danger', text: T.del, 'aria-label': T.del + ' ' + store.describe(p) });
        del.addEventListener('click', () => { store.removeProfile(p.id); if (editingId === p.id) fillFrom(null); renderSaved(); });
        return h('li', { class: p.id === active ? 'is-active' : '' },
          h('span', { class: 'llm-saved-name' }, h('b', { text: providerById(p.provider).label }), h('span', { text: p.model || T.noModel })),
          h('span', { class: 'llm-saved-state', text: ready ? (p.id === active ? T.inUse : T.ready) : T.needsKey }),
          h('span', { class: 'llm-saved-actions' }, use, ready ? edit : null, del));
      }));
    }

    // --- layout -----------------------------------------------------------------------------
    const field = (label, control, ...extra) => h('label', { class: 'llm-field' }, h('span', { class: 'llm-label', text: label }), control, ...extra);
    const form = h('form', { method: 'dialog', class: 'llm-form' },
      h('header', { class: 'llm-head' },
        h('div', {}, h('h2', { text: title }), purpose ? h('p', { class: 'llm-purpose', text: purpose }) : null),
        h('button', { type: 'button', class: 'llm-close', 'aria-label': T.close, text: '×', onclick: () => finish(null) })),
      savedBlock,
      h('section', { class: 'llm-new' },
        h('h3', { text: T.connection }),
        field(T.provider, providerSelect),
        field(T.address, baseInput),
        providerNote,
        h('div', { class: 'llm-field' },
          h('span', { class: 'llm-label' }, T.apiKey, keyLink),
          h('div', { class: 'llm-row' }, keyInput, showKey),
          h('label', { class: 'llm-check' }, remember, h('span', { text: T.remember }))),
        h('div', { class: 'llm-field' },
          h('span', { class: 'llm-label', text: T.model }),
          h('div', { class: 'llm-row' }, modelInput, loadModels), modelList)),
      h('p', { class: 'llm-privacy', text: T.privacy }),
      status,
      h('footer', { class: 'llm-foot' }, skipBtn, h('span', { class: 'llm-spacer' }), testBtn, saveBtn));

    form.addEventListener('submit', event => {
      event.preventDefault();
      let client;
      try { client = draftClient(); } catch (e) { setStatus(e.message, 'bad'); return; }
      if (!client.model) { setStatus(T.chooseModel, 'bad'); modelInput.focus(); return; }
      if (!client.hasKey && !providerById(providerSelect.value).keyOptional) { setStatus(T.enterKey, 'bad'); keyInput.focus(); return; }
      const profile = store.saveProfile({ id: editingId, provider: providerSelect.value, baseUrl: baseInput.value, model: modelInput.value },
        { key: keyInput.value.trim(), remember: remember.checked });
      store.setActive(profile.id);
      finish({ profile, client: store.clientFor(profile) });
    });

    const dialog = h('dialog', { class: 'llm-dialog' + (isDark(theme) ? ' llm-dark' : ''), 'aria-label': title, lang: lang === 'zh' ? 'zh-CN' : 'en' }, form);
    dialog.addEventListener('cancel', event => { event.preventDefault(); finish(null); });
    document.body.append(dialog);
    renderSaved();
    fillFrom(profileId ? store.getProfile(profileId) : null);
    dialog.showModal();
    (store.listProfiles().length ? savedList.querySelector('button') : providerSelect)?.focus({ preventScroll: true });
  });
}

export { store, providerById };
