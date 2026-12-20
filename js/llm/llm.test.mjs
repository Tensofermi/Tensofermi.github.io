// node --test js/llm/llm.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient, endpointFor, LLMError } from './client.mjs';
import { PROVIDERS } from './providers.mjs';

function sse(chunks, type = 'text/event-stream') {
  const enc = new TextEncoder();
  const body = new ReadableStream({ start(c) { for (const ch of chunks) c.enqueue(enc.encode(ch)); c.close(); } });
  return new Response(body, { status: 200, headers: { 'content-type': type } });
}
const data = obj => `data: ${JSON.stringify(obj)}\n\n`;

test('endpoints for both protocols', () => {
  assert.equal(endpointFor('openai', 'https://api.deepseek.com', 'chat'), 'https://api.deepseek.com/chat/completions');
  assert.equal(endpointFor('openai', 'https://api.openai.com/v1/', 'models'), 'https://api.openai.com/v1/models');
  assert.equal(endpointFor('openai', 'https://x.test/v1/chat/completions', 'chat'), 'https://x.test/v1/chat/completions');
  assert.equal(endpointFor('anthropic', 'https://api.anthropic.com', 'chat'), 'https://api.anthropic.com/v1/messages');
  assert.equal(endpointFor('anthropic', 'https://api.anthropic.com/v1', 'models'), 'https://api.anthropic.com/v1/models');
  assert.throws(() => endpointFor('openai', 'http://example.com', 'chat'), LLMError);
  assert.equal(endpointFor('openai', 'http://localhost:11434/v1', 'chat'), 'http://localhost:11434/v1/chat/completions');
});

test('every provider has a protocol and, unless custom, an address', () => {
  for (const p of PROVIDERS) {
    assert.ok(['openai', 'anthropic'].includes(p.protocol), p.id);
    if (p.id !== 'custom') assert.doesNotThrow(() => endpointFor(p.protocol, p.baseUrl, 'chat'), p.id);
  }
});

test('OpenAI-style stream: text, reasoning, split tool call and usage', async () => {
  let sent;
  const fetchImpl = async (url, init) => {
    sent = { url, init, body: JSON.parse(init.body) };
    return sse([
      data({ model: 'm1', choices: [{ delta: { reasoning_content: 'think ' } }] }),
      data({ choices: [{ delta: { content: 'Hel' } }] }),
      'data: {"choices":[{"delta":{"content":"lo"}}]}\n\ndata: ' + JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'add', arguments: '{"a":' } }] } }] }) + '\n\n',
      data({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '2}' } }] }, finish_reason: 'tool_calls' }] }),
      data({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, prompt_cache_hit_tokens: 4 } }),
      'data: [DONE]\n\n',
    ]);
  };
  const deltas = [];
  const client = createClient({ provider: 'deepseek', model: 'deepseek-chat', key: 'sk-1', fetchImpl });
  const r = await client.chat({
    messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'U' }],
    tools: [{ name: 'add', description: 'Add', parameters: { type: 'object' } }], maxTokens: 50, json: true,
  }, { onEvent: e => deltas.push(e.type) });
  assert.equal(sent.url, 'https://api.deepseek.com/chat/completions');
  assert.equal(sent.init.headers.Authorization, 'Bearer sk-1');
  assert.equal(sent.body.max_tokens, 50);
  assert.deepEqual(sent.body.stream_options, { include_usage: true });
  assert.deepEqual(sent.body.response_format, { type: 'json_object' });
  assert.equal(sent.body.tools[0].function.name, 'add');
  assert.equal(r.text, 'Hello');
  assert.equal(r.reasoning, 'think ');
  assert.deepEqual(r.toolCalls, [{ id: 'c1', name: 'add', arguments: '{"a":2}' }]);
  assert.equal(r.finish, 'tool_calls');
  assert.deepEqual(r.usage, { input: 10, output: 5, total: 15, cachedInput: 4, reasoning: null });
  assert.equal(r.model, 'm1');
  assert.ok(deltas.includes('text') && deltas.includes('reasoning') && deltas.includes('tool'));
});

test('OpenAI provider uses max_completion_tokens; tool messages round-trip', async () => {
  let body;
  const fetchImpl = async (url, init) => { body = JSON.parse(init.body); return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }), { headers: { 'content-type': 'application/json' } }); };
  const client = createClient({ provider: 'openai', model: 'x', key: 'k', fetchImpl });
  const r = await client.chat({ maxTokens: 9, stream: false, messages: [
    { role: 'user', content: 'q' },
    { role: 'assistant', content: '', toolCalls: [{ id: 't1', name: 'f', arguments: '{}' }] },
    { role: 'tool', toolCallId: 't1', content: '42' },
  ] });
  assert.equal(body.max_completion_tokens, 9);
  assert.equal(body.messages[1].content, null);
  assert.equal(body.messages[1].tool_calls[0].function.name, 'f');
  assert.deepEqual(body.messages[2], { role: 'tool', tool_call_id: 't1', content: '42' });
  assert.equal(r.text, 'ok');
  assert.equal(r.finish, 'stop');
});

test('Anthropic: request conversion and stream with thinking and tool use', async () => {
  let sent;
  const fetchImpl = async (url, init) => {
    sent = { url, headers: init.headers, body: JSON.parse(init.body) };
    return sse([
      'event: message_start\n' + data({ type: 'message_start', message: { model: 'claude-x', usage: { input_tokens: 20, output_tokens: 1 } } }),
      data({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }),
      data({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'hmm' } }),
      data({ type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }),
      data({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Hi' } }),
      data({ type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'tu1', name: 'add' } }),
      data({ type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"a":1}' } }),
      data({ type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 30 } }),
      data({ type: 'message_stop' }),
    ]);
  };
  const client = createClient({ provider: 'anthropic', model: 'claude-x', key: 'ak', fetchImpl });
  const r = await client.chat({ reasoning: 'low', maxTokens: 100, tools: [{ name: 'add', description: 'Add', parameters: { type: 'object' } }], messages: [
    { role: 'system', content: 'Be brief.' },
    { role: 'user', content: 'q' },
    { role: 'assistant', content: 'calling', toolCalls: [{ id: 'tu0', name: 'add', arguments: '{"a":0}' }] },
    { role: 'tool', toolCallId: 'tu0', content: '0' },
    { role: 'user', content: 'again' },
  ] });
  assert.equal(sent.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(sent.headers['x-api-key'], 'ak');
  assert.equal(sent.headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(sent.body.system, 'Be brief.');
  assert.deepEqual(sent.body.messages.map(m => m.role), ['user', 'assistant', 'user']);
  assert.equal(sent.body.messages[1].content[1].type, 'tool_use');
  assert.deepEqual(sent.body.messages[2].content.map(b => b.type), ['tool_result', 'text']);
  assert.equal(sent.body.thinking.budget_tokens, 1024);
  assert.ok(sent.body.max_tokens > 1024);
  assert.equal(sent.body.tools[0].input_schema.type, 'object');
  assert.equal(r.text, 'Hi');
  assert.equal(r.reasoning, 'hmm');
  assert.deepEqual(r.toolCalls, [{ id: 'tu1', name: 'add', arguments: '{"a":1}' }]);
  assert.equal(r.finish, 'tool_calls');
  assert.equal(r.usage.input, 20);
  assert.equal(r.usage.output, 30);
});

test('HTTP errors become readable LLMErrors; 429 is retried', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return new Response(JSON.stringify({ error: { message: 'bad key' } }), { status: 401 }); };
  const client = createClient({ provider: 'openai', model: 'x', key: 'k', fetchImpl });
  await assert.rejects(client.chat({ messages: [{ role: 'user', content: 'q' }] }), e => e.code === 'auth' && /bad key/.test(e.message));
  assert.equal(calls, 1);
  let n = 0;
  const flaky = async () => (++n === 1 ? new Response('{}', { status: 429 }) : new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { headers: { 'content-type': 'application/json' } }));
  const c2 = createClient({ provider: 'openai', model: 'x', key: 'k', fetchImpl: flaky, retryDelayMs: 1 });
  assert.equal((await c2.chat({ messages: [{ role: 'user', content: 'q' }] })).text, 'ok');
  assert.equal(n, 2);
});

test('missing key or model is caught before any request', async () => {
  const fetchImpl = async () => { throw new Error('should not be called'); };
  await assert.rejects(createClient({ provider: 'openai', model: '', key: 'k', fetchImpl }).chat({ messages: [] }), e => e.code === 'config');
  await assert.rejects(createClient({ provider: 'openai', model: 'm', key: '', fetchImpl }).chat({ messages: [] }), e => e.code === 'config');
  // Local servers may run without a key.
  const ok = async () => new Response(JSON.stringify({ choices: [{ message: { content: 'hi' } }] }), { headers: { 'content-type': 'application/json' } });
  assert.equal((await createClient({ provider: 'ollama', model: 'm', fetchImpl: ok }).chat({ messages: [{ role: 'user', content: 'x' }] })).text, 'hi');
});

test('model lists from both protocols', async () => {
  const openai = async () => new Response(JSON.stringify({ data: [{ id: 'b' }, { id: 'a' }] }));
  assert.deepEqual(await createClient({ provider: 'openai', model: '', key: 'k', fetchImpl: openai }).listModels(), ['a', 'b']);
  const gemini = async () => new Response(JSON.stringify({ data: [{ id: 'models/gemini-x' }] }));
  assert.deepEqual(await createClient({ provider: 'gemini', model: '', key: 'k', fetchImpl: gemini }).listModels(), ['gemini-x']);
});
