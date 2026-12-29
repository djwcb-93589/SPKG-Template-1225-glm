import {generateGLM,modelPreview} from './glm.mjs';
import {randomUUID} from 'node:crypto';
import {readFileSync, mkdirSync, renameSync, writeFileSync, rmSync} from 'node:fs';
import {dirname} from 'node:path';
import {bank,categoryFor,check,fieldsFrom,metadata,selection} from './catalog.mjs';
import {compileAuto} from './rules.mjs';

export const limits = {bodyBytes:16*1024*1024, sampleBytes:2*1024*1024, sampleLines:5000,
  validationBytes:12*1024*1024, lineChars:16384, files:20, previewPerFormat:100};
const percent = (n,d)=>d ? Math.round(1000*n/d)/10 : 0;
const sample = c=>({name:c.file,text:c.rows.map(r=>r.raw).join('\n')});

const filename = s=>{
  check(typeof s==='string' && s.trim() && s.length<=255 && !/[\/\\\u0000-\u001f]/.test(s),
    '请提供文件名，不要包含目录。');
  return s;
};

function documents(input,c) {
  if(input.source==='preset') return [sample(c)];
  if(input.source==='text') return [{name:'粘贴文本',text:input.text}];
  check(input.source==='files' && Array.isArray(input.files) && input.files.length>0, '请选择样例文件或输入文本。');
  check(input.files.length<=limits.files,'文件数量超出上限。',413);
  return input.files.map(f=>({name:filename(f?.name),text:f?.text}));
}

function* lines(text) {
  check(typeof text==='string' && !text.includes('\0'),'请提供 UTF-8 编码的日志文本。');
  let sourceLine=0,start=text.charCodeAt(0)===0xFEFF?1:0;
  const newline=/\r\n?|\n/g;
  while(start<text.length){
    const end=newline.exec(text);
    const raw=text.slice(start,end?.index??text.length);
    start=end?newline.lastIndex:text.length;
    sourceLine++;
    if(!raw.trim())continue;
    check(raw.length<=limits.lineChars,'存在过长的日志行。',413);
    yield {raw,sourceLine};
  }
}

function readSamples(input,c) {
  const records=[],files=[];
  let bytes=0;
  for(const doc of documents(input,c)) {
    check(typeof doc.text==='string','文件缺少文本内容。');
    const size=Buffer.byteLength(doc.text), before=records.length;
    bytes+=size;
    check(bytes<=limits.sampleBytes,'样例总大小不能超过 2 MiB。',413);
    for(const entry of lines(doc.text)){
      check(records.length<limits.sampleLines,'样例最多支持 5000 行。',413);
      records.push({...entry,line:records.length+1,file:doc.name});
    }
    files.push({name:doc.name,bytes:size,count:records.length-before});
  }
  check(records.length,'日志样例没有非空行。');
  return {records,files};
}


// Both validation and reuse compile from stored template/mapping data. Ignore any client regex.
function replay(report,input,preview=false) {
  const text=input.text;
  check(typeof text==='string','请先选择日志文件。');
  check(Buffer.byteLength(text)<=limits.validationBytes,'验证文件不能超过 12 MiB。',413);
  const file=filename(input.file??'验证文本');
  const rules=report.formats??report.rules;
  const engine=compileAuto(rules,report.fields);
  const counts=rules.map(()=>0),misses=[],rows=[];
  let total=0,hit=0,unmapped=0;
  for(const {raw,sourceLine} of lines(text)){
    total++;
    const match=engine.match(raw);
    const ok=match&&!match.issues.length&&Object.values(match.parameters).some(v=>v!==null);
    if(ok){hit++;counts[match.rule.id]++;}
    else{
      if(match)unmapped++;
      if(misses.length<5)misses.push({line:sourceLine,raw:raw.length>300?raw.slice(0,300)+'…':raw,
        reason:match?.issues.join('、')||(match?'已选字段没有值':'未匹配模板')});
    }
    if(preview){
      check(total<=limits.sampleLines,'复用解析请按 5000 行分批提交。',413);
      rows.push({line:total,sourceLine,file,raw,matched:!!ok,source:ok?'regex':'unmatched',
        format:match?.rule.id??null,template:match?.rule.template??null,template_regex:match?.rule.pattern??null,
        parameters:match?.parameters??Object.fromEntries(report.fields.map(f=>[f.name,null])),
        evidence:match?.evidence??{},issues:ok?[]:match?.issues.length?match.issues:[match?'已选字段没有值':'未匹配模板']});
    }
  }
  check(total,'文件没有非空日志行。');
  const summary={file,total,hit,unmapped,percent:percent(hit,total),counts,misses};
  if(preview)return {id:report.id,mode:'regex',fields:report.fields,rows,summary,calls:[]};
  return {validationId:randomUUID(),generationId:report.generationId,...summary};
}
function initialState(){
  return {schema:2,fields:bank.fields,assets:[]};
}

function persist(path,data){
  if(!path)return;
  mkdirSync(dirname(path),{recursive:true});
  const temp=path+'.'+randomUUID()+'.tmp';
  try{
    writeFileSync(temp,JSON.stringify(data),{encoding:'utf8',mode:0o600,flag:'wx'});
    renameSync(temp,path);
  }finally{
    rmSync(temp,{force:true});
  }
}

function brief(asset){
  const {input,fields,validation,rules,snapshot,...summary}=asset;
  return {...summary,fieldCount:summary.fieldNames.length};
}

// One private installation. Only an explicit save/publish persists input. Validation text is never stored.
export function createWorkflow(path,client){
  check(client&&typeof client.infer==='function','未配置模型客户端。',500);
  let state=initialState();
  if(path){
    try{state=JSON.parse(readFileSync(path,'utf8'));}
    catch(err){if(err.code!=='ENOENT')throw err;}
  }
  check(state.schema===2&&Array.isArray(state.assets)&&Array.isArray(state.fields),'状态文件格式不兼容，请使用独立的数据目录。',500);
  const sessions=new Map();
  const ttl=30*60*1000;
  const prune=()=>{
    for(const [id,r] of sessions)if(r.expires<=Date.now())sessions.delete(id);
  };
  const timer=setInterval(prune,60000);
  timer.unref();
  function update(patch){
    const next={...state,...patch};
    persist(path,next);
    state=next;
  }
  function session(id){
    prune();
    const item=sessions.get(id);
    check(item,'生成结果不存在或已过期，请重新生成。',404);
    return item;
  }
  function assetFor(id){
    const asset=state.assets.find(t=>t.id===id);
    check(asset,'找不到指定模板。',404);
    return asset;
  }
  function save(input,status){
    const item=session(input.generationId);
    const {report,validation}=item;
    if(status===1){
      check(validation?.hit>0 && validation.validationId===input.validationId,
        '请使用当前生成结果上传验证文件，至少命中一行后再发布。',409);
      check(report.formats.every(f=>f.available.length),'存在无法返回已选 POI 的子模板，请重新选择字段。',422);
    }
    const previous=input.id==null?null:assetFor(input.id);
    // Save a separate draft when editing a published asset.
    const id=previous && !(status===3&&previous.status===1)?previous.id:'tpl_'+randomUUID();
    const {name,desc,key,fieldNames,fields,formats,source}=report;
    const asset={id,profile:categoryFor(key).profile,category:key,name,desc,fieldNames,fields,
      mode:report.mode,snapshot:item.snapshot,source,input:item.input,status,updated:new Date().toISOString(),score:validation?.percent,
      rules:formats,
      validation:validation && {...validation,misses:undefined}};
    update({assets:[asset,...state.assets.filter(a=>a.id!==id)]});
    return brief(asset);
  }
  return {
    close:()=>{clearInterval(timer);sessions.clear();},
    catalog:()=>({mode:'glm',strategy:'two-stage',model:client.model,modelPort:client.port,timeoutMs:client.timeout,version:bank.version,limits,categories:bank.categories.map(metadata),
      fields:state.fields,defaultFields:bank.fields,assets:state.assets.map(brief)}),
    category(key){
      const c=categoryFor(key);
      return {...metadata(c),fields:state.fields};
    },
    sample:key=>sample(categoryFor(key)),
    reference(key){
      const c=categoryFor(key);
      return {rows:c.rows.map(({raw},i)=>({raw,line:i+1})),fields:state.fields,source:'sample'};
    },
    inventory:()=>state.fields,
    setFields(input){
      const fields=fieldsFrom(input.fields);
      update({fields});
      return {fields};
    },
    select:input=>selection(input,state.fields),
    preview(input){
      const c=categoryFor(input.category);
      return modelPreview(input,c.key,readSamples(input,c),limits.previewPerFormat);
    },
    async generate(input,signal){
      const config=selection(input,state.fields);
      const report=await generateGLM(client,config,input,readSamples(input,categoryFor(config.category)),
        limits.previewPerFormat,signal);
      const normalized={source:input.source};
      if(input.source==='files')normalized.files=documents(input,categoryFor(input.category));
      if(input.source==='text')normalized.text=input.text;
      prune();
      while(sessions.size>=24)sessions.delete(sessions.keys().next().value);
      // For model results keep a snapshot so that saving and reading do not invoke GLM again.
      const {rows,formats,...info}=report;
      const snapshot={rows,fields:report.fields,meta:report.meta,formats,summary:report.summary,defaults:{}};
      sessions.set(report.generationId,{input:normalized,snapshot,
        report:{...info,formats:formats.map(({lines,...rule})=>rule)},expires:Date.now()+ttl});
      return report;
    },
    validate(input){
      const item=session(input.generationId);
      item.validation=null;
      item.validation=replay(item.report,input);
      return item.validation;
    },
    list:()=>state.assets.map(brief),
    detail(id){
      const {snapshot,...detail}=assetFor(id);
      return detail;
    },
    result(id){
      const {snapshot}=assetFor(id);
      return {...snapshot,id,meta:{...snapshot.meta,id}};
    },
    parse(id,input){
      const asset=assetFor(id);
      check(asset.status===1,'请先验证并发布模板。',409);
      return replay(asset,input,true);
    },
    draft:input=>save(input,3),
    publish:input=>save(input,1),
    deleteDraft(id){
      check(assetFor(id).status===3,'仅可删除草稿。',409);
      update({assets:state.assets.filter(a=>a.id!==id)});
      return {deleted:id};
    }
  };
}
