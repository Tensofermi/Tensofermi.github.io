// One client for every provider in providers.mjs. Requests and results use a neutral shape:
//   request  { messages, tools?, maxTokens?, temperature?, json?, reasoning?, stream?, extra? }
//   message  { role: 'system'|'user'|'assistant'|'tool', content, toolCalls?, toolCallId? }
//   toolCall { id, name, arguments }            (arguments is a JSON string)
//   result   { text, reasoning, toolCalls, usage, finish, model, latencyMs, request }
// Streaming deltas go to onEvent({ type: 'text'|'reasoning'|'tool'|'usage', ... }).

import { providerById } from './providers.mjs';

export class LLMError extends Error {
  constructor(code, message, { status, retryable = false, detail } = {}) {
    super(message);
    this.name = 'LLMError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    this.detail = detail;
  }
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

export function normalizeBase(raw) {
  let url;
  try { url = new URL(String(raw || '').trim()); } catch { throw new LLMError('config', 'Enter the full service address, starting with https://.'); }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.has(url.hostname))) {
    throw new LLMError('config', 'The service address must use HTTPS (plain HTTP is allowed only on this computer).');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new LLMError('config', 'The service address must not contain credentials, a query or a fragment.');
  }
  return url.href.replace(/\/+$/, '');
}

export function endpointFor(protocol, base, path) {
  const root = normalizeBase(base);
  if (protocol === 'anthropic') {
    if (path === 'chat') return root.endsWith('/v1/messages') ? root : root.replace(/\/v1$/, '') + '/v1/messages';
    return root.replace(/\/v1(\/messages)?$/, '') + '/v1/models';
  }
  const trimmed = root.replace(/\/chat\/completions$/, '');
  return trimmed + (path === 'chat' ? '/chat/completions' : '/models');
}

function statusError(status, detail) {
  const tail = detail ? ` (${detail})` : '';
  if (status === 401 || status === 403) return new LLMError('auth', 'The service rejected the API key or this model is not available to it' + tail + '.', { status, detail });
  if (status === 404) return new LLMError('not_found', 'Model or endpoint not found. Check the address and the model name' + tail + '.', { status, detail });
  if (status === 429) return new LLMError('rate_limit', 'Rate limited or out of quota. Try again shortly' + tail + '.', { status, retryable: true, detail });
  if (status === 400 || status === 422) return new LLMError('bad_request', 'The service did not accept the request' + tail + '.', { status, detail });
  if (status >= 500) return new LLMError('server', `The service is having trouble (HTTP ${status})` + tail + '.', { status, retryable: true, detail });
  return new LLMError('http', `The service returned HTTP ${status}` + tail + '.', { status, detail });
}

async function errorDetail(response) {
  try {
    const text = await response.text();
    try {
      const json = JSON.parse(text);
      const message = json?.error?.message ?? json?.message ?? json?.error ?? json?.detail;
      if (typeof message === 'string') return message.slice(0, 240);
    } catch { /* not JSON */ }
    return text.trim().slice(0, 240) || undefined;
  } catch { return undefined; }
}

// --- wire formats ---------------------------------------------------------------------------

function openaiBody(provider, model, req) {
  const messages = req.messages.map(m => {
    if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId, content: String(m.content ?? '') };
    const out = { role: m.role, content: m.content ?? '' };
    if (m.role === 'assistant' && m.toolCalls?.length) {
      out.tool_calls = m.toolCalls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments || '{}' } }));
      if (!out.content) out.content = null;
    }
    if (m.prefix) out.prefix = true;
    return out;
  });
  const body = { model, messages, stream: req.stream !== false };
  if (req.maxTokens) body[provider.tokenParam || 'max_tokens'] = req.maxTokens;
  if (req.temperature != null) body.temperature = req.temperature;
  if (req.tools?.length) body.tools = req.tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters || { type: 'object', properties: {} } } }));
  if (req.json && provider.json) body.response_format = { type: 'json_object' };
  if (req.reasoning && provider.reasoningEffort) body.reasoning_effort = req.reasoning;
  if (body.stream && provider.streamUsage) body.stream_options = { include_usage: true };
  return Object.assign(body, req.extra || {});
}

const THINKING_BUDGET = { low: 1024, medium: 4096, high: 12000 };

function anthropicBody(model, req) {
  const system = req.messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
  const turns = [];
  const push = (role, blocks) => {
    const last = turns.at(-1);
    if (last && last.role === role) last.content.push(...blocks);
    else turns.push({ role, content: blocks });
  };
  for (const m of req.messages) {
    if (m.role === 'system') continue;
    if (m.role === 'tool') {
      push('user', [{ type: 'tool_result', tool_use_id: m.toolCallId, content: String(m.content ?? '') }]);
    } else if (m.role === 'assistant') {
      const blocks = [];
      if (m.content) blocks.push({ type: 'text', text: m.content });
      for (const c of m.toolCalls || []) {
        let input = {};
        try { input = JSON.parse(c.arguments || '{}'); } catch { /* keep empty */ }
        blocks.push({ type: 'tool_use', id: c.id, name: c.name, input });
      }
      if (blocks.length) push('assistant', blocks);
    } else {
      push('user', [{ type: 'text', text: String(m.content ?? '') }]);
    }
  }
  let maxTokens = req.maxTokens || 1024;
  const body = { model, messages: turns, max_tokens: maxTokens, stream: req.stream !== false };
  if (system) body.system = system;
  if (req.temperature != null && !req.reasoning) body.temperature = req.temperature;
  if (req.tools?.length) body.tools = req.tools.map(t => ({ name: t.name, description: t.description, input_schema: t.parameters || { type: 'object', properties: {} } }));
  if (req.reasoning) {
    const budget = THINKING_BUDGET[req.reasoning] || THINKING_BUDGET.medium;
    body.thinking = { type: 'enabled', budget_tokens: budget };
    body.max_tokens = Math.max(maxTokens, budget + 1024);
  }
  return Object.assign(body, req.extra || {});
}

function openaiUsage(u) {
  if (!u) return null;
  return {
    input: u.prompt_tokens ?? null,
    output: u.completion_tokens ?? null,
    total: u.total_tokens ?? ((u.prompt_tokens ?? 0) + (u.completion_tokens ?? 0)),
    cachedInput: u.prompt_tokens_details?.cached_tokens ?? u.prompt_cache_hit_tokens ?? null,
    reasoning: u.completion_tokens_details?.reasoning_tokens ?? null,
  };
}

function anthropicUsage(u, prev = {}) {
  const input = u.input_tokens ?? prev.input ?? null;
  const output = u.output_tokens ?? prev.output ?? null;
  const cached = u.cache_read_input_tokens ?? prev.cachedInput ?? null;
  return { input, output, total: (input ?? 0) + (output ?? 0), cachedInput: cached, reasoning: null };
}

// --- streaming ------------------------------------------------------------------------------

async function* sseEvents(response, idleMs, signal) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      let timer;
      const idle = new Promise((_, reject) => { timer = setTimeout(() => reject(new LLMError('timeout', 'The stream went quiet for too long; the partial reply was kept.', { retryable: true })), idleMs); });
      let chunk;
      try { chunk = await Promise.race([reader.read(), idle]); } finally { clearTimeout(timer); }
      if (signal?.aborted) throw new LLMError('cancelled', 'Cancelled.');
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let cut;
      while ((cut = buffer.search(/\r?\n\r?\n/)) >= 0) {
        const raw = buffer.slice(0, cut);
        buffer = buffer.slice(cut).replace(/^\r?\n\r?\n/, '');
        let event = 'message';
        const data = [];
        for (const line of raw.split(/\r?\n/)) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
        }
        if (data.length) yield { event, data: data.join('\n') };
      }
    }
    if (buffer.trim().startsWith('data:')) yield { event: 'message', data: buffer.trim().slice(5).trim() };
  } finally {
    reader.releaseLock?.();
  }
}

function collector(onEvent) {
  const state = { text: '', reasoning: '', calls: [], usage: null, finish: null, model: null };
  const emit = e => { try { onEvent?.(e); } catch { /* UI errors must not break the stream */ } };
  return {
    state,
    text(delta) { if (delta) { state.text += delta; emit({ type: 'text', delta }); } },
    reasoning(delta) { if (delta) { state.reasoning += delta; emit({ type: 'reasoning', delta }); } },
    tool(index, { id, name, args }) {
      const call = state.calls[index] ??= { id: '', name: '', arguments: '' };
      if (id) call.id = id;
      if (name) call.name += name;
      if (args) call.arguments += args;
      emit({ type: 'tool', index, id: call.id, name: call.name, argumentsDelta: args || '' });
    },
    usage(u) { if (u) { state.usage = u; emit({ type: 'usage', usage: u }); } },
  };
}

async function readOpenAIStream(response, c, idleMs, signal) {
  for await (const { data } of sseEvents(response, idleMs, signal)) {
    if (data === '[DONE]') break;
    let json;
    try { json = JSON.parse(data); } catch { continue; }
    if (json.error) throw new LLMError('server', 'The service reported an error mid-stream: ' + (json.error.message || json.error), { detail: json.error.message });
    if (json.model) c.state.model = json.model;
    c.usage(openaiUsage(json.usage));
    for (const choice of json.choices || []) {
      const d = choice.delta || choice.message || {};
      c.reasoning(d.reasoning_content ?? d.reasoning ?? '');
      if (typeof d.content === 'string') c.text(d.content);
      for (const t of d.tool_calls || []) c.tool(t.index ?? 0, { id: t.id, name: t.function?.name, args: t.function?.arguments });
      if (choice.finish_reason) c.state.finish = choice.finish_reason;
    }
  }
}

async function readAnthropicStream(response, c, idleMs, signal) {
  const blocks = [];
  for await (const { event, data } of sseEvents(response, idleMs, signal)) {
    let json;
    try { json = JSON.parse(data); } catch { continue; }
    const type = json.type || event;
    if (type === 'message_start') {
      c.state.model = json.message?.model ?? null;
      c.usage(anthropicUsage(json.message?.usage || {}));
    } else if (type === 'content_block_start') {
      const block = json.content_block || {};
      blocks[json.index] = block.type;
      if (block.type === 'tool_use') c.tool(json.index, { id: block.id, name: block.name });
    } else if (type === 'content_block_delta') {
      const d = json.delta || {};
      if (d.type === 'text_delta') c.text(d.text);
      else if (d.type === 'thinking_delta') c.reasoning(d.thinking);
      else if (d.type === 'input_json_delta') c.tool(json.index, { args: d.partial_json });
    } else if (type === 'message_delta') {
      if (json.delta?.stop_reason) c.state.finish = json.delta.stop_reason;
      c.usage(anthropicUsage(json.usage || {}, c.state.usage || {}));
    } else if (type === 'error') {
      throw new LLMError('server', 'The service reported an error mid-stream: ' + (json.error?.message || 'unknown'), { retryable: json.error?.type === 'overloaded_error' });
    }
  }
  c.state.calls = c.state.calls.filter(Boolean);
}

function readOpenAIJson(json, c) {
  const message = json.choices?.[0]?.message || {};
  c.state.model = json.model ?? null;
  c.reasoning(message.reasoning_content ?? message.reasoning ?? '');
  c.text(typeof message.content === 'string' ? message.content : '');
  (message.tool_calls || []).forEach((t, i) => c.tool(i, { id: t.id, name: t.function?.name, args: t.function?.arguments }));
  c.state.finish = json.choices?.[0]?.finish_reason ?? null;
  c.usage(openaiUsage(json.usage));
}

function readAnthropicJson(json, c) {
  c.state.model = json.model ?? null;
  (json.content || []).forEach((b, i) => {
    if (b.type === 'text') c.text(b.text);
    else if (b.type === 'thinking') c.reasoning(b.thinking);
    else if (b.type === 'tool_use') c.tool(i, { id: b.id, name: b.name, args: JSON.stringify(b.input ?? {}) });
  });
  c.state.calls = c.state.calls.filter(Boolean);
  c.state.finish = json.stop_reason ?? null;
  c.usage(anthropicUsage(json.usage || {}));
}

const FINISH = { end_turn: 'stop', stop_sequence: 'stop', max_tokens: 'length', tool_use: 'tool_calls' };

// --- client ---------------------------------------------------------------------------------

export function createClient({
  provider: providerId, baseUrl, model, key = '', fetchImpl = (...a) => globalThis.fetch(...a),
  connectMs = 60000, idleMs = 60000, retries = 1, retryDelayMs = 1200,
}) {
  const provider = providerById(providerId);
  const protocol = provider.protocol;
  const base = normalizeBase(baseUrl || provider.baseUrl);
  const modelName = String(model || '').trim();
  const apiKey = String(key || '').trim();
  if (/[\r\n]/.test(apiKey)) throw new LLMError('config', 'The API key contains a line break.');

  function headers() {
    if (protocol === 'anthropic') {
      return { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true' };
    }
    const h = { 'Content-Type': 'application/json' };
    if (apiKey) h.Authorization = 'Bearer ' + apiKey;
    return h;
  }

  async function send(url, init, signal) {
    const controller = new AbortController();
    const relay = () => controller.abort();
    signal?.addEventListener('abort', relay, { once: true });
    const timer = setTimeout(() => controller.abort(), connectMs);
    try {
      return await fetchImpl(url, { ...init, signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
    } catch (error) {
      if (signal?.aborted) throw new LLMError('cancelled', 'Cancelled.');
      if (controller.signal.aborted) throw new LLMError('timeout', 'The service did not answer in time.', { retryable: true });
      throw new LLMError('network', provider.cors === 'relay'
        ? 'The browser cannot call this provider directly. Use a relay address.'
        : 'The browser could not reach the service. Check the address, the network, and whether the service allows browser (CORS) requests.', { retryable: true });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', relay);
    }
  }

  async function chatOnce(req, { signal, onEvent } = {}) {
    if (!modelName) throw new LLMError('config', 'Choose a model first.');
    if (!apiKey && !provider.keyOptional) throw new LLMError('config', 'Enter an API key first.');
    const url = endpointFor(protocol, base, 'chat');
    const body = protocol === 'anthropic' ? anthropicBody(modelName, req) : openaiBody(provider, modelName, req);
    const started = Date.now();
    const response = await send(url, { method: 'POST', headers: headers(), body: JSON.stringify(body) }, signal);
    if (!response.ok) throw statusError(response.status, await errorDetail(response));
    const c = collector(onEvent);
    const streamed = body.stream && /event-stream/.test(response.headers.get('content-type') || '');
    if (streamed) {
      if (protocol === 'anthropic') await readAnthropicStream(response, c, idleMs, signal);
      else await readOpenAIStream(response, c, idleMs, signal);
    } else {
      let json;
      try { json = await response.json(); } catch { throw new LLMError('bad_response', 'The service returned something that is not JSON.'); }
      if (protocol === 'anthropic') readAnthropicJson(json, c); else readOpenAIJson(json, c);
    }
    const s = c.state;
    return {
      text: s.text, reasoning: s.reasoning,
      toolCalls: s.calls.filter(Boolean).map((call, i) => ({ id: call.id || `call_${i}`, name: call.name, arguments: call.arguments || '{}' })),
      usage: s.usage, finish: FINISH[s.finish] || s.finish, model: s.model || modelName,
      latencyMs: Date.now() - started, request: { url, body },
    };
  }

  async function chat(req, options = {}) {
    let attempt = 0;
    while (true) {
      try {
        return await chatOnce(req, options);
      } catch (error) {
        const err = error instanceof LLMError ? error : new LLMError('unknown', String(error?.message || error));
        if (!err.retryable || attempt >= retries || options.signal?.aborted) throw err;
        attempt++;
        await new Promise(r => setTimeout(r, retryDelayMs * attempt));
      }
    }
  }

  async function listModels({ signal } = {}) {
    const url = endpointFor(protocol, base, 'models');
    const response = await send(url, { method: 'GET', headers: headers() }, signal);
    if (!response.ok) throw statusError(response.status, await errorDetail(response));
    const json = await response.json().catch(() => null);
    const items = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : Array.isArray(json) ? json : [];
    return [...new Set(items.map(m => (typeof m === 'string' ? m : m?.id || m?.name || '')).map(id => id.replace(/^models\//, '')).filter(Boolean))].sort();
  }

  async function test({ signal } = {}) {
    const result = await chatOnce({
      messages: [{ role: 'user', content: 'Reply with the single word: ready' }], maxTokens: 512, stream: false,
    }, { signal });
    // Reasoning models may spend a small budget on hidden thinking; a 200 reply is still a working connection.
    return result;
  }

  return Object.freeze({ provider, protocol, base, model: modelName, hasKey: !!apiKey, chat, listModels, test });
}
