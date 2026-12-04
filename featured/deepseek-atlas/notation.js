// Each lesson owns its local quantities. The language backbone uses the same
// ID, embedding, residual, sublayer-input and vocabulary symbols throughout.
const axisNames = {
  B:'批次中的序列数', S:'一条序列的 token 位置数', T:'参与本次计算的 token 行数，整批等长预填充时，为序列条数乘以每条序列的位置数',
  N:'交给当前专家的 token 行数', P:'一张图像的 patch 数', 'P′':'空间重排后的图像位置数',
  C:'当前可供索引的压缩缓存条目数', J:'当前查询可读的有效 KV 条目数', Jw:'局部窗口内的有效位置数',
  M:'本次尾窗重放的 token 数', K:'当前保留或验证的位置数', Vpos:'这一轮交给主模型验证的位置数'
};
const factorNames = {
  patch:'按行展平的 RGB 图像块，每行有 588 个像素分量', Wpatch:'把一个图像块投影到视觉宽度的权重',
  Xvn:'当前视觉块归一化后的 patch 特征', Wqkv:'一次生成查询、键和值的融合权重', QKV:'尚未加偏置的 Q、K、V 融合投影',
  Qh:'头 n 旋转后的查询，每行是一个 patch', 'Khᵀ':'头 n 旋转后的键，转置后每列对应一个 patch',
  S:'查询与候选键的点积分数', 'softmax(S/8)':'头 n 的注意力概率，行是查询，列是被读取的 patch',
  Vh:'头 n 的值向量', Oh:'头 n 读取图像特征后的输出', 'concat(Oh)':'把所有视觉头输出沿通道拼接',
  Wo:'视觉多头输出投影权重', 'RMS(Y)':'视觉注意力残差经第二次归一化后的结果',
  GU:'尚未拆分的门控分支与内容分支', X:'当前语言子层读取四路残差、再归一化得到的输入，每个位置 5120 维',
  'Wq,a':'把子层输入降到 1280 维的查询权重', R:'尚未归一化的 1280 维查询潜变量',
  'Qᵣ':'归一化后的低秩查询，供查询头或索引器继续投影','Wq,b':'从低秩查询展开所有主查询头的权重',
  Qflat:'尚未拆成 64 个头的查询特征', Wkv:'把输入特征映射为共享键值潜变量的权重',
  Q:'当前位置的查询，每一行对应一个注意力头', 'Vᵀ':'已收集的共享 KV 转置，每列对应一个可见位置',
  P:'注意力权重矩阵，每行一个头、每列一个可见位置', V:'可见位置的共享 KV，每行一个条目', O:'各查询头对可见位置加权读取的结果',
  Gg:'第 g 组的头输出，按通道拼接', 'Wo,a[g]':'第 g 组独立的低秩输出权重', Ug:'第 g 组投影后的 1024 维特征',
  'concat(Ug)':'按特征轴拼接八组低秩输出','Wo,b':'将八组特征映回 5120 维的权重',
  Xenc:'编码器边界状态读出、归一化后的逐位置特征', Wmain:'把编码器特征投影为主 KV 内容的权重', Wgate:'为两个相邻位置生成逐通道门控分数的权重',
  Zn:'归一化后、尚未旋转的主 KV 条目','Wi,k':'从主 KV 生成索引键的权重',Ki:'未归一化的 128 维索引键',
  'Wi,q':'把低秩查询投影成 32 个索引头的权重',Qi:'刚投影得到的扁平索引查询','Wi,h':'从子层输入预测 32 个索引头合并权重的矩阵',
  'Qi[t]':'位置 t 经过拆头、旋转与量化的索引查询','Kiᵀ':'已缓存的索引键转置，每一列对应一个候选位置',
  Wrouter:'主干路由器的学习权重，每列对应一个专家',Wroute:'草稿路由器的学习权重，每列对应一个草稿专家',
  Lroute:'每个 token 对每个专家的投影分数，供路由激活使用','Xₑ':'分配给专家 e 的输入行，来自当前 MoE 子层的 X',
  W1:'当前专家的 gate 投影权重',W3:'当前专家的 up 投影权重',W2:'当前专家的 down 投影权重',
  G:'尚未裁剪的 gate 分支输出',U:'尚未裁剪的 up 分支输出',A:'激活后的 gate 与裁剪后的 up 逐元素相乘的结果',
  'A′':'乘过路由权重的中间特征','Yₑ':'专家 e 投影回隐藏宽度后的输出',
  'flatten(H)':'把每个位置的四路残差展平成一行，共 20480 个分量',Whc:'由四路残差预测混合系数的权重',M:'每个 token 的 24 个未归一化混合分量',
  'Cᵀ':'残差混合矩阵的转置，输出流从各输入流取权重',H:'当前子层入口的四路残差状态，此处固定一个 token',
  post:'将子层输出写入四路的四个系数，排成一列',y:'子层输出矩阵 Y 中位置 t 对应的一行',
  Emem:'24 个哈希头查到并拼接的记忆特征，每个 token 一行',KV:'四个记忆键与一个共享值的融合投影',
  Xlocal:'尾窗重放时当前解码层的局部输入',Xlast:'最终读出经归一化后，取每条序列末位置的 5120 维向量',
  'Wlmᵀ':'语言模型输出头的转置权重，每一列代表一个词表候选',logits:'下一 token 的词表分数，每列一个候选词元',
  Hnorm:'草稿位置的最终归一化读出，每个位置一行',Lbase:'尚未加 Markov 修正的词表分数',
  Eprev:'按前一个 token 的 ID 查到的 256 维 Markov 嵌入','Wmarkovᵀ':'将 Markov 嵌入投影到词表的转置权重','Δ':'由前一个 token 产生的词表分数修正',
  'concat(h,e)':'h 是归一化前的草稿读出，e 是该位置使用的 Markov 嵌入。两者沿通道拼接',Wconf:'把拼接特征投影为一个置信分数的权重',c:'每个草稿位置的置信 logit',
  Htarget:'主模型在待验证位置的归一化读出',Ltarget:'主模型给每个待验证位置的词表分数',
  Zmain:'主干条件生成的窗口 KV 潜变量',Xd:'草稿块中各草稿位置的归一化子层输入',Zd:'草稿位置投影得到的 KV 潜变量',
  Y:'当前注意力子层写回残差前的输出',Z:'尚未归一化的 KV 内容潜变量'
};
const localFactors = {
  patch:{Z:'每个 patch 的线性投影，尚未加偏置'},
  vit:{A:'所有视觉头合并后的投影，尚未加输出偏置',W1:'把视觉输入投影到 gate 和 up 两支的权重',F:'视觉 SwiGLU 激活后两支相乘的结果',W2:'视觉前馈的输出投影权重',Z:'视觉前馈的 1024 维输出，随后与残差相加'},
  align:{U:'重排后的视觉特征，九个相邻 patch 拼成一行',W1:'视觉对齐 MLP 第一层权重',A:'第一层的乘积，尚未加偏置',F:'第一层加偏置并经过 GELU 的特征',W2:'视觉对齐 MLP 第二层权重',Z:'对齐后的线性输出，尚未加第二层偏置'},
  full2:{V:'每个原始位置的待池化 KV 内容',G:'每个原始位置、每个通道的池化门控分数'},
  idx:{A:'每个 token 的 32 个索引头权重'},
  shared:{'Xₑ':'共享专家接收的全部输入行，即当前 MoE 的 X','Yₑ':'共享专家对全部输入行产生的输出，汇合处写作 Yshared'},
  post:{R:'混合旧残差流得到的四路状态',U:'子层输出按四个写入系数缩放得到的增量'},
  inject:{Wkv:'由记忆特征生成四个键与一个值的投影权重'},
  draftIn:{Z:'将主干三层的按流平均特征拼接后的条件',Wmain:'草稿网络专用的主干条件投影权重',U:'草稿条件投影的输出，等待条件归一化'},
  draftAttention:{U:'来自主干、已做条件归一化的特征',X:'草稿注意力的归一化子层输入，此处一行为一个草稿位置'},
  draftNet:{X:'草稿块经过读出与归一化的路由输入'}
};
function factorMeaning(key,label){
  const value=localFactors[key]?.[label] || factorNames[label];
  if(!value)throw Error('Missing operand definition: '+key+'/'+label);
  return value;
}
// Definitions may group closely related indices; each name is explained in order.
const indexTerms = {
  bt:[tex`b,t`,'b 是批内序列编号，t 是这条序列中的 token 位置，从 0 起数'],
  t:['t','当前 token 的位置，省略批次时表示正在处理的那一行'],
  td:['t,d','t 是 token 位置，d 是向量中的隐藏通道'],
  d:['d','一个向量中的特征通道'], head:['n','当前注意力头的编号'],
  rd:['r,d','r 是残差流编号（0 至 3），d 是该流中的隐藏通道'],
  ij:['i,j','i 是当前矩阵的行，j 是该行的特征列'], te:['t,e','t 是 token 位置，e 是专家编号'],
  eps:[tex`\varepsilon`,'用于数值稳定的正数，防止分母为零'],
  sigma:[tex`\sigma`,'Sigmoid 激活函数，把实数映射到 0 与 1 之间'],
  concat:[tex`\Vert`,'沿特征轴拼接两侧的向量，保留它们的全部分量'],
  colon:[':','取这一轴上的全部分量'],
  vocab:[tex`L_{\mathrm{vocab}}`,'当前末位置对所有下一词元的分数，词表大小为 129280'],
  emb:[tex`X_{\mathrm{emb}}`,'词表查得的输入嵌入，一个 token 位置对应一行 5120 维向量'],
  tok:[tex`E_{\mathrm{tok}}`,'可学习的词嵌入表，共 129280 行，每行 5120 维'],
  X:['X',factorNames.X], H:['H','当前子层入口的四路残差状态，每个位置有 4 × 5120 个分量'],
  nextH:["H'",'子层完成更新后的四路残差，送入下一子层'],
  hread:['h','四路残差按读取权重求和后的 5120 维表示，尚未归一化'],
  ell:[tex`\ell`,'主干层编号，L00 至 L39'], vis:[tex`X_{\mathrm{vis}}`,'当前视觉块的 patch 特征，每个图像位置 1024 维']
};

const termRows = tex`
编码输入序列 | s_b=批内第 b 条原始文本 | \operatorname{tokenize}=按模型词表把文本切成词元并返回编号 | \mathrm{id}_{bt}=第 b 条文本第 t 个词元的整数编号，用来索引词表 | @bt
按行读取权重 | \mathrm{id}_{bt}=当前位置的词表编号，决定读取哪一行 | @tok | @emb | @bt | @d | v=遍历词表的候选行编号 | \mathbf{1}[\cdot]=条件成立取 1，否则取 0，因此求和只保留命中行 | @colon
展开 RGB 小块 | \mathrm{patch}_p=图像中编号 p 的 RGB 小块 | P_X=每行装一个小块的像素矩阵 | \operatorname{vec}=将 3 × 14 × 14 个像素分量排成一行 | \mathbb R^{588}=由 588 个实数构成的向量空间 | @colon
广播并加上 patch 偏置 | Z=加偏置前的 patch 投影 | b_p=整层共享的 patch 投影偏置向量 | @vis | p,j=p 是图像块编号，j 是视觉通道
加偏置，再拆成 Q、K、V | Z_{qkv}=融合线性投影的输出 | b_{qkv}=融合投影的偏置，转置后是一行 | \mathbf1=各分量均为 1 的列向量，用于把偏置加到每一行 | Q,K,V=依次为查询、键、值三个张量 | @concat | \top=转置，交换行与列
对 Q 和 K 施加二维旋转 | Q_n,K_n=第 n 个视觉头的查询与键 | \widetilde Q_n,\widetilde K_n=加入二维位置信息后的查询与键 | \operatorname{RoPE}_{2D}=按 patch 横纵坐标旋转通道对 | @head
沿键位置做 softmax | S=本视觉头的查询与键点积分数 | P_n=头 n 的注意力权重，每行和为 1 | i,j,u=i 是查询 patch，j 是被读取的 patch，u 遍历所有可见键 | P=图像 patch 总数 | \exp=以自然常数为底的指数函数
加输出偏置与残差 | @vis | A=合并视觉头得到的输出投影 | b_o=该投影的输出偏置 | \mathbf1,\top=全 1 列向量与转置，用于逐行加同一偏置 | A'=加入偏置后的注意力更新量 | Y=输入 patch 特征与更新量相加后的残差
拆分投影结果 | Z_{gu}=视觉前馈第一层的融合投影 | G,U=一分为二后的门控分支和内容分支 | @concat
激活并逐元素相乘 | G,U=尚未激活的视觉门控分支与内容分支 | D=门控分支经过 SiLU 后的值 | F=将激活门与内容逐元素相乘得到的特征 | @ij | \exp=自然指数函数
与前馈输入残差相加 | Y=视觉注意力更新后的残差 | Z=视觉前馈输出的增量 | X_{\mathrm{vis,out}}=本视觉块的输出，送往下个块或最终归一化
补齐并重排 | @vis | X_p=边缘补齐到 3 的倍数后的 patch 网格 | U=每 3 × 3 个 patch 重排成一行的矩阵 | g=降采样后的网格位置编号 | \operatorname{pad},\operatorname{unfold}=先补齐边缘，再抽取不重叠的块 | s=抽取小块的步长，取 3 | @colon
加入第一层偏置 | A=视觉对齐 MLP 第一层的矩阵乘积 | b_1=该层每个输出通道的偏置 | D=广播偏置后、进入 GELU 前的特征 | \mathbf1,\top=全 1 列向量与转置，用于把同一偏置加到每一行
逐元素执行 GELU | D=视觉对齐 MLP 加过偏置的输入 | F=每个分量经过 GELU 后的特征 | \operatorname{erf}=误差函数，用来计算此处的 GELU | @ij
加入第二层偏置 | Z=视觉对齐 MLP 第二层的矩阵乘积 | b_2=第二层偏置 | Y=可写入语言序列的 5120 维图像特征 | \mathbf1,\top=全 1 列向量与转置，用于逐行加偏置
替换图像槽 | @emb | Y=视觉对齐模块输出的特征矩阵 | p=图像特征的行编号 | i_p=该图像特征对应的语言序列位置 | \mathcal I_{\mathrm{image}}=序列中预留的图像位置集合 | @colon
增加流轴并复制 | @emb | H^{(0)}=进入第一个语言层前的四路残差，四路起初取相同的嵌入 | @bt | @rd
初始化读取系数 | a_0=第一个子层使用的四个读取系数，先只读取第 0 路残差
沿 4 路残差求和 | @H | a_{tr}=位置 t 给第 r 条残差流的读取权重，来自上一子层或初始化 | @hread | @td | r=对 0 至 3 号残差流求和
拆出头轴 | Q_{\mathrm{flat}}=主查询投影的一整行，含全部头的通道 | Q=按头和头内通道重排的主查询 | t,n,d=t 是 token 位置，n 是头编号，d 是头内通道
旋转最后 64 维 | x,x'=一条查询或 KV 向量及其旋转结果 | u,v=尾部选中的一对通道 | u',v'=同一对通道旋转后的两个分量 | \theta=当前位置和该通道频率共同决定的角度 | \operatorname{rot}=对尾部各通道对重复同样的二维旋转 | @concat
写窗口并读取 | Z_{\mathrm{norm}}=已归一化的局部 KV 向量 | C=每条序列的环形窗口缓存 | \mathcal W_t=位置 t 能读取的局部位置集合 | @bt | @colon | \operatorname{RoPE},\operatorname{FP8}=按位置旋转，再以 FP8 精度量化
收集有效条目 | \mathrm{KV}=本次可用的局部与可选全局缓存 | I_j=第 j 个有效条目的缓存地址 | V=按地址收集的共享键值矩阵 | j,J=j 是收集后的行编号，J 是有效行数 | @colon
缩放注意力分数 | S=查询和可见 KV 的点积分数 | A=除以头宽平方根后的分数 | n,j=n 是查询头，j 是可见条目
加入 sink 并归一化 | A=已缩放的注意力分数 | \beta_n=第 n 个头的可学习 sink 分数，只进入分母 | D_n=该头的归一化分母 | P=分给实际 KV 条目的注意力权重 | n,j,u=n 是头，j 是当前条目，u 遍历所有有效条目 | J=有效缓存条目数 | \exp=自然指数函数
撤销输出上的位置旋转 | O=每个头的加权读取结果 | O_{\mathrm{rot}}=撤销尾部通道旋转后的结果 | t=当前查询位置，决定旋转角 | \operatorname{RoPE}^{-1}=用相反角度执行位置旋转
将头划为 8 组 | O_{\mathrm{rot}}=已撤销旋转的各头输出 | G_g=第 g 组的八个头沿特征维拼接的结果 | g=组编号，从 0 到 7 | \operatorname{concat}=按固定顺序拼接各头的特征
在两个位置间归一化 | G=通道门控投影的原始分数 | \alpha=同组两个位置之间的池化权重 | g,r,c=g 是两位置组的编号，r 是组内位置，c 是通道 | u=分母里遍历 0、1 两个组内位置的下标 | \exp=自然指数函数
按通道加权合并 | V=压缩前各位置的 KV 内容 | \alpha=上一步得到的逐通道权重 | Z=池化后的主 KV，每两个完整位置产生一个条目 | g,c=g 是组编号，c 是通道
旋转并缓存索引键 | K_{I,\mathrm{norm}}=归一化后的索引键 | \widehat K_I=已旋转、量化并可写入索引缓存的键 | p=该压缩组第一个 token 的位置 | \operatorname{RoPE}_{64},\operatorname{FP4}=旋转末 64 维，再进行 FP4 量化
保存主缓存 | Z_{\mathrm{norm}}=已归一化但还未旋转的主 KV 条目 | p_g=第 g 个压缩组的首位置 | \mathrm{KV}_{\mathrm{main}}=后续注意力层读取的全局主 KV 缓存 | \operatorname{RoPE},\operatorname{FP4}=按位置旋转后做 FP4 量化
拆头、旋转、量化 | Q_I=索引器的查询投影 | Q_I^{(t)}=把位置 t 的查询拆成 32 个 128 维头 | \widehat Q_I^{(t)}=已旋转并量化、用于检索的索引查询 | @t | \operatorname{reshape},\operatorname{RoPE}_{64},\operatorname{FP4}=依次重排形状、旋转末 64 维、量化到 FP4 | @colon
逐头执行 ReLU | S=索引头与候选索引键的点积分数 | R=用 ReLU 将负分置零后的匹配分数 | n,j=n 是索引头，j 是候选缓存位置
用头权重求和 | A=索引器预测的各头权重 | R=各索引头经 ReLU 后的匹配分数 | u_j=位置 j 合并所有索引头后的检索分数 | t,n,j=t 是当前查询位置，n 是索引头，j 是候选条目
选出全局地址 | \mathcal C_t=当前查询可搜索的候选集合 | \rho=每个压缩条目代表的原始 token 数 | \mathcal V_t=因果可见且位于候选集合的条目 | u_j=条目 j 的检索分数 | I_t=为当前查询选出的缓存地址 | t,j=t 是查询位置，j 是压缩条目编号 | \operatorname{TopK}=返回分数最高的一组条目地址
每 8 个位置取最大值 | u=候选位置的检索分数 | v_g=第 g 块内最高的位置分数 | g,j=g 是块编号，j 是块内偏移 0 至 7
筛块并展开地址 | v=各块的检索分数 | g_{\mathrm{last}}=最新可见块编号，强制保留 | N_{\mathrm{blocks}}=块总数 | \mathcal B=保留的块编号集合 | \mathcal V_t=当前查询 t 可见的条目集合 | \mathcal P=展开保留块后得到的可搜索位置集合 | j=缓存位置，向下取整 j/8 得到所在块号 | \operatorname{TopK}=选得分最高的块
沿用源层缓存 | \mathrm{KV}_{\mathrm{global}}=保存压缩键值的全局缓存 | @ell | \ell_{\mathrm{src}}=为当前层提供主 KV 的源层编号
读取位置列表 | I_t=查询 t 使用的稀疏地址列表 | @ell | \ell_{\mathrm{idx}}=上一次计算该列表的索引源层 | @t
温度缩放与 Softplus | L_{\mathrm{route}}=线性路由器为各专家给出的原始投影分数 | \tau=路由打分温度 | z=除以温度后的分数 | s=经 Softplus 和平方根激活的分数，保留供最后加权 | @te | \log,\exp=自然对数和自然指数
加选择偏置 | s=激活后的原始专家分数 | b_e^{(t)}=专家 e 的选择偏置，按位置 t 的文本或图像类型取值 | r=加入偏置后的排名分数 | @te
按排名选出专家 | r=加入校正偏置后的分数 | I_t=位置 t 入选的专家编号列表 | @te | \operatorname{TopK}=沿专家轴选排名最高的 K 个编号，K 取公式所示数量
取原始分数并归一化 | I_t=当前位置选中的专家编号 | s=未加选择偏置的激活分数 | D_t=所有入选专家的原始分数之和加稳定项 | w_{te}=传入选中专家分支的实际权重 | @te | j=在入选列表中遍历专家的下标
裁剪两个分支 | G,U=专家的门控投影和内容投影 | g,u=裁剪后的两个分支，前者仅设上限，后者设上下限 | @ij
在 gate 上执行 SiLU | g=经过裁剪的门控分支 | F=门控分支经 SiLU 后的逐通道结果 | z=说明激活函数时使用的任意标量输入 | @sigma | @ij
两支逐元素相乘 | F=已经执行 SiLU 的门控分支 | u=已经裁剪的内容分支 | A=两支相乘后、送入下一步的专家中间特征 | \odot=相同位置、相同通道的分量相乘 | @ij
乘路由权重 | A=专家两分支的乘积 | w_{te}=路由器分给位置 t、专家 e 的权重 | A'=按 token 权重缩放后的专家特征 | @te | j=专家中间通道
Scatter-add | Y_{\mathrm{shared}}=所有 token 都经过的共享专家输出 | Y_e=已包含路由权重的专家 e 输出 | I_t=分配给位置 t 的专家集合 | Y=本次 MoE 子层的合并输出，随后写回四路残差 | @td | e=沿入选专家集合求和的专家编号
按展平输入的 RMS 缩放 | H_f=当前四路残差按流和特征展平的矩阵 | d_t=位置 t 的均方根分母 | M=未缩放的混合系数投影 | \widehat M=按位置逆均方根缩放的 24 个分量 | @t | j=在各自公式中遍历展平的通道或投影分量 | @eps
拆出三组并施加仿射变换 | \widehat M=归一化后的 24 个混合系数 | M_1,M_2,M_3=依次用于读出、写入和旧残差混合的三组分量 | \alpha_j,b_j=第 j 组的学习缩放和偏置 | u_j=施加仿射变换后的第 j 组 | j=组编号 1、2、3 | @concat
生成读写门控 | u_1,u_2=读出与写入两组的仿射变换结果 | a_{\mathrm{pre}}=交给下一子层的四路读取系数 | a_{\mathrm{post}}=当前子层的四路写入系数 | @sigma | @eps
初始化 4 × 4 混合矩阵 | u_3=仿射变换后的 16 个残差混合分量 | U=按四路输入和四路输出重排的分数矩阵 | A=按行做 softmax 后加稳定项的结果 | C^{(1)}=再做列归一化得到的第一轮混合矩阵 | i,j,k=i、j 分别标记输入流和输出流，k 遍历归一化的轴 | @eps
迭代行、列归一化 | C^{(n)}=第 n 轮的混合矩阵 | B^{(n)}=这一轮先按行归一化得到的中间矩阵 | C=最后一轮的四路残差混合系数 | i,j,k=i 是输入流，j 是输出流，k 遍历当前归一化的轴 | n=迭代轮次 | @eps
逐元素相加 | R=对旧残差做流间混合的结果 | U=把子层输出按写入系数分到四路的增量 | @nextH | @rd
取最近四个地址 | \mathrm{id}_{t-j}=当前及之前位置的词表编号 | c_j=经过 Engram 词元映射后的编号 | \operatorname{map}=记忆表专用的词元编号映射 | t,j=t 为当前位置，j 为向前回看的距离
逐阶构造哈希 | c_j,m_j=窗口内第 j 个映射编号及其哈希乘子 | z_n=n 个连续 token 组合后的哈希 | p_{nm},o_{nm}=阶数 n、哈希头 m 对应的模数与表偏移 | a_{nm}=该阶该头最终读取的记忆表地址 | n,m,j=n 是 n-gram 阶数，m 是哈希头，j 是窗口偏移 | \bigoplus,\operatorname{mod}=按位异或与取模
取表行并拼接 | M=以哈希地址索引的 Engram 记忆表 | a_{tm}=位置 t 的第 m 个查表地址 | E_{\mathrm{mem}}=查出并拼接的记忆向量 | t,m=t 是 token 位置，m 遍历 24 个查表结果 | \operatorname{dequant},\operatorname{concat}=先把行反量化，再沿特征轴拼接 | @colon
拆分并计算各路相关度 | Z_{kv}=记忆特征的融合投影 | K_r,V=第 r 路的记忆键，以及四路共用的记忆值 | H_r=该位置第 r 路残差向量 | q_r,k_r=分别归一化的残差查询和记忆键 | \gamma_q,\gamma_k=两次 RMSNorm 各自学习的通道缩放 | s_r=第 r 路的归一化点积相关度 | @rd | @concat
由相关度生成门控 | s_r=第 r 路残差与记忆键的相关度 | u_r=保留符号、对幅度开平方后的分数 | m_t=位置 t 的读记忆掩码，图像位置取 0 | g_r=第 r 路的记忆写入门控 | r,t=r 是残差流编号，t 是 token 位置 | @sigma | \operatorname{copysign}=取第一个参数的幅度与第二个参数的符号
将记忆写回各路 | @H | V=各路共享的记忆值向量 | g_r=第 r 路自己的写入门控 | @nextH | @rd
截取编码器输出 | S=本请求完整序列的 token 数 | M=末尾实际重放的位置数 | H_{\mathrm{enc}}=编码器输出的逐位置隐藏状态 | R=截取的末尾状态序列 | j=在重放片段内从 0 起数的位置
写回滚动窗口 | C=当前层的 128 格环形缓存 | \mathrm{KV}=当前重放得到的键值条目 | t=原序列中的位置，取模后定位缓存槽 | @colon
切换输入范围 | \mathrm{id}_{b,t+1}=第 b 条序列刚生成的下一词元编号 | @tok | @emb | @bt | @colon
选择末位置 | X=最终四路读出经 RMSNorm 后的单路表示 | X_{\mathrm{last}}=取每条序列最后一个位置的隐藏向量 | b,S=b 是批内序列编号，S 是序列长度，末位置下标为 S−1 | @colon
采样或贪心 | @vocab | \tau=生成时的采样温度 | p_v=下一词元取词表编号 v 的概率 | \mathrm{id}_{t+1}=选出的整数编号，将用于下一轮查表 | v,j=v 是候选词表行，j 遍历所有词表行 | t=当前末位置 | \arg\max,\sim=分别表示取得分最大者的编号、按给定分布抽样
按层收集再拼接 | H_{\ell,r}=主干第 ℓ 层输入的第 r 路残差 | \bar H_\ell=在四条流上求平均后的特征 | Z=把 L37、L38、L39 的平均特征沿通道拼接 | @ell | r=残差流编号，取 0 至 3 | @concat
构造草稿位置 | \mathbf{ID}_{\mathrm{draft}}=本轮五个草稿位置的整数词表编号 | \mathrm{id}_{\mathrm{current}}=当前真实词元的编号 | \mathrm{id}_{\mathrm{noise}}=占位噪声词元的编号
将两路词表分数相加 | L_{\mathrm{base}}=该草稿位置的基础词表分数 | \mathrm{id}_{\mathrm{prev}}=前一草稿词元的词表编号 | \Delta=前一词元给当前词表分数带来的修正 | L_i=第 i 个草稿位置用于选词的最终分数 | i=草稿位置编号
选择验证长度 | c_i=位置 i 的置信 logit | p_i=映射到 0 与 1 之间的接受概率估计 | P_{\mathrm{survive}}(k)=前 k 个草稿位置全部通过的概率估计 | i,k=i 是草稿位置，k 是考察的前缀长度 | @sigma
目标模型转为概率分布 | L_{\mathrm{target}}=主模型在 K+1 个待验证位置输出的词表 logits | p_i=第 i 个位置的主模型词表概率分布 | \tau=采样温度 | i,v,w=i 是验证位置（1…K+1），v 和 w 遍历词表
计算草稿词元的接受概率 | x_i=草稿模型在第 i 位提议的词元 | p_i=主模型给该词元的概率 | q_i=草稿模型给该词元的概率（下限 10⁻⁸ 防除零） | \rho_i=第 i 位草稿的接受概率，不超过 1 | i=草稿位置编号（1…K）
拒绝采样判定通过标记 | u_i=区间 (0,1) 上独立抽取的均匀随机数 | \rho_i=第 i 位草稿的接受概率 | a_i=第 i 位通过验证取 1，被拒取 0 | \mathbf 1[\cdot]=条件成立取 1，否则取 0
计算连续前缀通过指示量 | a_i=各草稿位置的独立通过标记（0 或 1） | \pi_k=前 k 位全部通过时为 1，遇首个 0 后全为 0 | i,k=i 遍历前 k 个位置，k 为前缀长度
求出连续接受长度 | \pi_k=前缀连续通过指示量 | n_{\mathrm{accepted}}=本轮连续接受的草稿数（0…K） | k,K=k 为前缀位置，K 为待验证草稿总数
首次拒绝：残差分布补采 | p_{j^*}=主模型在首个被拒位置 j* 的概率分布 | q_{j^*}=草稿模型在位置 j* 的概率分布 | p_{\mathrm{res}}=扣除草稿高估部分后的归一化残差分布 | x_{\mathrm{tail}}=从残差分布补采的替代 token | n_{\mathrm{accepted}},K=当前接受数小于草稿数 K 时走此分支 | v,w=遍历词表候选词元
全部通过：主模型采奖励 token | p_{K+1}=主模型在第 K+1 位置（所有草稿之后）的概率分布 | x_{\mathrm{tail}}=全部通过时额外采出的奖励 token | n_{\mathrm{accepted}},K=全部 K 个草稿均通过时走此分支
拼接本轮提交词元序列 | x_1,\ldots,x_{n_{\mathrm{accepted}}}=连续通过验证的草稿前缀 | x_{\mathrm{tail}}=补采替代词元（拒绝分支）或奖励词元（全通过分支） | Y_{\mathrm{commit}}=本轮最终提交写入序列的词元列表 | n_{\mathrm{accepted}}=连续接受的草稿个数
合并主干窗口与草稿位置 | \mathrm{KV}_{\mathrm{window}}=已有主干条件的窗口 KV 条目 | \mathrm{KV}_{\mathrm{draft}}=本草稿块五个位置的 KV 条目 | V=沿位置轴拼接后供草稿查询读取的值矩阵
汇合 | X_d=草稿 MoE 子层的输入 | \operatorname{shared}=对每个位置运行共享专家 | Y_e=选中草稿专家 e 的加权分支输出 | I_t=草稿位置 t 的入选专家集合 | Y=共享与路由专家相加后的子层输出 | @td | e=入选专家编号
`;

const localTerms = Object.fromEntries(termRows.trim().split('\n').map(row=>{
  const [name,...items]=row.split(' | ');
  const terms=items.map(item=>{
    if(item.startsWith('@')){
      const value=indexTerms[item.slice(1)];
      if(!value)throw Error('Unknown symbol key '+item);
      return value;
    }
    const i=item.indexOf('=');
    if(i<1) throw Error('Incomplete definition '+name+'/'+item);
    return [item.slice(0,i),item.slice(i+1)];
  });
  return [name,terms];
}));
const rmsInputs={
  'R':'查询投影出来的低秩潜变量','K_I':'刚投影的索引键','Z':'刚生成的主 KV 或局部 KV 内容',
  [tex`X_{\mathrm{vis}}`]:'当前视觉块的输入特征','Y':'注意力与视觉块输入相加后的特征','h':indexTerms.hread[1],'U':'草稿网络的条件投影'
};
const rmsOutputs={
  [tex`Q_{\mathrm{low}}`]:'归一化后的低秩查询',[tex`K_{I,\mathrm{norm}}`]:'归一化后的索引键',[tex`Z_{\mathrm{norm}}`]:'归一化后的 KV，准备旋转或生成索引键',
  [tex`X_{\mathrm{vis,norm}}`]:'归一化后的视觉块输入',[tex`Y_{\mathrm{norm}}`]:'归一化后可进入视觉前馈层的特征',X:'四路读出经过通道归一化后的 5120 维表示',[tex`U_{\mathrm{norm}}`]:'归一化后的主干条件，送入草稿块'
};
function glossaryFor(key,step){
  if(step.factors){
    const f=step.factors;
    const terms=[0,3,5].map(i=>[sym(f[i]),factorMeaning(key,f[i])]);
    const rows={T:'本次计算的 token 行',N:'分给专家的 token 行',B:'批内序列',P:'查询 patch', 'P′':'重排后的图像位置','5B':'批内草稿位置',C:'缓存条目',M:'重放中的 token',Vpos:'待验证位置'};
    const row=rows[f[1]] || (f[1]===4?'残差流':(Number(f[1])===32||Number(f[1])===64)?'查询头':'左矩阵的行');
    const column=f[5]==='Lroute'?'专家':f[4]===129280?'候选词元':f[4]==='J'||f[4]==='C'?'待匹配的缓存位置':f[4]==='P'?'键的图像位置':'输出通道';
    terms.push(['i,j,k','i 选择'+row+'，j 选择'+column+'。k 遍历左矩阵列与右矩阵行的共同维度，累加配对的乘积。']);
    if(f.some(label=>typeof label==='string'&&label.includes('ᵀ')))terms.push([tex`\top`,'转置，把原矩阵的行与列交换。']);
    if(f.some(label=>String(label).includes('g)')||String(label).endsWith('g')||String(label).includes('[g]')))terms.push(['g','八个输出头组中的组编号。']);
    if(['Qh','Khᵀ','softmax(S/8)','Vh','Oh','concat(Oh)'].some(label=>f.includes(label)))terms.push(['n','视觉注意力的头编号。']);
    if(f.includes('post'))terms.push(indexTerms.t);
    if(f.includes('Qi[t]'))terms.push(indexTerms.t);
    if(f.includes('Xₑ')||f.includes('Yₑ'))terms.push(['e','专家编号；共享分支固定使用共享专家。']);
    return terms;
  }
  if(step.normSymbols){
    const [input,output]=step.normSymbols;
    if(!rmsInputs[input]||!rmsOutputs[output])throw Error('Missing RMS legend '+input+'/'+output);
    if(step.perToken)return [[input,rmsInputs[input]],[output,rmsOutputs[output]],[tex`\nu_t`,'对位置 t 的全部 5120 个通道计算得到的均方根分母'],[tex`\gamma_d`,'通道 d 学到的缩放系数'],indexTerms.eps,indexTerms.td,['k','求和时遍历同一位置的全部隐藏通道。']];
    return [[input,rmsInputs[input]],[output,rmsOutputs[output]],[tex`\nu_i`,'第 i 行所有通道平方取平均、加稳定项再开方的结果'],
      [tex`\gamma_j`,'通道 j 学习到的缩放系数'],indexTerms.eps,['i,j,k','i 是要归一化的行，j 是输出通道，k 遍历这一行的全部输入通道。']];
  }
  const name=step.name.replace(/按排名选出 \d+ 个专家/,'按排名选出专家');
  if(!localTerms[name]) throw Error('Missing symbol definitions: '+key+'/'+name);
  return localTerms[name];
}
function shapeTerms(step){
  const dimensions=step.factors?[step.factors[1],step.factors[2],step.factors[4]].join(' '):step.shape;
  const names=[...new Set((dimensions||'').match(/(?<![A-Za-z0-9])(?:Vpos|Jw|P′|[BSTNPCJMK])(?![A-Za-z0-9])|(?<=5)B\b/g)||[])];
  return names.filter(name=>axisNames[name]).map(name=>[sym(name),axisNames[name]]);
}
function symbolList(terms){
  return '<dl class="symbol-list">'+terms.map(([source,description])=>'<div><dt>'+typeset(source)+'</dt><dd>'+htmlEscape(description)+'</dd></div>').join('')+'</dl>';
}
const groupContext = {
  ids:'分词器把每个位置变成整数编号，下一步按这个编号查词嵌入表。',
  lookup:'沿着一个 token 看，整数编号在这一步变成第一个 5120 维向量。',
  patch:'图像从这里走视觉分支，每一行表示一个 patch。',vit:'视觉块先在图像位置间做注意力，再逐位置做前馈更新。',
  unshuffle:'将九个相邻的视觉位置合在一行，供对齐层使用。',align:'将每个重排后的图像位置映到语言模型宽度。',
  merge:'在预留的图像位置写入视觉向量，文字位置继续使用词嵌入。',
  streams:'每个位置的单个输入嵌入在这里复制成四路，供后续语言层更新。',
  boundary:'在编码器与解码器之间，从四路隐藏状态取得边界表示。',
  subnorm:'注意力与 MoE 都先从四路残差取出一行向量，归一化后才进入本子层。',
  q:'当前位置的子层输入产生查询，后面用它给可见的上下文位置打分。',
  window:'逐位置的子层输入产生局部键值，供当前及后续的因果查询读取。',
  weight:'固定一个查询位置，聚合它可见的多个位置。这是上下文进入该位置表示的一步。',
  out:'把各注意力头的读取结果投影回语言隐藏宽度，接下来写回残差。',
  full1:'从编码器提供的逐位置特征生成解码器可读的主 KV。',full2:'编码器把相邻两个位置合并为一条全局 KV。',
  write:'同一个压缩条目分别派生检索用的键和读取内容用的主缓存。',idx:'先在压缩位置中选地址，再由主注意力读取这些位置的内容。',
  candidates:'先筛掉低分的位置块，形成后续索引查询的候选池。',reuseKV:'当前层直接读取源层已经生成的全局键值。',reuseIdx:'当前层沿用已有的稀疏地址，再计算自己的注意力。',
  router:'同一个位置的 MoE 输入给各专家打分，得到少数入选编号及其贡献权重。',
  shared:'每个位置都进入共享专家。该专家沿特征通道运算，保留 token 的位置。',
  routed:'按专家编号收集分给它的 token 行；每个专家有独立权重。',
  scatter:'回到原 token 位置，把共享专家与入选专家的贡献加在一起。',
  mix:'当前四路残差既是内容，也是预测残差读取、写入与混合系数的输入。',
  post:'当前 token 的子层输出和旧四路状态在这里合并，得到下一子层要读取的四路状态。',
  ngram:'Engram 单独沿离散 token ID 查找近期 n-gram。',table:'查到的记忆特征将由下一步投影并写入四路残差。',inject:'当前隐藏状态控制记忆向量写入四路残差的强度。',
  tail:'预填充结束时，从编码器的隐藏状态截取解码器要重放的尾窗。',replayKV:'尾窗重放恢复局部键值状态，之后可以逐 token 解码。',
  startDecode:'本轮选出的词表编号，成为下一轮解码的输入。',
  readout:'最后一层结束后，从四路状态读出、归一化，取末位置预测下一个词元。',
  logits:'把最后一个位置的 5120 维向量投影为词表中每个候选的分数。',sample:'从词表分数选出一个整数编号，加入序列并进入下一轮前向计算。',
  draftIn:'草稿模型取主干三层的输入特征，组成自己的条件。',draftAttention:'草稿查询同时读取主干条件窗口与当前草稿块的条目。',
  draftExpert:'在草稿块中，每个位置分别计算共享专家与三个入选专家。',draftNet:'由草稿位置的隐藏表示生成词表分数，依次加入前一草稿词元的修正。',
  conf:'草稿特征与词元嵌入给出置信度，用于选择送去验证的前缀。',verify:'主干检验草稿，仅连续通过的前缀能直接进入最终序列。'
};
