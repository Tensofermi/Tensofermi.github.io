#!/usr/bin/env node
/**
 * Architecture Atlas Developer CLI
 *
 * Commands:
 *   node featured/atlas-core/tools/atlas-cli.mjs verify [--online]
 *       Verify all models in registry.js: MathML completeness, pinned SHAs, and (with --online)
 *       validate that every source #L<n> anchor lands on non-empty executable code.
 *
 *   node featured/atlas-core/tools/atlas-cli.mjs compile-math [slug|all]
 *       Compile any missing LaTeX formulas into zero-dependency native MathML (math-rendered.js).
 *       Requires `katex` installed globally or in NODE_PATH / /tmp/katex_cli.
 *
 *   node featured/atlas-core/tools/atlas-cli.mjs new --hf <org/model> --slug <slug> [--name "Title"]
 *       Fetch official config.json & pinned commit SHA from HuggingFace, auto-detect reusable
 *       building blocks (GQA/MLA/Linear/MoE/QK-Norm/MTP/ViT), and scaffold featured/<slug>/.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { gqaSpec, swigluSpec, moeSpec, kvBytesPerToken } from './blocks.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FEATURED_DIR = path.resolve(__dirname, '../..');
const REGISTRY_PATH = path.resolve(__dirname, '../registry.js');

function loadRegistry() {
  const ctx = { window: {} };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(REGISTRY_PATH, 'utf8'), ctx);
  return ctx.window.ATLAS_REGISTRY || [];
}

function loadModelContext(slug) {
  const base = path.join(FEATURED_DIR, slug);
  const ctx = {
    console, Map, Set, Array, Object, Number, String, Math, Boolean, RegExp, Error,
    document: { addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; } },
    window: {}
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(REGISTRY_PATH, 'utf8'), ctx, { filename: 'atlas-core/registry.js' });
  for (const f of ['data.js', 'math.js', 'lessons.js', 'math-rendered.js', 'operators.js', 'notation.js', 'atomic.js']) {
    const p = path.join(base, f);
    if (fs.existsSync(p)) vm.runInContext(fs.readFileSync(p, 'utf8'), ctx, { filename: `${slug}/${f}` });
  }
  return ctx;
}

function collectMissingFormulas(slug) {
  const base = path.join(FEATURED_DIR, slug);
  const raw = fs.readFileSync(path.join(base, 'math-rendered.js'), 'utf8');
  const m = raw.match(/const mathMarkup = (\{[\s\S]*\});/);
  if (!m) throw new Error(`Cannot parse mathMarkup in ${slug}/math-rendered.js`);
  const map = JSON.parse(m[1]);
  const missing = new Set();
  const ctx = loadModelContext(slug);
  ctx.typeset = s => {
    if (!Object.hasOwn(map, s)) missing.add(s);
    return '';
  };
  vm.runInContext(`
    const _toyLeftFull = [[1, 2, -1], [2, 0, 3]];
    const _toyRightFull = [[2, -1], [1, 3], [-2, 2]];
    for (const key of Object.keys(book)) {
      const nodes = atomicGraph(key);
      for (const n of nodes) {
        typeset(n.formula);
        if (n.equivalent) typeset(n.equivalent);
        const axes = n.product ? shapeTerms(n.product) : (n.shape ? shapeTerms({ shape: n.shape }) : []);
        for (const [symStr] of [...n.terms, ...axes]) typeset(symStr);
        if (n.example) for (const ex of n.example) typeset(ex);
        if (n.product && typeof toyTex === 'function') {
          const [, m, k, , nn] = n.product.factors;
          const ar = m === 1 ? 1 : 2, ak = k === 1 ? 1 : 3, bc = nn === 1 ? 1 : 2;
          const left = _toyLeftFull.slice(0, ar).map(r => r.slice(0, ak));
          const right = _toyRightFull.slice(0, ak).map(r => r.slice(0, bc));
          for (let r = 0; r < left.length; r++) {
            for (let c = 0; c < right[0].length; c++) {
              const selected = left[r].map((x, idx) => [x, right[idx][c]]);
              typeset(toyTex(r, c, selected));
            }
          }
        }
      }
    }
  `, ctx);
  // Also collect convention symbols from token-guide.js if present
  const guidePath = path.join(base, 'token-guide.js');
  if (fs.existsSync(guidePath)) {
    const guideSrc = fs.readFileSync(guidePath, 'utf8');
    const convMatch = guideSrc.match(/const conventions = (\[[\s\S]*?\n\s*\]);/);
    if (convMatch) {
      try {
        const convs = vm.runInContext(convMatch[1], ctx);
        for (const [symStr] of convs) ctx.typeset(symStr);
      } catch {}
    }
  }
  return { map, missing: [...missing], ctx };
}

function toRawUrl(blobUrl) {
  const clean = blobUrl.split('#')[0];
  if (clean.includes('github.com/')) {
    return clean.replace('https://github.com/', 'https://raw.githubusercontent.com/').replace('/blob/', '/');
  }
  if (clean.includes('huggingface.co/')) {
    return clean.replace('/blob/', '/raw/');
  }
  return null;
}

async function cmdVerify(online) {
  const registry = loadRegistry();
  let failures = 0;
  const fileCache = new Map();

  for (const entry of registry) {
    const slug = entry.path.replace(/^\.\.\//, '').replace(/\/$/, '');
    console.log(`\n[verify] ${entry.name} (${slug})`);
    const { map, missing, ctx } = collectMissingFormulas(slug);
    if (missing.length) {
      console.error(`  ✗ Missing ${missing.length} pre-rendered formulas:`, missing);
      failures += missing.length;
    } else {
      console.log(`  ✓ MathML complete (${Object.keys(map).length} formulas)`);
    }

    const sources = vm.runInContext(`
      Object.entries(book).map(([k, g]) => ({ key: k, source: g.source, href: sourceHref(g.source) }))
    `, ctx);

    let unpinned = 0;
    let badLines = 0;
    for (const s of sources) {
      if (/\/blob\/(main|master)\//.test(s.href)) {
        console.error(`  ✗ Unpinned branch URL in ${s.key}: ${s.href}`);
        unpinned++;
      }
      if (online && s.href.includes('#L')) {
        const rawUrl = toRawUrl(s.href);
        const lineNo = Number(s.href.split('#L')[1]);
        if (rawUrl && Number.isInteger(lineNo)) {
          if (!fileCache.has(rawUrl)) {
            const res = await fetch(rawUrl, { headers: { 'User-Agent': 'atlas-cli' } });
            if (!res.ok) throw new Error(`HTTP ${res.status} for ${rawUrl}`);
            fileCache.set(rawUrl, (await res.text()).split('\n'));
          }
          const lines = fileCache.get(rawUrl);
          const text = (lines[lineNo - 1] || '').trim();
          if (!text || text.startsWith('#') || text.startsWith('"""')) {
            console.error(`  ✗ Bad anchor ${s.key} (${s.source}): L${lineNo} = ${JSON.stringify(text)}`);
            badLines++;
          }
        }
      }
    }
    if (!unpinned) console.log(`  ✓ All ${sources.length} source links pinned to immutable SHAs / papers`);
    if (online && !badLines) console.log(`  ✓ All online #L<n> line anchors land on executable code`);
    failures += unpinned + badLines;
  }

  if (failures > 0) {
    console.error(`\nVerification FAILED with ${failures} issue(s).`);
    process.exit(1);
  }
  console.log('\nAll registered Architecture Atlases passed verification.');
}

async function cmdCompileMath(target) {
  let katex;
  try {
    ({ default: katex } = await import('katex'));
  } catch {
    try {
      const req = createRequire(process.env.KATEX_PKG || '/tmp/katex_cli/package.json');
      katex = req('katex');
    } catch {
      console.error('KaTeX not found. Install with: npm i -g katex (or in /tmp/katex_cli).');
      process.exit(1);
    }
  }
  const registry = loadRegistry();
  const slugs = target === 'all'
    ? registry.map(r => r.path.replace(/^\.\.\//, '').replace(/\/$/, ''))
    : [target];

  for (const slug of slugs) {
    const { map, missing } = collectMissingFormulas(slug);
    if (!missing.length) {
      console.log(`[compile-math] ${slug}: 0 missing formulas (total ${Object.keys(map).length})`);
      continue;
    }
    for (const texStr of missing) {
      const html = katex.renderToString(texStr, { output: 'mathml', displayMode: true, throwOnError: true });
      const mm = html.match(/<math[\s\S]*<\/math>/);
      if (!mm) throw new Error(`KaTeX failed to produce MathML for: ${texStr}`);
      map[texStr] = mm[0];
    }
    const sorted = Object.fromEntries(Object.keys(map).sort().map(k => [k, map[k]]));
    const out = '// Pre-rendered native MathML (compiled via KaTeX, zero runtime dependency).\nconst mathMarkup = ' + JSON.stringify(sorted) + ';\n';
    fs.writeFileSync(path.join(FEATURED_DIR, slug, 'math-rendered.js'), out);
    console.log(`[compile-math] ${slug}: compiled ${missing.length} new formulas (total ${Object.keys(sorted).length})`);
  }
}

async function cmdNew(args) {
  const getArg = name => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : null;
  };
  const hfRepo = getArg('--hf');
  const slug = getArg('--slug');
  const displayName = getArg('--name') || (hfRepo ? hfRepo.split('/').pop() : slug);
  if (!hfRepo || !slug) {
    console.error('Usage: node atlas-cli.mjs new --hf <org/model> --slug <slug> [--name "Model Name"]');
    process.exit(1);
  }

  console.log(`[new] Fetching HuggingFace metadata & config.json for ${hfRepo}...`);
  const metaRes = await fetch(`https://huggingface.co/api/models/${hfRepo}`, { headers: { 'User-Agent': 'atlas-cli' } });
  if (!metaRes.ok) throw new Error(`Failed to fetch HF model info: HTTP ${metaRes.status}`);
  const meta = await metaRes.json();
  const sha = meta.sha || 'main';

  const cfgRes = await fetch(`https://huggingface.co/${hfRepo}/raw/${sha}/config.json`, { headers: { 'User-Agent': 'atlas-cli' } });
  if (!cfgRes.ok) throw new Error(`Failed to fetch config.json: HTTP ${cfgRes.status}`);
  const cfg = await cfgRes.json();
  const textCfg = cfg.text_config || cfg;

  const layers = textCfg.num_hidden_layers || 32;
  const hiddenSize = textCfg.hidden_size || 4096;
  const vocabSize = textCfg.vocab_size || 128000;
  const numHeads = textCfg.num_attention_heads || 32;
  const numKvHeads = textCfg.num_key_value_heads || numHeads;
  const headDim = textCfg.head_dim || Math.round(hiddenSize / numHeads);
  const interSize = textCfg.intermediate_size || hiddenSize * 4;
  const contextLen = textCfg.max_position_embeddings || 32768;
  const kvLoraRank = textCfg.kv_lora_rank || 0;
  const routedExperts = textCfg.n_routed_experts || textCfg.num_local_experts || textCfg.num_experts || 0;
  const activeExperts = textCfg.num_experts_per_tok || textCfg.top_k || 0;
  const sharedExperts = textCfg.n_shared_experts || textCfg.num_shared_experts || 0;
  const hasMtp = Boolean(textCfg.num_nextn_predict_layers);
  const hasVision = Boolean(cfg.vision_config);
  const hasQkNorm = Boolean(textCfg.use_qk_norm || textCfg.qk_layernorm);
  const tied = Boolean(textCfg.tie_word_embeddings);

  const detected = [
    kvLoraRank > 0 ? `MLA (kv_lora_rank=${kvLoraRank})` : (numKvHeads < numHeads ? `GQA (${numHeads}:${numKvHeads} × ${headDim})` : `MHA (${numHeads} × ${headDim})`),
    hasQkNorm ? 'QK-Norm' : null,
    routedExperts > 0 ? `Sparse MoE (${activeExperts}/${routedExperts}${sharedExperts ? ` + ${sharedExperts} shared` : ''})` : `Dense FFN (${interSize})`,
    hasMtp ? `MTP (${textCfg.num_nextn_predict_layers} layers)` : null,
    hasVision ? 'Multimodal Vision Encoder' : null,
    tied ? 'Tied LM Head' : 'Untied LM Head'
  ].filter(Boolean);

  const outDir = path.join(FEATURED_DIR, slug);
  fs.mkdirSync(outDir, { recursive: true });

  const manifest = {
    id: slug.replace(/-atlas$/, ''),
    name: displayName,
    hfRepo,
    pinnedSha: sha,
    detectedBlocks: detected,
    specs: {
      layers, hiddenSize, vocabSize, numHeads, numKvHeads, headDim, interSize,
      contextLen, kvLoraRank, routedExperts, activeExperts, sharedExperts,
      hasMtp, hasVision, hasQkNorm, tied,
      kvBytesPerTokenFp16: kvBytesPerToken({ layers, numKvHeads, headDim, kvLoraRank })
    },
    blockTemplates: {
      attention: kvLoraRank > 0 ? null : gqaSpec({ hiddenSize, numHeads, numKvHeads, headDim, qkNorm: hasQkNorm }),
      ffn: routedExperts > 0
        ? moeSpec({ hiddenSize, interSize, routedExperts, activeExperts, sharedExperts })
        : swigluSpec({ hiddenSize, interSize })
    }
  };
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  console.log('\n[new] Generated manifest:', path.join(outDir, 'manifest.json'));
  console.log('[new] Pinned SHA:', sha);
  console.log('[new] Auto-detected reusable blocks:', detected.join(' · '));
  console.log('\nSuggested registry.js entry:');
  console.log(JSON.stringify({
    id: manifest.id,
    name: displayName,
    shortName: `${displayName} · Architecture atlas`,
    path: `../${slug}/`,
    hfRepo,
    pinnedSha: sha,
    compare: {
      params: 'TODO: total / active params',
      topology: `${layers}-layer trunk`,
      position: 'RoPE (TODO: check the context limit)',
      attentionKv: detected[0],
      ffn: routedExperts > 0 ? `${activeExperts}/${routedExperts} MoE` : `Dense ${interSize}`,
      residual: 'Pre-RMSNorm single residual stream (TODO: check)'
    }
  }, null, 2));
}

const [, , cmd, ...rest] = process.argv;
if (cmd === 'verify') await cmdVerify(rest.includes('--online'));
else if (cmd === 'compile-math') await cmdCompileMath(rest[0] || 'all');
else if (cmd === 'new') await cmdNew(rest);
else {
  console.log('Usage:\n  atlas-cli.mjs verify [--online]\n  atlas-cli.mjs compile-math [slug|all]\n  atlas-cli.mjs new --hf <org/model> --slug <slug> [--name "Title"]');
}
