// A port is a local tensor name. Reading the same port in two operations
// creates a fork; reading two produced ports creates a join.
const atom=(name,formula,ports,extra={})=>({name,formula,ports,...extra});
const singlePorts={
  'Encode the input sequence':'text>ids','Read weight rows':'ids>embedding','Unfold RGB patches':'pixels>patch',
  'Broadcast and add the patch bias':'Z>Xvis','Unfold the residual stream':'embedding>H','Replace the image slots':'embedding Y>embedding',
  'Add a stream axis and copy':'embedding>H','Initialise the read coefficients':'>initialMix','Sum over the 4 residual streams':'H a>h',
  'Split out the head axis':'Qflat>Q','Gather the valid entries':'addresses cache>V','Scale the attention scores':'S>A',
  'Undo the position rotation on the output':'O>Orot','Split the heads into 8 groups':'Orot>Gg','Normalise across the two positions':'G>alpha',
  'Weighted merge per channel':'V alpha>Z','ReLU per head':'S>rectified','Sum with the head weights':'A rectified>score',
  'Max over every 8 positions':'score>blocks','Reuse the source layer’s cache':'sourceCache>cache','Read the position list':'sourceIndices>addresses',
  'Add the selection bias':'rawScore>rankScore','Select the top 6 experts by rank':'rankScore>chosen','Select the top 3 experts by rank':'rankScore>chosen',
  'Multiply the two branches element-wise':'F clippedU>A','Multiply by the routing weight':'A weights>A′','Scatter-add':'Yₑ shared>Y','Element-wise add':'R U>Hnext',
  'Take the last four addresses':'ids>history','Switch the input range':'nextId>embedding','Pick the last position':'X>Xlast',
  'Write back to the rolling window':'quantKV>windowCache','Build the draft positions':'ids>draftIds',
  'Merge the trunk window and the draft positions':'mainCache draftCache>V','Split the projection result':'GU>G U',
  'Add the first-layer bias':'A>affine','Element-wise GELU':'affine>F','Add the second-layer bias':'Z>Y',
  'Add to the feed-forward input residual':'Y Z>XvisOut','Add the two vocabulary scores':'Lbase Δ>draftLogits',
  'Merge':'Yₑ shared>Y',
  'Target model to a probability distribution':'Ltarget>targetProbs',
  'Acceptance probability of each draft token':'targetProbs>acceptRho',
  'Rejection-sampling pass flags':'acceptRho>acceptFlag',
  'Prefix-survival indicators':'acceptFlag>prefixFlags',
  'Length of the accepted prefix':'prefixFlags>acceptedLen',
  'All accepted: the main model samples a bonus token':'targetProbs acceptedLen>bonusToken',
  'Concatenate the tokens committed this round':'acceptedLen resampledToken bonusToken>committed',
};
const unitRecipes={
  'Temperature scaling and softplus':[
    atom('Scale by the routing temperature',0,'Lroute>scaled'),
    atom('Softplus on every expert score',tex`p_{te}=\log(1+\exp z_{te})`,'scaled>positive',{terms:[[tex`p_{te}`,'Positive activation of expert e at position t.']]}),
    atom('Square root of the activation scores',tex`s_{te}=\sqrt{p_{te}}`,'positive>rawScore',{terms:[[tex`p_{te}`,'Softplus output of the previous step.']]})
  ],
  'Take the raw scores and normalise':[
    atom('Fetch the raw scores of the selected ids',tex`g_{te}=s_{te}\quad(e\in I_t)`,'chosen rawScore>gathered',{terms:[['g','Keeps only the raw activation scores of the selected experts.']]}),
    atom('Normalising denominator of the selected scores',tex`D_t=\sum_{j\in I_t}g_{tj}+10^{-20}`,'gathered>denom',{terms:[['g','Values read from the raw scores at the selected addresses.']]}),
    atom('Normalise the selected weights',tex`u_{te}=g_{te}/D_t`,'gathered denom>normalized',{terms:[['g,u','g is the fetched raw score, u the normalised weight.']]}),
    atom('Multiply by the routing scale',tex`w_{te}=1.5\,u_{te}`,'normalized>weights',{terms:[['u','Normalised weights of the experts selected at the same position.']]})
  ],
  'Clip both branches':[atom('Clip the gate branch',0,'G>clippedG'),atom('Clip the up branch',1,'U>clippedU')],
  'SiLU on the gate':[atom('Compute the sigmoid gate values',tex`v_{ij}=\sigma(g_{ij})`,'clippedG>sigmoidGate',{terms:[['v','Sigmoid gate value of each channel.']],equivalent:0,equivalenceLabel:'Definition'}),atom('Multiply the gate values back into the gate input',tex`F_{ij}=g_{ij}\,v_{ij}`,'sigmoidGate clippedG>F',{terms:[['v','Gate values computed from the clipped gate branch.']]})],
  'Add the sink and normalise':[atom('Include the sink in the normalising denominator',0,'A>attDenom'),atom('Read weight of each entry',1,'A attDenom>P')],
  'Split heads, rotate, quantise':[atom('Split the indexer query heads',0,'Qi>iHeads'),atom('Rotate the indexer queries',tex`Q'_{I}=\operatorname{RoPE}_{64}(Q_I^{(t)},t)`,'iHeads>iRot',{terms:[["Q'_I",'Indexer query after the position rotation.']]}),atom('Quantise the indexer queries',tex`\widehat Q_I^{(t)}=\operatorname{FP4}(Q'_I)`,'iRot>quantQi',{terms:[["Q'_I",'Rotated indexer query.']]})],
  'Select global addresses':[atom('Keep the causally visible candidates',0,'candidatePool>visible'),atom('Select addresses by retrieval score',1,'visible score>addresses')],
  'Rotate and cache the index keys':[atom('Rotate the index keys',tex`K'_I=\operatorname{RoPE}_{64}(K_{I,\mathrm{norm}},p)`,'Kn>iKeyRot',{terms:[["K'_I",'Rotated index key.']]}),atom('Quantise the index keys to FP4',tex`\widehat K_I=\operatorname{FP4}(K'_I)`,'iKeyRot>packedKey',{terms:[["K'_I",'Rotated index key.']]}),atom('Write the index keys to the cache',tex`C_{I,g,:}\leftarrow\widehat K_I`,'packedKey>quantKi',{terms:[[tex`C_I`,'Index-key cache stored per compression group.'],['g','Address of the compression group being written.'],[tex`\widehat K_I`,'Quantised index key.']]})],
  'Store the main cache':[atom('Rotate the main KV',tex`Z'=\operatorname{RoPE}(Z_{\mathrm{norm}},p_g)`,'Zn>mainRot',{terms:[["Z'",'Main KV rotated by its compression-group position.']]}),atom('Quantise the rotated main KV',tex`Z_4=\operatorname{FP4}(Z')`,'mainRot>packedMain',{terms:[["Z'",'Rotated main KV.'],['Z_4','FP4 representation of the group.']]}),atom('Write the main KV to the cache',tex`(\mathrm{KV}_{\mathrm{main}})_{g,:}\leftarrow Z_4`,'packedMain>mainCache',{terms:[['Z_4','Quantised main KV to be written.'],['g','Cache address of the current compression group.']]})],
  'Write the window and read':[atom('Quantise the rotated KV to FP8',tex`K_8=\operatorname{FP8}(x')`,'rotated>quantKV',{terms:[["x'",'Local KV rotated in the previous step.'],['K_8','Quantised local keys and values.']]}),atom('Write into the ring-buffer slot',tex`C_{b,\,t\bmod128,\,:}\leftarrow K_8`,'quantKV>windowCache',{terms:[['K_8','FP8 keys and values of this position, to be written.']]}),atom('Work out which positions are readable',1,'position>visibleWindow')],
  'Pad and rearrange':[atom('Pad the image grid',0,'Xvis>padded'),atom('Extract non-overlapping 3 × 3 patches',1,'padded>U')],
  'Add the bias, then split into Q, K, V':[atom('Add the fused projection bias',tex`Z'=Z_{qkv}+\mathbf1 b_{qkv}^{\top}`,'QKV>biasedQKV',{terms:[["Z'",'Fused projection with the bias added.']]}),atom('Split along channels into queries, keys, values',tex`[Q\,\Vert\,K\,\Vert\,V]=Z'`,'biasedQKV>visionQ visionK Vh',{terms:[["Z'",'Fused projection after the bias.']]})],
  '2D rotation of Q and K':[atom('Rotate the vision query Q',0,'visionQ>Qh'),atom('Rotate the vision key K',1,'visionK>Kh')],
  'Add the output bias and the residual':[atom('Add the attention output bias',0,'A>attUpdate'),atom('Add back the vision block input',1,'attUpdate Xvis>Y')],
  'Activate and multiply element-wise':[atom('Gate branch through SiLU',0,'G>visionGate'),atom('Multiply element-wise with the content branch',1,'visionGate U>F')],
  'Filter blocks and expand addresses':[atom('Keep the newest visible block',0,'blocks>pinned'),atom('Pick the highest-scoring position blocks',1,'pinned>chosenBlocks'),atom('Expand into the set of visible positions',2,'chosenBlocks>candidatePool')],
  'Rescale by the RMS of the flattened input':[
    atom('Mean square of the flattened residual per token',tex`m_t=\frac{1}{20480}\sum_{j=1}^{20480}(H_f)_{tj}^2`,'flatH>hcMean',{terms:[['m_t','Channel mean square of this position’s four flattened residual streams.']]}),
    atom('Add the stability term to the mean square and take the root',tex`d_t=\sqrt{m_t+\varepsilon}`,'hcMean>hcRms',{terms:[['m_t','Channel mean square from the previous step.']]}),
    atom('Scale the mixing-coefficient projection',1,'M hcRms>scaledMix')],
  'Split into three groups and apply the affine map':[
    atom('Split into three groups of mixing coefficients',0,'scaledMix>mixGroups'),
    atom('Multiply by each group’s learned coefficient',tex`v_j=\alpha_j M_j`,'mixGroups>groupScaled',{terms:[['v_j','One group’s components, scaled but before the bias.']]}),
    atom('Add each group’s bias',tex`u_j=v_j+b_j`,'groupScaled>uGroups',{terms:[['v_j','Scaled result of the previous node.']]})],
  'Produce the read and write gates':[
    atom('Activate the read branch',tex`p=\sigma(u_1)`,'uGroups>readGate',{terms:[['p','Sigmoid output of the read branch.']]}),
    atom('Add the stability term to the read gate',tex`a_{\mathrm{pre}}=p+\varepsilon`,'readGate>pre',{terms:[['p','Read-branch coefficient after activation.']]}),
    atom('Activate the write branch',tex`w=\sigma(u_2)`,'uGroups>writeGate',{terms:[['w','Sigmoid output of the write branch.']]}),
    atom('Double the write gate',tex`a_{\mathrm{post}}=2w`,'writeGate>post',{terms:[['w','Write-branch coefficient after activation.']]})],
  'Initialise the 4 × 4 mixing matrix':[
    atom('Rearrange into a 4 × 4 matrix',0,'uGroups>mixMatrix'),
    atom('Initial row-wise softmax',tex`P_{ij}=\frac{\exp(U_{ij})}{\sum_k\exp(U_{ik})}`,'mixMatrix>rowProbability',{terms:[['P','Matrix after row normalisation.']]}),
    atom('Add the stability term to every element',tex`A_{ij}=P_{ij}+\varepsilon`,'rowProbability>rowMix',{terms:[['P','Result of the row-wise softmax.']]}),
    atom('Column normalisation',2,'rowMix>firstMix')],
  'Alternate row and column normalisation':[atom('Round n: normalise rows',0,'firstMix>iterRow'),atom('Round n: normalise columns',1,'iterRow>iterCol'),atom('Take the round-20 mixing matrix',2,'iterCol>C',{note:'Row and column normalisation alternate. Starting from the first round’s matrix, the two steps repeat 19 times.'})],
  'Build hashes order by order':[atom('Combine hashes per n-gram order',0,'history>hash'),atom('Reduce modulo the table size into addresses',1,'hash>memoryAddr')],
  'Fetch table rows and concatenate':[atom('Fetch memory-table rows by address',tex`R_{tm}=M[a_{tm},:]`,'memoryAddr>tableRows',{terms:[['R','Quantised memory row found for each position and each hash head.']]}),atom('Dequantise each memory row',tex`U_{tm}=\operatorname{dequant}(R_{tm})`,'tableRows>dequantRows',{terms:[['R,U','R is the quantised row found, U the dequantised row vector.']]}),atom('Concatenate the 24 heads’ vectors',tex`(E_{\mathrm{mem}})_{t,:}=\operatorname{concat}_{m=1}^{24}U_{tm}`,'dequantRows>Emem',{terms:[['U','Dequantised row vector of each hash head.']]})],
  'Split and score each stream':[atom('Split into four keys and a shared value',0,'KV>memKeys memValue'),atom('Normalise the residual queries',tex`q_r=\operatorname{RMSNorm}_{\gamma_q}(H_r)`,'H>memQ'),atom('Normalise the memory keys',tex`k_r=\operatorname{RMSNorm}_{\gamma_k}(K_r)`,'memKeys>memK'),atom('Relevance score per stream',2,'memQ memK>memScore')],
  'Gates from the relevance scores':[atom('Signed square root of the relevance',0,'memScore>memRoot'),atom('Memory gate activation',tex`v_r=\sigma(u_r)`,'memRoot>memGate',{terms:[['v_r','Gate before the position mask.']]}),atom('Apply the position mask',tex`g_r=m_t\,v_r`,'memGate>maskedGate',{terms:[['v_r','Gate after the sigmoid.']]})],
  'Write the memory back to each stream':[atom('Scale the shared value by the gates',tex`U_{rd}=g_r V_d`,'maskedGate memValue>memDelta',{terms:[['U','Memory update written to each residual stream.']]}),atom('Add to each stream’s old residual',tex`H'_{rd}=H_{rd}+U_{rd}`,'memDelta H>Hnext',{terms:[['U','Gated memory update.']]})],
  'Take the encoder output':[atom('Work out the replay length',0,'length>M'),atom('Take the tail hidden states',1,'M encHidden>replay')],
  'Sample or greedy':[atom('Temperature zero: take the id with the highest score',0,'logits>greedyId'),atom('Positive temperature: scale the vocabulary scores',tex`z_v=(L_{\mathrm{vocab}})_v/\tau,\quad\tau>0`,'logits>tempLogits',{terms:[['z_v','Temperature-scaled score of candidate token v.']]}),atom('Turn the scaled scores into vocabulary probabilities',tex`p_v=\frac{\exp z_v}{\sum_j\exp z_j}`,'tempLogits>prob',{terms:[['z_v','Temperature-scaled scores.'],['j','Runs over the candidate ids in the vocabulary.']]}),atom('Draw a token id by probability',tex`\mathrm{id}_{t+1}\sim p`,'prob>sampledId')],
  'Gather per layer, then concatenate':[atom('Average the four residual streams of each layer',0,'H>layerMeans'),atom('Concatenate the three layers’ read-outs along channels',1,'layerMeans>Z')],
  'Choose the verification length':[atom('Map confidence scores to probabilities',0,'c>confidence'),atom('Prefix survival probabilities',1,'confidence>survival')],
  'First rejection: resample from the residual distribution':[atom('First rejection: resample from the residual distribution',0,'targetProbs acceptedLen>resampledToken',{equivalent:1,equivalenceLabel:'Resampling',widget:'resampleDemo'})]
};

const portAliases={
  'flatten(H)':'flatH','Cᵀ':'C','Vᵀ':'V','Khᵀ':'Kh','Qi[t]':'quantQi','Kiᵀ':'quantKi',
  'concat(Ug)':'joinedGroups','concat(Oh)':'joinedHeads','softmax(S/8)':'visionP','RMS(Y)':'Ynorm',
  'concat(h,e)':'confInput','GELU(A+b₁)':'F'
};
const normPorts=new Map(Object.entries({
  [sym('Xvis')]:'Xvis',[sym('Xvn')]:'Xvn',[sym('Qᵣ')]:'Qᵣ',[sym('Zn')]:'Zn',
  [sym('Ki')]:'Ki',[tex`K_{I,\mathrm{norm}}`]:'Kn',[tex`U_{\mathrm{norm}}`]:'Ucond',
  [tex`Y_{\mathrm{norm}}`]:'Ynorm'
}));
function normParts(s){
  const [x,y]=s.normSymbols, row=s.perToken?'t':'i', col=s.perToken?'d':'j';
  const [,width]=s.shape.match(/\[\w+,\s*(\d+)\]/);
  const input=normPorts.get(x)||x, output=normPorts.get(y)||y;
  const mean='m_{'+row+'}', divisor=tex`\nu_{`+row+'}', normalized='u_{'+row+col+'}';
  const singleRow=s.shape.split(' → ')[0].replace(/,\s*\d+\]/,', 1]');
  return [
    atom('Mean square over each row’s channels',mean+tex`=\frac{1}{`+width+tex`}\sum_{k=1}^{`+width+'}'+entry(x,row+'k')+'^2',input+'>normMean',{shape:singleRow,terms:[['m','Mean of the squares of every channel in the row.']]}),
    atom('Add the stability term and take the square root',divisor+tex`=\sqrt{`+mean+tex`+\varepsilon}`,'normMean>normDiv',{shape:singleRow,terms:[['m','Row mean square from the previous node.']]}),
    atom('Divide each row by its RMS',normalized+'='+entry(x,row+col)+'/'+divisor,input+' normDiv>normUnit',{shape:s.shape,terms:[['u','Row-normalised features, before the channel gain.']]}),
    atom('Multiply by the learned channel gain',entry(y,row+col)+tex`=\gamma_{`+col+'}'+normalized,'normUnit>'+output,{shape:s.shape,terms:[['u','Features already divided by the RMS.']]})
  ];
}
function productParts(s,key){
  const [left,,,right,,out]=s.factors, parts=[];
  let a=portAliases[left]||left;
  if(left==='flatten(H)')parts.push(atom('Flatten the four residual streams',tex`H_f=\operatorname{flatten}(H)`,'H>flatH',{terms:[indexTerms.H,['H_f','Matrix with each position’s four residual streams joined into one row.']]}));
  if(left==='concat(Oh)')parts.push(atom('Concatenate the vision head outputs',tex`O_*=\operatorname{concat}_n(O_n)`,'Oh>joinedHeads',{terms:[['O_n','Output of vision head n.'],['O_*','Concatenated multi-head vision output.']]}));
  if(left==='concat(Ug)')parts.push(atom('Concatenate the eight low-rank groups',tex`U_*=\operatorname{concat}_g(U_g)`,'Ug>joinedGroups',{terms:[['U_g','Output of group g.'],['U_*','Matrix of the eight groups concatenated.']]}));
  if(left==='concat(h,e)')parts.push(atom('Concatenate the read-out and the Markov embedding',tex`X_c=[h\,\Vert\,e]`,'h Eprev>confInput',{terms:[['X_c','Concatenated input of the confidence head.']]}));
  if(key==='draftAttention' && left==='X')a='Xd';
  if(key==='draftAttention' && left==='U')a='Ucond';
  if(left==='Xₑ' && s.name==='Gate branch'){
    if(key==='routed'||key==='draftExpert')parts.push(atom('Gather input rows by expert id',(key==='draftExpert'?'X_e=X_d':'X_e=X')+tex`[\{t:e\in I_t\},:]`,(key==='draftExpert'?'Xd':'X')+' chosen>Xₑ',{terms:[[key==='draftExpert'?'X_d':'X','Input of the current expert sub-layer, one row per token position.'],['X_e','Input rows gathered at the token positions assigned to expert e.'],[tex`I_t`,'Set of experts selected at position t.'],['e,t','e is the expert id, t the token row.']]}));
  }
  const alias={'concat(Ug)':['U_*','UgroupJoin'],'concat(Oh)':['O_*','OheadJoin'],'concat(h,e)':['X_c','XconfInput']}[left];
  let product=s;
  if(alias)product={...s,factors:[alias[1],...s.factors.slice(1)]};
  const reads=[a,portAliases[right]||right].join(' ');
  parts.push(atom(alias?s.name.replace('Concatenate group outputs and project back','Project back to the hidden width'):s.name,equations(product)[0],reads+'>'+out,{product,equivalent:equations(product)[1],terms:alias?[[alias[0],'Matrix concatenated along the feature axis in the previous node.']]:[]}));
  return parts;
}
Object.assign(symbols,{UgroupJoin:'U_*',OheadJoin:'O_*',XconfInput:'X_c'});
function opsFor(s,key){
  const name=s.name;
  if(s.factors)return productParts(s,key);
  if(s.normSymbols)return normParts(s);
  if(name==='Merge')return [atom('Merge the expert outputs per position',tex`Y_{td}=(Y_{\mathrm{shared}})_{td}+\sum_{e\in I_t}(Y_e)_{td}`,'shared Yₑ>Y',{terms:[[tex`Y_{\mathrm{shared}}`,'Output of the shared branch.']]})];
  if(name==='Rotate the last 64 dims'){
    const read=key==='window'||key==='replayKV'?'Zn':'Q';
    return [atom('Rotate the trailing 32 channel pairs',0,read+'>rotPairs'),atom('Join back the unrotated 448 dims',1,read+' rotPairs>rotated')];
  }
  if(name==='Softmax over key positions')return [
    atom('Scale the scores by the vision head width',tex`A_{ij}=S_{ij}/8`,'S>visionScaled',{terms:[['A','Vision attention scores scaled by the square root of the head width.']]}),
    atom('Softmax over key positions',tex`(P_n)_{ij}=\frac{\exp(A_{ij})}{\sum_u\exp(A_{iu})}`,'visionScaled>visionP',{terms:[['A','Scaled vision attention scores.']]})];
  if(name==='Multiply the two branches element-wise'||name==='Read weight rows')return [atom(name,0,singlePorts[name],{equivalent:1})];
  if(name==='Write back to the rolling window')return [
    atom('Quantise the replayed local KV',tex`\mathrm{KV}_{t,:}=\operatorname{FP8}(x')`,'rotated>quantKV',{terms:[["x'",'Rotated local KV.']]}),atom(name,0,singlePorts[name])];
  if(name==='Merge the trunk window and the draft positions'){
    const parts=[];
    for(const [z,port,label,symbol] of [['Z_m','Zmain','Trunk','m'],['Z_d','Zd','Draft','d']]){
      const norm='N_{'+symbol+'}',rot="R_{"+symbol+"}";
      const dest=symbol==='m'?'mainCache':'draftCache';
      parts.push(atom(label+' KV normalisation',norm+tex`=\operatorname{RMSNorm}(`+z+')',port+'>'+port+'Norm',{terms:[[z,label+'-position KV projection.'],[norm,'Normalised KV.']]}),
        atom(label+' KV rotation',rot+tex`=\operatorname{RoPE}(`+norm+',t)',port+'Norm>'+port+'Rot',{terms:[[rot,'KV with position information applied.'],[norm,'Normalised features from the previous step.'],indexTerms.t]}),
        atom(label+' KV quantisation',tex`\mathrm{KV}_{\mathrm{`+(symbol==='m'?'window':'draft')+tex`}}=\operatorname{FP8}(`+rot+')',port+'Rot>'+dest,{terms:[[rot,'Rotated KV.']]}));
    }
    return [...parts,atom(name,0,singlePorts[name])];
  }
  if(unitRecipes[name])return unitRecipes[name];
  if(!singlePorts[name]||s.formulas.length!==1)throw Error('Missing atomic definition: '+key+'/'+name);
  return [atom(name,0,singlePorts[name])];
}
// Formula symbols are selected from the original lesson, plus any intermediate
// tensor introduced by a split. Indices are included when used as subscripts.
function selectTerms(terms,formula){
  const plain=formula.replace(/\\(?:operatorname|mathrm|text)\{[^}]*\}/g,' ').replace(/\\[a-zA-Z]+/g,' ');
  const compact=formula.replace(/[{}]/g,'');
  const used=new Set();
  return terms.filter(([symbol])=>{
    if(used.has(symbol))return false;
    used.add(symbol);
    return symbol.split(',').some(part=>{
      part=part.trim();
      if(/^[A-Za-z]$/.test(part))return plain.includes(part);
      if(compact.includes(part.replace(/[{}]/g,'')))return true;
      // Tensor indices can change with the current operation, e.g. g_tj and g_te.
      const indexed=part.match(/^([a-zA-Z])_\{?[a-z]+\}?$/);
      return indexed && plain.includes(indexed[1]+'_');
    });
  });
}
const atomShape={
 'Scale by the routing temperature':'same','Softplus on every expert score':'same','Square root of the activation scores':'same',
 'Clip the gate branch':'[N, 2304]','Clip the up branch':'[N, 2304]','Compute the sigmoid gate values':'[N, 2304]','Multiply the gate values back into the gate input':'[N, 2304]',
 'Fetch the raw scores of the selected ids':'same','Normalising denominator of the selected scores':'one scalar per token','Normalise the selected weights':'same','Multiply by the routing scale':'same',
 'Include the sink in the normalising denominator':'one scalar per head','Read weight of each entry':'[64, J]','Split the indexer query heads':'[T, 32, 128]',
 'Rotate the indexer queries':'[T, 32, 128]','Quantise the indexer queries':'[T, 32, 128]','Flatten the four residual streams':'[T, 20480]','Concatenate the eight low-rank groups':'[T, 8192]',
 'Concatenate the vision head outputs':'[P, 1024]','Concatenate the read-out and the Markov embedding':'[5B, 5376]'
};
function atomicGraph(key){
  const group=book[key], nodes=[],producers=new Map();
  const operations=group.ops.flatMap((step,stepIndex)=>{
    const item={step,stepIndex,scope:key};
    if(key!=='draftExpert'||step.name!=='Merge')return [item];
    return [...book.shared.ops.map(step=>({step,stepIndex,scope:'shared'})),item];
  });
  operations.forEach(({step,stepIndex,scope})=>{
    const sharedBranch=scope!==key;
    const resolvePort=port=>sharedBranch?({'Xₑ':'Xd','Yₑ':'shared'}[port]||'shared/'+port):port;
    const pieces=opsFor(step,scope), sources=equations(step);
    for(const [pieceIndex,piece] of pieces.entries()){
      const formula=typeof piece.formula==='number'?sources[piece.formula]:piece.formula;
      if(!formula)throw Error('Missing core formula '+key+'/'+piece.name);
      const [reads,writes]=piece.ports.split('>').map(s=>s.split(' ').filter(Boolean).map(resolvePort));
      // Pre- and post-RoPE Q have the same mathematical role in the attention dot product.
      if(key==='draftAttention' && piece.product?.factors[0]==='Q')reads[0]='rotated';

      const parents=[...new Set(reads.map(port=>producers.get(port)).filter(n=>n!==undefined))];
      const id=nodes.length, level=parents.length?1+Math.max(...parents.map(n=>nodes[n].level)):0;
      const equivalent=typeof piece.equivalent==='number'?sources[piece.equivalent]:piece.equivalent;
      const terms=selectTerms([...(piece.terms||[]),...glossaryFor(scope,step)],formula+(equivalent||''));
      const shape=piece.shape || (atomShape[piece.name]==='same'?step.shape:atomShape[piece.name]) || (pieces.length===1?step.shape:'');
      const node={...piece,name:(sharedBranch?'Shared expert · ':'')+piece.name,id,formula,equivalent,terms,parents,level,shape,step,stepIndex,pieceIndex,
        note:piece.note||(pieces.length===1?step.note:''),
        example:pieceIndex===pieces.length-1&&!step.factors?step.example:[]};
      nodes.push(node);
      for(const port of writes)producers.set(port,id);
    }
  });
  return nodes;
}
