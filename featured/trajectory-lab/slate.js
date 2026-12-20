const $ = id => document.getElementById(id);
const LABEL = {prompt:'prompt',cot:'CoT',call:'call',observation:'observation',message:'message',format:'format / control',mixed:'cross-span'};
const COLORS = {prompt:'var(--prompt)',cot:'var(--cot)',call:'var(--call)',observation:'var(--observation)',message:'var(--message)',format:'var(--format)',mixed:'var(--mixed)'};
const PAGE = 800;
let preview = null, activeRecord = null, tokenPage = 0, selectedToken = null, controller = null, busy = false;
let pendingCompaction = null;
let modelCatalog = [];
let browserTools, chatModelOption = null;
let agentExports = [];
let imported=null, renderedTokenCount=0, selectedElement=null, editTarget=null, inputScope='draft';
function currentModel(){return modelCatalog.find(m=>m.id===$('model').value);}
function chooseModel(id){if(id&&modelCatalog.some(m=>m.id===id)){chatModelOption?.remove();chatModelOption=null;$('model').value=id;}const m=currentModel();if(!m)return;
  $('context-limit').textContent=m.context_window?m.context_window.toLocaleString()+' limit':'window not published';
  $('model-description').textContent=m.reconstruction?`${m.format} · rebuilt locally with this model’s public format and tokenizer; API usage is kept separately as server-side evidence.`:`${m.format} · no verifiable format for this service’s model; only the actual API JSON and usage are recorded.`;
  $('format-source').hidden=!m.format_source;if(m.format_source)$('format-source').href=m.format_source;
  $('prefix-helper').hidden=m.provider!=='deepseek-official';$('generated-details').hidden=!m.reconstruction;
  $('one-token').textContent=m.provider==='deepseek-official'?'Predict 1 token':'Generate 1 token';
  $('settings-note').textContent=m.thinking_control==='generic'?'With thinking on, effort is passed as this provider’s reasoning setting (reasoning_effort, or an Anthropic thinking budget); with thinking off, nothing is sent.':m.thinking_control==='deepseek'?'Thinking and effort become the API’s thinking and reasoning_effort; the official V4.1 encoder also writes them into the prefix.':'Effort is sent as reasoning_effort; with thinking off, enable_thinking=false is sent.';
  $('evidence-boundary').textContent=m.reconstruction?'Coloured tokens are rebuilt locally from this model’s public reference files; the API does not return the server’s actual per-token sequence. If the local count differs from API usage, do not treat this view as what the server received.':'This model route offers no verifiable per-token format; only the actual request JSON and API usage are shown.';
  localStorage.setItem('trajectory-model',m.id);pendingCompaction=null;preview=null;clearOutput();
}

function notice(message, kind='') { $('notice').textContent = message; $('notice').className = 'notice ' + kind; }
function formatted(v) { return JSON.stringify(v, null, 2); }
function parseEditor(id, expected) {
  let value;
  try { value = JSON.parse($(id).value || (expected === 'array' ? '[]' : 'null')); }
  catch (e) { throw Error(id + ' JSON error: ' + e.message); }
  if (expected === 'array' && !Array.isArray(value)) throw Error(id + ' must be a JSON array');
  return value;
}
function payload() {
  if(chatModelOption) throw Error('This is a JSON preview of Chat’s current path. Choose a slate model to rebuild with these messages.');
  const value = {model:$('model').value,messages:parseEditor('messages','array'), tools:parseEditor('tools','array'),
    thinking:$('thinking').value === 'true', effort:$('effort').value,
    max_tokens:Number($('max-tokens').value),tool_mode:browserTools.toolPreferences().mode};
  if(pendingCompaction && JSON.stringify([value.model,value.messages,value.tools,value.thinking,value.effort])===pendingCompaction.signature)
    value.compaction_draft_id=pendingCompaction.id;
  return value;
}
async function api(path, body) {
  const response = await slateFetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  let data;
  try { data = await response.json(); } catch { throw Error('The server did not return JSON'); }
  if (!response.ok) throw Error(data.error || 'Request failed');
  return data;
}
function node(tag, className='', value='') { const e=document.createElement(tag); if(className)e.className=className; if(value)e.textContent=value; return e; }
function renderTrajectory(messages=null,record=null){
  const box=$('trajectory-flow');box.replaceChildren();
  $('flow-scope').textContent=record?`Saved call #${record.id.slice(0,8)} · these inputs were submitted; the last model reply is that call’s response.`:'Current editable messages · draft of the next call, not sent yet.';
  if(!messages)try{messages=parseEditor('messages','array');}catch(e){box.append(node('p','empty',e.message));return;}
  for(const [index,message] of messages.entries()){
    const role=message.role||'unknown role';
    const item=node('article','flow-item '+role);
    const header=node('div','flow-header');
    header.append(node('strong','',`${index+1}. ${role}`));
    if(message._record_id)header.append(node('span','flow-record',`API reply #${message._record_id.slice(0,8)}`));
    if(message._origin)header.append(node('span','flow-origin',message._origin));
    item.append(header);
    if(message.content)item.append(node('pre','flow-text',typeof message.content==='string'?message.content:formatted(message.content)));
    if(message.reasoning_content){
      const status=record?(record.api_request?.messages?.[index]?.reasoning_content?'Included in that request':'This call’s model response; whether it enters later requests depends on later records'):'The next request will include this field';
      item.append(node('div','flow-label cot',`CoT · reasoning_content (${status})`),node('pre','flow-text cot',message.reasoning_content));
    }
    if(message._observed_reasoning_content){item.append(node('div','flow-label cot','CoT · observed locally only, not sent to the API'),node('pre','flow-text cot',message._observed_reasoning_content));}
    for(const call of message.tool_calls||[]){
      item.append(node('div','flow-label call',`call · ${call.function?.name||'tool'} · ${call.id||'no ID'}`),
        node('pre','flow-text call',call.function?.arguments||''));
    }
    if(message.tool_call_id)item.append(node('div','flow-label observation',`observation for call ID: ${message.tool_call_id}`));
    box.append(item);
  }
  box.append(node('div','flow-next',record?'→ That call ended at the model reply; see later records for the actual input of the next call.':'→ The current editor forms the input draft of the next inference; not sent yet'));
}
function sampleChat() {
  leaveChatPreview();
  $('messages').value = formatted([
    {role:'system',content:'You are a patient maths teacher. Answer briefly.',_origin:'user-written system prompt'},
    {role:'user',content:'What is 17×23?',_origin:'user input'}]);
  setTools(browserTools.selectedToolDefinitions(browserTools.toolPreferences().enabled));
  $('thinking').value='true'; $('effort').value='high';
  preview=null; activeRecord=null; pendingCompaction=null; clearOutput(); notice('Chat example loaded; rebuilding the slate.');
}
function sampleAgent() {
  leaveChatPreview();
  const selected=browserTools.toolPreferences().enabled;
  const tools=browserTools.selectedToolDefinitions(selected.includes('add_numbers') ? selected : [...selected,'add_numbers']);
  $('messages').value=formatted([
    {role:'system',content:'You are a maths tutor. For arithmetic, use add_numbers first, then explain the result to the user.',_origin:'example system prompt'},
    {role:'user',content:'Use the tool to compute 17 + 23, then explain how to check it.',_origin:'example user message'}]);
  setTools(tools);
  $('thinking').value='true';$('effort').value='high';preview=null;activeRecord=null;pendingCompaction=null;clearOutput();
  notice('Agent example loaded. Click “▶ Agent turn” and the site runs the tool locally and sends the observation back to the model. Once DeepSeek is connected, every request is saved in this browser.');
}
function clearOutput() { $('reasoning-output').textContent='—';$('message-output').textContent='—';$('call-output').hidden=true;$('candidates').hidden=true;$('finish').textContent='Not called yet';$('generation-status').textContent='After you click “Generate”, the call progress and result appear here.';$('adopt').disabled=true;$('adopt').textContent='Add the model answer to the history';$('raw-json').textContent='No calls recorded yet.';$('generated-grid').replaceChildren();$('provider-count').textContent='—'; }
function setBusy(value,canStop=false){busy=value;$('generate').disabled=value||Boolean(chatModelOption);$('one-token').disabled=value||Boolean(chatModelOption);$('agent-run').disabled=value||Boolean(chatModelOption);$('tool-list').disabled=value;$('stop').disabled=!value||!canStop;syncAtifButton();}
function showOutput(){ $('output-card').scrollIntoView({behavior:'smooth',block:'start'}); }

function renderInput(data, scope='draft') {
  imported=null;preview=data; tokenPage=0; selectedToken=null;selectedElement=null;inputScope=scope;
  $('exit-import').hidden=true;$('generate').disabled=busy;$('one-token').disabled=busy;$('agent-run').disabled=busy;
  $('import-warning').hidden=true;$('template-reference-open').hidden=true;
  $('add-user').disabled=false;$('add-tool').disabled=false;
  $('slab-title').textContent='Current inference input';
  renderTrajectory();
  $('provider-count').textContent='—';
  $('input-scope').textContent=scope==='record'?'Snapshot of the request input already sent; the API usage below belongs to this call.':scope==='inflight'?'The request has been submitted; waiting for the model’s response.':scope==='next'?'Draft of the next call, not sent yet; the input of the call that just finished is in the records below.':'Draft of the next call from the current editable messages; not sent yet.';
  const known=data.count!=null;
  $('view-mode').querySelector('option[value="tokens"]').disabled=!known;
  if(!known)$('view-mode').value='text';
  $('local-count').textContent=known?data.count.toLocaleString():'unknown';
  $('context-percent').textContent=known?(100*data.count/data.context_window).toFixed(3)+'%':'waiting for API usage';
  $('next-index').textContent=data.next_position!=null?'#'+data.next_position.toLocaleString():'unknown';
  $('continuation-index').textContent=data.next_position!=null?'token #'+data.next_position.toLocaleString()+' · char offset '+data.next_char.toLocaleString():'The server’s continuation position is not public';
  $('evidence').textContent=known?'Official reference · '+data.model_format:(data.evidence==='draft_only'?'Draft only · ':'API JSON only · ')+data.model_format;
  $('token-caption').textContent=known?'Click any token to see its ID, piece, attribution and source':'Server token IDs are not visible; the structured JSON to be submitted is shown below';
  const order=['prompt','cot','call','observation','message','format','mixed'];
  $('composition').replaceChildren();$('breakdown').replaceChildren();
  for (const kind of order) {
    const count=data.counts[kind]||0;if (!count)continue;
    const bar=node('span');bar.style.width=(count/data.count*100)+'%';bar.style.background=COLORS[kind];bar.title=LABEL[kind]+' '+count; $('composition').append(bar);
    const summary=node('span');const strong=node('b','',LABEL[kind]);summary.append(strong,document.createTextNode(count.toLocaleString()+' · '+(100*count/data.count).toFixed(1)+'%'));$('breakdown').append(summary);
  }
  if(known)renderPage();else{$('token-grid').replaceChildren(node('pre','api-only-json',formatted(data.api_request||{messages:data.request_messages,tools:data.request_tools})));$('page-range').textContent='—';$('page-label').textContent='—';$('prev-page').disabled=true;$('next-page').disabled=true;}
  renderStoneMode();$('edit-selection').disabled=true;
  $('token-inspector').replaceChildren(node('div','inspector-empty',known?'Click any token on the slate to see its attribution.':'The API does not provide this model’s real token IDs.'));
}
function renderPage() {
  const tokens=preview?.tokens||[];
  renderedTokenCount=0;$('token-grid').replaceChildren();
  if(!tokens.length){$('token-grid').append(node('p','empty','No tokens'));$('load-sentinel').hidden=true;return;}
  appendMoreTokens();
}
function appendMoreTokens(){
  if(imported||!preview?.tokens?.length)return;
  const tokens=preview.tokens,start=renderedTokenCount,end=Math.min(start+PAGE,tokens.length);
  const fragment=document.createDocumentFragment();
  for (const token of tokens.slice(start,end)) {
    const text=token.text||token.piece||'∅';
    const b=node('button','token '+token.kind,text.replaceAll('\n','↵').replaceAll('\t','⇥'));
    b.type='button';b.title='#'+token.index+' · ID '+token.id+' · '+token.sources.join(' / ');
    if(selectedToken===token.index)b.classList.add('selected');
    b.addEventListener('click',()=>inspectToken(token,b));fragment.append(b);
  }
  $('token-grid').append(fragment);renderedTokenCount=end;
  $('page-range').textContent=`Expanded ${end.toLocaleString()} / ${tokens.length.toLocaleString()} tokens`;
  $('load-sentinel').hidden=end>=tokens.length||$('view-mode').value!=='tokens';
}
function inspectToken(token,element=null) {
  selectedToken=token.index;
  if(selectedElement)selectedElement.classList.remove('selected');
  selectedElement=element;if(element)element.classList.add('selected');
  const box=$('token-inspector');box.replaceChildren();
  box.append(node('div','big-piece',token.text?.replaceAll('\n','↵')||token.piece||'∅'));
  const dl=node('dl');
  const entries=[['Position','#'+token.index],['Token ID',String(token.id)],['Tokenizer piece',token.piece],
    ['Kind',LABEL[token.kind]||token.kind],['Contributors',(token.contributors||[]).map(x=>LABEL[x]||x).join(' / ')],
    ['Sources',(token.sources||[]).join('\n')],['Char range',token.start==null?(token.range_label||'re-tokenised response field'):`${token.start}–${token.end}`],
    ['Evidence',token.evidence|| (token.start==null?'API response fields re-tokenised locally':'Rebuilt locally with the official reference encoder')]];
  for(const [name,value] of entries){dl.append(node('dt','',name),node('dd','',value||'—'));}box.append(dl);
  const match=!imported&&inputScope!=='record'&&(token.sources||[]).join(' ').match(/messages\[(\d+)\]\.(content|reasoning_content)/);
  editTarget=match?{index:Number(match[1]),field:match[2]}:null;
  $('edit-selection').disabled=!editTarget;
}
let importObserver=null;
function renderStoneMode(){
  if(!imported&&importObserver){importObserver.disconnect();importObserver=null;}
  const tokenMode=$('view-mode').value==='tokens';
  $('token-grid').hidden=Boolean(imported)||!tokenMode;
  $('slab-text').hidden=Boolean(imported)||tokenMode;
  $('import-grid').hidden=!imported;
  if(imported){renderImported();return;}
  if(!tokenMode){
    const raw=preview?.prompt||formatted(preview?.api_request||{messages:preview?.request_messages,tools:preview?.request_tools});
    $('slab-text').textContent=raw;
    $('page-range').textContent=preview?.prompt?`${new TextEncoder().encode(raw).length.toLocaleString()} UTF-8 bytes · ${raw.length.toLocaleString()} chars`:'API JSON · unknown server text';
  }else if(preview?.tokens){
    $('page-range').textContent=`Expanded ${renderedTokenCount.toLocaleString()} / ${preview.tokens.length.toLocaleString()} tokens`;
  }
  $('load-sentinel').hidden=!tokenMode||renderedTokenCount>=(preview?.tokens?.length||0);
}
function showImport(data){
  if(data.model_key&&modelCatalog.some(m=>m.id===data.model_key))chooseModel(data.model_key);
  imported={...data,tokenCache:new Map()};preview=null;activeRecord=null;selectedToken=null;selectedElement=null;editTarget=null;
  clearOutput();$('generate').disabled=true;$('one-token').disabled=true;$('agent-run').disabled=true;$('edit-selection').disabled=true;
  $('add-user').disabled=true;$('add-tool').disabled=true;
  $('exit-import').hidden=false;$('slab-title').textContent='Trajectory event fields · '+(data.trajectory_id||'Untitled');
  $('model-description').textContent='Loaded '+data.source+'; below are the event fields actually visible in the file.';
  $('input-scope').textContent=`${data.schema} · ${data.model_name} · ${data.note}`;
  $('evidence').textContent='Event fields · no chat template applied';
  $('import-warning').hidden=false;
  $('import-warning').textContent='This lists the raw event fields of trajectory.json one by one and re-tokenises only the field text, so no chat-template control tokens appear. The file has no per-request snapshots, so the model’s full prefix at the time cannot be verified.';
  $('template-reference-open').hidden=!(data.tokenizer_available&&data.reference_messages?.length);
  $('template-reference-open').textContent=`View ${currentModel()?.label||data.model_name} template reference`;
  $('local-count').textContent='—';$('provider-count').textContent='—';$('context-percent').textContent='—';$('next-index').textContent='—';
  $('continuation-index').textContent='The file provides no full per-call requests; unknown';
  $('token-caption').textContent=data.tokenizer_available?'Token blocks are this model’s tokenizer re-tokenising each event’s text; they are not the prompt the model received.':'This model has no verifiable tokenizer; only the raw event text is shown.';
  $('evidence-boundary').textContent=data.note;
  $('composition').replaceChildren();$('breakdown').replaceChildren();$('token-inspector').replaceChildren(node('div','inspector-empty','Click a re-tokenised event token to see its source.'));
  $('view-mode').querySelector('option[value="tokens"]').disabled=!data.tokenizer_available;
  if(!data.tokenizer_available)$('view-mode').value='text';
  $('generation-status').textContent='The import view is read-only; exit the import to keep editing messages.';
  renderStoneMode();$('import-dialog').close();notice(`Read the first ${data.loaded_steps} / ${data.total_steps} steps; model ${data.model_name}.`,'good');
}
async function openTemplateReference(){
  if(!imported?.reference_messages?.length||!imported.model_key)return;
  const source=imported,button=$('template-reference-open');button.disabled=true;button.textContent='Rendering the template…';
  try{
    const result=await api('/api/preview',{model:source.model_key,messages:source.reference_messages,
      tools:[],thinking:true,effort:source.reference_effort||'high',max_tokens:1});
    if(imported!==source)return;
    if(!result.prompt)throw Error('This model has no verifiable local template output');
    $('template-scope').textContent=`Only the first ${source.reference_messages.length} system/user fields of this trajectory are fed to the public template; the tool definitions are empty and the reasoning effort is ${source.reference_effort||'high'}. This is a format demo, not the prefix a past call actually received; it cannot reproduce compaction, hidden prompts or the server version.`;
    const markers=result.prompt.match(/<｜System｜>|<｜User｜>|<｜Assistant｜>|<think>|<\/think>/g)||[];
    $('template-markers').textContent=markers.join(' → ');
    $('template-count').textContent=`${result.count?.toLocaleString()??'unknown'} local reference tokens · ${result.model_format}`;
    $('template-text').textContent=result.prompt;$('template-dialog').showModal();
  }catch(e){notice('Template reference failed: '+e.message,'error');}
  finally{button.disabled=false;button.textContent=`View ${currentModel()?.label||source.model_name} template reference`;}
}
function renderImported(){
  if(importObserver){importObserver.disconnect();importObserver=null;}
  const box=$('import-grid');box.replaceChildren();
  if(!imported)return;
  const tokenMode=$('view-mode').value==='tokens'&&imported.tokenizer_available;
  if(tokenMode){importObserver=new IntersectionObserver(entries=>{
    for(const entry of entries){
      const item=entry.target;
      if(entry.isIntersecting&&!item.classList.contains('tokens-loaded')&&!item.classList.contains('tokens-loading'))tokenizeImported(Number(item.dataset.index),item);
      else if(!entry.isIntersecting&&item.classList.contains('tokens-loaded'))collapseImported(item);
    }
  },{rootMargin:'700px'});}
  appendImportedCards(0,tokenMode);
  
}
function appendImportedCards(start,tokenMode){
  const box=$('import-grid'),fragment=document.createDocumentFragment(),pending=[];
  for(let index=start;index<imported.segments.length;index++){
    const segment=imported.segments[index];
    const item=node('article','import-segment '+segment.kind);item.dataset.index=index;
    const header=node('header');header.append(node('strong','',segment.title),node('span','',segment.origin+` [${segment.char_start}:${segment.char_end}]`+(segment.call_id?' · '+segment.call_id:'')));item.append(header);
    if(tokenMode){item.append(node('div','pending','Re-tokenising with this model’s tokenizer when you scroll here…'));pending.push(item);}
    else item.append(node('pre','',segment.text));
    fragment.append(item);
  }
  box.append(fragment);for(const item of pending)importObserver.observe(item);
}
function collapseImported(item){
  const header=item.querySelector('header');
  item.style.height=item.offsetHeight+'px';
  item.replaceChildren(header,node('div','collapsed-summary','Tokens are folded away for now; scrolling back restores them from the cache.'));
  item.classList.remove('tokens-loaded');
}
async function tokenizeImported(index,item){
  if(!imported||!item.isConnected)return;
  item.classList.add('tokens-loading');
  const source=imported,segment=source.segments[index];
  try{
    let tokens=source.tokenCache.get(index);
    if(!tokens){const result=await api('/api/tokenize-field',{model:source.model_key,text:segment.text});tokens=result.tokens;source.tokenCache.set(index,tokens);}
    if(imported!==source||!item.isConnected||$('view-mode').value!=='tokens')return;
    const rect=item.getBoundingClientRect();
    if(rect.bottom < -700 || rect.top > window.innerHeight+700)return;
    const fragment=document.createDocumentFragment();
    for(const [position,token] of tokens.entries()){
      const piece=token.text??token.piece??'∅';const b=node('button','token '+segment.kind,piece.replaceAll(' ','␠').replaceAll('\n','↵').replaceAll('\t','⇥'));b.type='button';
      b.title=`Field token #${position} · ID ${token.id} · ${segment.origin}`;
      b.addEventListener('click',()=>inspectToken({...token,index:position,kind:segment.kind,text:piece,sources:[`${segment.origin} [${segment.char_start}:${segment.char_end}]`,...(segment.call_id?['tool call ID '+segment.call_id]:[])],contributors:[segment.kind],start:token.start==null?null:segment.char_start+token.start,end:token.end==null?null:segment.char_start+token.end,range_label:'re-tokenised imported field',evidence:'Imported trajectory event fields re-tokenised locally; not the tokens the model received'},b));
      fragment.append(b);
    }
    item.querySelector('.pending')?.remove();item.querySelector('.collapsed-summary')?.remove();item.append(fragment);
    item.classList.add('tokens-loaded');
  }catch(e){const pending=item.isConnected&&item.querySelector('.pending');if(pending)pending.textContent='Field tokenisation failed: '+e.message;}
  finally{item.classList.remove('tokens-loading');}
}
function openEdit(){
  if(!editTarget)return;
  try{const messages=parseEditor('messages','array');const {index,field}=editTarget;
    if(!messages[index]||typeof messages[index][field]!=='string')throw Error('The span has changed. Rebuild the slate, then select again');
    $('edit-source').textContent=`messages[${index}].${field} · cloud API mode edits only message fields; format control tokens are handled by the server.`;
    $('edit-content').value=messages[index][field];$('edit-dialog').showModal();
  }catch(e){notice(e.message,'error');}
}
function saveEdit(){
  try{const messages=parseEditor('messages','array');const {index,field}=editTarget;
    messages[index][field]=$('edit-content').value;$('messages').value=formatted(messages);$('edit-dialog').close();refreshDraft('next','Message field updated and slate rebuilt.');
  }catch(e){notice(e.message,'error');}
}
async function importLocal(file){
  if(!file)return;
  try{if(file.size>12*1024*1024)throw Error('The file is over 12 MB.');const data=JSON.parse(await file.text());const result=await api('/api/import-trajectory',{data,source:file.name});showImport(result);}
  catch(e){$('import-status').textContent='Local file import failed: '+e.message;}
  finally{$('local-import').value='';}
}
function renderGenerated(tokens) {
  const grid=$('generated-grid');grid.replaceChildren();
  for(const token of (tokens||[]).slice(0,300)){
    const b=node('button','token '+token.kind,(token.text||token.piece||'∅').replaceAll('\n','↵'));b.type='button';b.title='Re-tokenised locally · ID '+token.id;
    b.addEventListener('click',()=>inspectToken(token));grid.append(b);
  }
  if((tokens||[]).length>300)grid.append(node('span','empty',`Showing only the first 300 / ${tokens.length} re-tokenised tokens`));
}
function renderCandidates(record) {
  const c=$('candidates');c.replaceChildren();
  const logs=record?.response?.choices?.[0]?.logprobs;
  const candidates=(logs?.content?.[0]||logs?.reasoning_content?.[0])?.top_logprobs;
  if(!candidates?.length){c.hidden=true;return;}c.hidden=false;c.append(node('strong','','Next-token candidates returned by the API (IDs not provided)'));
  for(const x of candidates){const row=node('div','candidate');row.append(node('span','',JSON.stringify(x.token)),node('span','',(Math.exp(x.logprob)*100).toFixed(3)+'% · logp '+x.logprob.toFixed(3)));c.append(row);}
}
function renderRecord(record) {
  if(!record||!record.type){
    activeRecord=null;
    $('finish').textContent='No record';$('raw-json').textContent='This turn completed no API call; there is no record to show.';
    renderGenerated(null);$('generated-grid').replaceChildren();
    return;
  }
  activeRecord=record;
  chooseModel(record.model_key||'deepseek-official/deepseek-flash');
  if(record.type==='compaction_draft'){
    $('messages').value=formatted(record.after_messages);$('tools').value=formatted(record.after_tools||[]);
    $('thinking').value=String(record.after_thinking);$('effort').value=record.after_effort||'high';
    pendingCompaction={id:record.id,signature:JSON.stringify([record.after_model||$('model').value,record.after_messages,record.after_tools||[],record.after_thinking,record.after_effort||'high'])};
    renderComparison(record);notice(record.submitted_call_id?'This compaction draft is linked to the later call #'+record.submitted_call_id.slice(0,8):'The compaction comparison draft is open; only a later API call can prove that after_messages was submitted.');return;
  }
  renderInput(record.input,'record');
  const recorded=appendResponse(record,record.input_with_local_origins||record.api_request?.messages||[]);
  renderTrajectory(recorded.messages,record);
  $('provider-count').textContent=record.usage?.prompt_tokens?.toLocaleString()||'not returned';
  const mismatch=record.input?.count!=null&&record.usage?.prompt_tokens!=null&&record.input.count!==record.usage.prompt_tokens;
  if(mismatch)$('evidence').textContent='Local reference · differs from API usage';
  if(record.input?.count==null&&record.usage?.prompt_tokens!=null&&record.input?.context_window)$('context-percent').textContent=(100*record.usage.prompt_tokens/record.input.context_window).toFixed(3)+'% · API';
  const msg=record.response?.choices?.[0]?.message||{};
  $('reasoning-output').textContent=msg.reasoning_content||'—';$('message-output').textContent=msg.content||'—';
  const calls=msg.tool_calls||[];$('call-output').hidden=!calls.length;$('call-output').querySelector('pre').textContent=calls.length?formatted(calls):'';
  $('finish').textContent=record.finish_reason||'interrupted / unknown';
  const visible=Boolean(msg.content||msg.reasoning_content||calls.length);
  $('generation-status').textContent=(visible?`Done · ${record.model} · ${(record.elapsed_ms/1000).toFixed(2)} s · output ${record.usage?.completion_tokens??'unknown'} tokens.`:'The call finished but has no visible content; with only 1 token generated it may have landed in the reasoning or a control part. Click “Generate” to see the full answer.')+(mismatch?' Note: the reference input count differs from API usage, so the coloured view is not the sequence the server received.':'');
  $('adopt').textContent='Add the model answer to the history';$('adopt').disabled=!record.response?.choices?.length;
  $('raw-json').textContent=formatted({record_id:record.id,created_at:record.created_at,endpoint_url:record.endpoint_url||record.endpoint_path,
    request:record.api_request,response:record.response,usage:record.usage,evidence:record.evidence});
  renderGenerated(record.generated?.tokens);renderCandidates(record);
  if(record.compaction_draft_id)pendingCompaction=null;
  notice(`Saved inference #${record.id.slice(0,8)} · ${record.model}. API-reported input ${record.usage?.prompt_tokens??'unknown'} tokens; local rebuild ${record.input?.count??'unavailable'} tokens.${mismatch?'The two differ, so the local view cannot be treated as the sequence the server received.':''}`,mismatch?'mismatch':'good');
  loadHistory();
}
let draftVersion = 0;
async function refreshDraft(scope='draft',message=''){
  const version=++draftVersion;
  let p;try{p=payload();}catch(e){notice(e.message,'error');return;}
  notice('Rebuilding the slate. The first edit downloads and caches the reference encoder and tokenizer.');
  try{const data=await api('/api/preview',p);if(version!==draftVersion)return;renderInput(data,scope);notice(message||data.warning,message?'good':'');}
  catch(e){if(version!==draftVersion)return;renderInput({evidence:'draft_only',count:null,counts:{},context_window:currentModel()?.context_window||1,next_position:null,next_char:null,model_format:'Reference rebuild failed',request_messages:p.messages,request_tools:p.tools,tokens:[]},scope);notice((message?message+'; ':'')+'Reference rebuild failed: '+e.message,'error');}
}
async function showPreview(){await refreshDraft();}
function sameDraft(submitted){try{const current=payload();return JSON.stringify([current.model,current.messages,current.tools,current.thinking,current.effort])===JSON.stringify([submitted.model,submitted.messages,submitted.tools,submitted.thinking,submitted.effort]);}catch{return false;}}
function appendResponse(record, baseMessages){
  const response=record.response?.choices?.[0]?.message||{};
  const source=record.model+' API response #'+record.id.slice(0,8);
  const messages=structuredClone(baseMessages);
  if(messages.some(message=>message._record_id===record.id||message._origin===source))return {messages,changed:false,reason:'This reply is already in messages; no need to add it again.'};
  if(!response.content&&!response.reasoning_content&&!response.tool_calls?.length)return {messages,changed:false,reason:'This call has no visible reply fields, so there is no assistant message that can be added safely.'};
  const existing=messages.at(-1);
  const assistant=existing?.role==='assistant'&&existing.prefix?existing:{role:'assistant',content:''};
  assistant.content=(assistant.content||'')+(response.content||'');
  if(response.reasoning_content){
    const field=record.provider==='deepseek-official'||record.api_request?.tools?.length?'reasoning_content':'_observed_reasoning_content';
    assistant[field]=(assistant[field]||'')+response.reasoning_content;
  }
  if(response.tool_calls?.length)assistant.tool_calls=response.tool_calls.map(call=>({id:call.id,type:call.type||'function',function:{name:call.function?.name||'',arguments:call.function?.arguments||''}}));
  assistant._origin=source;assistant._record_id=record.id;
  if(existing!==assistant)messages.push(assistant);
  if(assistant.prefix&&(record.finish_reason==='stop'||response.tool_calls?.length))delete assistant.prefix;
  return {messages,changed:true,reason:response.tool_calls?.length?'The model’s tool calls were added to messages. Fill in the tool results by hand, then continue the inference.':'The model reply was added to messages automatically; the draft of the next call is shown above.'};
}
async function advanceAfterGeneration(record,submitted,unchanged){
  if(!unchanged){notice('The editor changed during generation, so nothing was added automatically to avoid overwriting your edits. Use “Add the model answer to the history” to add it by hand.','error');return;}
  const result=appendResponse(record,submitted.messages);
  if(!result.changed){notice(result.reason,'good');return;}
  $('messages').value=formatted(result.messages);
  $('adopt').disabled=true;$('adopt').textContent='Added to the history automatically';
  const completedStatus=$('generation-status').textContent;
  $('generation-status').textContent=completedStatus+' Updating the next round’s input…';
  await refreshDraft('next',result.reason);
  $('generation-status').textContent=completedStatus+' The reply was added to the messages JSON automatically; the slate now shows the next round’s draft.';
}
async function invokeOne(){if(busy)return;try{const p=payload();p.max_tokens=1;setBusy(true);$('generation-status').textContent='Requesting 1 token…';showOutput();notice('Asking the selected model to generate 1 token…');const record=await api('/api/call',p);const unchanged=sameDraft(p);renderRecord(record);await advanceAfterGeneration(record,p,unchanged);showOutput();}catch(e){$('generation-status').textContent='Call failed: '+e.message;notice(e.message,'error');}finally{setBusy(false);}}
async function invokeStream(){
  if(busy)return;
  let p;try{p=payload();}catch(e){notice(e.message,'error');return;}
  if(p.tools.length)return invokeAgent();
  controller=new AbortController();setBusy(true,true);const started=Date.now();let received=0;
  const clock=setInterval(()=>{$('generation-status').textContent=`Generating · ${(Date.now()-started)/1000|0} s · received ${received} chars`},250);
  $('reasoning-output').textContent='Waiting for model output…';$('message-output').textContent='Waiting for model output…';$('finish').textContent='Generating';$('generation-status').textContent='Connecting to the model…';notice('Request submitted; waiting for the first stream chunk…');showOutput();
  try{
    const response=await slateFetch('/api/generate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p),signal:controller.signal});
    if(!response.ok){const x=await response.json();throw Error(x.error||'API request failed');}
    const reader=response.body.getReader();const decoder=new TextDecoder();let buffer='',done=false;
    while(!done){const result=await reader.read();if(result.done)break;buffer+=decoder.decode(result.value,{stream:true});let cut;
      while((cut=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,cut);buffer=buffer.slice(cut+1);if(!line)continue;const event=JSON.parse(line);
        if(event.type==='start'){renderInput(event.input,'inflight');notice('Inferring · '+(event.input.count==null?'waiting for API input usage':`local rebuild input ${event.input.count} tokens`));}
        if(event.type==='chunk')for(const choice of event.chunk.choices||[]){const d=choice.delta||{};if(d.reasoning_content){if($('reasoning-output').textContent==='Waiting for model output…')$('reasoning-output').textContent='';$('reasoning-output').textContent+=d.reasoning_content;received+=d.reasoning_content.length;}if(d.content){if($('message-output').textContent==='Waiting for model output…')$('message-output').textContent='';$('message-output').textContent+=d.content;received+=d.content.length;}if(d.tool_calls?.length)$('generation-status').textContent='The model is generating a tool call…';}
        if(event.type==='error')throw Error(event.error);
        if(event.type==='done'){const unchanged=sameDraft(p);renderRecord(event.record);await advanceAfterGeneration(event.record,p,unchanged);showOutput();done=true;break;}
      }
    }
    if(!done){$('generation-status').textContent='The connection closed but no completion record came back. Check the local call log below.';notice('The stream ended without a completion record; check the partial results saved in the local call log below.','error');}
  }catch(e){$('generation-status').textContent=e.name==='AbortError'?'Stopped. Completed records are in the history.':'Call failed: '+e.message;notice(e.name==='AbortError'?'Stopped this round of generation.':e.message,'error');setTimeout(loadHistory,700);}
  finally{clearInterval(clock);controller=null;setBusy(false);}
}
async function invokeAgent(){
  if(busy)return;
  let p;try{p=payload();}catch(e){notice(e.message,'error');return;}
  controller=new AbortController();setBusy(true,true);
  $('finish').textContent='Agent running';$('generation-status').textContent='Starting the agent turn…';notice(p.tool_mode==='manual'?'Waiting for the model to choose a tool. You can fill in the result and let the model continue.':'Waiting for the model to choose a tool. Enabled tools run automatically in the browser.');showOutput();
  let done=false;
  try{
    const response=await slateFetch('/api/agent',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...p,max_iterations:4}),signal:controller.signal});
    if(!response.ok){const x=await response.json();throw Error(x.error||'API request failed');}
    const reader=response.body.getReader();const decoder=new TextDecoder();let buffer='';
    while(true){const result=await reader.read();if(result.done)break;buffer+=decoder.decode(result.value,{stream:true});let cut;
      while((cut=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,cut);buffer=buffer.slice(cut+1);if(!line)continue;const event=JSON.parse(line);
        if(event.type==='iteration_start')$('generation-status').textContent=`Agent round ${event.iteration}/${event.max_iterations} · asking the model…`;
        if(event.type==='model_done')$('generation-status').textContent=`Agent round ${event.iteration}/${event.max_iterations} · model returned (record #${String(event.record_id).slice(0,8)})`;
        if(event.type==='tool_pending')$('generation-status').textContent=event.name+(event.mode==='manual'?' · waiting for manual input':' · running in the browser');
        if(event.type==='tool_result')$('generation-status').textContent=`${event.name} · ${event.execution==='manual'?'filled in':event.success?'ran automatically':'Failed'} · ${event.characters.toLocaleString()} chars`;
        if(event.type==='error'){if(event.cancelled)throw new DOMException(event.error,'AbortError');throw Error(event.error);}
        if(event.type==='done'){done=true;
          renderRecord(event.record);
          const unchanged=sameDraft(p);
          if(unchanged){
            $('messages').value=formatted(event.messages);$('tools').value=formatted(event.tools);
            await refreshDraft('next',`Agent turn complete (${event.iterations} rounds). The calls and results were added to the next draft.`);
            $('generation-status').textContent=`Agent turn complete · ${event.iterations}${event.error?' · '+event.error:''}`;
          }else{
            notice('The editor was changed while the agent ran. The full trajectory is saved in the local call log and the editor was not overwritten.','error');
            $('generation-status').textContent='The agent turn finished, but the editor had been changed; see the full trajectory in the local call log.';
          }
          loadHistory();showOutput();break;}
      }
    }
    if(!done&&!controller?.signal?.aborted)$('generation-status').textContent='The agent turn was interrupted; completed rounds are saved in the local call log.';
  }catch(e){$('generation-status').textContent=e.name==='AbortError'?'Agent turn stopped. Completed rounds are saved in the local call log.':'Agent turn failed: '+e.message;notice(e.message,'error');setTimeout(loadHistory,700);}
  finally{controller=null;setBusy(false);refreshAgentExports();}
}
const ATIF_RUN_STATUS = { completed: 'completed', iteration_limit: 'round limit reached', stopped: 'stopped', failed: 'failed', incomplete: 'partial records', running: 'running' };

function syncAtifButton() {
  const button = $('export-atif');
  button.disabled = busy || !agentExports.length;
  button.title = agentExports.length ? 'Choose an agent run and download ATIF JSON' : 'Export becomes available after at least one agent call';
}

async function refreshAgentExports() {
  const response = await slateFetch('/api/agent/exports');
  if (response.ok) agentExports = (await response.json()).runs;
  syncAtifButton();
}

function showAtifExport() {
  const list = $('atif-export-run');
  const formatter = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
  list.replaceChildren(...agentExports.map((run) => {
    const label = [formatter.format(new Date(run.created_at)), run.turns + '',
      ATIF_RUN_STATUS[run.status], run.title].filter(Boolean).join(' · ');
    const option = node('option', '', label);
    option.value = run.id;
    return option;
  }));
  $('atif-export-status').textContent = 'After export you can open it on the Trajectory page via “Local ATIF”.';
  $('atif-export-dialog').showModal();
}

async function downloadAtif() {
  const id = $('atif-export-run').value;
  const button = $('atif-export-download');
  const status = $('atif-export-status');
  button.disabled = true;
  try {
    const data = await api('/api/agent/export', { id });
    const file = new Blob([formatted(data) + '\n'], { type: 'application/json' });
    const href = URL.createObjectURL(file);
    const link = node('a');
    link.href = href;
    link.download = 'trajectory-' + id.slice(0, 8) + '.atif.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
    status.textContent = 'Exported ' + link.download + '. You can open it on the Trajectory page.';
  } catch(error) {
    status.textContent = 'Export failed: ' + error.message;
  } finally {
    button.disabled = false;
  }
}
async function adopt(){
  if(!activeRecord?.response?.choices?.length)return;
  try{const result=appendResponse(activeRecord,parseEditor('messages','array'));
    if(!result.changed){notice(result.reason);return;}
    $('messages').value=formatted(result.messages);$('adopt').disabled=true;$('adopt').textContent='Added to the history';
    await refreshDraft('next',result.reason);
  }catch(e){notice(e.message,'error');}
}
function openToolDialog(){
  try{const messages=parseEditor('messages','array');const answered=new Set(messages.filter(m=>m.role==='tool').map(m=>m.tool_call_id));
    const calls=messages.flatMap(m=>m.role==='assistant'?m.tool_calls||[]:[]).filter(call=>!answered.has(call.id));
    if(!calls.length)throw Error('No tool calls are waiting for results. Generate a tool call first, or edit messages yourself.');
    $('tool-call-id').replaceChildren();
    for(const item of calls){const opt=node('option','',`${item.function?.name||'tool'} · ${item.id||'no ID'}`);opt.value=item.id||'';$('tool-call-id').append(opt);}
    $('pending-tools').textContent=`${calls.length} call(s) still need results. Fill in the real tool result for each call ID; the site does not run commands.`;$('tool-dialog').showModal();
  }catch(e){notice(e.message,'error');}
}
function saveTool(){
  try{const messages=parseEditor('messages','array');const callId=$('tool-call-id').value;if(!callId)throw Error('The selected call has no ID, so it cannot be filled in');
    if(messages.some(m=>m.role==='tool'&&m.tool_call_id===callId))throw Error('This tool call ID already has a result and cannot be added again');
    messages.push({role:'tool',tool_call_id:callId,content:$('tool-result').value,_origin:'tool result filled in by the user'});
    $('messages').value=formatted(messages);$('tool-dialog').close();refreshDraft('next','Observation added to the messages; the slate now shows the draft of the next call.');
  }catch(e){notice(e.message,'error');}
}
async function loadHistory(){try{const data=await slateFetch('/api/history').then(r=>r.json());const list=$('history');list.replaceChildren();$('history-total').textContent=data.records.length;
  if(!data.records.length)list.append(node('p','empty','No calls yet'));
  for(const item of data.records){const b=node('button',item.id===activeRecord?.id?'active':'');b.type='button';const agentLabel=item.agent?` · agent round ${item.agent.iteration}/${item.agent.max_iterations}`:'';b.append(node('strong','',item.type==='compaction_draft'?'Compaction comparison draft':'Inference · '+(item.model||'')+agentLabel),node('span','',`${item.created_at?.slice(0,19).replace('T',' ')||''} · ${item.prompt_tokens??item.local_tokens??'—'} tokens`));b.addEventListener('click',async()=>{try{const r=await slateFetch('/api/record/'+item.id);if(!r.ok)throw Error('Failed to read the record');renderRecord(await r.json());}catch(e){notice(e.message,'error');}});list.append(b);}
}catch(e){notice('Failed to load the history: '+e.message,'error');}}
function renderComparison(record){
  const box=$('comparison');box.replaceChildren();
  if(record.submitted_call_id)box.append(node('p','meta',`Submitted in inference call #${record.submitted_call_id.slice(0,8)}; the call record above holds the actual API JSON from that time.`));
  for(const [name,input] of [['Before compaction · original trajectory',record.before],['After compaction · summary + kept originals',record.after]]){
    const panel=node('div');panel.append(node('strong','',name),node('div','meta',input.count==null?'API messages only; serialised tokens unknown':`${input.count.toLocaleString()} local rebuild tokens · ${((input.count/input.context_window)*100).toFixed(3)}% of the window`),node('pre','',input.prompt||formatted({messages:input.request_messages,tools:input.request_tools})));box.append(panel);
  }
}
function prepareCompaction(){try{
  if(!activeRecord||activeRecord.type!=='inference')throw Error('First choose an inference call as the pre-compaction trajectory.');
  const original=activeRecord.input_with_local_origins||[];
  const system=original.filter(m=>m.role==='system').map(m=>({...m,_origin:'original system prompt kept after compaction'}));
  const recent=original.filter(m=>m.role!=='system').slice(-2).map(m=>({...m,_origin:'Original kept after compaction · '+(m._origin||m.role)}));
  const summary={role:'user',content:'[Compaction summary draft: summarise the earlier trajectory accurately here, and do not present tool calls that never happened as facts.]',_origin:'user-written compaction summary'};
  $('messages').value=formatted([...system,summary,...recent]);
  notice('A “summary + last two originals” draft is ready. Edit the summary, save the comparison, then run the next inference.');
}catch(e){notice(e.message,'error');}}
async function compare(){try{if(!activeRecord||activeRecord.type!=='inference')throw Error('First choose an inference call from the local call log below as the pre-compaction snapshot.');
  const p=payload();const record=await api('/api/compaction',{model:p.model,before_record_id:activeRecord.id,after:p.messages,tools:p.tools,thinking:p.thinking,effort:p.effort});pendingCompaction={id:record.id,signature:JSON.stringify([p.model,p.messages,p.tools,p.thinking,p.effort])};renderComparison(record);notice('Compaction comparison draft saved. When you continue generating, the new request will be linked to this draft and the messages actually submitted.','good');loadHistory();
}catch(e){notice(e.message,'error');}}
function addUser(){try{const messages=parseEditor('messages','array');messages.push({role:'user',content:$('new-user-text').value,_origin:'user input'});$('messages').value=formatted(messages);$('user-dialog').close();$('new-user-text').value='';refreshDraft('next','User message added to the history; the slate now shows the draft of the next call.');}catch(e){notice(e.message,'error');}}
function setPrefix(){try{const messages=parseEditor('messages','array');const text=$('free-prefix').value;
  if(!text)throw Error('Enter the text to continue first');
  const last=messages.at(-1);
  if(last?.role==='assistant'&&last.prefix){last.content=text;last._origin='unfinished prefix edited by the user';}
  else{if(last?.role!=='user')throw Error('Before a free continuation, make the last message a user message, or edit the JSON directly');messages.push({role:'assistant',content:text,prefix:true,_origin:'unfinished prefix edited by the user'});}
  $('messages').value=formatted(messages);$('thinking').value='false';refreshDraft('next','Unfinished assistant prefix set; the next call goes through DeepSeek Beta.');
}catch(e){notice(e.message,'error');}}

function updateToolLabel() {
  const count = parseEditor('tools','array').length;
  const mode = browserTools.toolPreferences().mode === 'manual' ? 'manual' : 'auto';
  $('tool-list').textContent = 'Tools ' + count + ' · ' + mode;
}

function setTools(tools) {
  $('tools').value = formatted(tools);
  updateToolLabel();
}

async function configureTools() {
  try {
    const current = parseEditor('tools','array');
    const selected = current.map(tool=>tool?.function?.name).filter(name=>browserTools.isBrowserTool(name));
    const prefs = await browserTools.openToolPreferences(selected);
    if (!prefs) return;
    setTools([...browserTools.selectedToolDefinitions(prefs.enabled),
      ...current.filter(tool=>!browserTools.isBrowserTool(tool?.function?.name))]);
    if (!chatModelOption && !imported) await refreshDraft('draft','Tool settings applied.');
  } catch (error) {
    notice(error.message,'error');
  }
}

function leaveChatPreview() {
  if (!chatModelOption) return;
  chatModelOption.remove();
  chatModelOption = null;
  $('model').value = modelCatalog[0].id;
  chooseModel();
  $('view-mode').value = localStorage.getItem('trajectory-view-mode') || 'tokens';
}

async function openChatDraft() {
  const url = new URL(location.href);
  const route = url.searchParams.get('from');
  if (route !== 'chat' && route !== 'mulit') return false;
  const source = route === 'mulit' ? 'Mulit call input' : 'Chat current path';
  url.searchParams.delete('from');
  history.replaceState(null,'',url);
  try {
    const draft = JSON.parse(sessionStorage.getItem(browserTools.SLATE_HANDOFF_KEY) || 'null');
    if (!draft || !Array.isArray(draft.messages) || !draft.messages.length || typeof draft.model !== 'string') return false;
    sessionStorage.removeItem(browserTools.SLATE_HANDOFF_KEY);
    $('messages').value = formatted(draft.messages);
    setTools(Array.isArray(draft.tools) ? draft.tools : []);
    const connected = modelCatalog.find(m => !m.reconstruction && m.provider === draft.provider && m.api_model === draft.model);
    if (connected) {
      chooseModel(connected.id);
      if (['low','high','max'].includes(draft.effort)) { $('thinking').value = 'true'; $('effort').value = draft.effort; }
      await refreshDraft('draft','Opened ' + source + ' with ' + connected.label + '; edit the messages and generate again here.');
    } else if (draft.provider === 'deepseek' && draft.model === 'deepseek-flash') {
      $('thinking').value = String(draft.effort !== 'none');
      $('effort').value = ['low','high','max'].includes(draft.effort) ? draft.effort : 'high';
      await refreshDraft('draft','Opened ' + source + '; you can keep inspecting or editing this slate.');
    } else {
      chatModelOption = node('option','',draft.model + ' · ' + source);
      chatModelOption.value = 'chat-preview';
      chatModelOption.disabled = true;
      $('model').append(chatModelOption);
      $('model').value = chatModelOption.value;
      $('model-description').textContent = source + ' · ' + draft.model;
      $('format-source').hidden = true;
      $('prefix-helper').hidden = true;
      renderInput({ count: null, counts: {}, context_window: 1, model_format: draft.model, evidence:'draft_only',
        api_request: { model: draft.model, messages: draft.messages, tools: draft.tools || [] } });
      $('slab-title').textContent = source;
      $('input-scope').textContent = 'The local draft at the time it was opened. Switch to a slate model in the model menu to rebuild it.';
      $('evidence-boundary').textContent = 'This model’s input is shown as structured messages.';
      setBusy(false);
      notice('Opened ' + source + ' as a JSON draft.');
    }
    return true;
  } catch (error) {
    notice(source + ' failed to open: '+error.message,'error');
    return false;
  }
}

async function loadCatalog(){
  const result=await slateFetch('/api/models').then(r=>r.json());modelCatalog=result.models||[];
  const groups=[['Token-level reference',modelCatalog.filter(m=>m.reconstruction)],['Your connections · API JSON',modelCatalog.filter(m=>!m.reconstruction)]];
  $('model').querySelectorAll('optgroup').forEach(g=>g.remove());
  for(const [label,list] of groups){if(!list.length)continue;const optgroup=node('optgroup');optgroup.label=label;
    for(const m of list){const option=node('option','',`${m.label}${m.reconstruction?' · official reference tokens':''}${m.listed===false?' · currently unavailable':''}`);option.value=m.id;option.disabled=!m.configured||m.listed===false;optgroup.append(option);}
    $('model').append(optgroup);}
  return result;
}

async function initialize(){
  try{browserTools=await slateTools;const result=await loadCatalog();
    chooseModel(localStorage.getItem('trajectory-model')||result.default);
    addEventListener('llm-connections-change',async()=>{const keep=$('model').value;await loadCatalog();if(modelCatalog.some(m=>m.id===keep))$('model').value=keep;else{chooseModel(result.default);if(!busy)showPreview();}});
    $('model').addEventListener('change',()=>{chatModelOption?.remove();chatModelOption=null;setBusy(false);chooseModel();activeRecord=null;showPreview();});
  }catch(e){notice('Failed to load the model catalogue: '+e.message,'error');return;}
  $('sample-chat').onclick=()=>{sampleChat();showPreview();};$('sample-agent').onclick=()=>{sampleAgent();showPreview();};$('new-session').onclick=()=>{sampleChat();showPreview();};$('preview').onclick=showPreview;$('one-token').onclick=invokeOne;$('generate').onclick=invokeStream;$('agent-run').onclick=invokeAgent;$('stop').onclick=()=>controller?.abort();
  $('export-atif').onclick=showAtifExport;$('atif-export-download').onclick=downloadAtif;
  $('tool-list').onclick=configureTools;
  $('tools').addEventListener('input',()=>{try{updateToolLabel();}catch{}});
  $('adopt').onclick=adopt;$('add-user').onclick=()=>{$('user-dialog').showModal();};$('save-user').onclick=addUser;$('add-tool').onclick=openToolDialog;$('save-tool').onclick=saveTool;$('prepare-compaction').onclick=prepareCompaction;$('compare').onclick=compare;$('set-prefix').onclick=setPrefix;
  $('edit-selection').onclick=openEdit;$('save-edit').onclick=saveEdit;
  $('template-reference-open').onclick=openTemplateReference;
  $('view-mode').value=localStorage.getItem('trajectory-view-mode')||'tokens';
  $('view-mode').onchange=()=>{localStorage.setItem('trajectory-view-mode',$('view-mode').value);renderStoneMode();};
  const font=Number(localStorage.getItem('trajectory-font-size'))||13;$('font-size').value=String(Math.max(10,Math.min(22,font)));
  function updateFont(){const value=$('font-size').value;$('token-card').style.setProperty('--slab-font',value+'px');$('font-size-value').textContent=value;localStorage.setItem('trajectory-font-size',value);}
  $('font-size').oninput=updateFont;updateFont();
  new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting)&&!imported&&$('view-mode').value==='tokens')appendMoreTokens();},{rootMargin:'800px'}).observe($('load-sentinel'));
  $('import-open').onclick=()=>{$('import-status').textContent='';$('import-dialog').showModal();};
  $('local-import').onchange=()=>importLocal($('local-import').files[0]);
  $('exit-import').onclick=()=>{imported=null;chooseModel();showPreview();};
  $('messages').addEventListener('input',()=>renderTrajectory());
  sampleChat();loadHistory();refreshAgentExports();
  if (!await openChatDraft()) await showPreview();
}
initialize();
