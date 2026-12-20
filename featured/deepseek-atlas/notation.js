// Each lesson owns its local quantities. The language backbone uses the same
// ID, embedding, residual, sublayer-input and vocabulary symbols throughout.
const axisNames = {
  B:'Sequences in the batch', S:'Token positions in one sequence', T:'Token rows in this computation; for an equal-length batch prefill, the number of sequences times the positions per sequence',
  N:'Token rows handed to the current expert', P:'Patches in one image', 'P′':'Image positions after spatial rearrangement',
  C:'Compressed cache entries currently available to the indexer', J:'Valid KV entries the current query can read', Jw:'Valid positions inside the local window',
  M:'Tokens in this tail-window replay', K:'Positions currently kept or verified', Vpos:'Positions handed to the main model for verification this round'
};
const factorNames = {
  patch:'RGB patches flattened by row; each row has 588 pixel components', Wpatch:'Weights projecting one patch to the vision width',
  Xvn:'Normalised patch features of the current vision block', Wqkv:'Fused weights producing queries, keys and values at once', QKV:'Fused Q, K, V projection before the bias',
  Qh:'Rotated queries of head n; each row is one patch', 'Khᵀ':'Rotated keys of head n; after transposing, each column is one patch',
  S:'Dot-product scores of queries and candidate keys', 'softmax(S/8)':'Attention probabilities of head n; rows are queries, columns the patches read',
  Vh:'Value vectors of head n', Oh:'Output of head n after reading the image features', 'concat(Oh)':'All vision head outputs concatenated along channels',
  Wo:'Vision multi-head output projection weights', 'RMS(Y)':'Vision attention residual after the second normalisation',
  GU:'Gate and content branches, not yet split', X:'Input of the current language sub-layer, read from the four streams and normalised; 5120 dims per position',
  'Wq,a':'Query weights reducing the sub-layer input to 1280 dims', R:'1280-dim query latent before normalisation',
  'Qᵣ':'Normalised low-rank query, projected further for the query heads or the indexer','Wq,b':'Weights expanding the low-rank query into all main query heads',
  Qflat:'Query features not yet split into 64 heads', Wkv:'Weights mapping input features to the shared key–value latent',
  Q:'Query at the current position; one row per attention head', 'Vᵀ':'Transposed gathered shared KV; one column per visible position',
  P:'Attention weight matrix: one row per head, one column per visible position', V:'Shared KV of the visible positions; one row per entry', O:'Weighted read-out of the visible positions by each query head',
  Gg:'Head outputs of group g, concatenated along channels', 'Wo,a[g]':'Separate low-rank output weights of group g', Ug:'1024-dim features of group g after projection',
  'concat(Ug)':'Eight low-rank group outputs concatenated along features','Wo,b':'Weights mapping the eight groups’ features back to 5120 dims',
  Xenc:'Per-position features from the encoder’s boundary read-out, normalised', Wmain:'Weights projecting encoder features into main KV content', Wgate:'Weights producing per-channel gate scores for two adjacent positions',
  Zn:'Main KV entry, normalised but not yet rotated','Wi,k':'Weights producing index keys from the main KV',Ki:'128-dim index key before normalisation',
  'Wi,q':'Weights projecting the low-rank query into 32 index heads',Qi:'Flat indexer query just projected','Wi,h':'Matrix predicting, from the sub-layer input, the weights that merge the 32 index heads',
  'Qi[t]':'Indexer query at position t after head split, rotation and quantisation','Kiᵀ':'Transposed cached index keys; one column per candidate position',
  Wrouter:'Learned weights of the trunk router; one column per expert',Wroute:'Learned weights of the draft router; one column per draft expert',
  Lroute:'Projected score of each token for each expert, used for the routing activation','Xₑ':'Input rows assigned to expert e, from the current MoE sub-layer’s X',
  W1:'Gate projection weights of the current expert',W3:'Up projection weights of the current expert',W2:'Down projection weights of the current expert',
  G:'Gate-branch output before clipping',U:'Up-branch output before clipping',A:'Element-wise product of the activated gate and the clipped up branch',
  'A′':'Intermediate features multiplied by the routing weight','Yₑ':'Output of expert e projected back to the hidden width',
  'flatten(H)':'Each position’s four residual streams flattened into one row of 20480 components',Whc:'Weights predicting the mixing coefficients from the four streams',M:'The 24 unnormalised mixing components of each token',
  'Cᵀ':'Transposed residual mixing matrix; each output stream takes weights from the input streams',H:'Four-stream residual state at the sub-layer entry, here for one fixed token',
  post:'The four coefficients writing the sub-layer output into the four streams, as a column',y:'Row of the sub-layer output Y for position t',
  Emem:'Memory features from the 24 hash heads, concatenated; one row per token',KV:'Fused projection of four memory keys and one shared value',
  Xlocal:'Local input of the current decoder layer during tail-window replay',Xlast:'5120-dim vector at the last position of each sequence, after the final read-out and normalisation',
  'Wlmᵀ':'Transposed weights of the language model head; each column is one vocabulary candidate',logits:'Vocabulary scores for the next token; one column per candidate',
  Hnorm:'Final normalised read-out at the draft positions; one row per position',Lbase:'Vocabulary scores before the Markov correction',
  Eprev:'256-dim Markov embedding looked up by the previous token’s id','Wmarkovᵀ':'Transposed weights projecting the Markov embedding onto the vocabulary','Δ':'Vocabulary-score correction from the previous token',
  'concat(h,e)':'h is the draft read-out before normalisation, e the Markov embedding used at this position; the two are concatenated along channels',Wconf:'Weights projecting the concatenated features to one confidence score',c:'Confidence logit of each draft position',
  Htarget:'Main model’s normalised read-out at the positions to verify',Ltarget:'Main model’s vocabulary scores for each position to verify',
  Zmain:'Window KV latent generated from the trunk condition',Xd:'Normalised sub-layer input at each draft position in the block',Zd:'KV latent projected from the draft positions',
  Y:'Output of the current attention sub-layer before it is written to the residual',Z:'KV content latent before normalisation'
};
const localFactors = {
  patch:{Z:'Linear projection of each patch, before the bias'},
  vit:{A:'Projection of all vision heads merged, before the output bias',W1:'Weights projecting the vision input into the gate and up branches',F:'Product of the two branches after the vision SwiGLU',W2:'Output projection weights of the vision feed-forward',Z:'1024-dim output of the vision feed-forward, then added to the residual'},
  align:{U:'Rearranged vision features: nine neighbouring patches per row',W1:'First-layer weights of the vision projector MLP',A:'First-layer product, before the bias',F:'First-layer features after the bias and GELU',W2:'Second-layer weights of the vision projector MLP',Z:'Projected linear output, before the second-layer bias'},
  full2:{V:'KV content of each original position, to be pooled',G:'Pooling gate score of each original position and channel'},
  idx:{A:'The 32 index-head weights of each token'},
  shared:{'Xₑ':'All input rows the shared expert receives, i.e. the current MoE’s X','Yₑ':'Shared expert’s output for all input rows, written Yshared at the merge'},
  post:{R:'Four-stream state after mixing the old residual streams',U:'Update from scaling the sub-layer output by the four write coefficients'},
  inject:{Wkv:'Projection weights producing four keys and one value from the memory features'},
  draftIn:{Z:'Condition built by concatenating the stream-averaged features of three trunk layers',Wmain:'Trunk-condition projection weights used only by the draft network',U:'Output of the draft condition projection, awaiting the condition norm'},
  draftAttention:{U:'Features from the trunk after the condition norm',X:'Normalised sub-layer input of the draft attention; here one row is one draft position'},
  draftNet:{X:'Routing input of the draft block after read-out and normalisation'}
};
function factorMeaning(key,label){
  const value=localFactors[key]?.[label] || factorNames[label];
  if(!value)throw Error('Missing operand definition: '+key+'/'+label);
  return value;
}
// Definitions may group closely related indices; each name is explained in order.
const indexTerms = {
  bt:[tex`b,t`,'b is the sequence in the batch, t the token position in that sequence, counted from 0'],
  t:['t','Position of the current token; with the batch omitted, the row being processed'],
  td:['t,d','t is the token position, d the hidden channel in the vector'],
  d:['d','A feature channel in a vector'], head:['n','Index of the current attention head'],
  rd:['r,d','r is the residual stream (0 to 3), d the hidden channel in that stream'],
  ij:['i,j','i is the row of the current matrix, j the feature column of that row'], te:['t,e','t is the token position, e the expert'],
  eps:[tex`\varepsilon`,'A positive number for numerical stability, keeping the denominator away from zero'],
  sigma:[tex`\sigma`,'Sigmoid activation, mapping a real number into 0 to 1'],
  concat:[tex`\Vert`,'Concatenates the vectors on both sides along features, keeping all their components'],
  colon:[':','Every component of this axis'],
  vocab:[tex`L_{\mathrm{vocab}}`,'Scores of the current last position for every next token; the vocabulary has 129280 entries'],
  emb:[tex`X_{\mathrm{emb}}`,'Input embeddings from the vocabulary lookup; one 5120-dim row per token position'],
  tok:[tex`E_{\mathrm{tok}}`,'Learned embedding table: 129280 rows of 5120 dims'],
  X:['X',factorNames.X], H:['H','Four-stream residual state at the sub-layer entry; 4 × 5120 components per position'],
  nextH:["H'",'Four-stream residual after the sub-layer’s update, sent to the next sub-layer'],
  hread:['h','5120-dim representation summed from the four streams with the read weights, not yet normalised'],
  ell:[tex`\ell`,'Trunk layer id, L00 to L39'], vis:[tex`X_{\mathrm{vis}}`,'Patch features of the current vision block; 1024 dims per image position']
};

const termRows = tex`
Encode the input sequence | s_b=The b-th raw text in the batch | \operatorname{tokenize}=Splits text into tokens with the model vocabulary and returns their ids | \mathrm{id}_{bt}=Integer id of the t-th token of text b, used to index the vocabulary | @bt
Read weight rows | \mathrm{id}_{bt}=Vocabulary id at the current position; it decides which row is read | @tok | @emb | @bt | @d | v=Runs over the candidate vocabulary rows | \mathbf{1}[\cdot]=1 if the condition holds, else 0, so the sum keeps only the matching row | @colon
Unfold RGB patches | \mathrm{patch}_p=RGB patch number p of the image | P_X=Pixel matrix with one patch per row | \operatorname{vec}=Lays the 3 × 14 × 14 pixel components out in one row | \mathbb R^{588}=Vector space of 588 real numbers | @colon
Broadcast and add the patch bias | Z=Patch projection before the bias | b_p=Patch projection bias vector shared by the whole layer | @vis | p,j=p is the patch number, j the vision channel
Add the bias, then split into Q, K, V | Z_{qkv}=Output of the fused linear projection | b_{qkv}=Bias of the fused projection, one row after transposing | \mathbf1=Column vector of ones, used to add the bias to every row | Q,K,V=The query, key and value tensors, in that order | @concat | \top=Transpose: swaps rows and columns
2D rotation of Q and K | Q_n,K_n=Query and key of vision head n | \widetilde Q_n,\widetilde K_n=Query and key with 2D position information added | \operatorname{RoPE}_{2D}=Rotates channel pairs by the patch’s horizontal and vertical coordinates | @head
Softmax over key positions | S=Query–key dot-product scores of this vision head | P_n=Attention weights of head n; each row sums to 1 | i,j,u=i is the query patch, j the patch read, u runs over all visible keys | P=Total number of image patches | \exp=Exponential with base e
Add the output bias and the residual | @vis | A=Output projection after merging the vision heads | b_o=Output bias of that projection | \mathbf1,\top=Column of ones and transpose, adding the same bias to every row | A'=Attention update after the bias | Y=Residual: input patch features plus the update
Split the projection result | Z_{gu}=Fused projection of the vision FFN’s first layer | G,U=Gate branch and content branch after splitting in two | @concat
Activate and multiply element-wise | G,U=Vision gate and content branches before activation | D=Gate branch after SiLU | F=Features from multiplying the activated gate and the content element by element | @ij | \exp=Natural exponential
Add to the feed-forward input residual | Y=Residual after the vision attention update | Z=Update from the vision feed-forward output | X_{\mathrm{vis,out}}=Output of this vision block, sent to the next block or the final norm
Pad and rearrange | @vis | X_p=Patch grid padded at the edges to a multiple of 3 | U=Matrix with every 3 × 3 patches rearranged into one row | g=Grid position id after downsampling | \operatorname{pad},\operatorname{unfold}=Pad the edges first, then extract non-overlapping blocks | s=Stride for extracting blocks: 3 | @colon
Add the first-layer bias | A=Matrix product of the vision projector MLP’s first layer | b_1=Bias of each output channel of that layer | D=Features after broadcasting the bias, before GELU | \mathbf1,\top=Column of ones and transpose, adding the same bias to every row
Element-wise GELU | D=Biased input of the vision projector MLP | F=Features after GELU on every component | \operatorname{erf}=Error function, used here to compute GELU | @ij
Add the second-layer bias | Z=Matrix product of the vision projector MLP’s second layer | b_2=Second-layer bias | Y=5120-dim image features ready to write into the language sequence | \mathbf1,\top=Column of ones and transpose, adding the bias row by row
Replace the image slots | @emb | Y=Feature matrix output by the vision projector | p=Row index of the image features | i_p=Language sequence position of that image feature | \mathcal I_{\mathrm{image}}=Set of image positions reserved in the sequence | @colon
Add a stream axis and copy | @emb | H^{(0)}=The four residual streams before the first language layer; all four start as the same embedding | @bt | @rd
Initialise the read coefficients | a_0=Four read coefficients for the first sub-layer, which at first reads only stream 0
Sum over the 4 residual streams | @H | a_{tr}=Read weight of position t for residual stream r, from the previous sub-layer or the initialisation | @hread | @td | r=Sum over residual streams 0 to 3
Split out the head axis | Q_{\mathrm{flat}}=One full row of the main query projection, with the channels of every head | Q=Main query rearranged by head and in-head channel | t,n,d=t is the token position, n the head, d the in-head channel
Rotate the last 64 dims | x,x'=A query or KV vector and its rotated result | u,v=A pair of trailing channels | u',v'=The two components of the same pair after rotation | \theta=Angle set by the current position and the pair’s frequency | \operatorname{rot}=Repeats the same 2D rotation on every trailing channel pair | @concat
Write the window and read | Z_{\mathrm{norm}}=Normalised local KV vector | C=Ring-buffer window cache of each sequence | \mathcal W_t=Local positions that position t can read | @bt | @colon | \operatorname{RoPE},\operatorname{FP8}=Rotate by position, then quantise to FP8
Gather the valid entries | \mathrm{KV}=Local cache, plus the optional global cache, available this time | I_j=Cache address of the j-th valid entry | V=Shared key–value matrix gathered by address | j,J=j is the row after gathering, J the number of valid rows | @colon
Scale the attention scores | S=Dot-product scores of the query and the visible KV | A=Scores divided by the square root of the head width | n,j=n is the query head, j the visible entry
Add the sink and normalise | A=Scaled attention scores | \beta_n=Learned sink score of head n; it only enters the denominator | D_n=Normalising denominator of this head | P=Attention weights assigned to real KV entries | n,j,u=n is the head, j the current entry, u runs over all valid entries | J=Number of valid cache entries | \exp=Natural exponential
Undo the position rotation on the output | O=Weighted read-out of each head | O_{\mathrm{rot}}=Result after undoing the rotation of the trailing channels | t=Current query position; it sets the rotation angle | \operatorname{RoPE}^{-1}=Position rotation by the opposite angle
Split the heads into 8 groups | O_{\mathrm{rot}}=Head outputs with the rotation undone | G_g=The eight heads of group g concatenated along features | g=Group id, from 0 to 7 | \operatorname{concat}=Concatenates the heads’ features in a fixed order
Normalise across the two positions | G=Raw scores of the channel-gate projection | \alpha=Pooling weights between the two positions of a group | g,r,c=g is the two-position group, r the position within it, c the channel | u=Index in the denominator running over in-group positions 0 and 1 | \exp=Natural exponential
Weighted merge per channel | V=KV content of each position before compression | \alpha=Per-channel weights from the previous step | Z=Pooled main KV: one entry per two full positions | g,c=g is the group, c the channel
Rotate and cache the index keys | K_{I,\mathrm{norm}}=Normalised index key | \widehat K_I=Key rotated, quantised and ready to write into the index cache | p=Position of the first token of this compression group | \operatorname{RoPE}_{64},\operatorname{FP4}=Rotate the last 64 dims, then quantise to FP4
Store the main cache | Z_{\mathrm{norm}}=Main KV entry, normalised but not yet rotated | p_g=First position of compression group g | \mathrm{KV}_{\mathrm{main}}=Global main KV cache read by later attention layers | \operatorname{RoPE},\operatorname{FP4}=Rotate by position, then quantise to FP4
Split heads, rotate, quantise | Q_I=Query projection of the indexer | Q_I^{(t)}=Splits the query at position t into 32 heads of 128 dims | \widehat Q_I^{(t)}=Indexer query, rotated and quantised, used for retrieval | @t | \operatorname{reshape},\operatorname{RoPE}_{64},\operatorname{FP4}=Reshape, rotate the last 64 dims, quantise to FP4, in that order | @colon
ReLU per head | S=Dot-product scores of the index heads and candidate index keys | R=Match scores with negatives zeroed by ReLU | n,j=n is the index head, j the candidate cache position
Sum with the head weights | A=Head weights predicted by the indexer | R=Match scores of each index head after ReLU | u_j=Retrieval score of position j after merging all index heads | t,n,j=t is the current query position, n the index head, j the candidate entry
Select global addresses | \mathcal C_t=Candidate set the current query may search | \rho=Number of original tokens each compressed entry stands for | \mathcal V_t=Entries that are causally visible and in the candidate set | u_j=Retrieval score of entry j | I_t=Cache addresses selected for the current query | t,j=t is the query position, j the compressed entry | \operatorname{TopK}=Returns the addresses of the highest-scoring entries
Max over every 8 positions | u=Retrieval scores of the candidate positions | v_g=Highest position score inside block g | g,j=g is the block, j the in-block offset 0 to 7
Filter blocks and expand addresses | v=Retrieval score of each block | g_{\mathrm{last}}=Newest visible block, always kept | N_{\mathrm{blocks}}=Total number of blocks | \mathcal B=Set of kept blocks | \mathcal V_t=Entries visible to the current query t | \mathcal P=Searchable positions after expanding the kept blocks | j=Cache position; ⌊j/8⌋ gives its block | \operatorname{TopK}=Pick the highest-scoring blocks
Reuse the source layer’s cache | \mathrm{KV}_{\mathrm{global}}=Global cache holding the compressed keys and values | @ell | \ell_{\mathrm{src}}=Source layer that supplies the main KV to the current layer
Read the position list | I_t=Sparse address list used by query t | @ell | \ell_{\mathrm{idx}}=Indexer source layer that last computed this list | @t
Temperature scaling and softplus | L_{\mathrm{route}}=Raw projection scores the linear router gives each expert | \tau=Routing temperature | z=Scores divided by the temperature | s=Scores after softplus and square root, kept for the final weighting | @te | \log,\exp=Natural logarithm and natural exponential
Add the selection bias | s=Raw expert scores after activation | b_e^{(t)}=Selection bias of expert e, chosen by whether position t is text or image | r=Ranking score after the bias | @te
Select the top experts by rank | r=Score after the correction bias | I_t=List of experts selected at position t | @te | \operatorname{TopK}=Picks the top-K ids along the expert axis, K as shown in the formula
Take the raw scores and normalise | I_t=Expert selected at the current position | s=Activation score without the selection bias | D_t=Sum of the selected experts’ raw scores plus a stability term | w_{te}=Actual weight passed into the selected expert branch | @te | j=Index running over the experts in the selected list
Clip both branches | G,U=The expert’s gate and content projections | g,u=The two clipped branches: the first only capped above, the second on both sides | @ij
SiLU on the gate | g=Clipped gate branch | F=Per-channel result of the gate branch after SiLU | z=Arbitrary scalar input used to state the activation function | @sigma | @ij
Multiply the two branches element-wise | F=Gate branch after SiLU | u=Clipped content branch | A=Expert intermediate features after multiplying the branches, sent to the next step | \odot=Components at the same position and channel are multiplied | @ij
Multiply by the routing weight | A=Product of the expert’s two branches | w_{te}=Weight the router gives expert e at position t | A'=Expert features scaled by the per-token weights | @te | j=Expert intermediate channel
Scatter-add | Y_{\mathrm{shared}}=Output of the shared expert, which every token passes through | Y_e=Output of expert e, routing weight included | I_t=Set of experts assigned to position t | Y=Merged output of this MoE sub-layer, then written back to the four streams | @td | e=Expert id summed over the selected set
Rescale by the RMS of the flattened input | H_f=Current four residual streams flattened by stream and feature | d_t=RMS denominator at position t | M=Unscaled projection of the mixing coefficients | \widehat M=The 24 components scaled by the inverse RMS of their position | @t | j=Runs over the flattened channels or projection components in each formula | @eps
Split into three groups and apply the affine map | \widehat M=The 24 mixing coefficients after normalisation | M_1,M_2,M_3=Three groups of components: read-out, write-in and mixing of the old residual | \alpha_j,b_j=Learned scale and bias of group j | u_j=Group j after the affine map | j=Group id 1, 2, 3 | @concat
Produce the read and write gates | u_1,u_2=Affine results of the read and write groups | a_{\mathrm{pre}}=Four-stream read coefficients handed to the next sub-layer | a_{\mathrm{post}}=Four-stream write coefficients of the current sub-layer | @sigma | @eps
Initialise the 4 × 4 mixing matrix | u_3=The 16 residual-mixing components after the affine map | U=Score matrix arranged by four input and four output streams | A=Result of the row-wise softmax plus the stability term | C^{(1)}=First-round mixing matrix after the column normalisation | i,j,k=i and j mark the input and output streams, k runs over the normalised axis | @eps
Alternate row and column normalisation | C^{(n)}=Mixing matrix of round n | B^{(n)}=Intermediate matrix after this round’s row normalisation | C=Four-stream residual mixing coefficients of the last round | i,j,k=i is the input stream, j the output stream, k runs over the axis being normalised | n=Iteration round | @eps
Element-wise add | R=Old residual after mixing across streams | U=Update distributing the sub-layer output to the four streams by the write coefficients | @nextH | @rd
Take the last four addresses | \mathrm{id}_{t-j}=Vocabulary ids of the current and earlier positions | c_j=Ids after the Engram token mapping | \operatorname{map}=Token-id mapping used only by the memory table | t,j=t is the current position, j the look-back distance
Build hashes order by order | c_j,m_j=The j-th mapped id in the window and its hash multiplier | z_n=Hash of n consecutive tokens combined | p_{nm},o_{nm}=Modulus and table offset for order n and hash head m | a_{nm}=Memory-table address finally read for this order and head | n,m,j=n is the n-gram order, m the hash head, j the window offset | \bigoplus,\operatorname{mod}=Bitwise XOR and modulo
Fetch table rows and concatenate | M=Engram memory table indexed by hash address | a_{tm}=The m-th lookup address at position t | E_{\mathrm{mem}}=Memory vectors looked up and concatenated | t,m=t is the token position, m runs over the 24 lookups | \operatorname{dequant},\operatorname{concat}=Dequantise the rows, then concatenate along features | @colon
Split and score each stream | Z_{kv}=Fused projection of the memory features | K_r,V=Memory key of stream r, and the memory value shared by the four streams | H_r=Residual vector of stream r at this position | q_r,k_r=Separately normalised residual query and memory key | \gamma_q,\gamma_k=Channel scales learned by each of the two RMSNorms | s_r=Normalised dot-product relevance of stream r | @rd | @concat
Gates from the relevance scores | s_r=Relevance between stream r’s residual and its memory key | u_r=Score with the sign kept and the magnitude square-rooted | m_t=Memory-read mask at position t; 0 at image positions | g_r=Memory write gate of stream r | r,t=r is the residual stream, t the token position | @sigma | \operatorname{copysign}=Magnitude of the first argument with the sign of the second
Write the memory back to each stream | @H | V=Memory value vector shared by all streams | g_r=Stream r’s own write gate | @nextH | @rd
Take the encoder output | S=Number of tokens in this request’s full sequence | M=Number of trailing positions actually replayed | H_{\mathrm{enc}}=Per-position hidden states output by the encoder | R=Sequence of trailing states taken | j=Position counted from 0 within the replayed segment
Write back to the rolling window | C=This layer’s 128-slot ring buffer | \mathrm{KV}=Key–value entry from this replay | t=Position in the original sequence; modulo gives the cache slot | @colon
Switch the input range | \mathrm{id}_{b,t+1}=Id of the next token just generated for sequence b | @tok | @emb | @bt | @colon
Pick the last position | X=Single-stream representation after RMSNorm of the final four-stream read-out | X_{\mathrm{last}}=Hidden vector at the last position of each sequence | b,S=b is the sequence in the batch, S the sequence length; the last index is S−1 | @colon
Sample or greedy | @vocab | \tau=Sampling temperature for generation | p_v=Probability that the next token is vocabulary id v | \mathrm{id}_{t+1}=Chosen integer id, used for the next round’s lookup | v,j=v is a candidate vocabulary row, j runs over all rows | t=Current last position | \arg\max,\sim=Id of the highest score, and sampling from a given distribution
Gather per layer, then concatenate | H_{\ell,r}=Residual stream r at the input of trunk layer ℓ | \bar H_\ell=Features averaged over the four streams | Z=Concatenates the averaged features of L37, L38 and L39 along channels | @ell | r=Residual stream id, 0 to 3 | @concat
Build the draft positions | \mathbf{ID}_{\mathrm{draft}}=Integer vocabulary ids of this round’s five draft positions | \mathrm{id}_{\mathrm{current}}=Id of the current real token | \mathrm{id}_{\mathrm{noise}}=Id of the placeholder noise token
Add the two vocabulary scores | L_{\mathrm{base}}=Base vocabulary scores at this draft position | \mathrm{id}_{\mathrm{prev}}=Vocabulary id of the previous draft token | \Delta=Correction the previous token adds to the current vocabulary scores | L_i=Final scores used to choose the token at draft position i | i=Draft position
Choose the verification length | c_i=Confidence logit at position i | p_i=Estimated acceptance probability, mapped into 0 to 1 | P_{\mathrm{survive}}(k)=Estimated probability that the first k draft positions all pass | i,k=i is the draft position, k the prefix length considered | @sigma
Target model to a probability distribution | L_{\mathrm{target}}=Vocabulary logits of the main model at the K+1 positions to verify | p_i=Main model’s vocabulary distribution at position i | \tau=Sampling temperature | i,v,w=i is the verified position (1…K+1); v and w run over the vocabulary
Acceptance probability of each draft token | x_i=Token proposed by the draft model at position i | p_i=Main model’s probability for that token | q_i=Draft model’s probability for that token (floored at 10⁻⁸ against division by zero) | \rho_i=Acceptance probability of draft i, at most 1 | i=Draft position (1…K)
Rejection-sampling pass flags | u_i=Uniform random number drawn independently on (0,1) | \rho_i=Acceptance probability of draft i | a_i=1 if position i passes, 0 if rejected | \mathbf 1[\cdot]=1 if the condition holds, else 0
Prefix-survival indicators | a_i=Independent pass flag of each draft position (0 or 1) | \pi_k=1 while the first k all pass; 0 everywhere after the first 0 | i,k=i runs over the first k positions; k is the prefix length
Length of the accepted prefix | \pi_k=Prefix-survival indicators | n_{\mathrm{accepted}}=Number of drafts accepted in a row this round (0…K) | k,K=k is the prefix position, K the total number of drafts to verify
First rejection: resample from the residual distribution | p_{j^*}=Main model’s distribution at the first rejected position j* | q_{j^*}=Draft model’s distribution at position j* | p_{\mathrm{res}}=Normalised residual distribution after removing what the draft overestimated | x_{\mathrm{tail}}=Replacement token resampled from the residual distribution | n_{\mathrm{accepted}},K=Taken when fewer than K drafts are accepted | v,w=Runs over the candidate tokens in the vocabulary
All accepted: the main model samples a bonus token | p_{K+1}=Main model’s distribution at position K+1 (after every draft) | x_{\mathrm{tail}}=Bonus token sampled when all drafts pass | n_{\mathrm{accepted}},K=Taken when all K drafts pass
Concatenate the tokens committed this round | x_1,\ldots,x_{n_{\mathrm{accepted}}}=Draft prefix that passed verification in a row | x_{\mathrm{tail}}=Resampled replacement (rejection branch) or bonus token (all-pass branch) | Y_{\mathrm{commit}}=Tokens finally committed to the sequence this round | n_{\mathrm{accepted}}=Number of drafts accepted in a row
Merge the trunk window and the draft positions | \mathrm{KV}_{\mathrm{window}}=Window KV entries already conditioned on the trunk | \mathrm{KV}_{\mathrm{draft}}=KV entries of the five positions in this draft block | V=Value matrix concatenated along positions, read by the draft queries
Merge | X_d=Input of the draft MoE sub-layer | \operatorname{shared}=Runs the shared expert on every position | Y_e=Weighted branch output of selected draft expert e | I_t=Experts selected at draft position t | Y=Sub-layer output after adding the shared and routed experts | @td | e=Selected expert id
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
  'R':'Low-rank latent projected from the query','K_I':'Freshly projected index key','Z':'Freshly produced main KV or local KV content',
  [tex`X_{\mathrm{vis}}`]:'Input features of the current vision block','Y':'Features after adding the attention output to the vision block input','h':indexTerms.hread[1],'U':'Condition projection of the draft network'
};
const rmsOutputs={
  [tex`Q_{\mathrm{low}}`]:'Normalised low-rank query',[tex`K_{I,\mathrm{norm}}`]:'Normalised index key',[tex`Z_{\mathrm{norm}}`]:'Normalised KV, ready to rotate or to produce index keys',
  [tex`X_{\mathrm{vis,norm}}`]:'Normalised vision block input',[tex`Y_{\mathrm{norm}}`]:'Normalised features ready for the vision feed-forward',X:'5120-dim representation after channel normalisation of the four-stream read-out',[tex`U_{\mathrm{norm}}`]:'Normalised trunk condition, sent into the draft block'
};
function glossaryFor(key,step){
  if(step.factors){
    const f=step.factors;
    const terms=[0,3,5].map(i=>[sym(f[i]),factorMeaning(key,f[i])]);
    const rows={T:'token row in this computation',N:'token row assigned to the expert',B:'sequence in the batch',P:'query patch', 'P′':'rearranged image position','5B':'draft position in the batch',C:'cache entry',M:'token being replayed',Vpos:'position to verify'};
    const row=rows[f[1]] || (f[1]===4?'residual stream':(Number(f[1])===32||Number(f[1])===64)?'query head':'row of the left matrix');
    const column=f[5]==='Lroute'?'expert':f[4]===129280?'candidate token':f[4]==='J'||f[4]==='C'?'cache position to match':f[4]==='P'?'image position of the key':'output channel';
    terms.push(['i,j,k','i picks the'+row+', j picks the'+column+'. k runs over the shared dimension (left-matrix columns, right-matrix rows) and sums the paired products.']);
    if(f.some(label=>typeof label==='string'&&label.includes('ᵀ')))terms.push([tex`\top`,'Transpose: swaps the rows and columns of the matrix.']);
    if(f.some(label=>String(label).includes('g)')||String(label).endsWith('g')||String(label).includes('[g]')))terms.push(['g','Group id among the eight output head groups.']);
    if(['Qh','Khᵀ','softmax(S/8)','Vh','Oh','concat(Oh)'].some(label=>f.includes(label)))terms.push(['n','Vision attention head id.']);
    if(f.includes('post'))terms.push(indexTerms.t);
    if(f.includes('Qi[t]'))terms.push(indexTerms.t);
    if(f.includes('Xₑ')||f.includes('Yₑ'))terms.push(['e','Expert id; the shared branch always uses the shared expert.']);
    return terms;
  }
  if(step.normSymbols){
    const [input,output]=step.normSymbols;
    if(!rmsInputs[input]||!rmsOutputs[output])throw Error('Missing RMS legend '+input+'/'+output);
    if(step.perToken)return [[input,rmsInputs[input]],[output,rmsOutputs[output]],[tex`\nu_t`,'RMS denominator computed over all 5120 channels at position t'],[tex`\gamma_d`,'Learned scale of channel d'],indexTerms.eps,indexTerms.td,['k','The sum runs over all hidden channels at the same position.']];
    return [[input,rmsInputs[input]],[output,rmsOutputs[output]],[tex`\nu_i`,'Mean of the squares of all channels in row i, plus the stability term, square-rooted'],
      [tex`\gamma_j`,'Learned scale of channel j'],indexTerms.eps,['i,j,k','i is the row being normalised, j the output channel, k runs over all input channels of that row.']];
  }
  const name=step.name.replace(/Select the top \d+ experts by rank/,'Select the top experts by rank');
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
  ids:'The tokenizer turns each position into an integer id; the next step looks up the embedding table with it.',
  lookup:'Following one token: this is where its integer id becomes its first 5120-dim vector.',
  patch:'Images take the vision branch from here; each row is one patch.',vit:'A vision block first runs attention across image positions, then a per-position feed-forward update.',
  unshuffle:'Nine neighbouring vision positions are joined into one row for the projector.',align:'Maps each rearranged image position to the language model’s width.',
  merge:'Vision vectors are written into the reserved image positions; text positions keep their token embeddings.',
  streams:'Each position’s single input embedding is copied into four streams here, for the language layers to update.',
  boundary:'Between encoder and decoder, the boundary representation is taken from the four-stream hidden state.',
  subnorm:'Attention and MoE both first read one vector from the four streams and normalise it before entering the sub-layer.',
  q:'The sub-layer input at the current position produces the query, later used to score the visible context positions.',
  window:'The per-position sub-layer input produces local keys and values, read by the current and later causal queries.',
  weight:'For one fixed query position, aggregates the several positions it can see. This is how context enters the position’s representation.',
  out:'Projects the attention heads’ read-outs back to the language hidden width, to be written to the residual next.',
  full1:'Produces the main KV the decoder can read from the per-position features the encoder provides.',full2:'The encoder merges every two adjacent positions into one global KV entry.',
  write:'The same compressed entry yields both the retrieval key and the main cache that holds the content.',idx:'First select addresses among the compressed positions; main attention then reads their content.',
  candidates:'First drop low-scoring position blocks, forming the candidate pool for later index queries.',reuseKV:'This layer reads the global keys and values the source layer already produced.',reuseIdx:'This layer reuses the existing sparse addresses and computes its own attention.',
  router:'The MoE input at one position scores every expert, giving a few selected ids and their weights.',
  shared:'Every position goes into the shared expert. It works along the feature channels and keeps the token positions.',
  routed:'Gathers the token rows assigned to each expert by id; every expert has its own weights.',
  scatter:'Back at the original token positions, the shared expert’s and the selected experts’ contributions are added.',
  mix:'The current four streams are both the content and the input for predicting the read, write and mixing coefficients.',
  post:'The current token’s sub-layer output and the old four-stream state merge here into the four-stream state the next sub-layer reads.',
  ngram:'Engram looks up recent n-grams separately, along the discrete token ids.',table:'The memory features found are projected in the next step and written into the four streams.',inject:'The current hidden state controls how strongly the memory vector is written into the four streams.',
  tail:'At the end of prefill, the tail window the decoder will replay is taken from the encoder’s hidden states.',replayKV:'Tail-window replay restores the local key–value state; token-by-token decoding can then start.',
  startDecode:'The vocabulary id chosen this round becomes the input of the next decode round.',
  readout:'After the last layer, the four streams are read out and normalised, and the last position predicts the next token.',
  logits:'Projects the last position’s 5120-dim vector into a score for every vocabulary candidate.',sample:'Picks one integer id from the vocabulary scores, appends it to the sequence and starts the next forward pass.',
  draftIn:'The draft model takes the input features of three trunk layers as its condition.',draftAttention:'Draft queries read both the trunk-condition window and the entries of the current draft block.',
  draftExpert:'In the draft block, each position computes the shared expert and three selected experts.',draftNet:'Vocabulary scores come from the draft positions’ hidden states, with the previous draft token’s correction added in turn.',
  conf:'Draft features and token embeddings give a confidence used to choose the prefix sent for verification.',verify:'The trunk checks the drafts; only the prefix that passes in a row goes straight into the final sequence.'
};
