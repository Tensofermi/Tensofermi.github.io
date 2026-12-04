// Effective (right-multiplying) matrices; tensor-parallel shards are combined.
const mm = (name, a, m, k, b, n, out, note='') => ({
  name, factors:[a,m,k,b,n,out], note
});
const section = (title, source, ops) => ({
  title, source, ops: ops.flat().flatMap(o=>[o,...(afterProduct[o.name]||[])])
});
const rope = op('旋转最后 64 维',
  '512 = 448 个原通道 + 32 对旋转通道','每对通道使用位置与频率决定的角度，输出维度不变。');
const queryOps = [
  mm('低秩查询投影','X','T',5120,'Wq,a',1280,'R','X 是 attention 子块经过前置 RMSNorm 的输入。'),
  rms('归一化查询潜变量','R',1280),
  mm('展开为 64 个查询头','Qᵣ','T',1280,'Wq,b',32768,'Qflat'),
  op('拆出头轴','[T, 32768] → [T, 64, 512]'),rope
];
const windowOps = [mm('投影到共享 KV 潜变量','X','T',5120,'Wkv',512,'Z'),
  rms('KV 归一化','Z',512),rope,
  op('写窗口并读取','每请求 [128, 512]；取出 [Jw, 512]',
    '解码时环形覆盖，Jw ≤ 128。预填充按各查询的因果窗口收集位置。')];
const sparseOps = [
  op('收集有效条目','V[J, 512]；Q[64, 512]',
    '以下展示单个查询位置。SWA 层只含窗口，CSA2 将窗口与选中全局条目拼接。J 为实际有效条目数。'),
  mm('各头对选中位置打分','Q','64',512,'Vᵀ','J','S','右边是被选中的缓存条目转置。64 个头共享同一组潜变量。'),
  op('带 sink 的归一化',
    '[64, J] → [64, J]','无效位置不参与求和。每头的 sink 只增加分母。'),
  mm('按权重汇合','P','64','J','V',512,'O','同一组 KV 潜变量也提供 value。')
];
const outOps = [op('撤销输出上的位置旋转','[T, 64, 512]，只旋转末 64 维'),
  op('将头划为 8 组','[T, 64, 512] → [T, 8, 4096]'),
  mm('每组独立低秩投影','Gg','T',4096,'Wo,a[g]',1024,'Ug','对 g = 0…7 分别计算。每组含 8 个 512 维头。'),
  mm('拼接组输出并回投','concat(Ug)','T',8192,'Wo,b',5120,'Y')];
const indexQ = [mm('索引查询投影','Qᵣ','T',1280,'Wi,q',4096,'Qi'),
  op('拆头、旋转、量化','[T, 4096] → [T, 32, 128]'),
  mm('每个索引头的权重','X','T',5120,'Wi,h',32,'A'),
  mm('索引查询与历史键相乘','Qi[t]','32',128,'Kiᵀ','C','S','每个查询单独计算。C 为参与打分的候选位置数。'),
  op('跨头合成分数','[32, C] → [C]'),
  op('选出全局地址','每个查询至多 512 个有效地址','ρ 是压缩比，候选池为当前层可搜索的位置集合。只从候选池内因果可见的条目中按分数选址，再按位置排序。')];
const indexK = [mm('从未旋转的主潜变量生成索引键','Zn','C',512,'Wi,k',128,'Ki'),
  rms('归一化索引键','Ki',128,'C'),op('旋转并缓存索引键','[C, 128] → [C, 128]')];
const ratioOne = [mm('生成逐位置主 KV','Xenc','T',5120,'Wmain',512,'Z'),rms('主 KV 归一化','Z',512)];
const ratioTwo = [mm('每个位置生成内容','X','T',5120,'Wmain',512,'V'),
  mm('并行生成通道门控','X','T',5120,'Wgate',512,'G'),
  op('组内逐通道池化',
     '每请求 [S, 512] → [⌊S/2⌋, 512]','r 取 0、1。解码时只在攒齐两个位置后追加一条。'),
  rms('归一化压缩条目','Z',512,'C')];
const cacheWrite=op('保存主缓存','[C, 512]；每 16 通道一个 E4M3 scale','索引键从旋转前的 Z 派生。这里的 C 是本请求已完成的条目数。');
const expertOps = routed => [
  mm('gate 分支','Xₑ','N',5120,'W1',2304,'G','N 是本专家收到的 token 行数。共享专家处理全部行。'),
  mm('up 分支','Xₑ','N',5120,'W3',2304,'U','两个分支使用相同输入、不同权重。'),
  op('裁剪与 SwiGLU',
     '[N, 2304] ⊙ [N, 2304] → [N, 2304]','⊙ 表示对应元素相乘。'),
  ...(routed?[op('乘路由权重','[N, 1] ⊙ [N, 2304] → [N, 2304]','参考实现先乘路由权重，再做 down 投影。')]:[]),
  mm('down 分支',routed?'A′':'A','N',2304,'W2',5120,'Yₑ')
];
const normRead = [op('沿 4 路残差求和','[T, 4] × [T, 4, 5120] → [T, 5120]','对每一行使用上一子块生成的读取系数。'),rms('子块前归一化','h',5120)];
const book = {
 ids:section('分词与整型 ID','model.py#L1256',[op('编码输入序列','文本 → int[B, S]','分词发生在语言主干之外，ID 随后作为查表地址。')]),
 lookup:section('词表 gather','model.py#L152',[op('按行读取权重','[B,S] 个词表编号 → [B,S,5120] 个嵌入分量','等价的代数表达是 one-hot 向量右乘词嵌入表；实现直接按 ID 取行。')]),
 patch:section('Patch 投影','vision.py#L37',[op('展开 RGB 小块','[P, 3, 14, 14] → [P, 588]','P 表示图像的 patch 数。'),mm('线性投影','patch','P',588,'Wpatch',1024,'Z','该线性层还加一个 1024 维偏置。')]),
 vit:section('单个视觉块 × 32','vision.py#L74',[
   rms('注意力前归一化','Xvis',1024,'P'),mm('融合 QKV 投影','Xvn','P',1024,'Wqkv',3072,'QKV','加偏置，拆成 Q、K、V 各 [P,16,64]。Q、K 按二维位置旋转。'),
   mm('每头打分','Qh','P',64,'Khᵀ','P','S'),mm('每头读取','softmax(S/8)','P','P','Vh',64,'Oh','每头沿键位置归一化。'),
   mm('投影回残差','concat(Oh)','P',1024,'Wo',1024,'A','加偏置并与视觉块输入相加得到 Y。'),
   mm('视觉前馈双分支','RMS(Y)','P',1024,'W1',5632,'GU'),
   op('SwiGLU','[P,5632] → [P,2816]'),
   mm('前馈输出','F','P',2816,'W2',1024,'Z','本块输出 Y + Z。第 32 块之后另做 RMSNorm。')]),
 unshuffle:section('空间重排','vision.py#L114',[op('补齐并重排','[图像高,图像宽,1024] → [P′,9216]','P′ = ⌈H/3⌉ × ⌈W/3⌉。每一行由九个相邻 patch 的特征组成。')]),
 align:section('视觉到语言投影','vision.py#L106',[mm('第一层','U','P′',9216,'W1',5120,'A','加偏置后逐元素执行 GELU。'),mm('第二层','F','P′',5120,'W2',5120,'Z','输出另加 b₂。')]),
 merge:section('按位置写入','model.py#L1231',[op('替换图像槽','[P′,5120] → [B,S,5120] 嵌入张量的指定行','其他文本行保留查表值；图像起止和换行标记使用各自学习到的向量。')]),
 streams:section('展开残差流','model.py#L1261',[op('增加流轴并复制','[B,S,5120] → [B,S,4,5120]'),op('初始化读取系数','每个位置 [4]')]),
 boundary:section('编码器末态','model.py#L985',normRead),
 q:section('查询 Q','model.py#L771',queryOps), window:section('局部潜变量','model.py#L701',windowOps),
 weight:section('稀疏注意力核','kernel.py#L311',sparseOps), out:section('分组输出投影','model.py#L788',outOps),
 full1:section('解码器 1:1 主 KV','model.py#L429',ratioOne),
 full2:section('编码器 2:1 主 KV','model.py#L447',ratioTwo),
 write:section('派生索引键与主缓存','model.py#L762',[...indexK,cacheWrite]),
 idx:section('索引打分与 Top-K','model.py#L488',indexQ),
 candidates:section('块级候选池','model.py#L584',[op('每 8 个位置取最大值','[C] → [⌈C/8⌉]'),op('筛块并展开地址','每个查询 ≤ 2048 × 8 = 16384 个位置','屏蔽不可见位置；最新的可见块保留在候选池。后续 Reindex 从同一池内重选。')]),
 reuseKV:section('复用主 KV','model.py#L749',[op('沿用源层缓存','每请求 [C,512]，索引键 [C,128]','本层沿用最近 Full 层的缓存。局部窗口仍来自本层。')]),
 reuseIdx:section('复用稀疏索引','model.py#L764',[op('读取位置列表','每请求 [S,K]，K ≤ 512','沿用最近 Full 或 Reindex 的选择。随后用本层主查询进行联合注意力。')]),
 router:section('路由器','model.py#L794',[mm('路由分数','X','T',5120,'Wrouter',384,'Lroute'),...routeSteps()]),
 shared:section('共享专家 SwiGLU','model.py#L889',expertOps(false)),routed:section('被选中的专家','model.py#L832',expertOps(true)),
 scatter:section('按 token 汇合','model.py#L905',[op('Scatter-add','[T,5120]；每行合并 1 + 6 路结果','路由分支已在 down 投影前乘过权重。')]),
 subnorm:section('子块输入','model.py#L959',normRead),
 mix:section('预测混合系数','model.py#L955',[mm('混合系数投影','flatten(H)','T',20480,'Whc',24,'M','四路残差按最后两轴展平，投影结果乘以展平输入的逆 RMS。'),op('拆分 24 个系数','24 → 4 + 4 + 4×4','分组使用学习到的 scale 和 bias。C 经 20 轮 Sinkhorn 行列归一化。pre 留给下一子块。')]),
 post:section('残差写回','model.py#L964',[mm('混合旧残差流','Cᵀ',4,4,'H',5120,'R','每个 token 独立执行，C 的行标记输入流，列标记输出流。'),mm('把子块结果写向四路','post',4,1,'y',5120,'U','列向量与行向量的外积。'),op('逐元素相加','[4,5120] + [4,5120] → [4,5120]')]),
 ngram:section('历史 token 与哈希','engram.py#L160',[op('取最近四个地址','每位置 [4]；越界和图像边界使用填充值'),op('逐阶构造哈希','3 个阶数 × 8 个哈希头 → [T,24]')]),
 table:section('稀疏记忆读取','model.py#L353',[op('取表行并拼接','[T,24,256] → [T,6144]','按索引取出 FP8 行和比例因子，再反量化。')]),
 inject:section('记忆投影与门控','model.py#L359',[mm('生成 4 个 key 与 1 个 value','Emem','T',6144,'Wkv',25600,'KV'),op('拆分并计算各路相关度','K[T,4,5120]，V[T,5120] → s[T,4]'),op('带符号平方根门控','[T,4,1] ⊙ [T,1,5120] → [T,4,5120]','图像位置的 gate 被置零。')]),
 tail:section('截取重放输入','report#S3',[op('截取编码器输出','序列轴 S → M=min(S,128)','按请求切片。全局缓存继续覆盖完整前缀。')]),
 replayKV:section('重建各层局部 KV','report#S3',[mm('每层从重放状态计算窗口 KV','Xlocal','M',5120,'Wkv',512,'Z','实际还运行该解码器层的注意力和专家。只重放尾窗，局部状态是近似重建。'),rms('窗口 KV 归一化','Z',512,'M'),rope,op('写回滚动窗口','最多 [128,512] / 层 / 请求')]),
 startDecode:section('随后逐 token 解码','report#S3',[op('切换输入范围','每请求 [1,5120]；每步经过 40 层','保留重建的局部窗口及前缀全局缓存。')]),
 readout:section('末位置读出','model.py#L1271',[normRead[0],rms('最终 RMSNorm','h',5120),op('选择末位置','[B,S,5120] → [B,5120]')]),
 logits:section('词表矩阵','model.py#L1010',[mm('投影到词表','Xlast','B',5120,'Wlmᵀ',129280,'logits','Wlm 的存储形状是 [129280,5120]。词表并行时拼回各分片的 logits。')]),
 sample:section('选出 token','model.py#L1273',[op('采样或贪心','[B,129280] → int[B]')]),
 draftIn:section('融合主干特征','model.py#L1131',[op('按层收集再拼接','每层取子块输入 [T,4,5120] → [T,15360]'),mm('草稿条件投影','Z','T',15360,'Wmain',5120,'U'),rms('条件归一化','U',5120)]),
 draftNet:section('草稿与 Markov 头','model.py#L1140',[op('构造草稿位置','[B,5] → [B,5,4,5120]','三层草稿块使用滑窗注意力和 128 选 3 路由；查询与分组输出投影的宽度沿用主干。'),mm('草稿路由','X','5B',5120,'Wroute',128,'Lroute','每个位置选 3 个专家；专家使用与主干相同维度的 SwiGLU。'),mm('五位置基础词表分数','Hnorm','5B',5120,'Wlmᵀ',129280,'Lbase'),mm('前一草稿 token 的修正','Eprev','B',256,'Wmarkovᵀ',129280,'Δ','先用上一 token 的 ID 查 256 维表，再加到当前位置的基础 logits 上，依次采样。')]),
 conf:section('置信度投影','model.py#L1092',[mm('每个位置给出置信 logit','concat(h,e)','5B',5376,'Wconf',1,'c','拼接 5120 维的残差读出（归一化前）与 256 维 Markov 嵌入。'),op('选择验证长度','每请求 [5] → 一个验证长度','报告中的调度器结合前缀接受概率与负载曲线做决策。')]),
 verify:section('主模型验证与重采样','deepspec/base_evaluator.py#L186',[mm('主模型对待验证位置打分','Htarget','Vpos',5120,'Wlmᵀ',129280,'Ltarget','Vpos = K + 1（K 个草稿位置加 1 个末尾奖励位置）。主干并行执行这些位置的 40 层前向。'),op('接受草稿前缀','K 个草稿位 + 1 个奖励位 → 1…K+1 个无偏 token','依据 DeepSeek DeepSpec 评测实现：先算接受率并做拒绝采样，遇首次拒绝走残差补采，全部通过则取主模型末位奖励 token。')])
};

book.draftAttention=section('草稿块滑窗注意力','model.py#L1034',[
  mm('主干条件的窗口 KV','U','T',5120,'Wkv',512,'Zmain','RMSNorm、RoPE 后写入窗口。本组与草稿位置共用该层的 KV 投影权重。'),
  ...queryOps,mm('草稿位置的 KV','Xd','5B',5120,'Wkv',512,'Zd'),
  op('合并主干窗口与草稿位置','每请求有效位置 J ≤ 128 + 5','草稿 KV 也先归一化、旋转并量化。草稿注意力的索引包含五个块内位置。'),
  ...sparseOps.slice(1), ...outOps
]);
book.draftExpert=section('草稿块专家路由','model.py#L1103',[
  mm('路由分数','Xd','5B',5120,'Wroute',128,'Lroute'),...routeSteps(true),
  ...expertOps(true),op('汇合','[5B,5120]','共享专家使用相同的 gate、up、down 形状，省去路由权重乘法。')
]);
const DS_HF_SHA='314113f8a7dadb388215396ba5fbee2c610a04d6';
const DS_SPEC_SHA='005e03b81cec38b7da6399833d609ee89a2587f2';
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
    return clickable?'<button type="button" data-cell="'+id+'" data-r="'+i+'" data-c="'+j+'" aria-label="输出第 '+(i+1)+' 行第 '+(j+1)+' 列" aria-pressed="'+mark(i,j)+'"'+cls+'>'+x+'</button>':'<span'+cls+'>'+x+'</span>';
 }).join('')).join('')+'</div></div>';
 const selected=left[value.row].map((x,i)=>[x,right[i][value.col]]);
 return '<details class="demo" data-demo="'+id+'"'+(value.open?' open':'')+'><summary>手算一个输出元素</summary><div class="example"><p>缩维示例 · 点选输出元素，查看对应行和列。示例用 Y 表示输出矩阵，两个下标分别是行和列。</p><div class="sampleflow">'+
 matrix('左矩阵',left,'lhs',(i)=>i===value.row,false)+'<span>×</span>'+matrix('右矩阵',right,'rhs',(_,j)=>j===value.col,false)+'<span>=</span>'+matrix('输出',product,'res',(i,j)=>i===value.row&&j===value.col,true)+'</div><output>'+typeset(toyTex(value.row,value.col,selected))+'</output></div></details>';
}
const resampleStates = new Map();
const RESAMP_TOY = [
  { tok: '猫', p: 0.50, q: 0.20 },
  { tok: '狗', p: 0.25, q: 0.50 },
  { tok: '鱼', p: 0.20, q: 0.10 },
  { tok: '鸟', p: 0.05, q: 0.20 }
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
    ? '因为 p(' + dr.tok + ') < q(' + dr.tok + ')，接受率 ρ = ' + dr.p.toFixed(2) + ' / ' + dr.q.toFixed(2) + ' = <b>' + (rho * 100).toFixed(0) + '%</b>（有 <b>' + ((1 - rho) * 100).toFixed(0) + '%</b> 概率被拒并触发残差补采）。'
    : '因为 p(' + dr.tok + ') ≥ q(' + dr.tok + ')，接受率 ρ = min(1, ' + dr.p.toFixed(2) + '/' + dr.q.toFixed(2) + ') = <b>100%</b>（必然通过，不触发残差补采）。';
  const ca = d.items[candIdx];
  const diff = d.diffs[candIdx];
  const prob = d.pres[candIdx];
  return '<div class="widget-trace">' +
    '<div><span>① 提议检验（草稿选「' + dr.tok + '」）</span><code>' + rejectedNote + '</code></div>' +
    '<div><span>② 残差分子（候选「' + ca.tok + '」）</span><code>max(0, p(' + ca.tok + ') − q(' + ca.tok + ')) = max(0, ' + ca.p.toFixed(2) + ' − ' + ca.q.toFixed(2) + ') = <b>' + diff.toFixed(2) + '</b></code></div>' +
    '<div><span>③ 补采概率</span><code>p_res(' + ca.tok + ') = ' + diff.toFixed(2) + ' / (' + d.diffs.map(x => x.toFixed(2)).join(' + ') + ') = ' + diff.toFixed(2) + ' / ' + d.denom.toFixed(2) + ' = <b>' + (prob * 100).toFixed(1) + '%</b>' + (diff === 0 ? '（被草稿高估的词不会在补采中出现）' : '') + '</code></div>' +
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
    '<summary>手算拒绝采样与残差补采（点选被拒词与替代词）</summary>' +
    '<div class="example">' +
      '<p>4 词缩维示例：先点第一行查看草稿提出某词时的接受率 ρ；再点末行 <b>p_res</b> 任意候选词，追踪替代词概率如何由主/草稿概率正差归一化算出来。</p>' +
      '<div class="resamp-grid">' +
        rowHtml('提议词 (接受率 ρ)', 'lhs', d.items.map((x, i) => x.tok + ' ' + Math.round(d.rhos[i] * 100) + '%'), 'data-resamp-draft', cur.draft) +
        rowHtml('主模型 p(v)', 'lhs', d.items.map(x => x.p.toFixed(2)), null, cur.cand) +
        rowHtml('草稿 q(v)', 'rhs', d.items.map(x => x.q.toFixed(2)), null, cur.cand) +
        rowHtml('残差补采 p_res', 'res', d.items.map((x, i) => x.tok + ' ' + (d.pres[i] * 100).toFixed(0) + '%'), 'data-resamp-cand', cur.cand) +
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
 const hint=sub?sub+' · '+count+' 步':book[key].title+' · '+count+' 步原子运算';
 return node(id,theme,()=>renderFlow(id+'-dag',key,theme,title,{hideTitle:true}),hint,title);
}
function opChain(id,items,theme){
 const childIds=items.map((_,i)=>id+'-op'+i);
 const allOpen=childIds.length>1 && childIds.every(cid=>state.open.has(cid));
 const bar=childIds.length>1
   ?'<div class="group-toggle-bar"><button type="button" class="mini-expand" data-expand-group="'+childIds.join(',')+'" data-expand-state="'+(allOpen?'open':'closed')+'">'+(allOpen?'收起本组公式':'展开本组全部 '+childIds.length+' 步公式')+'</button></div>'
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
