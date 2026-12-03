// Standard LaTeX, compiled to native MathML by scripts/render-math.mjs.
const tex = String.raw;
const lineStep = (name, formulas, shape, note = '', example = []) =>
  ({name, formulas: Array.isArray(formulas) ? formulas : [formulas], shape, note, example});

const symbols = {
  Xemb:tex`X_{\mathrm{emb}}`,Xvis:tex`X_{\mathrm{vis}}`,Xvn:tex`X_{\mathrm{vis,norm}}`,
  Emem:tex`E_{\mathrm{mem}}`,Lroute:tex`L_{\mathrm{route}}`,
  y:tex`Y_{t,:}`,'Qᵣ':tex`Q_{\mathrm{low}}`,'Wq,a':'W_{q,a}','Wq,b':'W_{q,b}',Qflat:tex`Q_{\mathrm{flat}}`,
  Wkv:'W_{kv}','Vᵀ':tex`V^{\top}`,Gg:'G_g',Ug:'U_g','Wo,a[g]':'W_{o,a}^{(g)}',
  'concat(Ug)':tex`\operatorname{concat}_{g}(U_g)`,'Wo,b':'W_{o,b}',
  'Wi,q':'W_{I,q}',Qi:'Q_I','Wi,h':tex`W_{I,\mathrm{head}}`,'Qi[t]':tex`\widehat Q_I^{(t)}`,
  'Kiᵀ':tex`\widehat K_I^{\top}`,'Wi,k':'W_{I,k}',Ki:'K_I',Xenc:tex`X_{\mathrm{enc}}`,
  Wmain:tex`W_{\mathrm{main}}`,Wgate:tex`W_{\mathrm{gate}}`,'Xₑ':'X_e',
  Zn:tex`Z_{\mathrm{norm}}`,W1:'W_1',W2:'W_2',W3:'W_3','A′':"A'",'Yₑ':'Y_e',patch:'P_X',Wpatch:'W_p',
  Xnorm:'X_n',Wqkv:'W_{qkv}',QKV:'Z_{qkv}',Qh:tex`\widetilde Q_n`,'Khᵀ':tex`\widetilde K_n^{\top}`,
  'softmax(S/8)':'P_n',Vh:'V_n',Oh:'O_n','concat(Oh)':tex`\operatorname{concat}_{n}(O_n)`,
  Wo:'W_o','RMS(Y)':tex`Y_{\mathrm{norm}}`,GU:'Z_{gu}','GELU(A+b₁)':'F',
  Wrouter:'W_r',Wroute:'W_r','flatten(H)':'H_f',Whc:'W_{hc}','Cᵀ':tex`C^{\top}`,
  post:tex`a_{\mathrm{post}}`,Xlocal:tex`X_{\mathrm{local}}`,Xlast:tex`X_{\mathrm{last}}`,
  'Wlmᵀ':tex`W_{\mathrm{lm}}^{\top}`,logits:tex`L_{\mathrm{vocab}}`,Hnorm:tex`X_{\mathrm{draft,out}}`,Lbase:tex`L_{\mathrm{base}}`,
  Eprev:tex`E_{\mathrm{prev}}`,'Wmarkovᵀ':tex`W_{\mathrm{M}}^{\top}`,'Δ':tex`\Delta`,
  'concat(h,e)':tex`[h\,\Vert\,e]`,Wconf:'W_c',Htarget:tex`X_{\mathrm{target}}`,
  Ltarget:tex`L_{\mathrm{target}}`,Xd:'X_d',Zmain:'Z_m',Zd:'Z_d',KV:'Z_{kv}',
  Jw:'J_w',Vpos:tex`N_{\mathrm{ver}}`,'P′':"P'"
};
function sym(label) {
  if (Object.hasOwn(symbols,label)) return symbols[label];
  if (/^(\d+|[A-Za-z]|\d+[A-Z])$/.test(label)) return String(label);
  throw Error('Missing mathematical symbol: '+label);
}
function entry(symbol, indices) {
  return /^[A-Za-z]$/.test(symbol) ? symbol+'_{'+indices+'}' : tex`\bigl(`+symbol+tex`\bigr)_{`+indices+'}';
}
function equations(step) {
  if (!step.factors) return step.formulas;
  const [a,,k,b,,y]=step.factors;
  const A=sym(a), B=sym(b), Y=sym(y);
  return [Y+' = '+A+tex`\,`+B,
    entry(Y,'ij')+tex` = \sum_{k=1}^{`+sym(k)+'} '+entry(A,tex`ik`)+tex`\,`+entry(B,tex`kj`)];
}
function rms(name,x,width,rows='T',output) {
  const X=sym(x), Y=output || ({R:tex`Q_{\mathrm{low}}`,Ki:tex`K_{I,\mathrm{norm}}`,Z:tex`Z_{\mathrm{norm}}`,X:'X_n',Xvis:tex`X_{\mathrm{vis,norm}}`,h:'X',U:tex`U_{\mathrm{norm}}`,Y:tex`Y_{\mathrm{norm}}`}[x]);
  const perToken=x==='h';
  const row=perToken?'t':'i', col=perToken?'d':'j';
  const denominator=tex`\nu_{`+row+'}';
  return {...lineStep(name,[denominator+tex`=\sqrt{\frac{1}{`+width+tex`}\sum_{k=1}^{`+width+'}'+entry(X,row+'k')+tex`^{2}+\varepsilon}`,
    entry(Y,row+col)+tex`=\gamma_{`+col+tex`}\,\frac{`+entry(X,row+col)+'}{'+denominator+'}'],
    '['+rows+', '+width+'] → ['+rows+', '+width+']','每行独立计算均方根分母，再用该通道学习到的缩放系数调整。'), normSymbols:[X,Y], perToken};
}
function routeSteps(draft=false) {
  const rows=draft?'5B':'T', e=draft?128:384, k=draft?3:6;
  const dims='['+rows+', '+e+']', selected='['+rows+', '+k+']';
  return [
    lineStep('温度缩放与 Softplus',[tex`z_{te}=\frac{(L_{\mathrm{route}})_{te}}{\tau}`,tex`s_{te}=\sqrt{\log(1+\exp z_{te})}`],dims,'每个 token 独立给每个专家打分。保留这份原始分数供归一化使用。',[tex`s=(0.80,\ 0.70,\ 0.60,\ 0.30)`]),
    lineStep('加选择偏置',tex`r_{te}=s_{te}+b_e^{(t)}`,dims,'偏置按 token 类型选取，文本与图像可以有不同的偏置。',[tex`b=(0,-0.20,0.15,0)`,tex`r=(0.80,0.50,0.75,0.30)`]),
    lineStep('按排名选出 '+k+' 个专家',tex`I_t=\operatorname{TopK}_{`+k+tex`}\bigl((r_{te})_{e=1}^{`+e+tex`}\bigr)`,dims+' → '+selected,'沿专家轴选分数最大的地址。下一步只读取这些地址上的原始分数。',[tex`0.80>0.75>0.50>0.30`,tex`I=\{1,3\}`]),
    lineStep('取原始分数并归一化',[tex`D_t=\sum_{j\in I_t}s_{tj}+10^{-20}`,tex`w_{te}=1.5\,\frac{s_{te}}{D_t},\qquad e\in I_t`],selected,'同一 token 的入选权重和约等于 1.5。按专家地址收集 token 后，用这些权重缩放专家分支。',[tex`D\approx 0.80+0.60=1.40`,tex`(w_1,w_3)\approx(0.8571,0.6429)`])
  ].map(step=>({...step,exampleTitle:'路由'}));
}
function toyTex(r,c,pairs) {
  const factor=v=>v<0?'('+v+')':String(v);
  return 'Y_{'+(r+1)+','+(c+1)+'}='+pairs.map(([a,b])=>factor(a)+tex`\cdot`+factor(b)).join('+')+'='+pairs.reduce((sum,[a,b])=>sum+a*b,0);
}
function htmlEscape(s) {
  return String(s).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}
function typeset(source) {
  const markup=mathMarkup[source];
  if (!markup) throw Error('Missing pre-rendered formula '+source);
  return '<div class="math-line">'+markup+'</div>';
}
