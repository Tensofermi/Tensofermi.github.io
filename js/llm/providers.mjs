// Model providers the browser can talk to directly. Two wire protocols cover all of them:
// "openai" (POST {base}/chat/completions) and "anthropic" (POST {base}/v1/messages).
// cors: "ok" = preflight allows browser calls (checked 2026-12-20); "relay" = needs your own proxy;
// "local" = a server on this machine, which must allow the page's origin.

export const PROVIDERS = Object.freeze([
  { id: 'openai', label: 'OpenAI', group: 'International', protocol: 'openai', baseUrl: 'https://api.openai.com/v1',
    cors: 'ok', tokenParam: 'max_completion_tokens', streamUsage: true, json: true, reasoningEffort: true,
    keyUrl: 'https://platform.openai.com/api-keys' },
  { id: 'anthropic', label: 'Anthropic (Claude)', group: 'International', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com',
    cors: 'ok', keyUrl: 'https://console.anthropic.com/settings/keys' },
  { id: 'gemini', label: 'Google Gemini', group: 'International', protocol: 'openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', cors: 'ok', streamUsage: true, json: true,
    keyUrl: 'https://aistudio.google.com/apikey' },
  { id: 'xai', label: 'xAI (Grok)', group: 'International', protocol: 'openai', baseUrl: 'https://api.x.ai/v1',
    cors: 'ok', streamUsage: true, json: true, keyUrl: 'https://console.x.ai/' },
  { id: 'mistral', label: 'Mistral', group: 'International', protocol: 'openai', baseUrl: 'https://api.mistral.ai/v1',
    cors: 'ok', json: true, keyUrl: 'https://console.mistral.ai/api-keys' },
  { id: 'openrouter', label: 'OpenRouter', group: 'Gateways', protocol: 'openai', baseUrl: 'https://openrouter.ai/api/v1',
    cors: 'ok', streamUsage: true, json: true, keyUrl: 'https://openrouter.ai/keys' },
  { id: 'groq', label: 'Groq', group: 'Gateways', protocol: 'openai', baseUrl: 'https://api.groq.com/openai/v1',
    cors: 'ok', streamUsage: true, json: true, keyUrl: 'https://console.groq.com/keys' },
  { id: 'together', label: 'Together AI', group: 'Gateways', protocol: 'openai', baseUrl: 'https://api.together.xyz/v1',
    cors: 'ok', streamUsage: true, json: true, keyUrl: 'https://api.together.ai/settings/api-keys' },
  { id: 'deepseek', label: 'DeepSeek', group: 'China', protocol: 'openai', baseUrl: 'https://api.deepseek.com',
    cors: 'ok', streamUsage: true, json: true, keyUrl: 'https://platform.deepseek.com/api_keys' },
  { id: 'moonshot', label: 'Kimi (Moonshot)', group: 'China', protocol: 'openai', baseUrl: 'https://api.moonshot.cn/v1',
    cors: 'ok', streamUsage: false, json: true, keyUrl: 'https://platform.moonshot.cn/console/api-keys' },
  { id: 'dashscope', label: 'Qwen (Alibaba Bailian)', group: 'China', protocol: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', cors: 'ok', streamUsage: true, json: true,
    keyUrl: 'https://bailian.console.aliyun.com/' },
  { id: 'volcengine', label: 'Doubao (Volcano Ark)', group: 'China', protocol: 'openai',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', cors: 'ok', streamUsage: true, json: true,
    keyUrl: 'https://console.volcengine.com/ark' },
  { id: 'siliconflow', label: 'SiliconFlow', group: 'China', protocol: 'openai', baseUrl: 'https://api.siliconflow.cn/v1',
    cors: 'ok', streamUsage: true, json: true, keyUrl: 'https://cloud.siliconflow.cn/account/ak' },
  { id: 'minimax', label: 'MiniMax', group: 'China', protocol: 'openai', baseUrl: 'https://api.minimaxi.com/v1',
    cors: 'ok', streamUsage: false, keyUrl: 'https://platform.minimaxi.com/' },
  { id: 'zhipu', label: 'Zhipu GLM', group: 'China', protocol: 'openai', baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    cors: 'relay', streamUsage: false, keyUrl: 'https://open.bigmodel.cn/' },
  { id: 'ollama', label: 'Ollama', group: 'This computer', protocol: 'openai', baseUrl: 'http://localhost:11434/v1',
    cors: 'local', keyOptional: true, streamUsage: true, json: true,
    note: 'Start Ollama with OLLAMA_ORIGINS set to this site’s address so the browser may call it.' },
  { id: 'lmstudio', label: 'LM Studio', group: 'This computer', protocol: 'openai', baseUrl: 'http://localhost:1234/v1',
    cors: 'local', keyOptional: true, note: 'Turn on “Enable CORS” in LM Studio’s server settings.' },
  { id: 'custom', label: 'Other compatible service', group: 'Custom', protocol: 'openai', baseUrl: '',
    cors: 'unknown', keyOptional: true, note: 'Any endpoint that speaks the OpenAI Chat Completions format.' },
].map(Object.freeze));

export const PROVIDER_GROUPS = ['International', 'Gateways', 'China', 'This computer', 'Custom'];

export function providerById(id) {
  return PROVIDERS.find(p => p.id === id) || PROVIDERS.find(p => p.id === 'custom');
}

export const CORS_NOTES = Object.freeze({
  ok: 'Your browser talks to this provider directly.',
  relay: 'This provider does not allow direct browser calls. Point the address at your own relay.',
  local: 'Runs on this computer; the server must allow requests from this page.',
  unknown: 'The service must allow cross-origin requests from browsers.',
});
