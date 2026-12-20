// Runs the model off the main thread. A session keeps its KV cache, so the page can ask for one token at a time.
import { createDecoder, readModel, readTokenizer, sample } from './model.js?v=20261220a';

let engine;
let session;
let job = 0;

async function loadFile(path) {
    const response = await fetch(new URL(path, import.meta.url));
    if (!response.ok) throw new Error(`Could not load ${path} (HTTP ${response.status}). Try again or reload the page.`);
    return response.arrayBuffer();
}

async function loadEngine() {
    if (!engine) {
        const t0 = performance.now();
        const [weights, vocabulary] = await Promise.all([loadFile('stories260K.bin'), loadFile('tok512.bin')]);
        const model = readModel(weights);
        engine = { model, tokenizer: readTokenizer(vocabulary, model.vocab), loadMs: performance.now() - t0, bytes: weights.byteLength };
        postMessage({ type: 'loaded', loadMs: engine.loadMs, bytes: engine.bytes, pieces: engine.tokenizer.pieces });
    }
    return engine;
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 0));

function attentionRows(decode, model, length) {
    const { layers, heads, context } = model;
    const out = new Float32Array(layers * heads * length);
    for (let r = 0; r < layers * heads; r++) out.set(decode.attention.subarray(r * context, r * context + length), r * length);
    return out;
}

async function start({ prompt }) {
    const { model, tokenizer } = await loadEngine();
    const tokens = tokenizer.encode(prompt);
    if (tokens.length >= model.context) throw new Error('This opening is longer than the 512-token context. Shorten it and try again.');
    const decode = createDecoder(model);
    let logits;
    const t0 = performance.now();
    tokens.forEach((token, position) => { logits = decode(token, position); });
    session = { decode, logits, position: tokens.length, tokens: tokens.slice(), done: false };
    postMessage({ type: 'prefilled', tokens, ms: performance.now() - t0 });
}

async function run({ count, temperature, topP, id }) {
    const { model, tokenizer } = engine;
    const s = session;
    const stream = new TextDecoder();
    const batch = [];
    const t0 = performance.now();
    let produced = 0;
    let deadline = t0 + 30;
    while (produced < count && id === job) {
        if (s.position >= model.context) { s.done = 'context'; break; }
        const pick = sample(s.logits, temperature, topP);
        if (pick.token === 1 || pick.token === 2) { s.done = 'eos'; batch.push({ ...pick, text: '', eos: true }); break; }
        const position = s.position;
        const text = tokenizer.decodeToken(pick.token, stream);
        s.logits = s.decode(pick.token, s.position++);
        s.tokens.push(pick.token);
        produced++;
        batch.push({ ...pick, text, position, attention: attentionRows(s.decode, model, position + 1) });
        if (performance.now() >= deadline) {
            postMessage({ type: 'tokens', id, items: batch.splice(0) });
            await pause();
            deadline = performance.now() + 30;
        }
    }
    postMessage({ type: 'done', id, items: batch, produced, ms: performance.now() - t0, reason: s.done || (id === job ? 'limit' : 'stopped') });
}

// Messages are handled one at a time, so "start" always finishes before the "run" that follows it.
// "stop" is not queued: it bumps the job counter, which a running loop checks between batches.
let queue = Promise.resolve();
self.addEventListener('message', ({ data }) => {
    if (data.type === 'stop') { job++; return; }
    queue = queue.then(async () => {
        try {
            if (data.type === 'start') { job++; await start(data); return; }
            if (data.type === 'run') {
                if (!session) throw new Error('Start a story first.');
                job = data.id;
                await run(data);
            }
        } catch (error) {
            postMessage({ type: 'error', id: data.id, message: error instanceof Error ? error.message : 'Generation failed.' });
        }
    });
});
