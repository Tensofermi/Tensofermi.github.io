// Effective (right-multiplying) matrices; tensor-parallel shards are combined.
const mm = (name, a, m, k, b, n, out, note='') => ({
  name, factors:[a,m,k,b,n,out], note
});
const section = (title, source, ops) => ({
  title, source, ops: ops.flat().flatMap(o=>[o,...(afterProduct[o.name]||[])])
});
const rope = op('Rotate the last 64 dims',
  '512 = 448 original channels + 32 rotated pairs','Each pair uses an angle set by position and frequency; the output size is unchanged.');
const queryOps = [
  mm('Low-rank query projection','X','T',5120,'Wq,a',1280,'R','X is the attention sub-block’s input after its Pre-RMSNorm.'),
  rms('Normalise the query latent','R',1280),
  mm('Expand into 64 query heads','Qᵣ','T',1280,'Wq,b',32768,'Qflat'),
  op('Split out the head axis','[T, 32768] → [T, 64, 512]'),rope
];
const windowOps = [mm('Project to the shared KV latent','X','T',5120,'Wkv',512,'Z'),
  rms('KV normalisation','Z',512),rope,
  op('Write the window and read','[128, 512] per request; take out [Jw, 512]',
    'Ring buffer during decode, Jw ≤ 128. Prefill gathers positions by each query’s causal window.')];
const sparseOps = [
  op('Gather the valid entries','V[J, 512]; Q[64, 512]',
    'Shown for one query position. SWA layers contain only the window; CSA2 joins the window with the selected global entries. J is the number of valid entries.'),
  mm('Each head scores the selected positions','Q','64',512,'Vᵀ','J','S','On the right is the transposed set of selected cache entries. The 64 heads share the same latent.'),
  op('Normalisation with a sink',
    '[64, J] → [64, J]','Invalid positions are left out of the sum. Each head’s sink only adds to the denominator.'),
  mm('Weighted merge','P','64','J','V',512,'O','The same KV latent also provides the values.')
];
const outOps = [op('Undo the position rotation on the output','[T, 64, 512], only the last 64 dims rotate'),
  op('Split the heads into 8 groups','[T, 64, 512] → [T, 8, 4096]'),
  mm('Separate low-rank projection per group','Gg','T',4096,'Wo,a[g]',1024,'Ug','Computed separately for g = 0…7. Each group contains eight 512-dim heads.'),
  mm('Concatenate group outputs and project back','concat(Ug)','T',8192,'Wo,b',5120,'Y')];
const indexQ = [mm('Indexer query projection','Qᵣ','T',1280,'Wi,q',4096,'Qi'),
  op('Split heads, rotate, quantise','[T, 4096] → [T, 32, 128]'),
  mm('Weight of each index head','X','T',5120,'Wi,h',32,'A'),
  mm('Multiply indexer queries by past keys','Qi[t]','32',128,'Kiᵀ','C','S','Computed separately for each query. C is the number of candidate positions scored.'),
  op('Combine scores across heads','[32, C] → [C]'),
  op('Select global addresses','At most 512 valid addresses per query','ρ is the compression ratio; the candidate pool is the set of positions this layer may search. Addresses are chosen by score only among causally visible entries in the pool, then sorted by position.')];
const indexK = [mm('Produce index keys from the unrotated main latent','Zn','C',512,'Wi,k',128,'Ki'),
  rms('Normalise the index keys','Ki',128,'C'),op('Rotate and cache the index keys','[C, 128] → [C, 128]')];
const ratioOne = [mm('Produce per-position main KV','Xenc','T',5120,'Wmain',512,'Z'),rms('Main KV normalisation','Z',512)];
const ratioTwo = [mm('Content for each position','X','T',5120,'Wmain',512,'V'),
  mm('Channel gates in parallel','X','T',5120,'Wgate',512,'G'),
  op('Per-channel pooling within a group',
     '[S, 512] per request → [⌊S/2⌋, 512]','r is 0 or 1. During decode an entry is appended only once two positions have accumulated.'),
  rms('Normalise the compressed entries','Z',512,'C')];
const cacheWrite=op('Store the main cache','[C, 512]; one E4M3 scale per 16 channels','Index keys are derived from Z before rotation. C here is the number of entries completed for this request.');
const expertOps = routed => [
  mm('Gate branch','Xₑ','N',5120,'W1',2304,'G','N is the number of token rows this expert receives. The shared expert processes every row.'),
  mm('Up branch','Xₑ','N',5120,'W3',2304,'U','The two branches use the same input and different weights.'),
  op('Clipping and SwiGLU',
     '[N, 2304] ⊙ [N, 2304] → [N, 2304]','⊙ means element-wise multiplication.'),
  ...(routed?[op('Multiply by the routing weight','[N, 1] ⊙ [N, 2304] → [N, 2304]','The reference code multiplies by the routing weight first, then applies the down projection.')]:[]),
  mm('Down branch',routed?'A′':'A','N',2304,'W2',5120,'Yₑ')
];
const normRead = [op('Sum over the 4 residual streams','[T, 4] × [T, 4, 5120] → [T, 5120]','Each row uses the read coefficients produced by the previous sub-block.'),rms('Pre-sub-block normalisation','h',5120)];
const book = {
 ids:section('Tokenisation and integer ids','model.py#L1256',[op('Encode the input sequence','text → int[B, S]','Tokenisation happens outside the language trunk; the ids then serve as lookup addresses.')]),
 lookup:section('Vocabulary gather','model.py#L152',[op('Read weight rows','[B,S] vocabulary ids → [B,S,5120] embedding components','The equivalent algebra is a one-hot vector times the embedding table; the code simply takes rows by id.')]),
 patch:section('Patch projection','vision.py#L37',[op('Unfold RGB patches','[P, 3, 14, 14] → [P, 588]','P is the number of patches in the image.'),mm('Linear projection','patch','P',588,'Wpatch',1024,'Z','This linear layer also adds a 1024-dim bias.')]),
 vit:section('One vision block × 32','vision.py#L74',[
   rms('Pre-attention normalisation','Xvis',1024,'P'),mm('Fused QKV projection','Xvn','P',1024,'Wqkv',3072,'QKV','Add the bias and split into Q, K, V of [P,16,64] each. Q and K are rotated by 2D position.'),
   mm('Per-head scores','Qh','P',64,'Khᵀ','P','S'),mm('Per-head read','softmax(S/8)','P','P','Vh',64,'Oh','Each head normalises along the key positions.'),
   mm('Project back to the residual','concat(Oh)','P',1024,'Wo',1024,'A','Add the bias and the vision block input to get Y.'),
   mm('Vision feed-forward, two branches','RMS(Y)','P',1024,'W1',5632,'GU'),
   op('SwiGLU','[P,5632] → [P,2816]'),
   mm('Feed-forward output','F','P',2816,'W2',1024,'Z','This block outputs Y + Z. After the 32nd block there is another RMSNorm.')]),
 unshuffle:section('Spatial rearrangement','vision.py#L114',[op('Pad and rearrange','[image height, image width, 1024] → [P′,9216]','P′ = ⌈H/3⌉ × ⌈W/3⌉. Each row is made of the features of nine neighbouring patches.')]),
 align:section('Vision-to-language projection','vision.py#L106',[mm('Layer 1','U','P′',9216,'W1',5120,'A','Add the bias, then element-wise GELU.'),mm('Layer 2','F','P′',5120,'W2',5120,'Z','The output also adds b₂.')]),
 merge:section('Write by position','model.py#L1231',[op('Replace the image slots','[P′,5120] → the given rows of the [B,S,5120] embedding tensor','Other text rows keep their looked-up values; image start/end and line-break markers use their own learned vectors.')]),
 streams:section('Unfold the residual stream','model.py#L1261',[op('Add a stream axis and copy','[B,S,5120] → [B,S,4,5120]'),op('Initialise the read coefficients','[4] per position')]),
 boundary:section('Encoder’s final state','model.py#L985',normRead),
 q:section('Query Q','model.py#L771',queryOps), window:section('Local latent','model.py#L701',windowOps),
 weight:section('Sparse attention kernel','kernel.py#L311',sparseOps), out:section('Grouped output projection','model.py#L788',outOps),
 full1:section('Decoder 1:1 main KV','model.py#L429',ratioOne),
 full2:section('Encoder 2:1 main KV','model.py#L447',ratioTwo),
 write:section('Derive index keys and the main cache','model.py#L762',[...indexK,cacheWrite]),
 idx:section('Index scoring and Top-K','model.py#L488',indexQ),
 candidates:section('Block-level candidate pool','model.py#L584',[op('Max over every 8 positions','[C] → [⌈C/8⌉]'),op('Filter blocks and expand addresses','≤ 2048 × 8 = 16384 positions per query','Mask the invisible positions; the newest visible block stays in the pool. Later Reindex layers re-select from the same pool.')]),
 reuseKV:section('Reuse the main KV','model.py#L749',[op('Reuse the source layer’s cache','[C,512] per request, index keys [C,128]','This layer reuses the cache of the most recent Full layer. The local window still comes from this layer.')]),
 reuseIdx:section('Reuse the sparse index','model.py#L764',[op('Read the position list','[S,K] per request, K ≤ 512','Reuses the selection of the most recent Full or Reindex layer, then runs joint attention with this layer’s main query.')]),
 router:section('Router','model.py#L794',[mm('Routing scores','X','T',5120,'Wrouter',384,'Lroute'),...routeSteps()]),
 shared:section('Shared expert SwiGLU','model.py#L889',expertOps(false)),routed:section('Selected experts','model.py#L832',expertOps(true)),
 scatter:section('Merge per token','model.py#L905',[op('Scatter-add','[T,5120]; each row merges 1 + 6 results','The routed branches were already multiplied by their weights before the down projection.')]),
 subnorm:section('Sub-block input','model.py#L959',normRead),
 mix:section('Predict the mixing coefficients','model.py#L955',[mm('Mixing-coefficient projection','flatten(H)','T',20480,'Whc',24,'M','The four streams are flattened over the last two axes; the projection is multiplied by the inverse RMS of the flattened input.'),op('Split the 24 coefficients','24 → 4 + 4 + 4×4','Groups use learned scales and biases. C goes through 20 rounds of Sinkhorn row/column normalisation. pre is kept for the next sub-block.')]),
 post:section('Residual write-back','model.py#L964',[mm('Mix the old residual streams','Cᵀ',4,4,'H',5120,'R','Runs for each token on its own; C’s rows mark input streams, its columns output streams.'),mm('Write the sub-block result to the four streams','post',4,1,'y',5120,'U','Outer product of a column vector and a row vector.'),op('Element-wise add','[4,5120] + [4,5120] → [4,5120]')]),
 ngram:section('Past tokens and hashing','engram.py#L160',[op('Take the last four addresses','[4] per position; padding beyond the edges and at image boundaries'),op('Build hashes order by order','3 orders × 8 hash heads → [T,24]')]),
 table:section('Sparse memory read','model.py#L353',[op('Fetch table rows and concatenate','[T,24,256] → [T,6144]','Takes FP8 rows and scale factors by index, then dequantises.')]),
 inject:section('Memory projection and gating','model.py#L359',[mm('Produce 4 keys and 1 value','Emem','T',6144,'Wkv',25600,'KV'),op('Split and score each stream','K[T,4,5120], V[T,5120] → s[T,4]'),op('Signed-square-root gate','[T,4,1] ⊙ [T,1,5120] → [T,4,5120]','The gate is zeroed at image positions.')]),
 tail:section('Take the replay input','report#S3',[op('Take the encoder output','Sequence axis S → M = min(S,128)','Sliced per request. The global cache still covers the whole prefix.')]),
 replayKV:section('Rebuild each layer’s local KV','report#S3',[mm('Each layer computes window KV from the replayed states','Xlocal','M',5120,'Wkv',512,'Z','This decoder layer’s attention and experts also really run. Only the tail window is replayed, so the local state is an approximate rebuild.'),rms('Window KV normalisation','Z',512,'M'),rope,op('Write back to the rolling window','At most [128,512] per layer per request')]),
 startDecode:section('Then decode token by token','report#S3',[op('Switch the input range','[1,5120] per request; each step goes through 40 layers','Keeps the rebuilt local window and the prefix’s global cache.')]),
 readout:section('Last-position read-out','model.py#L1271',[normRead[0],rms('Final RMSNorm','h',5120),op('Pick the last position','[B,S,5120] → [B,5120]')]),
 logits:section('Vocabulary matrix','model.py#L1010',[mm('Project onto the vocabulary','Xlast','B',5120,'Wlmᵀ',129280,'logits','Wlm is stored as [129280,5120]. With vocabulary parallelism, the shards’ logits are joined back together.')]),
 sample:section('Pick a token','model.py#L1273',[op('Sample or greedy','[B,129280] → int[B]')]),
 draftIn:section('Fuse trunk features','model.py#L1131',[op('Gather per layer, then concatenate','Take each layer’s sub-block input [T,4,5120] → [T,15360]'),mm('Draft condition projection','Z','T',15360,'Wmain',5120,'U'),rms('Condition normalisation','U',5120)]),
 draftNet:section('Draft and Markov head','model.py#L1140',[op('Build the draft positions','[B,5] → [B,5,4,5120]','The three-layer draft block uses sliding-window attention and 3-of-128 routing; the widths of the query and grouped output projections follow the trunk.'),mm('Draft routing','X','5B',5120,'Wroute',128,'Lroute','3 experts per position; the experts are SwiGLU with the same sizes as the trunk.'),mm('Base vocabulary scores for five positions','Hnorm','5B',5120,'Wlmᵀ',129280,'Lbase'),mm('Correction from the previous draft token','Eprev','B',256,'Wmarkovᵀ',129280,'Δ','First look up a 256-dim table with the previous token’s id, add it to the current position’s base logits, and sample in turn.')]),
 conf:section('Confidence projection','model.py#L1092',[mm('A confidence logit per position','concat(h,e)','5B',5376,'Wconf',1,'c','Concatenates the 5120-dim residual read-out (before normalisation) with the 256-dim Markov embedding.'),op('Choose the verification length','[5] per request → one verification length','The scheduler in the report combines prefix acceptance probabilities with a load curve.')]),
 verify:section('Main-model verification and resampling','deepspec/base_evaluator.py#L186',[mm('The main model scores the positions to verify','Htarget','Vpos',5120,'Wlmᵀ',129280,'Ltarget','Vpos = K + 1 (K draft positions plus 1 bonus position at the end). The trunk runs the 40-layer forward pass for these positions in parallel.'),op('Accept the draft prefix','K draft positions + 1 bonus position → 1…K+1 unbiased tokens','Following DeepSeek’s DeepSpec evaluation code: compute acceptance rates and do rejection sampling; at the first rejection, resample from the residual; if all pass, take the main model’s bonus token at the end.')])
};

book.draftAttention=section('Draft block sliding-window attention','model.py#L1034',[
  mm('Window KV of the trunk condition','U','T',5120,'Wkv',512,'Zmain','Written to the window after RMSNorm and RoPE. This group and the draft positions share the layer’s KV projection weights.'),
  ...queryOps,mm('KV of the draft positions','Xd','5B',5120,'Wkv',512,'Zd'),
  op('Merge the trunk window and the draft positions','Valid positions per request J ≤ 128 + 5','Draft KV is also normalised, rotated and quantised first. The draft attention’s index includes the five in-block positions.'),
  ...sparseOps.slice(1), ...outOps
]);
book.draftExpert=section('Draft block expert routing','model.py#L1103',[
  mm('Routing scores','Xd','5B',5120,'Wroute',128,'Lroute'),...routeSteps(true),
  ...expertOps(true),op('Merge','[5B,5120]','The shared expert uses the same gate, up and down shapes, without the routing-weight multiplication.')
]);
const DS_HF_SHA = window.atlasPinnedSha('deepseek');
const DS_SPEC_SHA = window.atlasPinnedSha('deepseek', 'deepspec');
const sourceRoot='https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash/blob/'+DS_HF_SHA+'/inference/';
const examples=new Map();
function sourceHref(ref){
 if(ref.startsWith('report'))return 'https://arxiv.org/html/2609.19969v1'+ref.slice(6);
 if(ref.startsWith('deepspec/'))return 'https://github.com/deepseek-ai/DeepSpec/blob/'+DS_SPEC_SHA+'/deepspec/eval/'+ref.slice(9);
 return sourceRoot+ref;
}
const shape=(m,n)=>String(m)+' × '+String(n);
function operand(label,rows,cols,role){
 return '<div class="operand '+role+'"><b>'+typeset(sym(label))+'</b><small>'+shape(rows,cols)+'</small></div>';
}
function matrixExample(id,f){
 const [,m,k,,n]=f;
 const ar=m===1?1:2,ak=k===1?1:3,bc=n===1?1:2;
 const left=[[1,2,-1],[2,0,3]].slice(0,ar).map(row=>row.slice(0,ak));
 const right=[[2,-1],[1,3],[-2,2]].slice(0,ak).map(row=>row.slice(0,bc));
 const value=examples.get(id)||{row:0,col:0,open:false};
 const terms=(i,j)=>left[i].map((x,t)=>x*right[t][j]);
 const product=left.map((_,i)=>right[0].map((_,j)=>terms(i,j).reduce((a,b)=>a+b,0)));
 const matrix=(name,data,tone,mark,clickable)=>'<div class="samplematrix"><small>'+name+'</small><div class="samplegrid '+tone+'" style="--cols:'+data[0].length+'">'+data.map((r,i)=>r.map((x,j)=>{
    const cls=mark(i,j)?' class="hit"':'';
    return clickable?'<button type="button" data-cell="'+id+'" data-r="'+i+'" data-c="'+j+'" aria-label="Output row '+(i+1)+', column '+(j+1)+' " aria-pressed="'+mark(i,j)+'"'+cls+'>'+x+'</button>':'<span'+cls+'>'+x+'</span>';
 }).join('')).join('')+'</div></div>';
 const selected=left[value.row].map((x,i)=>[x,right[i][value.col]]);
 return '<details class="demo" data-demo="'+id+'"'+(value.open?' open':'')+'><summary>Compute one output element by hand</summary><div class="example"><p>Small worked example · pick an output element to see its row and column. Y is the output matrix; its two subscripts are the row and the column.</p><div class="sampleflow">'+
 matrix('Left matrix',left,'lhs',(i)=>i===value.row,false)+'<span>×</span>'+matrix('Right matrix',right,'rhs',(_,j)=>j===value.col,false)+'<span>=</span>'+matrix('Output',product,'res',(i,j)=>i===value.row&&j===value.col,true)+'</div><output>'+typeset(toyTex(value.row,value.col,selected))+'</output></div></details>';
}
const resampleStates = new Map();
const RESAMP_TOY = [
  { tok: 'cat', p: 0.50, q: 0.20 },
  { tok: 'dog', p: 0.25, q: 0.50 },
  { tok: 'fish', p: 0.20, q: 0.10 },
  { tok: 'bird', p: 0.05, q: 0.20 }
];

function resampleCompute() {
  const diffs = RESAMP_TOY.map(x => +Math.max(0, x.p - x.q).toFixed(4));
  const denom = +diffs.reduce((a, b) => a + b, 0).toFixed(4);
  const pres = diffs.map(d => +(d / denom).toFixed(4));
  const rhos = RESAMP_TOY.map(x => +Math.min(1, x.p / x.q).toFixed(4));
  return { items: RESAMP_TOY, diffs, denom, pres, rhos };
}

function resampleTraceHtml(draftIdx, candIdx, d) {
  const dr = d.items[draftIdx];
  const rho = d.rhos[draftIdx];
  const rejectedNote = rho < 1
    ? 'Since p(' + dr.tok + ') < q(' + dr.tok + '), the acceptance rate is ρ = ' + dr.p.toFixed(2) + ' / ' + dr.q.toFixed(2) + ' = <b>' + (rho * 100).toFixed(0) + '%</b> (a <b>' + ((1 - rho) * 100).toFixed(0) + '%</b> chance of rejection, which triggers residual resampling).'
    : 'Since p(' + dr.tok + ') ≥ q(' + dr.tok + '), the acceptance rate is ρ = min(1, ' + dr.p.toFixed(2) + '/' + dr.q.toFixed(2) + ') = <b>100%</b> (always accepted, no residual resampling).';
  const ca = d.items[candIdx];
  const diff = d.diffs[candIdx];
  const prob = d.pres[candIdx];
  return '<div class="widget-trace">' +
    '<div><span>① Proposal check (draft picks “' + dr.tok + '”)</span><code>' + rejectedNote + '</code></div>' +
    '<div><span>② Residual numerator (candidate “' + ca.tok + '”)</span><code>max(0, p(' + ca.tok + ') − q(' + ca.tok + ')) = max(0, ' + ca.p.toFixed(2) + ' − ' + ca.q.toFixed(2) + ') = <b>' + diff.toFixed(2) + '</b></code></div>' +
    '<div><span>③ Resampling probability</span><code>p_res(' + ca.tok + ') = ' + diff.toFixed(2) + ' / (' + d.diffs.map(x => x.toFixed(2)).join(' + ') + ') = ' + diff.toFixed(2) + ' / ' + d.denom.toFixed(2) + ' = <b>' + (prob * 100).toFixed(1) + '%</b>' + (diff === 0 ? '(words the draft overestimated never appear in the resample)' : '') + '</code></div>' +
  '</div>';
}

function resampleDemo(id) {
  const d = resampleCompute();
  const cur = resampleStates.get(id) || { draft: 1, cand: 0, open: false };
  const rowHtml = (label, tone, cells, clickAttr, hitIdx) =>
    '<div class="resamp-row"><span class="resamp-lbl">' + label + '</span><div class="resamp-cells ' + tone + '">' +
    cells.map((txt, i) => clickAttr
      ? '<button type="button" ' + clickAttr + '="' + id + '" data-idx="' + i + '" aria-pressed="' + (i === hitIdx) + '"' + (i === hitIdx ? ' class="hit"' : '') + '>' + txt + '</button>'
      : '<span' + (i === hitIdx ? ' class="hit"' : '') + '>' + txt + '</span>'
    ).join('') + '</div></div>';
  return '<details class="demo resamp-demo" data-resamp-demo="' + id + '"' + (cur.open ? ' open' : '') + '>' +
    '<summary>Work through rejection sampling and residual resampling by hand (pick the rejected word and the replacement)</summary>' +
    '<div class="example">' +
      '<p>A 4-word reduced example: first click the top row to see the acceptance rate ρ when the draft proposes a word; then click any candidate in the bottom row <b>p_res</b> to trace how the replacement probability comes from the normalised positive differences between the main and draft probabilities.</p>' +
      '<div class="resamp-grid">' +
        rowHtml('Proposed word (acceptance ρ)', 'lhs', d.items.map((x, i) => x.tok + ' ' + Math.round(d.rhos[i] * 100) + '%'), 'data-resamp-draft', cur.draft) +
        rowHtml('Main model p(v)', 'lhs', d.items.map(x => x.p.toFixed(2)), null, cur.cand) +
        rowHtml('Draft q(v)', 'rhs', d.items.map(x => x.q.toFixed(2)), null, cur.cand) +
        rowHtml('Residual resample p_res', 'res', d.items.map((x, i) => x.tok + ' ' + (d.pres[i] * 100).toFixed(0) + '%'), 'data-resamp-cand', cur.cand) +
      '</div>' +
      '<output>' + resampleTraceHtml(cur.draft, cur.cand, d) + '</output>' +
    '</div></details>';
}

document.addEventListener('toggle', e => {
  const el = e.target;
  if (el.matches?.('details[data-resamp-demo]') && el.isConnected) {
    const saved = resampleStates.get(el.dataset.resampDemo) || { draft: 1, cand: 0 };
    saved.open = el.open;
    resampleStates.set(el.dataset.resampDemo, saved);
  }
}, true);

document.addEventListener('click', e => {
  const db = e.target.closest('button[data-resamp-draft]');
  const cb = e.target.closest('button[data-resamp-cand]');
  if (!db && !cb) return;
  const id = (db || cb).dataset[db ? 'resampDraft' : 'resampCand'];
  const root = (db || cb).closest('.resamp-demo');
  const cur = resampleStates.get(id) || { draft: 1, cand: 0, open: true };
  if (db) cur.draft = Number(db.dataset.idx);
  if (cb) cur.cand = Number(cb.dataset.idx);
  cur.open = true;
  resampleStates.set(id, cur);
  const d = resampleCompute();
  const rows = root.querySelectorAll('.resamp-cells');
  [...rows[0].children].forEach((el, i) => { el.classList.toggle('hit', i === cur.draft); el.setAttribute('aria-pressed', i === cur.draft); });
  [...rows[1].children].forEach((el, i) => el.classList.toggle('hit', i === cur.cand));
  [...rows[2].children].forEach((el, i) => el.classList.toggle('hit', i === cur.cand));
  [...rows[3].children].forEach((el, i) => { el.classList.toggle('hit', i === cur.cand); el.setAttribute('aria-pressed', i === cur.cand); });
  root.querySelector('output').innerHTML = resampleTraceHtml(cur.draft, cur.cand, d);
});

function opNode(id,key,theme,title,sub=''){
 const count=graphFor(key).nodes.length;
 const hint=sub?sub+' · '+count+' steps':book[key].title+' · '+count+' atomic steps';
 return node(id,theme,()=>renderFlow(id+'-dag',key,theme,title,{hideTitle:true}),hint,title);
}
function opChain(id,items,theme){
 const childIds=items.map((_,i)=>id+'-op'+i);
 const allOpen=childIds.length>1 && childIds.every(cid=>state.open.has(cid));
 const bar=childIds.length>1
   ?'<div class="group-toggle-bar"><button type="button" class="mini-expand" data-expand-group="'+childIds.join(',')+'" data-expand-state="'+(allOpen?'open':'closed')+'">'+(allOpen?'Collapse this group’s formulas':'Expand all '+childIds.length+' formulas in this group')+'</button></div>'
   :'';
 return bar+seq(...items.map(([key,title,sub],i)=>{
   const pos=childIds[i];
   if(i)line(childIds[i-1],pos);
   return row(opNode(pos,key,theme,title,sub));
 }));
}
document.addEventListener('toggle',e=>{
 const el=e.target;if(!el.matches?.('details[data-demo]')||!el.isConnected)return;
 const saved=examples.get(el.dataset.demo)||{row:0,col:0};saved.open=el.open;examples.set(el.dataset.demo,saved);
},true);
document.addEventListener('click',e=>{
 const b=e.target.closest('button[data-cell]');if(!b)return;
 const id=b.dataset.cell,root=b.closest('.demo'),r=Number(b.dataset.r),c=Number(b.dataset.c);
 const matrices=root.querySelectorAll('.samplegrid');
 const gridValues=el=>Array.from(el.children,x=>Number(x.textContent));
 const left=gridValues(matrices[0]),right=gridValues(matrices[1]);
 const k=Number(matrices[0].style.getPropertyValue('--cols')),n=Number(matrices[1].style.getPropertyValue('--cols'));
 const terms=Array.from({length:k},(_,i)=>[left[r*k+i],right[i*n+c]]);
 [...matrices[0].children].forEach((el,i)=>el.classList.toggle('hit',Math.floor(i/k)===r));
 [...matrices[1].children].forEach((el,i)=>el.classList.toggle('hit',i%n===c));
 [...matrices[2].children].forEach(el=>{el.classList.toggle('hit',el===b);el.setAttribute('aria-pressed',el===b)});
 root.querySelector('output').innerHTML=typeset(toyTex(r,c,terms));
 examples.set(id,{row:r,col:c,open:true});
});
