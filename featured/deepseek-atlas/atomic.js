// A port is a local tensor name. Reading the same port in two operations
// creates a fork; reading two produced ports creates a join.
const atom=(name,formula,ports,extra={})=>({name,formula,ports,...extra});
const singlePorts={
  '编码输入序列':'text>ids','按行读取权重':'ids>embedding','展开 RGB 小块':'pixels>patch',
  '广播并加上 patch 偏置':'Z>Xvis','展开残差流':'embedding>H','替换图像槽':'embedding Y>embedding',
  '增加流轴并复制':'embedding>H','初始化读取系数':'>initialMix','沿 4 路残差求和':'H a>h',
  '拆出头轴':'Qflat>Q','收集有效条目':'addresses cache>V','缩放注意力分数':'S>A',
  '撤销输出上的位置旋转':'O>Orot','将头划为 8 组':'Orot>Gg','在两个位置间归一化':'G>alpha',
  '按通道加权合并':'V alpha>Z','逐头执行 ReLU':'S>rectified','用头权重求和':'A rectified>score',
  '每 8 个位置取最大值':'score>blocks','沿用源层缓存':'sourceCache>cache','读取位置列表':'sourceIndices>addresses',
  '加选择偏置':'rawScore>rankScore','按排名选出 6 个专家':'rankScore>chosen','按排名选出 3 个专家':'rankScore>chosen',
  '两支逐元素相乘':'F clippedU>A','乘路由权重':'A weights>A′','Scatter-add':'Yₑ shared>Y','逐元素相加':'R U>Hnext',
  '取最近四个地址':'ids>history','切换输入范围':'nextId>embedding','选择末位置':'X>Xlast',
  '写回滚动窗口':'quantKV>windowCache','构造草稿位置':'ids>draftIds',
  '合并主干窗口与草稿位置':'mainCache draftCache>V','拆分投影结果':'GU>G U',
  '加入第一层偏置':'A>affine','逐元素执行 GELU':'affine>F','加入第二层偏置':'Z>Y',
  '与前馈输入残差相加':'Y Z>XvisOut','将两路词表分数相加':'Lbase Δ>draftLogits',
  '汇合':'Yₑ shared>Y',
  '目标模型转为概率分布':'Ltarget>targetProbs',
  '计算草稿词元的接受概率':'targetProbs>acceptRho',
  '拒绝采样判定通过标记':'acceptRho>acceptFlag',
  '计算连续前缀通过指示量':'acceptFlag>prefixFlags',
  '求出连续接受长度':'prefixFlags>acceptedLen',
  '全部通过：主模型采奖励 token':'targetProbs acceptedLen>bonusToken',
  '拼接本轮提交词元序列':'acceptedLen resampledToken bonusToken>committed',
};
const unitRecipes={
  '温度缩放与 Softplus':[
    atom('按路由温度缩放',0,'Lroute>scaled'),
    atom('对每个专家分数做 Softplus',tex`p_{te}=\log(1+\exp z_{te})`,'scaled>positive',{terms:[[tex`p_{te}`,'位置 t 对专家 e 的正值激活。']]}),
    atom('对激活分数开平方',tex`s_{te}=\sqrt{p_{te}}`,'positive>rawScore',{terms:[[tex`p_{te}`,'上一步的 Softplus 输出。']]})
  ],
  '取原始分数并归一化':[
    atom('按入选编号取回原始分数',tex`g_{te}=s_{te}\quad(e\in I_t)`,'chosen rawScore>gathered',{terms:[['g','只保留入选专家的原始激活分数。']]}),
    atom('求入选分数的归一化分母',tex`D_t=\sum_{j\in I_t}g_{tj}+10^{-20}`,'gathered>denom',{terms:[['g','按入选地址从原始分数读出的值。']]}),
    atom('对入选权重归一化',tex`u_{te}=g_{te}/D_t`,'gathered denom>normalized',{terms:[['g,u','g 是取回的原始分数，u 是归一化后的权重。']]}),
    atom('乘路由缩放系数',tex`w_{te}=1.5\,u_{te}`,'normalized>weights',{terms:[['u','同一位置的入选专家归一化权重。']]})
  ],
  '裁剪两个分支':[atom('裁剪 gate 分支',0,'G>clippedG'),atom('裁剪 up 分支',1,'U>clippedU')],
  '在 gate 上执行 SiLU':[atom('计算 sigmoid 门值',tex`v_{ij}=\sigma(g_{ij})`,'clippedG>sigmoidGate',{terms:[['v','每个通道的 sigmoid 门值。']],equivalent:0,equivalenceLabel:'函数定义'}),atom('门值乘回 gate 输入',tex`F_{ij}=g_{ij}\,v_{ij}`,'sigmoidGate clippedG>F',{terms:[['v','由裁剪后的 gate 分支计算的门值。']]})],
  '加入 sink 并归一化':[atom('将 sink 计入归一化分母',0,'A>attDenom'),atom('得到各条目的读取权重',1,'A attDenom>P')],
  '拆头、旋转、量化':[atom('拆出索引查询头',0,'Qi>iHeads'),atom('旋转索引查询',tex`Q'_{I}=\operatorname{RoPE}_{64}(Q_I^{(t)},t)`,'iHeads>iRot',{terms:[["Q'_I",'位置旋转后的索引查询。']]}),atom('量化索引查询',tex`\widehat Q_I^{(t)}=\operatorname{FP4}(Q'_I)`,'iRot>quantQi',{terms:[["Q'_I",'旋转后的索引查询。']]})],
  '选出全局地址':[atom('筛出因果可见的候选',0,'candidatePool>visible'),atom('按检索分数选地址',1,'visible score>addresses')],
  '旋转并缓存索引键':[atom('旋转索引键',tex`K'_I=\operatorname{RoPE}_{64}(K_{I,\mathrm{norm}},p)`,'Kn>iKeyRot',{terms:[["K'_I",'旋转后的索引键。']]}),atom('将索引键量化为 FP4',tex`\widehat K_I=\operatorname{FP4}(K'_I)`,'iKeyRot>packedKey',{terms:[["K'_I",'旋转后的索引键。']]}),atom('把索引键写入缓存',tex`C_{I,g,:}\leftarrow\widehat K_I`,'packedKey>quantKi',{terms:[[tex`C_I`,'按压缩组存储的索引键缓存。'],['g','当前写入的压缩组地址。'],[tex`\widehat K_I`,'已量化的索引键。']]})],
  '保存主缓存':[atom('旋转主 KV',tex`Z'=\operatorname{RoPE}(Z_{\mathrm{norm}},p_g)`,'Zn>mainRot',{terms:[["Z'",'按压缩组位置旋转后的主 KV。']]}),atom('将旋转的主 KV 量化',tex`Z_4=\operatorname{FP4}(Z')`,'mainRot>packedMain',{terms:[["Z'",'已旋转的主 KV。'],['Z_4','该组的 FP4 表示。']]}),atom('把主 KV 写入缓存',tex`(\mathrm{KV}_{\mathrm{main}})_{g,:}\leftarrow Z_4`,'packedMain>mainCache',{terms:[['Z_4','待写入的量化主 KV。'],['g','当前压缩组的缓存地址。']]})],
  '写窗口并读取':[atom('把旋转后的 KV 量化为 FP8',tex`K_8=\operatorname{FP8}(x')`,'rotated>quantKV',{terms:[["x'",'上一步旋转后的局部 KV。'],['K_8','已量化的局部键值。']]}),atom('写入环形缓存槽',tex`C_{b,\,t\bmod128,\,:}\leftarrow K_8`,'quantKV>windowCache',{terms:[['K_8','本位置待写入的 FP8 键值。']]}),atom('确定当前可读的位置',1,'position>visibleWindow')],
  '补齐并重排':[atom('补齐图像网格',0,'Xvis>padded'),atom('提取不重叠的 3 × 3 图像块',1,'padded>U')],
  '加偏置，再拆成 Q、K、V':[atom('加入融合投影偏置',tex`Z'=Z_{qkv}+\mathbf1 b_{qkv}^{\top}`,'QKV>biasedQKV',{terms:[["Z'",'加过偏置的融合投影。']]}),atom('沿通道拆成查询、键、值',tex`[Q\,\Vert\,K\,\Vert\,V]=Z'`,'biasedQKV>visionQ visionK Vh',{terms:[["Z'",'加偏置后的融合投影。']]})],
  '对 Q 和 K 施加二维旋转':[atom('旋转视觉查询 Q',0,'visionQ>Qh'),atom('旋转视觉键 K',1,'visionK>Kh')],
  '加输出偏置与残差':[atom('加注意力输出偏置',0,'A>attUpdate'),atom('加回视觉块输入',1,'attUpdate Xvis>Y')],
  '激活并逐元素相乘':[atom('门控分支经过 SiLU',0,'G>visionGate'),atom('与内容分支逐元素相乘',1,'visionGate U>F')],
  '筛块并展开地址':[atom('保留最新可见块',0,'blocks>pinned'),atom('选最高分的位置块',1,'pinned>chosenBlocks'),atom('展开为可见位置集合',2,'chosenBlocks>candidatePool')],
  '按展平输入的 RMS 缩放':[
    atom('按 token 求展平残差的均方',tex`m_t=\frac{1}{20480}\sum_{j=1}^{20480}(H_f)_{tj}^2`,'flatH>hcMean',{terms:[['m_t','该位置四路残差展平后的通道均方。']]}),
    atom('对均方加稳定项并开平方',tex`d_t=\sqrt{m_t+\varepsilon}`,'hcMean>hcRms',{terms:[['m_t','上一步得到的通道均方。']]}),
    atom('缩放混合系数投影',1,'M hcRms>scaledMix')],
  '拆出三组并施加仿射变换':[
    atom('拆分三组混合系数',0,'scaledMix>mixGroups'),
    atom('乘各组学习到的系数',tex`v_j=\alpha_j M_j`,'mixGroups>groupScaled',{terms:[['v_j','已缩放、尚未加偏置的一组分量。']]}),
    atom('加入各组的偏置',tex`u_j=v_j+b_j`,'groupScaled>uGroups',{terms:[['v_j','上一节点的缩放结果。']]})],
  '生成读写门控':[
    atom('激活读取分支',tex`p=\sigma(u_1)`,'uGroups>readGate',{terms:[['p','读取分支的 sigmoid 输出。']]}),
    atom('读取门控加稳定项',tex`a_{\mathrm{pre}}=p+\varepsilon`,'readGate>pre',{terms:[['p','读取分支激活后的系数。']]}),
    atom('激活写入分支',tex`w=\sigma(u_2)`,'uGroups>writeGate',{terms:[['w','写入分支的 sigmoid 输出。']]}),
    atom('把写入门控放大两倍',tex`a_{\mathrm{post}}=2w`,'writeGate>post',{terms:[['w','写入分支激活后的系数。']]})],
  '初始化 4 × 4 混合矩阵':[
    atom('重排为四乘四矩阵',0,'uGroups>mixMatrix'),
    atom('按行做初始 softmax',tex`P_{ij}=\frac{\exp(U_{ij})}{\sum_k\exp(U_{ik})}`,'mixMatrix>rowProbability',{terms:[['P','沿行归一化后的矩阵。']]}),
    atom('为每个元素加入稳定项',tex`A_{ij}=P_{ij}+\varepsilon`,'rowProbability>rowMix',{terms:[['P','按行做 softmax 的结果。']]}),
    atom('按列归一化',2,'rowMix>firstMix')],
  '迭代行、列归一化':[atom('第 n 轮按行归一化',0,'firstMix>iterRow'),atom('第 n 轮按列归一化',1,'iterRow>iterCol'),atom('取第 20 轮混合矩阵',2,'iterCol>C',{note:'行、列归一化交替执行。从第一轮的矩阵出发，重复这两步 19 次。'})],
  '逐阶构造哈希':[atom('按 n-gram 阶数合成哈希',0,'history>hash'),atom('取模并映射到表地址',1,'hash>memoryAddr')],
  '取表行并拼接':[atom('按地址取记忆表行',tex`R_{tm}=M[a_{tm},:]`,'memoryAddr>tableRows',{terms:[['R','每个位置、每个哈希头查出的量化记忆行。']]}),atom('反量化每个记忆行',tex`U_{tm}=\operatorname{dequant}(R_{tm})`,'tableRows>dequantRows',{terms:[['R,U','R 是查出的量化行，U 是反量化后的行向量。']]}),atom('拼接 24 个头的向量',tex`(E_{\mathrm{mem}})_{t,:}=\operatorname{concat}_{m=1}^{24}U_{tm}`,'dequantRows>Emem',{terms:[['U','各哈希头的反量化行向量。']]})],
  '拆分并计算各路相关度':[atom('拆分四个键与共享值',0,'KV>memKeys memValue'),atom('归一化残差查询',tex`q_r=\operatorname{RMSNorm}_{\gamma_q}(H_r)`,'H>memQ'),atom('归一化记忆键',tex`k_r=\operatorname{RMSNorm}_{\gamma_k}(K_r)`,'memKeys>memK'),atom('计算每路相关度',2,'memQ memK>memScore')],
  '由相关度生成门控':[atom('对相关度做带符号平方根',0,'memScore>memRoot'),atom('计算记忆门控激活',tex`v_r=\sigma(u_r)`,'memRoot>memGate',{terms:[['v_r','应用位置掩码前的门控。']]}),atom('应用位置掩码',tex`g_r=m_t\,v_r`,'memGate>maskedGate',{terms:[['v_r','sigmoid 激活后的门控。']]})],
  '将记忆写回各路':[atom('按门控缩放共享值',tex`U_{rd}=g_r V_d`,'maskedGate memValue>memDelta',{terms:[['U','写到每条残差流的记忆增量。']]}),atom('与各路旧残差相加',tex`H'_{rd}=H_{rd}+U_{rd}`,'memDelta H>Hnext',{terms:[['U','门控缩放后的记忆增量。']]})],
  '截取编码器输出':[atom('确定重放长度',0,'length>M'),atom('取出尾部隐藏状态',1,'M encHidden>replay')],
  '采样或贪心':[atom('温度为零：取最大分数的编号',0,'logits>greedyId'),atom('正温度时缩放词表分数',tex`z_v=(L_{\mathrm{vocab}})_v/\tau,\quad\tau>0`,'logits>tempLogits',{terms:[['z_v','候选词元 v 的温度缩放分数。']]}),atom('将缩放分数转成词表概率',tex`p_v=\frac{\exp z_v}{\sum_j\exp z_j}`,'tempLogits>prob',{terms:[['z_v','温度缩放后的分数。'],['j','遍历词表中的候选编号。']]}),atom('按概率抽取词元编号',tex`\mathrm{id}_{t+1}\sim p`,'prob>sampledId')],
  '按层收集再拼接':[atom('对各层四路残差取平均',0,'H>layerMeans'),atom('沿通道拼接三层读出',1,'layerMeans>Z')],
  '选择验证长度':[atom('置信分数映射为概率',0,'c>confidence'),atom('计算前缀存活概率',1,'confidence>survival')],
  '首次拒绝：残差分布补采':[atom('首次拒绝：残差分布补采',0,'targetProbs acceptedLen>resampledToken',{equivalent:1,equivalenceLabel:'补采动作',widget:'resampleDemo'})]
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
    atom('按行求通道均方',mean+tex`=\frac{1}{`+width+tex`}\sum_{k=1}^{`+width+'}'+entry(x,row+'k')+'^2',input+'>normMean',{shape:singleRow,terms:[['m','该行所有通道平方的平均值。']]}),
    atom('加入稳定项后开平方',divisor+tex`=\sqrt{`+mean+tex`+\varepsilon}`,'normMean>normDiv',{shape:singleRow,terms:[['m','上一节点得到的逐行均方。']]}),
    atom('按行除以均方根',normalized+'='+entry(x,row+col)+'/'+divisor,input+' normDiv>normUnit',{shape:s.shape,terms:[['u','按行归一化后、尚未加通道增益的特征。']]}),
    atom('乘学习到的通道增益',entry(y,row+col)+tex`=\gamma_{`+col+'}'+normalized,'normUnit>'+output,{shape:s.shape,terms:[['u','已除以均方根的特征。']]})
  ];
}
function productParts(s,key){
  const [left,,,right,,out]=s.factors, parts=[];
  let a=portAliases[left]||left;
  if(left==='flatten(H)')parts.push(atom('将四路残差展平',tex`H_f=\operatorname{flatten}(H)`,'H>flatH',{terms:[indexTerms.H,['H_f','将每个位置的四路残差拼成一行的矩阵。']]}));
  if(left==='concat(Oh)')parts.push(atom('拼接各视觉头输出',tex`O_*=\operatorname{concat}_n(O_n)`,'Oh>joinedHeads',{terms:[['O_n','第 n 个视觉头的输出。'],['O_*','多头视觉输出的拼接矩阵。']]}));
  if(left==='concat(Ug)')parts.push(atom('拼接八组低秩特征',tex`U_*=\operatorname{concat}_g(U_g)`,'Ug>joinedGroups',{terms:[['U_g','第 g 组的输出。'],['U_*','八组特征拼接后的矩阵。']]}));
  if(left==='concat(h,e)')parts.push(atom('拼接读出与 Markov 嵌入',tex`X_c=[h\,\Vert\,e]`,'h Eprev>confInput',{terms:[['X_c','置信头的拼接输入。']]}));
  if(key==='draftAttention' && left==='X')a='Xd';
  if(key==='draftAttention' && left==='U')a='Ucond';
  if(left==='Xₑ' && s.name==='gate 分支'){
    if(key==='routed'||key==='draftExpert')parts.push(atom('按专家编号收集输入行',(key==='draftExpert'?'X_e=X_d':'X_e=X')+tex`[\{t:e\in I_t\},:]`,(key==='draftExpert'?'Xd':'X')+' chosen>Xₑ',{terms:[[key==='draftExpert'?'X_d':'X','当前专家子层的输入，每个 token 位置对应一行。'],['X_e','按分配给专家 e 的 token 位置收集出的输入行。'],[tex`I_t`,'位置 t 入选的专家编号集合。'],['e,t','e 为专家编号，t 为 token 行。']]}));
  }
  const alias={'concat(Ug)':['U_*','UgroupJoin'],'concat(Oh)':['O_*','OheadJoin'],'concat(h,e)':['X_c','XconfInput']}[left];
  let product=s;
  if(alias)product={...s,factors:[alias[1],...s.factors.slice(1)]};
  const reads=[a,portAliases[right]||right].join(' ');
  parts.push(atom(alias?s.name.replace('拼接组输出并回投','回投到隐藏宽度'):s.name,equations(product)[0],reads+'>'+out,{product,equivalent:equations(product)[1],terms:alias?[[alias[0],'上一节点沿特征轴拼接后的矩阵。']]:[]}));
  return parts;
}
Object.assign(symbols,{UgroupJoin:'U_*',OheadJoin:'O_*',XconfInput:'X_c'});
function opsFor(s,key){
  const name=s.name;
  if(s.factors)return productParts(s,key);
  if(s.normSymbols)return normParts(s);
  if(name==='汇合')return [atom('逐位置汇合专家输出',tex`Y_{td}=(Y_{\mathrm{shared}})_{td}+\sum_{e\in I_t}(Y_e)_{td}`,'shared Yₑ>Y',{terms:[[tex`Y_{\mathrm{shared}}`,'共享分支的输出。']]})];
  if(name==='旋转最后 64 维'){
    const read=key==='window'||key==='replayKV'?'Zn':'Q';
    return [atom('旋转尾部的 32 对通道',0,read+'>rotPairs'),atom('拼回未旋转的 448 维',1,read+' rotPairs>rotated')];
  }
  if(name==='沿键位置做 softmax')return [
    atom('按视觉头宽缩放分数',tex`A_{ij}=S_{ij}/8`,'S>visionScaled',{terms:[['A','按头宽的平方根缩放的视觉注意力分数。']]}),
    atom('沿键位置做 softmax',tex`(P_n)_{ij}=\frac{\exp(A_{ij})}{\sum_u\exp(A_{iu})}`,'visionScaled>visionP',{terms:[['A','缩放后的视觉注意力分数。']]})];
  if(name==='两支逐元素相乘'||name==='按行读取权重')return [atom(name,0,singlePorts[name],{equivalent:1})];
  if(name==='写回滚动窗口')return [
    atom('量化重放的局部 KV',tex`\mathrm{KV}_{t,:}=\operatorname{FP8}(x')`,'rotated>quantKV',{terms:[["x'",'旋转后的局部 KV。']]}),atom(name,0,singlePorts[name])];
  if(name==='合并主干窗口与草稿位置'){
    const parts=[];
    for(const [z,port,label,symbol] of [['Z_m','Zmain','主干','m'],['Z_d','Zd','草稿','d']]){
      const norm='N_{'+symbol+'}',rot="R_{"+symbol+"}";
      const dest=symbol==='m'?'mainCache':'draftCache';
      parts.push(atom(label+' KV 归一化',norm+tex`=\operatorname{RMSNorm}(`+z+')',port+'>'+port+'Norm',{terms:[[z,label+'位置的 KV 投影。'],[norm,'归一化后的 KV。']]}),
        atom(label+' KV 旋转',rot+tex`=\operatorname{RoPE}(`+norm+',t)',port+'Norm>'+port+'Rot',{terms:[[rot,'已注入位置信息的 KV。'],[norm,'前一步的归一化特征。'],indexTerms.t]}),
        atom(label+' KV 量化',tex`\mathrm{KV}_{\mathrm{`+(symbol==='m'?'window':'draft')+tex`}}=\operatorname{FP8}(`+rot+')',port+'Rot>'+dest,{terms:[[rot,'已旋转的 KV。']]}));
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
 '按路由温度缩放':'same','对每个专家分数做 Softplus':'same','对激活分数开平方':'same',
 '裁剪 gate 分支':'[N, 2304]','裁剪 up 分支':'[N, 2304]','计算 sigmoid 门值':'[N, 2304]','门值乘回 gate 输入':'[N, 2304]',
 '按入选编号取回原始分数':'same','求入选分数的归一化分母':'每个 token 一个标量','对入选权重归一化':'same','乘路由缩放系数':'same',
 '将 sink 计入归一化分母':'每头一个标量','得到各条目的读取权重':'[64, J]','拆出索引查询头':'[T, 32, 128]',
 '旋转索引查询':'[T, 32, 128]','量化索引查询':'[T, 32, 128]','将四路残差展平':'[T, 20480]','拼接八组低秩特征':'[T, 8192]',
 '拼接各视觉头输出':'[P, 1024]','拼接读出与 Markov 嵌入':'[5B, 5376]'
};
function atomicGraph(key){
  const group=book[key], nodes=[],producers=new Map();
  const operations=group.ops.flatMap((step,stepIndex)=>{
    const item={step,stepIndex,scope:key};
    if(key!=='draftExpert'||step.name!=='汇合')return [item];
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
      const node={...piece,name:(sharedBranch?'共享专家 · ':'')+piece.name,id,formula,equivalent,terms,parents,level,shape,step,stepIndex,pieceIndex,
        note:piece.note||(pieces.length===1?step.note:''),
        example:pieceIndex===pieces.length-1&&!step.factors?step.example:[]};
      nodes.push(node);
      for(const port of writes)producers.set(port,id);
    }
  });
  return nodes;
}
