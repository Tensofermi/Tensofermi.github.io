export const DEFAULT_MODEL_SETTINGS = Object.freeze({ baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' });

export const MODEL_PRESETS = Object.freeze([
  Object.freeze({ id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' }),
  Object.freeze({ id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' }),
  Object.freeze({ id: 'siliconflow', label: 'SiliconFlow', baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-72B-Instruct' }),
  Object.freeze({ id: 'openrouter', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'deepseek/deepseek-chat' }),
  Object.freeze({ id: 'ollama', label: 'Ollama (local)', baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:14b' }),
]);

export function completionEndpoint(baseUrl) {
  let url;
  try { url = new URL(baseUrl.trim()); } catch { throw new Error('Enter the full model service URL.'); }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('The model service needs HTTPS; services on this machine may use HTTP.');
  }
  if (url.username || url.password || url.search || url.hash) throw new Error('The service URL must not contain credentials, query parameters or a fragment.');
  url.pathname = url.pathname.replace(/\/+$/, '');
  if (!url.pathname.endsWith('/chat/completions')) url.pathname = `${url.pathname === '/' ? '' : url.pathname}/chat/completions`;
  return url.href;
}

function modelError(code, message, retryable = false) {
  const error = new Error(message);
  error.code = code;
  if (retryable) error.retryable = true;
  return error;
}

function statusError(status) {
  if (status === 401 || status === 403) return modelError('authorization', 'The model service refused authorisation. Check the key and the model permissions.');
  if (status === 429) return modelError('rate_limit', 'The model service is rate-limiting. You can retry later.', true);
  if (status === 404) return modelError('endpoint', 'Model or endpoint not found. Check the service URL and the model name.');
  if (status === 400 || status === 422) return modelError('parameters', 'The model service does not accept this request format. Check the endpoint type and model settings.');
  if (status >= 500 && status <= 599) return modelError('http', `The model service is busy right now (HTTP ${status}).`, true);
  return modelError('http', `The model service returned HTTP ${status}.`);
}

function tokenUsage(raw) {
  const usage = {};
  for (const [reportedKey, usageKey] of [['prompt_tokens', 'inputTokens'], ['completion_tokens', 'outputTokens'], ['total_tokens', 'totalTokens']]) {
    if (Number.isSafeInteger(raw?.[reportedKey]) && raw[reportedKey] >= 0) usage[usageKey] = raw[reportedKey];
  }
  if (usage.totalTokens === undefined && usage.inputTokens !== undefined && usage.outputTokens !== undefined) {
    usage.totalTokens = usage.inputTokens + usage.outputTokens;
  }
  return Object.keys(usage).length ? usage : null;
}

function waitWithSignal(ms, signal) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(modelError('cancelled', 'Request cancelled.'));
      return;
    }
    let timer;
    const onAbort = () => {
      clearTimeout(timer);
      reject(modelError('cancelled', 'Request cancelled.'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
  });
}

export function createModelAdapter({
  baseUrl, model, key, timeoutMs = 28000, retries = 0, retryDelayMs = 900,
  fetchImpl = globalThis.fetch, tokenParameter = 'max_tokens',
}) {
  const destination = completionEndpoint(baseUrl);
  const modelName = model.trim();
  const apiKey = key.trim();
  if (!modelName || modelName.length > 160) throw new Error('Enter a valid model name.');
  if (!apiKey || /[\r\n]/.test(apiKey)) throw new Error('Enter a valid API key.');
  if (!['max_tokens', 'max_completion_tokens'].includes(tokenParameter)) throw new Error('Invalid output limit parameter.');
  const maxRetries = Number.isSafeInteger(retries) ? Math.max(0, Math.min(3, retries)) : 0;

  async function singleAttempt(messages, { signal, maxTokens = 560 } = {}) {
    if (signal?.aborted) throw modelError('cancelled', 'Request cancelled.');
    const controller = new AbortController();
    let timeout;
    let listener;
    const interrupted = new Promise((_, reject) => {
      listener = () => {
        reject(modelError('cancelled', 'Request cancelled.'));
        controller.abort();
      };
      signal?.addEventListener('abort', listener, { once: true });
      timeout = setTimeout(() => {
        reject(modelError('timeout', 'The model timed out.', true));
        controller.abort();
      }, timeoutMs);
    });
    try {
      return await Promise.race([interrupted, (async () => {
        let response;
        try {
          response = await fetchImpl(destination, {
            method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
            cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: controller.signal,
            body: JSON.stringify({ model: modelName, messages, stream: false, [tokenParameter]: maxTokens }),
          });
        } catch {
          throw modelError('network', 'The browser cannot reach the model service. Check the network, HTTPS and the service’s CORS settings.', true);
        }
        if (!response.ok) throw statusError(response.status);
        let json;
        try { json = await response.json(); } catch { throw modelError('invalid_response', 'The model service returned unreadable JSON.'); }
        const message = json?.choices?.[0]?.message;
        const text = typeof message?.content === 'string' ? message.content : '';
        return { text, usage: tokenUsage(json?.usage) };
      })()]);
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', listener);
    }
  }

  async function generate(messages, options = {}) {
    let lastError;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        return await singleAttempt(messages, options);
      } catch (error) {
        lastError = error;
        if (!error?.retryable || attempt >= maxRetries || options.signal?.aborted) throw error;
        await waitWithSignal(retryDelayMs * (attempt + 1), options.signal);
      }
    }
    throw lastError;
  }

  async function test({ signal } = {}) {
    const reply = await generate([
      { role: 'system', content: 'This is a connectivity test. Reply with a short JSON object.' },
      { role: 'user', content: 'Reply with {"ok":true}.' },
    ], { signal, maxTokens: 96 });
    if (!reply.text.trim()) throw modelError('invalid_response', 'The service answered but returned no readable chat content.');
    return { ok: true, destination, model: modelName, usage: reply.usage };
  }

  return Object.freeze({ destination, model: modelName, generate, test });
}
