'use strict';
(async () => {
async function request(path,data,method=data?'POST':'GET',signal){
  const response=await fetch('/api/v1/'+path,{
    method,signal,headers:data?{'Content-Type':'application/json'}:{},
    body:data?JSON.stringify(data):undefined
  });
  const result=await response.json();
  if(!response.ok)throw Error(result.error?.message||'接口请求失败');
  return result;
}
const boot=await request('catalog');
const useGLM=boot.mode==='glm';
if(!useGLM||boot.strategy!=='two-stage')throw Error('需要两阶段 GLM 服务。');
const references=await Promise.all(boot.categories.map(c=>request('categories/'+c.key+'/reference')));
const presets={types:boot.categories,inventory:{firewall:boot.defaultFields}};
const resourcePaths=Object.fromEntries(boot.categories.map(c=>[c.key,c.path]));
const firewallSamples=Object.fromEntries(boot.categories.map((c,i)=>[c.key,{
  ...c,values:new Map(),rows:references[i].rows
}]));
const examples=Object.fromEntries(boot.categories.map(c=>[c.key,firewallSamples[c.key].rows.map(r=>[r.raw])]));

function sampleCoverage(sample,fields){return '共 '+fields.length+' 个字段';}

function createWorkspace(){
  const config={model:boot.model,port:boot.modelPort,timeout:boot.timeoutMs/1000,temperature:0,tokens:8192,batch:4,workers:2};
  const categories=presets.types.map(c=>({...c,source:c.key,count:examples[c.key].length}));
  const definitions=new Map([['firewall',boot.fields]]);
  // 内置日志按类别共享，单独上传和自定义的日志保留独立配置。
  const inventoryKey=c=>Object.hasOwn(presets.inventory,c.family)?c.family:c.key;
  const fieldsFor=c=>definitions.get(inventoryKey(c));

  const getCategory=key=>categories.find(c=>c.key===key);
  const fileName=key=>firewallSamples[key]?.file??key.replaceAll('_','-')+'.log';
  const content=key=>examples[key].map(row=>row[0]).join('\n');

  function catalog(){
    return {
      categories:categories.map(c=>({...c,poi:fieldsFor(c).length})),
      settings:{...config},history:[]

    };
  }

  async function api(path,data){
    const [action,id]=path.split('/');
    switch(action){
      case 'catalog':return catalog();
      case 'category':{
        const c=getCategory(id);

        const fields=fieldsFor(c);
        const originalFields=presets.inventory[c.family]||[];
        return {fields,originalFields,source:c.source,sample:null,upload:null};
      }


      case 'fields':{
        if(id)return {fields:fieldsFor(getCategory(id))};
        if(data.fields.length>256)throw Error('最多可配置 256 个字段。');
        if(inventoryKey(getCategory(data.category))==='firewall')data.fields=(await request('fields',{fields:data.fields},'PUT')).fields;
        definitions.set(inventoryKey(getCategory(data.category)),data.fields);
        return {fields:data.fields,edited:true};
      }

      default:throw Error('未知操作。');
    }
  }
  return {api,content,fileName,fieldsFor};
}

'use strict';

const $ = id => document.getElementById(id);
const dialog = $('dialog');
const raw = $('raw');
const icons = {
  chart:'M10.5 3a9 9 0 1 0 10.5 10.5H10.5ZM14 2.5V10h7.5A9 9 0 0 0 14 2.5Z',
  spark:'m9 2 1.9 5.8L17 10l-6.1 2.1L9 18l-2-5.9L1 10l6-2.2zM18 13l1.1 3.6L23 18l-3.9 1.3L18 23l-1.3-3.7L13 18l3.7-1.4z',
  bell:'M5 16.5h14l-1.5-3v-4a5.5 5.5 0 0 0-11 0v4L5 16.5ZM10 19.5a2.2 2.2 0 0 0 4 0M12 2v2',
  warn:'M10.6 4a1.6 1.6 0 0 1 2.8 0l8 14a1.6 1.6 0 0 1-1.4 2.4H4A1.6 1.6 0 0 1 2.6 18ZM12 9v4.5m0 3v.15',
  rocket:'M9 15l-4-1 1-4 4-1q4-7 11-6 0 7-6 11l-1 4-4 1-1-4M9 15l-4 4m-2 2 3-1-2-2zM14 9a1.4 1.4 0 1 0 2.8 0A1.4 1.4 0 1 0 14 9Z',

  database:'M3 6a9 3.5 0 1 0 18 0 9 3.5 0 1 0-18 0v12a9 3.5 0 0 0 18 0V6M3 12a9 3.5 0 0 0 18 0',
  shield:'M12 2 3.5 5.5V11c0 5.4 4.1 9 8.5 11 4.4-2 8.5-5.6 8.5-11V5.5L12 2ZM8.5 12l2.4 2.4 4.9-5',
  server:'M3 4h18v6H3zM3 14h18v6H3zM7 7h.5m-.5 10h.5',
  globe:'M2 12h20M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20Zm0 0C6.5 7 6.5 17 12 22c5.5-5 5.5-15 0-20Z',
  help:'M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20ZM9 9a3 3 0 1 1 4.6 2.53c-1.07.6-1.6 1.13-1.6 2.47m0 3v.1',
  plus:'M12 5v14M5 12h14', x:'M6 6l12 12M6 18 18 6',
  search:'M20.5 20.5 16 16M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0Z',
  folder:'M2.5 6a2 2 0 0 1 2-2H9l2 2h8.5a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2V6ZM3 9h18',
  right:'m9 6 6 6-6 6', left:'m15 6-6 6 6 6', down:'m6 9 6 6 6-6',
  file:'M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM13 2v7h7M8 13h8M8 17h6',
  monitor:'M4 4h16q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V6q0-2 2-2ZM12 17v4m-4 0h8',
  sidebar:'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM9 4v16',
  grid:'M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z',
  history:'M3 5v5h5M3.3 10A9 9 0 1 1 5 17M12 7v5l3 2',
  cpu:'M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3ZM8.5 8.5h7v7h-7ZM9 1v3m6-3v3m-6 16v3m6-3v3M1 9h3m-3 6h3m16-6h3m-3 6h3',
  settings:'M9.7 3.3 10.3 2h3.4l.6 1.3.6 1.5 2 .9 1.6-.6 1.2-.4 2 3-1.1 1.2-1 1.4.2 2.3 1.2 1.3.9 1.1-1.8 3.1-1.6-.3-1.6-.4-2 .9-.6 1.6-.6 1.4h-3.4l-.6-1.4-.6-1.6-2-.9-1.6.4-1.6.3L2.1 15l.9-1.1 1.2-1.3.2-2.3-1-1.4-1.1-1.2 2-3 1.2.4 1.6.6 2-.9zM15.4 11.8a3.4 3.4 0 1 1-6.8 0 3.4 3.4 0 0 1 6.8 0Z',
  play:'M6.5 4.6A1 1 0 0 1 8 3.7l12 7.4a1 1 0 0 1 0 1.8L8 20.3a1 1 0 0 1-1.5-.9Z',
  terminal:'m4 6 6 6-6 6m9 0h7', upload:'M12 16V3m-5 5 5-5 5 5M4 14v5q0 2 2 2h12q2 0 2-2v-5',
  expand:'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  reset:'M3 10a9 9 0 1 1 1.8 8M3 4v6h6', trash:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  braces:'M9 3H7a2 2 0 0 0-2 2v4c0 2-1 3-3 3 2 0 3 1 3 3v4a2 2 0 0 0 2 2h2M15 3h2a2 2 0 0 1 2 2v4c0 2 1 3 3 3-2 0-3 1-3 3v4a2 2 0 0 1-2 2h-2',
  edit:'M14 5l5 5M4 20l5-1L21 7a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0L5 15z',
  'arrow-left':'M20 12H4m7-7-7 7 7 7', 'arrow-right':'M4 12h16m-7-7 7 7-7 7',
  results:'M6 3h12a2 2 0 0 1 2 2v14q0 2-2 2H6q-2 0-2-2V5q0-2 2-2ZM8 8h8M8 12h5M8 16h7',
  copy:'M10 8h9q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2v-9q0-2 2-2ZM16 5V4q0-2-2-2H5Q3 2 3 4v10q0 2 2 2h.3',
  download:'M12 3v12m-5-5 5 5 5-5M3 15v4q0 2 2 2h14q2 0 2-2v-4',
  stop:'M5 5h14v14H5Z', loader:'M21 12a9 9 0 1 1-9-9',
  check:'m4 12 5 5L20 6', layers:'m12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5',
  list:'M8 6h13M8 12h13M8 18h13M3 6h.2M3 12h.2M3 18h.2',
  box:'m3 7 9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10',
  addfile:'M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM13 2v7h7m-8 3v6m-3-3h6',
};
function icon(name) {
  return '<svg aria-hidden="true" class="ico" viewBox="0 0 24 24"><path d="'+icons[name]+'"/></svg>';
}
function uploadFieldTools(){
  const sources=state.catalog.categories.filter(c=>c.key!==state.key&&c.poi>0);
  const preview=raw.value.split('\n').filter(line=>line.trim()).slice(0,3).map(line=>line.slice(0,1200)+(line.length>1200?'…':'')).join('\n');
  return '<div class="upload-field-tools">'+
    (preview?'<details class="upload-example"><summary>预览日志 · 共 '+measurement(state.lineCount)+'</summary><pre class="raw-full">'+esc(preview)+'</pre></details>':'')+
    '<div class="reuse"><select id="poi-source" aria-label="选择要复制 POI 的日志"><option value="">从已有日志复制 POI</option>'+
    sources.map(c=>'<option value="'+esc(c.key)+'">'+esc(c.name)+' · '+c.poi+' 个字段</option>').join('')+
    '</select><button class="outline" data-action="copy-poi" disabled>'+icon('copy')+'复制字段</button></div></div>';
}
async function copyFields(button){
  const select=$('poi-source');
  if(!select?.value)return;
  const source=select.value;
  button.disabled=true;
  try{
    const {fields}=await api('fields/'+encodeURIComponent(source));
    if($('poi-source')!==select||source!==select.value)return;
    if(!fields.length)throw new Error('来源日志暂无 POI 字段');
    const existing=new Set(state.editFields.map(f=>f.name.trim()));
    const additions=fields.filter(f=>!existing.has(f.name));
    const kept=state.editFields.filter(f=>f.name.trim()||f.description.trim());
    if(kept.length+additions.length>256)throw new Error('合并后超过 256 个字段，请先精简字段');
    state.editFields=kept.concat(additions);
    $('field-filter').value='';drawFields();
    toast('已添加 '+additions.length+' 个字段，同名字段保留当前定义。保存后生效。');
  }finally{button.disabled=!select.value;}
}
function showEditor(index,add) {
  state.editFields=state.data.fields.map(f=>({...f}));
  if(add||!state.editFields.length) {
    index=state.editFields.length;state.editFields.push({name:'',description:''});
  }
  openDialog((state.data.upload&&!state.data.fields.length?'配置':'编辑')+' POI 字段 <span class="count" id="edit-count"></span><span class="result-file">'+esc(categoriesById(state.key).name)+'</span>',
    '<div class="modal-tools"><label class="search">'+icon('search')+'<input id="field-filter" aria-label="搜索字段" type="search" placeholder="搜索字段名或含义"></label>'+
    '<div class="tools"><button class="tool accent" data-action="import-poi" title="载入当前日志样本配套的字段，替换编辑中的列表，保存后生效。">'+icon('upload')+'导入示例 POI</button><button class="tool" data-action="export-poi">'+icon('download')+'导出</button></div></div>'+
    (state.data.upload?uploadFieldTools():'')+
    '<div class="modal-body field-editor" id="edit-list"></div><div class="edit-actions"><button class="tool accent" data-action="new-field">'+icon('plus')+'添加字段</button>'+
    '<div class="tools">'+(state.data.originalFields.length?'<button class="tool" data-action="reset-poi">'+icon('reset')+'恢复预设</button>':'')+'<button class="tool" data-action="clear-poi">'+icon('trash')+'清空字段</button></div></div>'+
    '<p id="field-error" class="form-error" hidden></p>'+footer('保存字段','save-fields','<span class="muted" id="field-hint"></span>'),'wide','edit');
  if($('poi-source'))$('poi-source').onchange=e=>{dialog.querySelector('[data-action=copy-poi]').disabled=!e.target.value;};
  $('field-filter').oninput=()=>drawFields();
  $('edit-list').oninput=e=>{
    const el=e.target;
    if(el.dataset.field)state.editFields[Number(el.dataset.row)][el.dataset.field]=el.value;
    el.closest('.edit-row')?.classList.remove('bad');show('field-error',false);
  };
  drawFields(index);
}
function drawFields(focusIndex) {
  const q=$('field-filter').value.toLowerCase().trim();
  const fields=state.editFields;
  $('edit-count').textContent=fields.length;
  $('field-hint').textContent=fields.length?(state.data.upload?'可点击上方「导入示例 POI」载入配套字段':'同类日志共享'):'保存后将清空'+(state.data.upload?'当前日志':'同类日志')+'的 POI 字段';
  $('edit-list').innerHTML='<div class="edit-row head"><span>字段名</span><span>字段含义</span><span></span></div>'+
    (fields.map((f,i)=>{
      if(!(f.name+' '+f.description).toLowerCase().includes(q))return '';
      return '<div class="edit-row" id="field-row-'+i+'"><input aria-label="字段名 '+(i+1)+'" data-field="name" data-row="'+i+
        '" spellcheck="false" placeholder="如 user" maxlength="120" value="'+esc(f.name)+'">'+
        '<textarea data-field="description" data-row="'+i+'" rows="1" maxlength="3000" aria-label="字段含义 '+(i+1)+
        '" placeholder="说明需要提取的值及含义">'+esc(f.description)+'</textarea>'+smallButton('remove-field','trash','删除字段 '+(i+1),'data-index="'+i+'"')+'</div>';
    }).join('')||'<div class="empty">'+(q?'没有匹配的字段':'请添加字段或导入示例 POI')+'</div>');
  show('field-error',false);
  if(focusIndex!==undefined){
    const row=$('field-row-'+focusIndex);
    row?.scrollIntoView({block:'center'});row?.querySelector('input').focus({preventScroll:true});
  }
}
async function saveFields(){
  const names=new Set(), bad=[];
  const fields=state.editFields.map((f,i)=>{
    const name=f.name.trim(),description=f.description.trim();
    if(!name||!description||names.has(name)||['__proto__','constructor','prototype'].includes(name))bad.push(i);
    names.add(name);return {name,description};
  });
  if(bad.length) {
    $('field-filter').value='';drawFields(bad[0]);
    bad.forEach(i=>$('field-row-'+i).classList.add('bad'));
    $('field-error').textContent='请补全字段名和含义，并移除重复或保留字段名。';
    show('field-error',true);return;
  }
  const key=state.key;
  const saved=await api('fields',{category:key,fields});
  if(key!==state.key)return;
  Object.assign(state.data,saved);
  for(const c of state.catalog.categories)c.poi=workspace.fieldsFor(c).length;
  closeDialog();renderCatalog();renderFields();renderResult();renderSection();toast(fields.length?'已保存 '+fields.length+' 个 POI 字段':'已清空 POI，请配置后再运行');
}
function settings() {
  openDialog('模型配置','<div class="modal-body"><p class="modal-info">本地模型 · '+esc(boot.model)+'</p>'+
    '<p>模型端口 '+esc(boot.modelPort)+'　单次超时 '+esc(boot.timeoutMs/1000)+' 秒　并发上限 2</p>'+
    '<p>先从日志生成模板，再根据 POI 定义和样例值生成映射。每批最多 4 条日志，温度 0，输出上限 8192 Token。</p>'+
    '<p>预览、验证和复用均不调用模型。连接由服务端配置。</p></div>'+
    '<div class="modal-foot"><button class="primary" data-action="close">关闭</button></div>','','settings');
}

async function replaceInput(){
  const picker=document.createElement('input');
  picker.type='file';picker.accept='.log,.txt,.csv,text/plain';
  picker.onchange=async()=>{
    const file=picker.files[0];
    if(!file)return;
    try{
      if(file.size>boot.limits.sampleBytes)throw Error('日志样例请控制在 2 MiB 以内。');
      const value=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
      setText(value,file.name);renderResult();
    }catch(e){failure(e);}
  };
  picker.click();
}

function demoFields(){
  if(state.page==='wizard')return state.data.originalFields.map(f=>({...f}));
  const source=presets.types.find(c=>c.key===(state.inputSource||state.data.source));
  return presets.inventory[source.family].map(f=>({...f}));
}
function importDemoFields(){
  state.editFields=demoFields();
  $('field-filter').value='';drawFields();
  toast('已载入配套的 '+state.editFields.length+' 个字段，保存后生效。');
}
function humanIssue(message){
  const map={
    'Template needs a variable placeholder and meaningful literal anchors':'模板缺少规范占位符或固定文本',
    'Assigned template does not match preprocessed content':'模板未匹配整条预处理正文',
    'Evidence keys differ from non-null parameters':'原文证据与有值字段不完全对应',
    'Values must be strings or null':'部分字段类型不符合字符串或 null 的要求',
    'POI key set differs from inventory':'输出字段与 POI 定义不一致'
  };
  return map[message]||message.replace('Evidence is not from the same raw record/defaults: ','证据未在本条原文或默认值中找到 · ');
}
function renderValue(value) {
  if(value===undefined)return '<code class="none">未返回</code>';
  if(value===null)return '<code class="none">null</code>';
  return '<code>'+esc(typeof value==='string'?value:JSON.stringify(value))+'</code>';
}
function fieldInfo(row, key, result) {
  const v=Object.hasOwn(row.parameters,key)?row.parameters[key]:undefined;
  const quote=Object.hasOwn(row.evidence,key)?row.evidence[key]:null;
  let origin='未赋值',kind='';
  if(v===undefined){origin='未返回';kind='missing';}
  else if(v!==null) {
    if(key==='rule_key'&&quote){
      origin='组合值';kind='convert';
    }else if(typeof quote!=='string'||!quote){origin='缺少证据';kind='missing';}
    else if(!row.raw.includes(quote)){
      if(Object.values(result.defaults||{}).includes(quote))origin='默认值';
      else{origin='待核对';kind='missing';}
    }else if(typeof v==='string'&&v!==''&&quote.includes(v)){origin='原文取值';kind='direct';}
    else{origin='非原文值';kind='convert';}
  }
  return {v,quote,origin,kind};
}
function detailsTable(result,row,full){
  const definitions=new Map(result.fields.map(f=>[f.name,f.description]));
  const keys=[...new Set([...definitions.keys(),...Object.keys(row.parameters)])];
  const valued=keys.filter(k=>Object.hasOwn(row.parameters,k)&&row.parameters[k]!==null);
  const all=full?state.fullAll:state.allFields;
  let included=all?keys:valued;
  const count=included.length;
  if(!full)included=included.slice(0,6);
  return '<div class="field-title"><div class="sub-label">字段与参数 <span class="muted">'+valued.length+' 个有值 / '+keys.length+' 个字段</span></div>'+
    '<label><input type="checkbox" data-toggle="nulls" '+(all?'checked':'')+'>显示空值</label></div>'+
    (included.length?'<div class="param-table"><div class="param-line result-head"><span>POI 字段</span><span>参数值</span><span>取值来源</span><span>原文依据</span></div>'+
      included.map(k=>{
        const {v,quote,kind,origin}=fieldInfo(row,k,result);
        const label=definitions.get(k)||'字段库中未定义';
        const note=origin==='组合值'?'。该值由策略标识和规则编号以 / 连接。':
          kind==='convert'?'。参数与引用文字不同，请结合字段定义核对语义或格式转换。':'';
        return '<button class="param-line" data-action="field-detail" aria-expanded="false" title="展开字段定义和原文依据"><span class="name"><code>'+esc(k)+'</code></span><span class="value">'+
          renderValue(v)+'</span><span><span class="origin '+kind+'">'+origin+'</span></span><span class="quote"><code>'+
          esc(quote??'—')+'</code>'+icon('right')+'</span></button><div class="field-detail" hidden><span><b>字段定义　</b>'+esc(label)+
          '</span><span><b>取值来源　</b>'+origin+'　'+(quote?'示例引用 '+esc(quote):'没有对应的原文引用')+note+'</span></div>';
      }).join('')+'</div>':'<div class="empty">没有非空参数，可勾选“显示空值”查看全部字段。</div>')+
    (count>included.length?'<button class="more" data-action="full">查看全部字段与原文依据 '+icon('arrow-right')+'</button>':'');
}
function navControls(index,count,full) {
  const n=full?state.matches.indexOf(index):index;
  return '<div class="navigator">'+smallButton('prev','left','上一条',n<=0?'disabled':'')+
    (full?'<input type="number" aria-label="跳至第几条" id="jump" value="'+(n+1)+'" min="1" max="'+count+'">':
      '<span class="index">第 '+(n+1)+' 条</span>')+
    '<span class="index"><span class="slash">/</span> '+count+'</span>'+
    smallButton('next','right','下一条',n>=count-1?'disabled':'')+'</div>';
}
// Match one preprocessed log line. Only the template's <*> tokens are variable.
// Display the pattern as text without running arbitrary templates against the logs.
function templateRegex(template){
  if(typeof template!=='string'||!template.trim())return null;
  const literal=part=>part.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&')
    .replaceAll('\t','\\t').replaceAll('\r','\\r').replaceAll('\n','\\n');
  return '^'+template.split('<*>').map(literal).join('(.*?)')+'$';
}
function rowWithRegex(row){
  return {...row,template_regex:row.template_regex??templateRegex(row.template)};
}
function renderRegex(row){
  const pattern=row.template_regex??templateRegex(row.template);
  const label='<span class="regex-label"><span aria-hidden="true">.*</span>正则表达式</span>';
  if(!pattern)return '<div class="regex-block unavailable">'+label+'<span>缺少模板，无法生成正则</span></div>';
  const count=row.template_regex?(pattern.match(/\(\?<\w+>/g)||[]).length:row.template.split('<*>').length-1;
  const code=esc(pattern).replaceAll('(.*?)','<em>(.*?)</em>');
  return '<section class="regex-block" aria-label="模板对应的正则表达式">'+
    '<div class="regex-heading">'+label+
    '<span class="regex-scope">'+(row.template_regex?'日志原文 · ':'预处理正文 · ')+
    (count?count+' 个捕获组':'固定文本')+'</span>'+
    '<button class="mini" data-action="copy-regex" aria-label="复制正则表达式">'+icon('copy')+'复制正则</button></div>'+
    '<pre><code>'+code+'</code></pre></section>';
}
function renderRow(result,index,full=false){
  const row=result.rows[index];
  if(!row)return '<div class="empty">'+icon('results')+'暂无可展示的逐行结果</div>';
  const issues=row.issues||[];
  const summary='<div class="sub-label">解析模板 '+(row.source==='glm'?tip('GLM'):'')+
    (row.corrections?.length?tip('已规范化 '+row.corrections.length+' 项','info'):'')+(issues.length?tip('需核对','warn'):'')+'</div>';
  const template=esc(row.template||'未返回模板').replaceAll('&lt;*&gt;','<em>&lt;*&gt;</em>');
  return '<div class="result-body">'+
    (full?'<div class="summary-lane"><span class="sub-label">原始日志 <span class="muted">'+(row.historical?'历史样例 · '+esc(row.file)+' · 第 '+row.sourceLine:(result.meta.sample?'样本第 ':'输入第 ')+row.line)+' 行</span></span>'+
      '<button class="mini" data-action="copy-raw">'+icon('copy')+'复制原文</button></div><pre class="raw-full" id="raw-detail">'+esc(row.raw)+'</pre>':'')+
    '<div class="result-headline">'+summary+(full?'':navControls(index,result.rows.length,false))+'</div>'+
    (issues.length?'<div class="issues">'+esc(issues.map(humanIssue).join(' · '))+'</div>':'')+
    '<div class="template"><pre>'+template+'</pre>'+smallButton('copy-template','copy','复制模板',row.template?'':'disabled')+'</div>'+
    renderRegex(row)+
    detailsTable(result,row,full)+
    (full?'<details class="details-json"><summary>查看本条 JSON</summary><pre class="raw-full">'+esc(JSON.stringify(rowWithRegex(row),null,2))+'</pre></details>':'')+'</div>';
}
function renderResult(){
  const r=state.result;
  const ok=sameInput(r);
  const active=state.active?.category===state.key;
  const previous=!ok||(state.lastTask?.category===state.key&&state.lastTask.id!==r?.meta.id);
  const title=previous?'上次结果':r?.meta.sample?'':r?.meta.status==='complete'?'解析完成':'部分结果';
  const ready=r&&r.rows.length;
  $('result-step').textContent=active?'解析中':ready?(ok?title:'上次结果'):'待解析';
  const row=ok?r.rows[state.line]:null;
  $('editor').classList.toggle('has-result',!!row&&!active&&!raw.classList.contains('large'));
  if(row&&!active){
    const number=r.meta.sample?state.line+1:row.line;
    let n=0;
    const position=raw.value.split('\n').findIndex(line=>line.trim()&&++n===number);
    $('editor').style.setProperty('--row',Math.max(position,0));
    if(document.activeElement!==raw&&position>=0){
      const height=parseFloat(getComputedStyle(raw).lineHeight);
      const top=height*position+parseFloat(getComputedStyle(raw).paddingTop);
      if(raw.clientHeight&&(top<raw.scrollTop||top+height>raw.scrollTop+raw.clientHeight)){
        raw.scrollTop=Math.max(0,top-(raw.clientHeight-height)/2);
        syncEditor();
      }
    }
  }
  const summary=ready&&ok&&!active?'<span class="result-meta">'+(r.meta.sample?measurement(r.rows.length):
    '<progress aria-label="当前结果处理进度" max="'+r.meta.total+'" value="'+r.meta.done+'"></progress>已处理 '+fmt(r.meta.done)+' / '+measurement(r.meta.total))+
    ' · '+new Set(r.rows.map(row=>row.template).filter(Boolean)).size+' 个模板</span>':'';
  $('result-panel').innerHTML='<div class="panel-head"><div class="result-label"><h2>'+icon('results')+'解析结果</h2>'+
    (active?tip('解析中','info'):r?tip(title,'info'):'')+summary+
    '</div><div class="tools">'+(ready&&!active?'<button class="mini" data-action="export-result">'+icon('download')+'导出 JSON</button><span class="separator"></span><button class="outline" data-action="full">'+icon('expand')+(ok?'查看完整结果':'查看上次结果')+'</button>':'')+'</div></div>'+
    (ready&&ok&&!active?renderRow(r,state.line):
      (active?'<div class="empty">'+icon('results')+'<span>正在生成模板并对齐 POI…</span></div>':
      '<div class="empty">'+icon('results')+'<span>'+(r&&!ok?'当前输入或 POI 已改变。可查看上次结果，或重新解析。':'选择日志并配置 POI 后，即可开始解析。')+'</span>'+
      '</div>'));
}
function sampleSource(meta){
  return esc(meta.file)+(meta.historicalCount?' 及 '+fmt(meta.historicalCount)+' 条历史样例':'');
}
function showFull(result,index=0) {
  state.selected=result;state.fullAll=true;
  const heading=result.meta.done<result.meta.total?'部分解析结果':'完整解析结果';
  openDialog(heading+' '+tip(result.meta.title)+'<span class="result-file">'+sampleSource(result.meta)+' · '+esc(result.meta.model)+' · '+result.meta.done+' / '+measurement(result.meta.total)+'</span>',
    '<div class="modal-tools"><label class="search">'+icon('search')+'<input type="search" id="result-search" aria-label="搜索解析结果" placeholder="搜索原始日志、模板或参数"></label>'+
    '<div class="tools"><div id="full-nav"></div><button class="outline" data-action="export-result">'+icon('download')+'导出 JSON</button></div></div>'+
    '<div class="modal-body full-body"><aside id="result-lines" aria-label="日志列表"></aside><section class="detail-scroll" id="full-detail"></section></div>','full','result');
  $('result-search').oninput=()=>filterResults();
  filterResults(index);
}
function filterResults(index) {
  const q=$('result-search').value.toLowerCase().trim();
  state.matches=[];
  state.selected.rows.forEach((row,i)=>{
    if(!q || [row.raw,row.template,JSON.stringify(row.parameters)].join('\n').toLowerCase().includes(q))state.matches.push(i);
  });
  $('result-lines').innerHTML=state.matches.map(i=>{
    const row=state.selected.rows[i];
    return '<button class="result-link" data-action="select-line" data-index="'+i+'"><span>第 '+(i+1)+' 条'+
      (row.historical?tip('历史样例','info'):'')+(row.issues.length?tip('需核对','warn'):'')+'</span><small>'+esc(row.raw.slice(0,90))+'</small></button>';
  }).join('');
  setFullLine(state.matches.includes(index)?index:state.matches[0]);
}
function setFullLine(index,scroll=true){
  state.viewLine=index;
  if(index===undefined){
    $('full-nav').innerHTML='';$('full-detail').innerHTML='<div class="empty">没有匹配的记录</div>';return;
  }
  $('result-lines').querySelector('.current')?.classList.remove('current');
  const el=$('result-lines').querySelector('[data-index="'+index+'"]');
  el.classList.add('current');
  if(scroll)el.scrollIntoView({block:'nearest',inline:'nearest'});
  $('full-nav').innerHTML=navControls(index,state.matches.length,true);
  $('full-detail').innerHTML=renderRow(state.selected,index,true);
  $('full-detail').scrollTop=0;
  $('jump').onchange=()=>{const n=Math.max(1,Math.min(state.matches.length,parseInt($('jump').value,10)||1));setFullLine(state.matches[n-1]);};
  $('jump').onkeydown=e=>{if(e.key==='Enter')$('jump').blur();};
}
document.querySelectorAll('[data-i]').forEach(el => el.innerHTML=icon(el.dataset.i));
const escapeMap = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
const esc = val => String(val ?? '').replace(/[&<>"']/g, c => escapeMap[c]);
const smallButton = (action, glyph, label, opts='') => '<button type="button" class="icon" data-action="'+action+'" title="'+esc(label)+'" aria-label="'+esc(label)+'" '+opts+'>'+icon(glyph)+'</button>';
const tip = (text, type='') => '<span class="tag '+type+'">'+esc(text)+'</span>';
const fmt = n => Number(n).toLocaleString('en-US');
const show = (id, yes) => $(id).hidden=!yes;
const categoriesById = key => state.catalog.categories.find(c=>c.key===key);
const measurement = lines => fmt(lines)+' 条';
const isWorking = m => ['running','stopping'].includes(m?.status);
const isSmall = () => matchMedia('(max-width:1010px)').matches;
const state = {catalog:null, key:null, data:null, drafts:new Map(), closed:new Set(), page:'home',
               result:null, line:0, allFields:false, selected:null, viewLine:0,
               filter:'', editFields:[], timer:0, locked:false, active:null, loading:0};
let toastHandle;
function toast(text) {
  const target = dialog.open ? $('dialog-msg') : $('toast');
  if (!target) return;
  target.textContent=text; target.hidden=false;
  clearTimeout(toastHandle);
  toastHandle=setTimeout(()=>{target.hidden=true},3200);
}
function failure(error) {
  const message=error?.message || '操作失败，请重新尝试';
  if(dialog.open && $('dialog-msg')) { toast(message); return; }
  $('banner').innerHTML='<span>'+esc(message)+'</span>'+smallButton('dismiss','x','关闭提示');
  show('banner',true);
}
const download = (name, data) => {
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json;charset=utf-8'}));
  const a=document.createElement('a'); a.href=url; a.download=name; a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1500);
};
function openDialog(title, content, style='', kind='') {
  if (dialog.open) closeDialog();
  dialog.className=style; dialog.dataset.kind=kind;
  dialog.innerHTML='<div class="modal-head"><h2 id="dialog-title">'+title+'</h2>'+smallButton('close','x','关闭窗口')+
    '</div>'+content+'<div id="dialog-msg" role="status" hidden></div>';
  dialog.showModal();
}
function closeDialog() {
  if (dialog.dataset.kind==='input') $('editor-host').append($('editor'));
  dialog.close(); dialog.innerHTML=''; dialog.dataset.kind='';
}
const footer=(label,action,extra='',cls='primary')=>'<div class="modal-foot">'+extra+
  '<button type="button" class="outline" data-action="close">取消</button><button class="'+cls+'" data-action="'+action+'">'+label+'</button></div>';
dialog.addEventListener('cancel',e=>{e.preventDefault();closeDialog()});
dialog.addEventListener('click',e=>{
  if(e.target!==dialog || ['edit','settings'].includes(dialog.dataset.kind))return;
  const r=dialog.getBoundingClientRect();
  if(e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom)closeDialog();
});

function setMenu(open) {
  const toggle=document.querySelector('.nav-toggle');
  toggle.setAttribute('aria-expanded',String(open));
  if(!open&&$('sidebar').contains(document.activeElement))toggle.focus({preventScroll:true});
  $('sidebar').inert=!open;
  if (isSmall()) {document.body.classList.toggle('menu',open);show('nav-cover',open);}
  else document.body.classList.toggle('closed',!open);
}
$('nav-cover').onclick=()=>setMenu(false);
$('picker').onclick=e=>{
  if(e.target!==$('picker'))return;
  const box=e.target.getBoundingClientRect();
  if(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom)e.target.close();
};
matchMedia('(max-width:1010px)').addEventListener('change',()=>{
  document.body.classList.remove('closed','menu'); show('nav-cover',false);setMenu(!isSmall());
});
const resourceName=c=>c.family==='upload'||c.name.endsWith('日志')?c.name:c.name+'日志';
const directories={
  poi:{tree:$('poi-tree'),filter:$('poi-filter')},
  templates:{tree:$('template-tree'),filter:$('template-filter')}
};
function renderResourceCatalog(keepOpen=false,{tree,filter,action='choose'}=directories[state.page],selectedKey=state.key){
  const query=filter.value.trim().toLowerCase();
  const expanded=new Set(keepOpen?[...tree.querySelectorAll('details[open] > summary')].map(el=>el.textContent):[]);
  const root=new Map();
  for(const c of state.catalog.categories){
    if(!firewallSamples[c.key])continue;
    const path=resourcePaths[c.source];
    if(![...path,resourceName(c),c.group,c.family,c.key].join(' ').toLowerCase().includes(query))continue;
    let level=root;
    for(const label of tree===directories.poi.tree?path.slice(0,2):path){
      if(!level.has(label))level.set(label,{children:new Map()});
      const branch=level.get(label);
      if(c.key===selectedKey)branch.active=true;
      level=branch.children;
    }
    level.set(c.key,c);
  }
  function renderLevel(level){
    return [...level].map(([label,node])=>{
      if(node.children){
        const open=query||node.active||expanded.has(label);
        return '<details'+(open?' open':'')+'><summary class="catalog-row'+(node.active?' on-path':'')+'">'+
          esc(label)+'</summary><div class="catalog-children">'+renderLevel(node.children)+'</div></details>';
      }
      const selected=node.key===selectedKey;
      return '<button class="catalog-row" data-action="'+action+'" data-key="'+esc(node.key)+'" aria-current="'+selected+'">'+
        esc(resourceName(node))+(selected?icon('check'):'')+'</button>';
    }).join('');
  }
  tree.innerHTML=renderLevel(root)||'<div class="empty">没有匹配的日志类别</div>';
}
for(const {filter} of Object.values(directories))filter.oninput=()=>renderResourceCatalog();
function renderCatalog() {
  const query=$('category-filter').value.trim().toLowerCase();
  const groups=new Map();
  for(const c of state.catalog.categories){
    if(![c.group,c.name,c.family,c.key].join(' ').toLowerCase().includes(query))continue;
    if(!groups.has(c.group))groups.set(c.group,[]);
    groups.get(c.group).push(c);
  }
  $('catalog').innerHTML=[...groups].map(([title,children])=>{
    const open=!!query||!state.closed.has(title);
    return '<section class="group"><button class="group-head" data-action="toggle-group" data-name="'+esc(title)+'" aria-expanded="'+open+
      '"><span class="arrow">'+icon('right')+'</span><span class="folder">'+icon('folder')+'</span>'+esc(title)+'</button>'+
      '<div '+(open?'':'hidden')+'>'+children.map(c=>'<button class="leaf" data-action="choose" data-key="'+esc(c.key)+
        '" aria-current="'+(state.key===c.key)+'" title="'+esc(c.name+' · '+measurement(c.count)+'日志 · '+c.poi+' 个 POI')+'">'+icon('file')+
        '<span class="leaf-title">'+esc(c.name)+'</span>'+(c.count?'<span class="qty">'+fmt(c.count)+'</span>':'')+'</button>').join('')+'</div></section>';
  }).join('') || '<div class="empty">没有匹配的日志类别</div>';
}
$('category-filter').oninput=renderCatalog;
function renderModel(){
  const c=state.catalog.settings;
  $('model-name').textContent=c.model;
  $('model-info').title=useGLM?'本地模型 · '+c.model:c.model+' · 端口 '+c.port;
}
const sections={overview:'统计概览',wizard:'新建日志模板',home:'解析工作台',poi:'POI 字段库',templates:'日志模版库'};
const letters='ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const view={templatePage:1};
const searchValue=id=>$(id).value.trim().toLowerCase();
function renderSection(){
  if(directories[state.page])renderResourceCatalog(true);
  if(state.page==='poi')renderDictionary();
  else if(state.page==='templates')loadLibrary().catch(failure);
  else if(state.page==='home')renderResult();
  else studio.navigate(state.page);
}
let followingRoute=false;
function routeFor(name,key){
  if(name==='wizard')return studio.route();

  return '#/'+name+(name==='overview'?'':'/'+key);
}
function selectedRoute(){
  const [,name,key,n]=location.hash.split('/');
  if(name==='logparse'){
    // Old bookmarks now lead directly to the first step.
    try{window.history.replaceState(null,'','#/wizard/new/1');}catch{}
    return ['wizard','new',1];
  }
  if(!Object.hasOwn(sections,name))return ['overview',null];
  if(name==='wizard')return [name,key,n];

  return [name,key&&categoriesById(key)?key:null];
}
function trackPage(name){
  if(followingRoute)return;
  const next=routeFor(name,state.key);
  if(next===location.hash)return;
  if(!location.hash){
    try{window.history.replaceState(null,'',next);return;}catch{}
  }
  location.hash=next;
}
async function followRoute(){
  if(!state.data||location.hash===routeFor(state.page,state.key))return;
  const [name,key,n]=selectedRoute();
  if(dialog.open)closeDialog();
  if($('picker').open)$('picker').close();
  followingRoute=true;
  try{
    if(name==='wizard')await studio.restore(key,n);

    else if(key&&key!==state.key)await switchCategory(key,false,name);
    else page(name);
  }finally{followingRoute=false;}
}
window.addEventListener('hashchange',()=>followRoute().catch(failure));
function page(name) {
  if(!state.data)return;
  if(isSmall())setMenu(false);
  if(directories[name]&&!firewallSamples[state.key])return switchCategory('firewall_zone',false,name);
  if(directories[name]&&(state.page!==name||followingRoute))directories[name].filter.value='';
  state.page=name;if(!state.openingWizard)trackPage(name);
  for(const key of Object.keys(sections)){
    show(key==='home'?'workspace':key,key===name);
    const button=$(key==='wizard'?'logparse-tab':key+'-tab');
    if(!button)continue;
    const active=key===name;
    button.classList.toggle('current',active);
    if(active)button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  }
  document.body.classList.toggle('studio-view',['overview','wizard','tasks'].includes(name));
  $('crumb-section').textContent=directories[name]?'资源库':'工作台';
  $('crumb-page').textContent=sections[name];
  show('s-suggestions',false);
  document.title=sections[name]+'日志智能解析系统';
  renderSection();
  window.scrollTo(0,0);
}
function openPicker(){
  $('category-filter').value='';
  state.closed.delete(categoriesById(state.key).group);
  renderCatalog();
  $('picker').showModal();
  $('catalog').querySelector('[aria-current=true]')?.scrollIntoView({block:'nearest'});
}
function pagination(target, key, count, unit, pageSize){
  const pages=Math.max(1,Math.ceil(count/pageSize));
  const p=view[key]=Math.min(Math.max(1,view[key]),pages);
  const action=key==='listPage'?'list-page':key==='jobPage'?'studio-job-page':'template-page';
  const button=(n,label,title,disabled=false)=>'<button data-action="'+action+'" data-index="'+n+
    '" aria-label="'+title+'"'+(disabled?' disabled':n===p?' aria-current="page"':'')+'>'+label+'</button>';
  const start=Math.max(1,Math.min(p-2,pages-4));
  let numbers='';
  for(let i=start;i<=Math.min(pages,start+4);i++)numbers+=button(i,i,'第 '+i+' 页');
  $(target).innerHTML='<span>共 '+fmt(count)+' '+unit+'</span>'+(pages>1?'<div class="pager">'+
    button(p-1,icon('left'),'上一页',p===1)+numbers+button(p+1,icon('right'),'下一页',p===pages)+'</div>':'');
  return (p-1)*pageSize;
}
function renderDictionary(){
  const q=searchValue('poi-search'),fields=state.data.fields;
  const c=categoriesById(state.key),sample=firewallSamples[c.key];
  $('poi-name').textContent=resourceName(c);
  $('poi-coverage').hidden=true;
  const valuedOnly=false;

  let count=0;
  const rows=fields.map((field,i)=>{
    const values=sample?.values.get(field.name);
    if(valuedOnly&&!values)return '';
    if(![field.name,field.description,...(values||[])].join(' ').toLowerCase().includes(q))return '';
    count++;
    return '<tr><td>'+fmt(count)+'</td><td><code>'+esc(field.name)+'</code>'+'</td><td>'+esc(field.description)+
      '</td><td><button class="tool accent" data-action="edit" data-index="'+i+'">'+icon('edit')+'编辑</button></td></tr>';
  }).join('');
  $('dictionary').innerHTML=rows?'<table class="data-grid field-table" aria-label="字段定义"><thead><tr><th>序号</th><th>字段名</th><th>字段含义</th><th>操作</th></tr></thead><tbody>'+rows+'</tbody></table>':
    '<div class="empty">'+icon('braces')+(fields.length?'没有匹配的字段':'尚未配置 POI，请添加字段或导入字段表。')+'</div>';
  $('poi-total').textContent='显示 '+count+' / '+fields.length+' 个字段';
  const exportButton=$('poi').querySelector('[data-action="export-fields"]');
  exportButton.disabled=!fields.length;
  exportButton.title='导出完整 POI 库（'+fields.length+' 个字段）';
}
$('poi-search').oninput=renderDictionary;
$('poi-valued').onchange=renderDictionary;
let libraryResult=null,libraryVersion=0;
async function loadLibrary(selected){
  const token=++libraryVersion,key=state.key;
  const list=boot.assets.filter(a=>a.category===key&&a.status===1);
  const picker=$('published-select');
  picker.innerHTML=list.map(a=>'<option value="'+esc(a.id)+'">'+esc(a.name)+'</option>').join('');
  picker.hidden=!list.length;
  if(selected)picker.value=selected;
  libraryResult=null;
  view.templatePage=1;
  renderTemplates();
  if(!picker.value)return;
  $('template-list').innerHTML='<div class="empty">正在载入模板…</div>';
  const result=await request('templates/'+picker.value+'/result');
  if(token!==libraryVersion||state.page!=='templates'||key!==state.key)return;
  libraryResult=result;
  renderTemplates();
}
$('published-select').onchange=e=>loadLibrary(e.target.value).catch(failure);
function renderTemplates(){
  const r=libraryResult,groups=new Map(),q=searchValue('template-search');
  $('templates-name').textContent=resourceName(categoriesById(state.key));
  r?.rows.forEach((row,i)=>{
    const text=row.template;
    if(!text?.trim())return;
    if(!groups.has(row.format))groups.set(row.format,{row,i,count:0,letter:letters[row.format]??(row.format+1)});
    groups.get(row.format).count++;
  });
  $('template-source').innerHTML=r?statusTag(r.meta)+'<span>'+sampleSource(r.meta)+' · 共 '+measurement(r.rows.length)+' · '+
    fmt(groups.size)+' 个子模板'+' · 已发布'+'</span><button class="outline" data-action="studio-reuse" data-id="'+esc(r.id)+'">复用解析</button>':'';
  $('template-source').hidden=!r;
  const items=[...groups.values()].filter(item=>item.row.template.toLowerCase().includes(q)).sort((a,b)=>a.row.format-b.row.format);
  const size=5,start=pagination('template-footer','templatePage',items.length,'个子模板',size);
  $('template-list').innerHTML=items.length?items.slice(start,start+size).map(({row,i,count,letter})=>{
    const text=esc(row.template).replaceAll('&lt;*&gt;','<em>&lt;*&gt;</em>');
    return '<article class="pattern" data-index="'+i+'"><div class="pattern-head"><h3>子模板'+letter+
      '</h3>'+tip(row.historical?'历史保留':('本次出现 '+measurement(count)),'info')+'<button class="tool accent" data-action="inspect" data-index="'+i+
      '">查看参数'+icon('right')+'</button></div><div class="template"><pre>'+text+'</pre>'+
      smallButton('copy-template','copy','复制模板')+'</div>'+renderRegex(row)+'</article>';
  }).join(''):'<div class="empty">'+icon('layers')+(groups.size?'没有匹配的模板':'该类别暂无模板，完成解析后可在此查看。')+'</div>';
}
$('template-search').oninput=()=>{view.templatePage=1;renderTemplates();};
function help(){
  openDialog('使用帮助','<div class="modal-body guide">'+
    '<h3>1　查看覆盖范围</h3><p>在统计概览中按厂商、型号、模板名称或状态筛选。</p>'+
    '<h3>2　新建日志模板</h3><p>点击「生成日志模版」，选择 POI 字段，选择日志样例并生成提取模板。切换格式可查看对应的正则表达式与参数。'+'系统按日志类型自动命名，模型分两阶段生成模板和 POI 映射。同一产品和日志类型下，重复的子模板只保留一份，未在本次出现的历史子模板仍可复用。'+'</p>'+
    '<h3>3　验证与发布</h3><p>在「模板验证」中选择本地日志文件，查看非空行的匹配率和未匹配样例。</p>'+
    '<h3>4　查看解析资源</h3><p>在「日志模版库」查看提取规则，在「POI 字段库」维护字段。</p></div>'+
    '<div class="modal-foot"><button class="primary" data-action="close">关闭</button></div>','','help');
}
async function switchCategory(key, force=false, destination='home') {
  if(isSmall())setMenu(false);
  if(key===state.key&&!force){state.loading++;page(destination);return;}
  const version=++state.loading;
  const data=await api('category/'+encodeURIComponent(key));
  if(version!==state.loading)return;
  let result=data.sample;
  const draft=state.drafts.get(key);
  state.inputSource=draft?.source||data.source;

  if(version!==state.loading)return;
  state.key=key;state.data=data;state.line=0;state.allFields=false;
  const c=categoriesById(key);
  $('category-name').textContent=c.name;
  $('category-group').textContent=c.group;
  state.closed.delete(c.group);
  state.result=result;
  $('poi-search').value=$('template-search').value='';view.templatePage=1;
  if(!firewallSamples[key])$('poi-valued').checked=false;
  if (draft) {
    state.result=draft.result;
    setText(draft.text, draft.filename, draft.isSample);
  } else if(state.result&&!state.result.meta.sample) {
    const original=state.result;
    if(!original.rows.length)state.result=null;
    if(original.meta.status==='failed'||original.meta.status==='stopped')state.lastTask=original.meta;
    if(data.upload)setText(data.upload.text,data.upload.file);
    else setText(original.lines.join('\n'),original.meta.file,original.isSampleInput);
  } else loadSample();
  page(destination);
  renderCatalog();renderFields();if(destination!=='home')renderResult();renderTask();
  show('loading',false);
}
function draftSave() {
  if(state.key) state.drafts.set(state.key,{source:state.inputSource,text:raw.value,filename:state.filename,isSample:state.isSample,result:state.result});
}
function sourceText(result) {
  return result?.lines?.join('\n')??result?.rows.map(r=>r.raw).join('\n')??'';
}
function sameInput(result) {
  if(!result)return false;
  const text=raw.value.split('\n').filter(line=>line.trim()).join('\n');
  return sourceText(result)===text && JSON.stringify(result.fields)===JSON.stringify(state.data.fields);
}
function loadSample(){
  state.inputSource=state.data.source;
  if(state.data.upload){
    const {file,text}=state.data.upload;
    state.line=0;
    setText(text,file);renderResult();return;
  }
  state.result=null;state.line=0;
  setText(workspace.content(state.key),workspace.fileName(state.key),true);
  renderResult();
}
function setText(value, filename, fromSample=false) {
  raw.value=value; state.filename=filename; state.isSample=fromSample;
  raw.scrollTop=0;raw.scrollLeft=0;raw.setSelectionRange(0,0);
  draftSave();updateEditor();
}
function syntax(text) {
  const pattern=/^([A-Z][a-z]{2}\s+\d{1,2}\s+\d\d:\d\d:\d\d|\d{4}[-/]\d\d[-/]\d\d[T ]\d\d:\d\d:\d\d|\[[^\]\n]{6,40}\])(\s+[^\s]+)?|(\b[a-zA-Z_]+)(?==)|(\b\d+(?:\.\d+){3}\b)/gm;
  let last=0,html='';
  for(const m of text.matchAll(pattern)) {
    html+=esc(text.slice(last,m.index));
    if(m[1]) html+='<span class="date">'+esc(m[1])+'</span><span class="host">'+esc(m[2])+'</span>';
    else html+='<span class="'+(m[3]?'prop':'num')+'">'+esc(m[0])+'</span>';
    last=m.index+m[0].length;
  }
  return html+esc(text.slice(last))+'\n';
}
function syncEditor() {
  $('line-nos').style.transform='translateY('+(-raw.scrollTop)+'px)';
  $('highlight').style.transform='translate('+(-raw.scrollLeft)+'px, '+(-raw.scrollTop)+'px)';
}
function updateEditor() {
  const lines=raw.value.split('\n');
  const count=lines.filter(l=>l.trim()).length;
  state.lineCount=count;
  const large=raw.value.length>100000||lines.length>800;
  raw.classList.toggle('large',large);
  $('highlight').innerHTML=large?'':syntax(raw.value);
  $('line-nos').textContent=Array.from({length:Math.min(lines.length,10001)},(_,i)=>i+1).join('\n');
  $('line-count').textContent=measurement(count);
  $('input-step').textContent=count?measurement(count):'待输入';
  $('input-name').textContent=state.filename;
  $('input-name').title=state.filename;
  $('clear-btn').disabled=!raw.value;
  const upload=state.data.upload;
  $('sample-btn').querySelector('span').textContent=upload?'恢复原文件':'载入示例';
  show('sample-btn',!state.isSample);
  syncEditor(); updateRun();
}
raw.addEventListener('scroll',syncEditor);
function validateRun(){
  if(!state.data?.fields.length)return '请先配置 POI 字段';
  if(!state.lineCount)return '请先载入日志';
  if(state.active||state.locked)return '日志提取任务进行中';
  return '';
}
function updateRun(){
  const reason=validateRun();
  $('run').disabled=!!reason;
  $('run').title=reason||'开始解析';
  $('run').querySelector('span').textContent=state.active?'解析中':'开始解析';
  $('run-note').textContent=reason||'';
}
function description(s) {
  const index=s.search(/[\u4e00-\u9fff]/);
  return index>0&&s.slice(0,index).trim().endsWith('.')?s.slice(index):s;
}
function renderFields() {
  const data=state.data;
  $('poi-count').textContent=data.fields.length;
  $('field-step').textContent=data.fields.length?data.fields.length+' 个字段':'待配置';
  $('fields').innerHTML=data.fields.length?
    '<div class="field-preview"><div class="field-row thead"><span>字段名</span><span>字段含义</span></div>'+
    data.fields.map((f,i)=>'<button class="field-row" data-action="edit" data-index="'+i+'" title="'+esc(f.description)+'"><code>'+esc(f.name)+'</code><span>'+esc(description(f.description))+'</span></button>').join('')+
    '</div><div class="fields-bottom"><button class="mini" data-action="edit">'+icon('list')+'查看全部 '+data.fields.length+' 个字段</button><button class="mini" data-action="add-poi">'+icon('plus')+'添加字段</button></div>':
    '<div class="empty">'+icon('braces')+'<span>尚未配置 POI，无法开始解析</span><button class="outline" data-action="add-poi">'+icon('plus')+'添加字段</button></div>';
  updateRun();
}
// Prevent file navigation outside the two upload targets.
document.addEventListener('dragover',e=>e.preventDefault());
document.addEventListener('drop',e=>{e.preventDefault();if(state.page!=='tasks')toast('请将日志文件拖到文件上传区域。');});
function statusTag(m){
  const labels={running:'解析中',stopping:'停止中',complete:'已完成',failed:'未完成',stopped:'已停止'};
  return m.sample?'':tip(labels[m.status]||m.status,
    m.status==='complete'?'ok':(isWorking(m)?'info':'warn'));
}
async function refresh(){
  state.catalog=await api('catalog');
  renderModel();renderCatalog();
  if(state.data)renderSection();
}
let currentController;
function renderTask(){
  show('task',!!state.active);
  if(state.active)$('task').innerHTML='<div class="task-top">正在生成模板并对齐 POI <button class="outline" data-action="stop">停止解析</button></div><progress aria-label="生成进度"></progress>';
}
async function run(){
  const why=validateRun();
  if(why)return toast(why);
  currentController=new AbortController();
  const category=state.key;
  state.active={category};renderTask();updateRun();renderResult();
  try{
    const result=await request('generate',{category,fieldNames:state.data.fields.map(f=>f.name),
      name:categoriesById(category).name+'模板',source:'text',text:raw.value},'POST',currentController.signal);
    if(state.key===category){state.result=result;state.line=0;draftSave();}
  }catch(e){if(!currentController.signal.aborted)throw e;}
  finally{state.active=null;currentController=null;renderTask();renderResult();updateRun();}
}
function stopTask(){currentController?.abort();}

function navigateRow(delta){
  if(dialog.open&&dialog.dataset.kind==='result') {
    const next=state.matches[state.matches.indexOf(state.viewLine)+delta];
    if(next!==undefined)setFullLine(next);
  }else if(!dialog.open&&state.result){
    state.line=Math.max(0,Math.min(state.result.rows.length-1,state.line+delta));renderResult();
  }
}
async function copyText(value){
  try{
    if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(value);return;}
  }catch{}
  const focused=document.activeElement;
  const box=document.createElement('textarea');
  box.value=value;box.readOnly=true;
  box.style.cssText='position:fixed;left:0;top:0;width:1px;height:1px;opacity:0';
  (dialog.open?dialog:document.body).append(box);
  try{
    box.focus({preventScroll:true});box.select();
    if(!document.execCommand('copy'))throw Error('不可复制');
  }finally{box.remove();focused?.focus({preventScroll:true});}
}
async function act(action,button){
  if(action.startsWith('studio-'))return studio.action(action.slice(7),button);
  const index=button?.dataset.index===undefined?undefined:Number(button.dataset.index);
  const full=dialog.dataset.kind==='result';
  const result=full?state.selected:state.page==='templates'?libraryResult:state.result;
  switch(action) {
    case 'close':closeDialog();break;
    case 'dismiss':show('banner',false);break;
    case 'nav':setMenu(isSmall()?!document.body.classList.contains('menu'):document.body.classList.contains('closed'));break;
    case 'home':await studio.action('new',{dataset:{}});break;
    case 'toggle-group':{
      const name=button.dataset.name;
      if(state.closed.has(name))state.closed.delete(name);else state.closed.add(name);
      if($('category-filter').value)$('category-filter').value='';
      renderCatalog();break;
    }
    case 'overview':page(action);break;
    case 'templates':case 'poi':
      if(state.page==='wizard')await switchCategory(studio.category().key,false,action);
      else page(action);
      break;
    case 'help':help();break;
    case 'pick':openPicker();break;
    case 'close-picker':$('picker').close();break;
    case 'template-page':view.templatePage=index;renderTemplates();$('templates').scrollIntoView({block:'start'});break;
    case 'export-fields':download(state.key+'_poi.json',state.data.fields);break;
    case 'inspect':if(result)showFull(result,index);break;
    case 'focus-input':$('editor-host').scrollIntoView({block:'center'});raw.focus({preventScroll:true});break;
    case 'focus-result':$('result-panel').scrollIntoView({block:'start'});break;
    case 'choose':{
      const picker=$('picker');
      if(picker.open)picker.close();
      await switchCategory(button.dataset.key,false,state.page);
      directories[state.page]?.tree.querySelector('[aria-current=true]')?.focus({preventScroll:true});
      break;
    }
    case 'settings':settings();break;
    case 'new':case 'new-upload':await studio.action('new',{dataset:{}});break;

    case 'edit':showEditor(index,false);break;
    case 'add-poi':showEditor(undefined,true);break;
    case 'new-field':
      if(state.editFields.length>=256)throw new Error('最多 256 个字段');
      state.editFields.push({name:'',description:''});$('field-filter').value='';drawFields(state.editFields.length-1);break;
    case 'remove-field':state.editFields.splice(index,1);drawFields();break;
    case 'clear-poi':state.editFields=[];$('field-filter').value='';drawFields();break;
    case 'reset-poi':state.editFields=state.data.originalFields.map(f=>({...f}));$('field-filter').value='';drawFields();break;
    case 'save-fields':await saveFields();break;
    case 'import-poi':importDemoFields();break;
    case 'export-poi':download(state.key+'_poi.json',state.editFields);break;
    case 'sample':loadSample();break;
    case 'clear':setText('','未载入样本');raw.focus();renderResult();break;
    case 'upload':await replaceInput();break;
    case 'copy-poi':await copyFields(button);break;

    case 'expand-input':
      openDialog('日志输入','<div id="log-modal"></div><div class="modal-foot"><span class="muted">每行一条日志</span><button class="primary" data-action="close">完成</button></div>','full','input');
      $('log-modal').append($('editor'));raw.focus({preventScroll:true});syncEditor();break;
    case 'field-detail':{
      const expanded=button.getAttribute('aria-expanded')==='true';
      const table=button.closest('.param-table');
      for(const open of table.querySelectorAll('[aria-expanded=true]')){
        open.setAttribute('aria-expanded','false');open.nextElementSibling.hidden=true;
      }
      if(!expanded){button.setAttribute('aria-expanded','true');button.nextElementSibling.hidden=false;}
      if(full){
        const row=result.rows[state.viewLine];
        const quote=row.evidence[button.querySelector('.name code').textContent];
        const pos=!expanded&&typeof quote==='string'&&quote?row.raw.indexOf(quote):-1;
        $('raw-detail').innerHTML=pos<0?esc(row.raw):esc(row.raw.slice(0,pos))+'<mark>'+esc(quote)+'</mark>'+esc(row.raw.slice(pos+quote.length));
      }
      break;
    }
    case 'run':await run();break;
    case 'stop':await stopTask();break;
    case 'hide-task':state.lastTask=null;renderTask();renderResult();break;
    case 'next':navigateRow(1);break;
    case 'prev':navigateRow(-1);break;
    case 'full':if(result)showFull(result,state.line);break;
    case 'select-line':setFullLine(index,false);break;

    case 'export-result':if(result)download(result.meta.id+'.json',{...result,rows:result.rows.map(rowWithRegex)});break;
    case 'copy-raw':
    case 'copy-regex':
    case 'copy-template':{
      const pattern=button?.closest('.pattern');
      const row=result.rows[pattern?Number(pattern.dataset.index):full?state.viewLine:state.line];
      const value=action==='copy-regex'?(row.template_regex??templateRegex(row.template)):action==='copy-raw'?row.raw:row.template;
      if(!value)return;
      try{await copyText(value);toast(action==='copy-regex'?'正则表达式已复制':'已复制');}
      catch{toast('浏览器未允许复制，请选择文本后复制。');}
      break;
    }
  }
}
document.addEventListener('click',e=>{
  const button=e.target.closest('button[data-action]');
  if(!button||button.disabled)return;
  if(!state.data&&!['nav','help','dismiss','close'].includes(button.dataset.action))return;
  if(isSmall()&&button.closest('#sidebar')&&button.dataset.action!=='nav')setMenu(false);
  act(button.dataset.action,button).catch(failure);
});
document.addEventListener('change',e=>{
  if(e.target.dataset.toggle!=='nulls')return;
  if(dialog.open){state.fullAll=e.target.checked;const top=$('full-detail').scrollTop;setFullLine(state.viewLine,false);$('full-detail').scrollTop=top;}
  else{state.allFields=e.target.checked;renderResult();}
});
document.addEventListener('keydown',e=>{
  if($('picker').open)return;
  if(e.key==='Escape'&&!dialog.open&&isSmall())setMenu(false);
  if(e.target.matches('input,textarea,select')||e.ctrlKey||e.altKey||e.metaKey)return;
  if(e.key==='/'&&!dialog.open){
    if(!state.data)return;
    e.preventDefault();
    if(['overview','wizard'].includes(state.page))$('global-search').focus();
    else if(directories[state.page])directories[state.page].filter.focus();
    else openPicker();
  }
  if(dialog.dataset.kind==='result'&&['ArrowLeft','ArrowRight'].includes(e.key)){
    e.preventDefault();navigateRow(e.key==='ArrowLeft'?-1:1);
  }
});
async function init(){
  setMenu(!isSmall());
  await refresh();
  const [module,key,n]=selectedRoute();
  const wizard=module==='wizard';state.openingWizard=wizard;
  await switchCategory((!wizard&&key)||state.catalog.categories[0].key,false,wizard?'overview':module);
  state.openingWizard=false;
  if(wizard)await studio.restore(key,n);

}

const studio=(()=>{
  const wizardDirectory=$('wizard-directory');
  const directory={tree:$('wizard-tree'),filter:$('wizard-filter'),action:'studio-choose'};
  directory.filter.oninput=()=>renderResourceCatalog(false,directory,category().key);
  const opt=(value,label,selected)=>'<option value="'+esc(value)+'"'+(selected?' selected':'')+'>'+esc(label)+'</option>';
  const distinct=values=>Array.from(new Set(values));
  const copy=obj=>JSON.parse(JSON.stringify(obj));
  const labels=['全部','已发布','待验证','草稿'];
  const stepNames=['选择 POI 字段','上传数据样例','生成提取模板','模板验证'];
  const empty='—';
  const str=i=>String(i).padStart(2,'0');
  const baseDate=new Date();
  const dateString=d=>[d.getFullYear(),str(d.getMonth()+1),str(d.getDate())].join('-')+' '+str(d.getHours())+':'+str(d.getMinutes());
  const profiles=boot.categories.map(c=>({id:c.profile,categoryKey:c.key,category:c,name:c.title,desc:c.description,
    vendor:'华为',model:'DFW-6200',kind:c.path[1],log:c.name}));
  const profileForCategory=key=>profiles.find(p=>p.categoryKey===key);
  const assets=boot.assets;

  const profile=id=>profiles.find(p=>p.id===id);
  const product=p=>[p.vendor,p.model].filter(Boolean).join(' ');
  const productLabel=p=>product(p)+(!p.model||['Nginx','阿里云'].includes(p.vendor)?'':' '+p.kind);
  const category=()=>activeProfile().category;
  function fieldsFor(p,template){
    const fields=workspace.fieldsFor(p.category);
    return template?.fieldNames?fields.filter(f=>template.fieldNames.includes(f.name)):fields;
  }
  const asset=id=>assets.find(t=>t.id===id);
  const activeProfile=()=>profile(draft.profile);
  const rate=(n,d)=>d?Math.round(1000*n/d)/10:0;
  function displayRate(hit,total){
    const value=rate(hit,total);
    if(hit&&value===0)return '<0.1%';
    if(hit<total&&value===100)return '>99.9%';
    return value.toFixed(1).replace(/\.0$/,'')+'%';
  }
  function newDraft(p){
    const input={source:'preset'};
    return {id:null,profile:p.id,name:p.category.templateName,desc:p.desc,input};
  }
  let preview=null,draft=null,step=0,variant=0,report=null,busy=null;
  const filter={status:0,product:'',q:'',days:0,page:1};
  function button(action,title,cls='outline',attr='',glyph=''){
    return '<button type="button" class="'+cls+'" data-action="studio-'+action+'" '+attr+'>'+(glyph?icon(glyph):'')+title+'</button>';
  }
  function badge(value,kind){
    return '<span class="s-badge s-'+kind+'">'+esc(value)+'</span>';
  }
  function infoCard(name,value,caption){
    return '<div class="s-card s-kpi"><span>'+esc(name)+'</span><b>'+esc(value)+'</b><span>'+esc(caption)+'</span></div>';
  }
  function boardData(){
    return assets.filter(t=>!filter.days||(baseDate-new Date(t.updated.replace(' ','T')))<filter.days*86400000);
  }
  function overview(){
    const f=filter,records=boardData(),n=records.length;
    const products=distinct(records.map(t=>productLabel(profile(t.profile))));
    const counted=status=>records.filter(t=>t.status===status).length;
    const kpis=[
      ['对接厂商数',n?1:0,'已接入的设备厂商'],
      ['对接产品类别数',n?1:0,'已接入的产品类别'],
      ['对接产品数',products.length,'已建立模板的产品型号'],
      ['模板数',n,'日志提取模板']
    ];
    const tools='<select data-control="days" aria-label="统计概览时间范围" title="统计截至 '+dateString(baseDate)+'">'+
      [30,7,1,0].map(d=>opt(d,d?'近 '+d+' 天':'全部时间',f.days===d)).join('')+'</select>';
    $('overview').innerHTML='<div class="s-heading"><div><h1>统计概览</h1><p>日志模板资产与解析覆盖总览</p></div>'+tools+'</div>'+
      '<div class="s-kpis">'+kpis.map(values=>infoCard(...values)).join('')+'</div>'+
      '<section class="s-card s-inventory" aria-label="模板列表"><div class="s-row list-tools"><div class="s-tabs" role="group" aria-label="模板状态">'+
      labels.map((label,i)=>button('filter',label+' '+(i?counted(i):n),'','data-index="'+i+'" aria-pressed="'+(f.status===i)+'"')).join('')+'</div>'+
      '<div class="s-tools"><select data-control="product" aria-label="筛选产品"><option value="">全部产品</option>'+
      products.map(label=>opt(label,label,label===f.product)).join('')+'</select>'+
      '<input type="search" aria-label="搜索模板名称、厂商或型号" data-control="query" value="'+esc(f.q)+'" placeholder="搜索模板名称…" autocomplete="off"></div></div>'+
      '<div data-rows></div></section>';
    table();
  }
  function table(){
    const f=filter,q=f.q.trim().toLowerCase();
    const rows=boardData().filter(t=>{
      const p=profile(t.profile);
      return (!f.status||t.status===f.status)&&(!f.product||f.product===productLabel(p))&&
        [t.name,t.id,p.vendor,p.model,p.kind,p.log,productLabel(p)].join(' ').toLowerCase().includes(q);
    });
    const size=6,pages=Math.max(1,Math.ceil(rows.length/size));
    f.page=Math.min(f.page,pages);
    const content=rows.slice((f.page-1)*size,f.page*size).map(t=>{
      const p=profile(t.profile),attr='data-id="'+esc(t.id)+'"',title=esc(t.name);
      return '<tr><td>'+button('open',title,'s-name',attr+' title="'+title+'"')+'<small class="s-id">'+t.formatCount+' 个子模板 · '+esc(t.id)+'</small></td>'+
        '<td>'+esc(productLabel(p))+'</td><td>'+esc(p.log.replace('（ACL）',''))+'</td><td>'+(t.fieldCount??fieldsFor(p,t).length)+'</td>'+
        '<td>'+badge(labels[t.status],['','ok','warn','grey'][t.status])+'</td><td class="s-muted">'+esc(t.updated.includes('T')?dateString(new Date(t.updated)):t.updated)+'</td>'+
        '<td><div class="s-actions">'+button('open',['','复用解析','验证','继续配置'][t.status],'link',attr)+
        (t.status===3?button('delete','删除','muted',attr):button('edit','编辑','muted',attr))+'</div></td></tr>';
    }).join('');
    $('overview').querySelector('[data-rows]').innerHTML=(content?
      '<div class="s-scroll"><table class="s-table s-assets"><thead><tr>'+
      ['模板名称','产品 / 型号','日志类型','字段数','状态','更新时间','操作'].map(t=>'<th>'+t+'</th>').join('')+
      '</tr></thead><tbody>'+content+'</tbody></table></div>':
      '<div class="empty">'+(assets.length?icon('search')+'没有符合条件的模板'+button('reset','重置筛选','tool accent'):'暂无模板'+button('new','生成日志模版','primary','','plus'))+'</div>')+
      (pages>1?'<div class="list-footer"><span>共 '+rows.length+' 个模板</span><div class="pager">'+
        Array.from({length:pages},(_,i)=>button('page',i+1,'','data-index="'+(i+1)+'" aria-label="第 '+(i+1)+' 页" '+(f.page===i+1?'aria-current="page"':''))).join('')+'</div></div>':'');
  }

  let revision=0, saving=false, reading=false;
  const selectedFields=()=>fieldsFor(activeProfile(),draft).map(f=>f.name);
  const configuration=()=>({category:category().key,desc:draft.desc,fieldNames:selectedFields()});
  async function loadDraft(id){
    const selected=directories[state.page]&&firewallSamples[state.key]?profileForCategory(state.key):profiles[0];
    const turn=++revision;
    const item=asset(id)?await request('templates/'+id):newDraft(selected);
    if(turn!==revision)return false;
    directory.filter.value='';
    directory.tree.innerHTML='';
    draft={...item,name:profile(item.profile).category.templateName};
    report=null;preview=null;reading=false;variant=0;
    return true;
  }
  async function testPublished(id){
    const chosen=asset(id);
    if(!chosen||chosen.status!==1)throw Error('模板不存在或尚未发布。');
    openDialog('复用已发布模板','<div class="modal-body"><p class="modal-info">'+esc(chosen.name)+' · 只执行已保存的正则和映射，不调用模型。</p>'+
      '<p><input type="file" id="reuse-file" accept=".log,.txt,.csv,text/plain"></p>'+
      '<label class="form-field">或粘贴日志<textarea id="reuse-text" rows="7" placeholder="每行一条日志，最多 5000 行"></textarea></label></div>'+
      '<div class="modal-foot"><button class="primary" id="reuse-run">解析日志</button></div>','','reuse');
    const btn=$('reuse-run'),picker=$('reuse-file'),input=$('reuse-text');
    picker.onchange=()=>{if(picker.files.length)input.value='';};
    input.oninput=()=>{if(input.value)picker.value='';};
    btn.onclick=async()=>{
      btn.disabled=true;
      try{
        const file=picker.files[0];
        if(file?.size>boot.limits.validationBytes)throw Error('文件不能超过 12 MiB。');
        const text=file?await readText(file):input.value;
        if(!text.trim())throw Error('请上传文件或粘贴日志。');
        const result=await request('templates/'+id+'/parse',{file:file?.name||'粘贴日志',text});
        if(!btn.isConnected)return;
        const {hit,total}=result.summary;
        result.meta={id,title:chosen.name+' · 命中 '+hit+'/'+total,model:'正则复用',file:result.summary.file,
          status:'complete',total,done:total};
        showFull(result,0);
      }catch(e){failure(e);}finally{btn.disabled=false;}
    };
  }
  async function openDraft(id,test=false){
    if(await loadDraft(id))await enter(test?3:1);
  }
  function route(){
    return '#/wizard/'+(draft?.id||'new')+'/'+step;
  }
  async function restore(id,index){
    if(!draft||(draft.id||'new')!==id){
      if(!await loadDraft(id))return;
    }
    await enter(Number.isInteger(+index)&&index>=1&&index<=stepNames.length?Number(index):1);
  }
  async function enter(target){
    const turn=++revision;
    if(target>1&&!selectedFields().length)target=1;
    if(target>1){
      const config=await request('selection',configuration());
      if(turn!==revision)return;
      draft.name=config.name;
      if(!report||report.sourceFields!==workspace.fieldsFor(category())){
        report=null;
        preview=hasSamples()?await request('samples/preview',{category:config.category,...draft.input}):null;
        if(turn!==revision)return;
        if(target>2){
          if(!preview?.canGenerate)target=2;
          else{
            const result=await request('generate',{...config,...draft.input});
            if(turn!==revision)return;
            report={...result,sourceFields:workspace.fieldsFor(category())};
          }
        }
      }
    }
    step=target;variant=target===3?Math.max(0,report.formats.findIndex(f=>f.count)):0;reading=false;page('wizard');
  }
  function renderWizard(){
    if(!draft)return;
    const first=step===1;
    const name=draft.id?'编辑日志模板':'新建日志模板';
    const info='本地模型 · '+esc(boot.model);

    const stage=[fieldStep,sampleStep,resultStep,validationStep][step-1]();
    $('crumb-page').textContent=name;
    const heading=first&&!draft.id?'':'<div class="s-heading"><div>'+(first?'':button('back','上一步 · '+stepNames[step-2],'s-back','','arrow-left'))+
      '<h1>'+(first?name:stepNames[step-1])+'</h1></div>'+(draft.id?'<span class="s-cap">'+esc(draft.name)+'</span>':'')+'</div>';
    $('wizard').innerHTML=heading+
      '<nav class="s-card s-stepbar" aria-label="提取步骤"><div class="s-steps">'+stepNames.map((title,i)=>
        (i?'<span class="s-line '+(step>i?'done':'')+'"></span>':'')+
        button('step','<b>'+(i+1<step?icon('check'):i+1)+'</b><span>'+title+'</span>','s-step '+(i+1<step?'done':i+1===step?'active':''),
        'data-index="'+(i+1)+'" '+(i+1===step?'aria-current="step"':i+1>step?'disabled':''))).join('')+'</div>'+
      (info?'<span class="s-cap">'+info+'</span>':'')+'</nav><div id="stage">'+stage+'</div>'+
      '<div class="s-footer '+(first?'align-right':'')+'">'+(first?button('cancel','取消'):button('back','上一步','outline','','arrow-left'))+
      (first?button('next','下一步：上传数据样例 '+icon('arrow-right'),'primary','id="to-samples"'):
        step===2?button('generate','下一步：生成提取模板','primary','id="generate-template"','spark'):
        step===3?button('to-validation','下一步：模板验证 '+icon('arrow-right'),'primary'):
        '<div class="s-tools">'+button('save','保存为草稿')+button('publish','发布模板','primary',
          report.validation?.result?.hit?'':'disabled title="验证文件中至少需要一行匹配"','rocket')+'</div>')+'</div>';
    if(first){
      $('wizard-layout').prepend(wizardDirectory);
      renderResourceCatalog(true,directory,category().key);
      $('to-samples').disabled=!fieldsFor(activeProfile(),draft).length;
    }
    if(step===2)$('generate-template').disabled=!preview?.canGenerate||reading;
  }
  function selectPoi(){
    const p=activeProfile(),fields=fieldsFor(p);
    openDialog('选择 POI 字段',
      '<div class="modal-tools"><label class="search">'+icon('search')+'<input type="search" id="poi-query" aria-label="搜索字段" placeholder="搜索字段名或含义"></label></div>'+
      '<div class="modal-body field-editor" id="poi-choices"><div class="poi-choice head"><span></span><span>字段名</span><span>字段含义</span></div>'+
      fields.map(f=>'<label class="poi-choice"><input type="checkbox" value="'+esc(f.name)+'" '+
        (!draft.fieldNames||draft.fieldNames.includes(f.name)?'checked':'')+'><code>'+esc(f.name)+'</code><span>'+esc(f.description)+'</span></label>').join('')+
      '<div class="empty" id="poi-no-match" hidden>没有匹配的字段</div></div>'+
      footer('保存','studio-poi-save','<span class="muted" id="poi-selected"></span>'),'wide','poi-select');
    const list=$('poi-choices');
    $('poi-query').oninput=e=>{
      const q=e.target.value.trim().toLowerCase();
      for(const row of list.querySelectorAll('label'))row.hidden=!row.textContent.toLowerCase().includes(q);
      $('poi-no-match').hidden=!!list.querySelector('label:not([hidden])');
    };
    list.onchange=()=>{
      const count=list.querySelectorAll('input:checked').length;
      $('poi-selected').textContent='已选 '+count+' / '+fields.length+' 个字段';
      dialog.querySelector('[data-action="studio-poi-save"]').disabled=!count;
    };
    list.onchange();
  }
  function fieldStep(){
    const p=activeProfile(),fields=fieldsFor(p,draft),sample=firewallSamples[p.categoryKey];
    const field=(label,control,required=true)=>'<label class="s-field"><span>'+label+(required?' <i>*</i>':'')+'</span>'+control+'</label>';
    return '<div class="resource-library" id="wizard-layout"><div class="s-cols s-definition">'+
      '<section class="s-card s-padding s-basic"><h2>基本信息</h2>'+
      field('模板名称（自动生成）','<input id="draft-name" readonly value="'+esc(draft.name)+'">',false)+
      '<p class="s-cap">同一产品和日志类型再次发布时，保留已有子模板，自动去重并追加新格式。</p>'+
      field('描述','<textarea data-control="desc" maxlength="400" rows="2">'+esc(draft.desc)+'</textarea>',false)+'</section>'+
      '<section class="s-card s-fields"><div class="s-row s-head"><div><h2>POI 字段库</h2>'+
      '<p class="s-cap">'+esc(p.kind)+' · '+(sample?sampleCoverage(sample,fields):'共 '+fields.length+' 个字段')+'</p></div>'+
      '<div class="s-tools">'+button('poi-select','选择 POI 字段','outline','','list')+'</div></div>'+
      (fields.length?'<div class="s-scroll" tabindex="0" aria-label="POI 字段列表"><table class="s-table s-fieldgrid"><thead><tr><th>POI 字段名</th><th>字段含义</th></tr></thead><tbody>'+
        fields.map(f=>'<tr><td><code>'+esc(f.name)+'</code>'+

          '</td><td title="'+esc(f.description)+'">'+esc(description(f.description))+'</td></tr>').join('')+
        '</tbody></table></div>':'<div class="empty">尚未选择 POI 字段，请先选择字段。</div>')+'</section></div></div>';
  }
  function hasSamples(){
    const input=draft.input;
    if(input.source==='files')return !!input.files.length;
    if(input.source==='text')return !!input.text.trim();
    return true;
  }
  function mergeNote(){
    const m=report?.merge;
    if(!m?.previous)return '';
    return '<p class="s-cap" data-merge-summary>已有 '+m.previous+' 个子模板，本次重复 '+m.duplicates+
      ' 个，新增 '+m.added+' 个。合并后共 '+m.total+' 个，发布后生效。</p>';
  }
  function chips(formats){
    return '<div class="s-chips">'+formats.map((f,i)=>button('variant',(f.id<0?'未匹配':(useGLM&&step===2?'预分组':'子模板')+(letters[f.id]??(f.id+1)))+' · '+
      (f.origin==='retained'?'历史保留':(f.origin==='duplicate'?'重复，':f.origin==='added'?'新增，':'')+fmt(f.count)+' 行'),
      's-chip','aria-pressed="'+(i===variant)+'" data-index="'+i+'"')).join('')+'</div>';
  }
  function filesPane(){
    const input=draft.input,files=preview?.files||input.files||[];
    const preset=input.source==='preset';
    return '<input type="file" id="sample-files" accept=".log,.txt,.csv,text/plain" multiple hidden>'+
      '<div class="s-filezone">'+button('files',icon('upload')+'<b>点击选择日志文件，或拖拽到此处</b>'+
      '<small class="s-cap">UTF-8 · 最多 20 个文件，共 2 MiB / 5000 行</small>','s-drop','id="s-drop"')+
      '<div class="s-files"><div class="s-row"><span class="s-cap">'+(preset?'内置样例':'已选文件（'+files.length+'）')+'</span>'+
      (!preset?button('preset','恢复内置样例','link'):'')+'</div>'+
      files.map((file,i)=>'<div class="s-file">'+icon('file')+'<div><b>'+esc(file.name)+'</b>'+
        '<div class="s-cap">'+(file.bytes!=null?(file.bytes/1024).toFixed(1)+' KB，共 '+file.count+' 行':'')+'</div></div>'+
        badge(preview?'已读取':'待预览',preview?'ok':'grey')+
        button('detach','','icon','data-index="'+i+'" aria-label="移除 '+esc(file.name)+'"','x')+'</div>').join('')+
      '<span class="s-cap">选择文件将替换当前样例，可一次多选。</span></div></div>';
  }
  function alternateSource(input){

    return '<div class="s-alt-source"><div class="s-row"><b>文本样例</b><div class="s-tools">'+
      button('fill','载入内置样例')+button('preview','预览文本','primary')+'</div></div>'+
      '<textarea id="sample-text" placeholder="粘贴日志，每行一条，点击预览文本" aria-label="日志文本">'+esc(input.text)+'</textarea></div>';
  }
  function previewPane(){
    const formats=preview?[...preview.formats]:[];
    if(preview?.misses.count)formats.push(preview.misses);
    const active=formats[variant]||formats[0];
    return '<div class="s-row s-head"><h2>样例解析预览</h2><div class="s-tools">'+
      (preview?badge('共 '+preview.total+' 行','blue')+badge(useGLM?'预分组 '+preview.formats.length+' 组 · 生成时调用模型':'命中 '+preview.hit+' 行 · '+preview.formats.length+' 种格式','ok'):'')+'</div></div>'+
      (active?chips(formats)+'<div class="s-detail"><pre class="s-code s-examples" tabindex="0">'+
        active.lines.map(s=>'<span class="s-number">'+s.line+'</span>'+esc(s.raw)).join('\n')+'</pre>'+
        (active.count>active.lines.length?'<p class="s-cap">仅预览前 '+active.lines.length+' 行，生成时处理全部样例。</p>':'')+
        (preview.misses.count?'<div class="s-warning">'+icon('warn')+preview.misses.count+' 行未命中当前类别的模板，请核对日志类型或样例。</div>':'')+'</div>':
        '<div class="empty">'+icon('file')+(reading?'正在读取样例…':draft.input.source==='text'?'点击“预览文本”后继续':'请先载入日志样例')+'</div>');
  }
  function sampleStep(){
    const input=draft.input,mode=input.source==='text'?1:0;
    return '<section class="s-card s-padding"><h2>上传数据样例</h2><div class="s-source-tabs">'+
      ['文件上传','文本粘贴'].map((title,i)=>button('source',title,'','aria-pressed="'+(mode===i)+'" data-index="'+i+'"')).join('')+
      '</div>'+(mode===0?filesPane():alternateSource(input))+'</section>'+
      '<section class="s-card" id="sample-preview" aria-live="polite">'+previewPane()+'</section>';
  }
  function invalidate(){
    revision++;preview=null;report=null;variant=0;reading=false;
  }
  async function refreshPreview(input){
    invalidate();
    draft.input=input;
    const turn=revision;
    if(!hasSamples()){renderWizard();return;}
    reading=true;renderWizard();
    try{
      const next=await request('samples/preview',{category:category().key,...input});
      if(revision===turn)preview=next;
    }finally{
      if(revision===turn){reading=false;renderWizard();}
    }
  }
  async function readText(file){
    const buffer=await file.arrayBuffer();
    try{return new TextDecoder('utf-8',{fatal:true}).decode(buffer);}
    catch{throw Error('请选择 UTF-8 编码的文本日志。');}
  }
  async function readFiles(list){
    const files=Array.from(list);
    if(!files.length)return;
    invalidate();
    const token=revision;
    reading=true;renderWizard();
    try{
      if(files.length>boot.limits.files||files.reduce((n,f)=>n+f.size,0)>boot.limits.sampleBytes)throw Error('样例最多 20 个文件，共 2 MiB。');
      const data=await Promise.all(files.map(async file=>({name:file.name,text:await readText(file)})));
      if(token===revision)await refreshPreview({source:'files',files:data});
    }catch(error){
      if(token===revision){reading=false;draft.input={source:'files',files:[]};renderWizard();}
      failure(error);
    }
  }
  function highlighted(pattern){
    return esc(pattern).replace(/(\(\?&lt;)([a-zA-Z_][\w]*?)(&gt;)/g,(_,prefix,name,end)=>{
      const ix=report.fields.findIndex(f=>f.name===name);
      const mark=pattern.startsWith('^(?<'+name+'>')||['src_port','dst_port'].includes(name)?'':'<span class="s-re-break"></span>';
      return mark+prefix+'<b class="s-g'+((ix+6)%6)+'">'+name+'</b>'+end;
    });
  }
  function resultStep(){
    const active=report.formats[variant];
    const changes=report.meta.corrections||[];
    return '<div class="s-cols"><section class="s-card">'+
      '<div class="s-head s-row"><div><h2>生成的提取模板（正则表达式）</h2><p class="s-cap">'+
      (esc(report.meta.model)+' · '+(active.origin==='retained'?'历史样例':esc(report.meta.file)+' · '+active.count+' 条日志')+' · '+active.captured.length+' 个命名分组 · '+active.available.length+' 个可提取字段 · 共 '+(report.total-report.summary.hit)+' 行未匹配')+
      '</p></div>'+button('full','查看参数','outline','','expand')+'</div>'+
      (changes.length?'<div class="s-warning" role="status">同类规则的枚举解释有差异，已按至少三分之二的一致结果调整 '+changes.length+' 项，请在发布前核对。<details><summary>查看调整</summary><pre>'+esc(JSON.stringify(changes,null,2))+'</pre></details></div>':'')+
      (report.merge.previous?'<div class="s-detail">'+mergeNote()+'</div>':'')+chips(report.formats)+
      '<div class="s-detail"><div class="template"><pre>'+esc(active.template).replaceAll('&lt;*&gt;','<em>&lt;*&gt;</em>')+'</pre></div>'+
      '<pre class="s-code s-pattern" tabindex="0"><code>'+highlighted(active.pattern)+'</code></pre>'+
      '<details class="details-json"><summary>查看 POI 映射和模块取值限制</summary><pre class="s-code">'+esc(JSON.stringify({field_mapping:active.field_mapping,guards:active.guards},null,2))+'</pre></details>'+
      (active.available.length?'':'<div class="s-check s-warn-text">'+icon('warn')+'此子模板的样例没有提取到选定的 POI 值，请返回第一步调整。</div>')+
      '</div></section></div>';
  }
  function fullResult(){
    const active=report.formats[variant];
    if(active.origin!=='retained')return showFull(report,active.firstIndex);
    const rows=report.historicalRows.filter(row=>row.format===active.id);
    showFull({rows,fields:report.fields,defaults:{},meta:{...report.meta,title:'历史保留样例',
      file:rows[0].file,sample:true,total:rows.length,done:rows.length}},0);
  }
  async function generate(){
    if(busy||!preview?.canGenerate)return;
    const task=new AbortController();
    busy=task;
    openDialog('生成提取模板','<div class="modal-body"><div class="s-row">'+'正在调用模型生成模板、对齐 POI 并校验参数…'+'</div>'+
      '<progress max="100" id="s-progress" aria-label="模板生成进度"></progress></div>'+
      '<div class="modal-foot">'+button('stop','停止生成')+'</div>','small','progress');
    const cancel=()=>{if(busy===task&&!dialog.open)stop();};
    dialog.addEventListener('close',cancel);
    try{
      const result=await request('generate',{...configuration(),...draft.input},'POST',task.signal);
      if(busy!==task||!dialog.open||dialog.dataset.kind!=='progress'||state.page!=='wizard')return;
      report={...result,sourceFields:workspace.fieldsFor(category())};
      variant=Math.max(0,report.formats.findIndex(f=>f.count));step=3;page('wizard');
    }catch(error){
      if(!task.signal.aborted)throw error;
    }finally{
      dialog.removeEventListener('close',cancel);
      if(busy===task){
        busy=null;
        if(dialog.dataset.kind==='progress')closeDialog();
      }
    }
  }
  function stop(){busy?.abort();busy=null;}
  function validationStep(){
    const upload=report.validation;
    let result=upload?.result;
    if(!upload)result=report.summary;
    const waiting=upload&&!upload.error&&!result;
    const status=waiting?'正在验证':upload?.error?'验证失败':result?.hit?'验证完成':'无匹配';
    return '<div class="s-cols s-verification"><section class="s-card">'+
      '<div class="s-head"><h2>上传验证文件</h2><p class="s-cap">使用第三步确认的 '+report.formats.length+' 个子模板逐行验证，空白行不参与计算。</p>'+mergeNote()+'</div>'+
      '<div class="s-detail"><input type="file" id="validation-file" accept=".log,.txt,.csv,text/plain" hidden>'+
      button('pick-validation',icon('upload')+'<b>点击选择文件，或将日志文件拖拽到此处</b>'+
        '<small class="s-cap">.log / .txt / .csv · UTF-8 编码 · 每行一条日志</small>','s-drop','id="validation-drop"')+
      (upload?'<div class="s-file">'+icon('file')+'<div><b>'+esc(upload.name)+'</b></div>'+
        badge(status,waiting?'blue':result?.hit?'ok':'warn')+button('clear-validation','','icon','aria-label="移除验证文件"','x')+'</div>':'')+
      (upload?.error?'<div class="s-warning" role="alert">'+icon('warn')+esc(upload.error)+'</div>':'')+
      (upload&&result?.hit===0?'<div class="s-warning">'+icon('warn')+'没有日志匹配当前模板，请更换文件或返回检查模板后再发布。</div>':'')+'</div></section>'+
      '<section class="s-card s-padding s-match" aria-live="polite"><h2>'+(upload?'验证结果':'样例匹配结果')+'</h2>'+(!upload?'<p class="s-cap">上传独立验证文件后可发布。</p>':'')+
      (result?'<div class="s-summary"><strong class="'+(result.hit?'':'s-warn-text')+'">'+esc(displayRate(result.hit,result.total))+'</strong>'+
        '<div><b>总匹配率</b><p class="s-cap">样本'+fmt(result.total)+'行，成功匹配'+fmt(result.hit)+'行，未匹配'+fmt(result.total-result.hit)+'行</p></div></div>'+
        '<div class="s-meter"><i style="width:'+result.percent+'%"></i></div>':
        '<p class="s-muted">'+(waiting?'正在逐行匹配日志…':'上传文件后将自动计算匹配率。')+'</p>')+
      '<div class="s-breakdown"><div class="s-row s-cap"><span>模板格式</span><span>匹配行数</span><span>占比</span></div>'+
      report.formats.map((f,i)=>'<div class="s-row"><span>子模板'+(letters[f.id]??(f.id+1))+'</span>'+
        '<b>'+(result?fmt(result.counts[i])+' 行':empty)+'</b><span>'+(result?esc(displayRate(result.counts[i],result.total)):empty)+'</span></div>').join('')+'</div>'+
      '</section></div>'+
      (result?.misses.length?'<section class="s-card s-unmatched"><div class="s-row s-head"><h2>未匹配日志示例</h2>'+
        '<span class="s-cap">显示前 '+result.misses.length+' 条，左侧为文件行号</span></div>'+
        '<div class="s-detail"><pre class="s-code s-examples" tabindex="0">'+result.misses.map(m=>
          '<span class="s-number">'+m.line+'</span>'+esc(m.reason||'')+'　'+esc(m.raw)).join('\n')+'</pre></div></section>':'');
  }
  async function validateFile(file){
    if(!file)return;
    const current=report,upload={name:file.name};
    current.validation=upload;
    renderWizard();
    try{
      if(file.size>boot.limits.validationBytes)throw Error('验证文件不能超过 12 MiB。');
      const text=await readText(file);
      if(current.validation!==upload||report!==current)return;
      upload.result=await request('validate',{generationId:current.generationId,file:file.name,text});
    }catch(error){upload.error=error.message;}
    if(report===current&&current.validation===upload&&state.page==='wizard'&&step===4)renderWizard();
  }
  function confirmPublish(){
    const result=report.validation.result;
    if(report.formats.some(f=>!f.available.length))return toast('存在无法提取任何 POI 字段的子模板，请返回第一步调整。');
    const captured=distinct(report.formats.flatMap(f=>f.available));
    openDialog('发布日志模板','<div class="modal-body"><p class="modal-info">确认将「'+esc(draft.name)+'」发布到 '+esc(product(activeProfile()))+
      ' 的模板列表？</p>'+mergeNote()+'<div class="s-tools">'+badge(captured.length+' 个提取字段','grey')+
      badge(report.formats.length+' 种格式变体','grey')+badge('验证匹配率 '+displayRate(result.hit,result.total),'ok')+'</div></div>'+
      footer('确认发布','studio-confirm'),'small','publish');
  }
  async function commit(status){
    if(saving)return;
    saving=true;
    try{
      const result=report.validation?.result;
      const saved=await request(status===1?'publish':'drafts',{
        id:draft.id,generationId:report.generationId,validationId:result?.validationId
      });
      const replaced=new Set([saved.id,...(saved.removedIds??[])]);
      for(let i=assets.length-1;i>=0;i--)if(replaced.has(assets[i].id))assets.splice(i,1);
      assets.unshift(saved);
      draft.id=saved.id;
      if(dialog.open)closeDialog();
      Object.assign(filter,{status:0,q:'',page:1,product:'',days:0});
      page('overview');toast(status===1?'已发布，共 '+saved.formatCount+' 个子模板':'模板已保存为草稿');
    }finally{saving=false;}
  }
  function removeDraft(id){
    const item=asset(id);
    if(item?.status!==3)return;
    openDialog('删除草稿','<div class="modal-body">确定删除「'+esc(item.name)+'」的草稿？</div>'+
      footer('删除草稿','studio-confirm-delete','','danger'),'small','delete-draft');
    dialog.dataset.id=id;
  }
  function back(){
    if(step<2){page('overview');return;}
    step--;variant=0;page('wizard');
  }
  function search(){
    const q=$('global-search').value.trim().toLowerCase();
    const list=assets.filter(t=>{
      const p=profile(t.profile);
      return [t.name,t.id,product(p),p.kind,p.log].join(' ').toLowerCase().includes(q);
    });
    $('s-suggestions').innerHTML=list.map(t=>button('jump','<span>'+esc(t.name)+'</span><small>'+esc(product(profile(t.profile)))+'</small>','','data-id="'+esc(t.id)+'"')).join('')||
      '<span class="s-cap">未找到匹配的模板或日志源</span>';
    show('s-suggestions',true);
  }
  function notifications(){
    const pending=assets.filter(t=>t.status===2);
    openDialog('待验证模板','<div class="modal-body s-messages">'+(pending.map(t=>button('jump',esc(t.name)+icon('right'),'','data-id="'+t.id+'"')).join('')||
      '<div class="empty">暂无待验证模板</div>')+'</div>','small','notices');
  }
  function jump(id){
    if(dialog.open)closeDialog();
    $('global-search').value='';show('s-suggestions',false);
    return asset(id).status===1?testPublished(id):openDraft(id);
  }

  function navigate(name){
    if(name!=='wizard'){revision++;if(busy)stop();}
    if(name==='overview')overview();

    if(name==='wizard')renderWizard();
    show('s-bell-dot',assets.some(t=>t.status===2));
  }
  function sampleField(){
    if(!fieldsFor(activeProfile(),draft).length){toast('请至少选择一个 POI 字段');return false;}
    return true;
  }
  async function action(name,el){
    const i=Number(el.dataset.index),id=el.dataset.id;
    switch(name){

      case 'filter':filter.status=i;filter.page=1;overview();break;
      case 'reset':Object.assign(filter,{product:'',status:0,q:'',page:1});overview();break;
      case 'page':filter.page=i;table();$('overview').querySelector('.s-inventory').scrollIntoView({block:'nearest'});break;
      case 'new':await openDraft(null);break;
      case 'choose':{
        if(el.dataset.key===category().key)break;
        const old=activeProfile(),p=profileForCategory(el.dataset.key);
        const next=newDraft(p);
        if(draft.desc!==old.desc)next.desc=draft.desc;
        draft=next;invalidate();variant=0;
        renderWizard();
        directory.tree.querySelector('[aria-current=true]')?.focus({preventScroll:true});
        break;
      }
      case 'open':if(asset(id)?.status===1)await testPublished(id);else await openDraft(id);break;
      case 'reuse':await testPublished(id);break;
      case 'edit':await openDraft(id);break;
      case 'delete':removeDraft(id);break;
      case 'confirm-delete':{
        const removed=asset(dialog.dataset.id);
        if(removed&&removed.status===3){
          await request('templates/'+removed.id,undefined,'DELETE');
          assets.splice(assets.indexOf(removed),1);
        }
        closeDialog();overview();toast('已删除草稿');break;
      }
      case 'back':back();break;
      case 'cancel':page('overview');break;
      case 'step':if(i<step){step=i;variant=0;page('wizard');}break;
      case 'next':if(sampleField()){invalidate();await enter(2);}break;
      case 'poi-select':selectPoi();break;
      case 'poi-save':
        draft.fieldNames=[...$('poi-choices').querySelectorAll('input:checked')].map(el=>el.value);
        draft.fieldCount=draft.fieldNames.length;
        closeDialog();invalidate();renderWizard();break;
      case 'source':{
        const source=['preset','text'][i];
        if(source===draft.input.source||i===0&&draft.input.source==='files')break;
        await refreshPreview(i===1?{source,text:''}:{source});break;
      }
      case 'preview':await refreshPreview(draft.input);break;
      case 'fill':{
        const turn=++revision;
        const sample=await request('categories/'+category().key+'/sample');
        if(turn===revision)await refreshPreview({source:'text',text:sample.text});
        break;
      }
      case 'files':$('sample-files').click();break;
      case 'preset':await refreshPreview({source:'preset'});break;
      case 'detach':await refreshPreview({source:'files',files:(draft.input.files||[]).filter((_,j)=>j!==i)});break;
      case 'variant':variant=i;renderWizard();break;
      case 'generate':await generate();break;
      case 'stop':stop();closeDialog();break;
      case 'to-validation':step=4;page('wizard');break;
      case 'pick-validation':$('validation-file').click();break;
      case 'clear-validation':delete report.validation;renderWizard();break;
      case 'full':fullResult();break;
      case 'publish':confirmPublish();break;
      case 'save':await commit(3);break;
      case 'confirm':await commit(1);break;
      case 'jump':await jump(id);break;
      case 'notices':notifications();break;
    }
  }
  document.addEventListener('input',e=>{
    const el=e.target,n=el.dataset.control;
    if(n==='desc'){draft.desc=el.value;invalidate();}
    if(el.id==='sample-text'){
      draft.input.text=el.value;invalidate();
      $('generate-template').disabled=true;$('sample-preview').innerHTML=previewPane();
    }
    if(n==='query'){
      filter.q=el.value;filter.page=1;table();
    }
  });
  document.addEventListener('change',e=>{
    const n=e.target.dataset.control,v=e.target.value;
    if(e.target.id==='sample-files')readFiles(e.target.files);
    if(e.target.id==='validation-file')validateFile(e.target.files[0]);
    if(n==='product'||n==='days'){
      const f=filter;f.page=1;
      if(n==='product')f.product=v;
      else{f.days=Number(v);f.product='';}
      overview();
    }
  });
  $('global-search').oninput=search;$('global-search').onfocus=search;
  $('global-search').onkeydown=e=>{
    if(e.key==='Escape'){show('s-suggestions',false);e.target.blur();}
    if(e.key==='Enter')$('s-suggestions').querySelector('button')?.click();
  };
  document.addEventListener('click',e=>{if(!e.target.closest('.s-global'))show('s-suggestions',false);});
  document.addEventListener('focusin',e=>{if(!e.target.closest('.s-global'))show('s-suggestions',false);});
  $('wizard').addEventListener('dragover',e=>{e.preventDefault();});
  $('wizard').addEventListener('drop',e=>{
    e.preventDefault();
    if(e.target.closest('#s-drop, #validation-drop'))e.stopPropagation();
    if(e.target.closest('#validation-drop')){
      if(e.dataTransfer.files.length!==1)return toast('请一次选择一个验证文件。');
      validateFile(e.dataTransfer.files[0]);
    }else if(e.target.closest('#s-drop'))readFiles(e.dataTransfer.files);
  });
  return {action,navigate,route,restore,category};
})();

const workspace=createWorkspace();
const api=workspace.api;
await init();
})().catch(error=>{
  const loading=document.getElementById('loading');
  loading.hidden=false;
  loading.textContent='工作区载入失败，请检查后端服务并刷新页面。'+error.message;
});
