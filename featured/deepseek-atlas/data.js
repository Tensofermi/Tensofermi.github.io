// Public model dimensions and zero-based backbone layer IDs.
const config = {
  layers: 40, encoderLayers: 20, full: [2, 8, 14, 20],
  index: [2, 8, 14, 20, 24, 28, 32, 36], engram: [1, 14], window: 128
};
const info = {
  overview: {
    tag: 'CAUSAL ENCODER–DECODER', name: '因果编码器–解码器',
    desc: '同一条 token 序列先经过 20 层因果编码器，再进入 20 层解码器。解码器从编码器的最终表示投影全局 KV，因此长提示词的大部分位置只需通过编码器。',
    rows: [['隐藏维度','5,120'],['注意力头数','64'],['主干分层','20 + 20']],
    links: ['cache','moe','mhc']
  },
  text: {tag:'INPUT / TEXT',name:'文本输入',desc:'分词器把文本转换成 token ID，随后从词嵌入表中取出对应向量。文本和图像可以在同一条因果序列中出现。',rows:[['词表大小','129,280'],['词向量宽度','5,120']],links:['embed','engram']},
  vision: {tag:'INPUT / VISION',name:'DeepSeek-ViT',desc:'图像被切成 14 × 14 像素的 patch，经过带二维 RoPE 的视觉编码器。3 × 3 空间降采样将相邻特征合并，两层 MLP 将视觉特征投影到语言模型的隐藏维度。',rows:[['视觉编码器','32 层'],['隐藏维度 / 头数','1,024 / 16'],['每图视觉 token 上限','1,024']],links:['embed']},
  embed: {tag:'INPUT REPRESENTATION',name:'多模态嵌入',desc:'文本位置接收词表向量，图像位置接收投影后的视觉向量。两种输入按原有顺序组装成一条序列，交给因果编码器。纯文本请求只走文本分支。',rows:[['每个位置','5,120 维'],['输出去向','因果编码器']],links:['vision','text']},
  encoder: {tag:'BACKBONE / ENCODER',name:'因果编码器',desc:'每个位置只能看见当前及以前的 token。最前两层仅使用局部滑窗，从 L02 开始同时读取压缩的全局 KV。L19 的输出提供整个解码器共享的全局信息。',rows:[['层号（从 0 起）','L00–L19'],['全局 KV 压缩比','2 : 1'],['Engram 注入层','L01、L14']],links:['attention','engram','mhc']},
  decoder: {tag:'BACKBONE / DECODER',name:'解码器',desc:'20 层解码器延续同一条因果序列。L20 从编码器最终表示构建解码器全局 KV，各层分别从自身状态生成滑窗 KV 和查询。',rows:[['层号（从 0 起）','L20–L39'],['全局 KV 压缩比','1 : 1'],['局部滑窗','128 tokens']],links:['attention','indexer','cache']},
  attention: {tag:'SPARSE ATTENTION',name:'CSA2 稀疏注意力',desc:'每个查询读取本层的局部窗口，以及索引器挑出的全局位置。Full 层建立主 KV 和索引，Reindex 层沿用 KV 并重选位置，Reuse 层连同已选位置一起复用。',rows:[['稀疏选择','最多 512 个位置'],['局部路径','最近 128 tokens'],['主查询','每层重新计算']],links:['indexer','cache']},
  local: {tag:'LOCAL ATTENTION',name:'滑动窗口注意力',desc:'在位置 t，窗口覆盖当前 token 和之前至多 127 个 token。各层根据本层状态生成局部 KV。L00 和 L01 只计算这条注意力路径。',rows:[['窗口宽度','128 tokens'],['仅用 SWA 的层','L00、L01']],links:['replay','attention']},
  indexer: {tag:'DECODER / SPARSE INDEXER',name:'分层稀疏索引',desc:'L20 为当前查询扫描因果可见的全局位置，选出自己的 Top-512。同时按块内最高分排名，保留最多 2,048 个块。后续 Reindex 层只在这些块内重选。',rows:[['每块大小','8 个位置'],['候选池上限','16,384 个位置'],['重选层','L24 / 28 / 32 / 36']],links:['attention']},
  cache: {tag:'GLOBAL MEMORY',name:'全局 KV 缓存',desc:'层间共享、编码器的序列压缩和低精度存储共同降低缓存开销。论文给出的全局 KV 合计为每个 token 890 字节；局部滑窗、权重和运行时缓冲区单独计算。',rows:[['主 KV 数值','FP4 E2M1'],['主 KV 比例因子','每 16 通道一个 E4M3'],['1,048,576 tokens','890 MiB 全局 KV']],links:['replay','attention']},
  moe: {tag:'FEED-FORWARD / MOE',name:'DeepSeekMoE',desc:'每个主干层的前馈计算由一个共享专家和一组路由专家承担。共享专家处理每个 token，路由器为该 token 选出 6 个路由专家，各路输出加权汇合。',rows:[['共享专家','1 个 / 层'],['路由选择','6 / 384'],['专家中间维度','2,304']],links:['mhc']},
  mhc: {tag:'RESIDUAL CONNECTION',name:'Single-Pass mHC',desc:'每个 token 携带 4 条残差流。子块使用前一子块计算的输入混合系数读取残差，再把注意力或 MoE 的结果写回。当前子块同时准备下一次读取的系数。',formula:'Xₗ₊₁ = BₗXₗ + Cₗ Fₗ(Aₗ₋₁Xₗ)',rows:[['残差流数','4'],['每条流宽度','5,120']],links:['moe','attention']},
  engram: {tag:'CONDITIONAL MEMORY',name:'Engram 条件记忆',desc:'模型根据末尾 2、3、4 个 token 的组合进行多头哈希查表，再由当前上下文控制读出结果的注入强度。两处记忆模块合计有 196B 个参数，独立于 552B 主干统计。',rows:[['注入位置','L01、L14'],['每阶哈希头','8'],['每阶嵌入维度','2,048']],links:['encoder']},
  replay: {tag:'PREFILL / LOCAL CACHE',name:'SWA 有界重放',desc:'长提示词完成编码后，解码器只对末尾最多 128 个位置执行前向，建立启动生成所需的局部 KV。截断更早的局部依赖会产生近似状态。',rows:[['解码器覆盖','min(N, 128)'],['全局 KV 来源','编码器末态']],note:'复用历史前缀时，若编码器全局 KV 命中而局部 KV 丢失，也可重放该前缀末尾的窗口。',links:['cache']},
  output: {tag:'OUTPUT PROJECTION',name:'语言模型输出头',desc:'最终表示投影到词表，得到每个候选 token 的 logit。解码策略据此选择下一个 token，它将成为下一步的输入。',rows:[['输入宽度','5,120'],['输出词表','129,280']],links:['dspark']},
  dspark: {tag:'OPTIONAL / SPECULATIVE DECODING',name:'DSpark 推测解码',desc:'额外的三层草稿模型一次计算五个草稿位置的基础 logits，用轻量 Markov 头建模草稿间的依赖。调度器按置信度与负载决定交给主模型验证的前缀长度。',rows:[['草稿模块','3 层'],['每块草稿','5 个位置'],['取用主干状态','L37、L38、L39']],links:['output']},
  prefill: {tag:'INFERENCE / PREFILL',name:'预填充路径',desc:'输入 N 个新位置时，编码器为它们建立表示与全局 KV。长提示词的解码器计算集中在末尾一个窗口。下图按无前缀缓存命中展示。',rows:[['长输入激活量','约 8B / token'],['解码器覆盖','末尾最多 128 个位置']],links:['replay','cache']},
  decode: {tag:'INFERENCE / DECODE',name:'逐 token 生成',desc:'每一步把最新 token 送过全部 40 层，追加全局和局部 KV。注意力用这些缓存读取历史，输出头产生下一个位置的词表分数。',rows:[['每步主干深度','40 层'],['每 token 激活量','约 16B']],links:['cache','dspark']}
};
function layerInfo(i) {
  const label=n=>'L'+String(n).padStart(2,'0');
  const mode=i<2?'SWA':config.full.includes(i)?'Full':config.index.includes(i)?'Reindex':'Reuse';
  const source=config.full.filter(n=>n<=i).at(-1);
  const index=config.index.filter(n=>n<=i).at(-1);
  const desc={SWA:'本层仅访问局部滑窗。',Full:'本层生成主 KV、索引键和新的 Top-512 位置。',Reindex:'本层复用主 KV 和索引键，在候选池内重新选择 Top-512 位置。',Reuse:'本层复用此前的主 KV 和已选位置，使用自己的查询计算注意力。'}[mode];
  return {tag:'BACKBONE / '+(i<20?'ENCODER':'DECODER'),name:label(i)+' · '+mode,desc:desc+(i===20?' 全局 KV 的输入是 L19 的输出。':'')+(config.engram.includes(i)?' 本层还注入 Engram 条件记忆。':''),rows:[['主 KV 来源',source==null?'仅滑窗':label(source)],['全局索引来源',index==null?'仅滑窗':label(index)],['全局压缩比',i<2?'—':i<20?'2 : 1':'1 : 1'],['局部 KV','本层 · 128 tokens']],links:[i<2?'local':'attention','moe','mhc',...(config.engram.includes(i)?['engram']:[])]};
}
