import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {Problem,check,categoryFor} from './catalog.mjs';
import {reconcile} from './consistency.mjs';
import {compileAuto} from './rules.mjs';
import {scalarMask,hint,additionalPrompt} from './scalars.mjs';

const prompt=name=>readFileSync(new URL('../data/'+name+'.txt',import.meta.url),'utf8');
const phase1=prompt('phase1'),phase2=prompt('phase2')+'\n'+additionalPrompt;
export const defaultModel='GLM-5.3-Flash';
const masks=[/(\d+\.){3}\d+(:\d+)?/g,/\b\d{2}:\d{2}:\d{2}(?:\.\d+)?\b/g,/\b[0-9a-fA-F]{8,}\b/g,/\/[^\s,]+/g,/([\w-]+\.)+[\w-]+/g];

function entry({line,raw}){
  const timestamp=raw.match(/^[A-Za-z]{3}\s+\d{1,2}\s+\d\d:\d\d:\d\d(?=\s)/)?.[0]??'';
  return {line_id:line,original_content:raw,content:timestamp?raw.slice(timestamp.length).trimStart():raw,timestamp};
}

// Same structural masks as the earlier firewall experiment. No label/template lookup.
export function groupRecords(records){
  const bins=[];
  for(const record of records){
    const row=entry(record);
    const words=masks.reduce((s,re)=>s.replace(re,'<*>'),row.content).trim().split(/\s+/);
    let group,score=0.5;
    for(const bin of bins){
      if(bin.words.length!==words.length)continue;
      const ratio=words.reduce((n,w,i)=>n+Number(bin.words[i]===w&&w!=='<*>'),0)/words.length;
      if(ratio>=score){score=ratio;group=bin;}
    }
    if(!group){group={words,entries:[]};bins.push(group);}
    group.words=words.map((w,i)=>w===group.words[i]?w:'<*>');
    group.entries.push(row);
  }
  return bins.map(({words,entries})=>({hint:words.join(' '),entries}));
}

export function liveClient({baseURL,model=defaultModel,apiKey,onResponse,timeout=300000}){
  let endpoint;
  try{endpoint=new URL(baseURL.trim().replace(/\/+$/,'')+'/chat/completions');}
  catch{throw new Problem(500,'请配置 GLM_BASE_URL，需包含协议、主机和接口前缀。');}
  check(typeof model==='string'&&model.trim()&&Number.isInteger(timeout)&&timeout>=1000&&timeout<=3600000,'检查 GLM_MODEL 和 GLM_TIMEOUT_MS。');
  check(['http:','https:'].includes(endpoint.protocol)&&!endpoint.username&&!endpoint.password&&!endpoint.search&&!endpoint.hash,
    '请检查本地 GLM 接口地址。');
  const headers={'Content-Type':'application/json'};
  if(apiKey)headers.Authorization='Bearer '+apiKey;
  let active=0;
  const waiting=[];
  async function infer(job,signal){
    if(active>=2)await new Promise(resolve=>waiting.push(resolve));
    else active++;
    const started=Date.now();
    try{
      signal?.throwIfAborted();
      const deadline=AbortSignal.timeout(timeout);
      const res=await fetch(endpoint,{method:'POST',headers,redirect:'error',
        signal:signal?AbortSignal.any([signal,deadline]):deadline,
        body:JSON.stringify({model,messages:job.messages,temperature:0,max_tokens:8192,stream:false})});
      check(res.ok,'本地 GLM 返回 HTTP '+res.status+'，请检查模型服务、模型名与鉴权。',502);
      const data=await res.json();
      const choice=data.choices?.[0];
      const raw=choice?.message?.content;
      const stats={stage:job.stage,model:data.model??model,ms:Date.now()-started,finish:choice?.finish_reason,
        usage:{prompt_tokens:data.usage?.prompt_tokens,completion_tokens:data.usage?.completion_tokens,total_tokens:data.usage?.total_tokens},
        batch:job.payload.entries.map(e=>e.line_id)};
      onResponse?.({category:job.payload.dataset_id,stats,raw});
      check(typeof raw==='string'&&raw.trim()&&choice.finish_reason!=='length','本地 GLM 输出为空或被截断。',502);
      let value;
      try{
        value=JSON.parse(raw.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i,'$1'));
      }catch{throw new Problem(502,'本地 GLM 返回内容不是完整 JSON。');}
      check(Array.isArray(value?.templates)&&Array.isArray(value?.records),'本地 GLM 返回的 JSON 结构错误。',502);
      return {job,stats,value};
    }catch(e){
      if(e instanceof Problem)throw e;
      if(e.name==='TimeoutError')throw new Problem(504,'本地 GLM 请求超时。');
      throw new Problem(502,signal?.aborted?'已取消本次模型请求。':'连接本地 GLM 失败，请检查网络与模型服务。');
    }finally{
      const resume=waiting.shift();
      if(resume)resume();else active--;
    }
  }
  return {model,infer,timeout,port:Number(endpoint.port||(endpoint.protocol==='https:'?443:80))};
}

// Match literal segments in order. Model output is never executed as arbitrary regex.
export function covers(template,content){
  if(typeof template!=='string'||template.length>16384||/[\r\n]/.test(template))return false;
  const parts=template.split('<*>');
  if(parts.length<2||!/[a-zA-Z0-9]{2}/.test(parts.join('')))return false;
  if(!content.startsWith(parts[0])||!content.endsWith(parts.at(-1)))return false;
  let start=parts[0].length;
  for(const part of parts.slice(1,-1)){
    const i=content.indexOf(part,start);
    if(i<0)return false;
    start=i+part.length;
  }
  return start<=content.length-parts.at(-1).length;
}

export function modelPreview(input,category,docs,cap){
  const {records,files}=docs;
  const formats=groupRecords(records).map(({entries},id)=>({id,count:entries.length,
    lines:entries.slice(0,cap).map(e=>records[e.line_id-1])}));
  return {category,source:input.source,mode:'glm',files,total:records.length,hit:null,formats,
    misses:{id:-1,count:0,lines:[]},canGenerate:true};
}


function job(stage,category,entries,system,payload){
  return {stage,payload:{dataset_id:category,entries},messages:[
    {role:'system',content:system},{role:'user',content:JSON.stringify(payload)}]};
}

function groupTemplates(outputs,config,records){
  const templates=new Map(),category=config.category;
  const prepare=scalarMask([{key:category,entries:records.map(r=>r.raw)}],category);
  const guards=new Set(categoryFor(category).discriminators??[]);
  for(const {job,value} of outputs){
    const {entries}=job.payload;
    check(value.records.length===entries.length,'模板生成返回的行数不符。',502);
    const definitions=new Map();
    for(const t of value.templates){
      check(typeof t?.template_id==='string'&&t.template_id.length>0&&!definitions.has(t.template_id)&&
        typeof t.template==='string'&&t.template.length<=16384,'模板编号或内容无效。',502);
      definitions.set(t.template_id,t.template);
    }
    for(const e of entries){
      const matches=value.records.filter(r=>r?.line_id===e.line_id);
      const text=definitions.get(matches[0]?.template_id);
      check(matches.length===1&&covers(text,e.content),'模型模板未覆盖第 '+e.line_id+' 行，请调整样例。',502);
      const template=prepare(text);
      let item=templates.get(template);
      if(!item){
        let re;
        try{re=compileAuto([{template,field_mapping:{}}],config.fields).rules[0].re;}
        catch{throw new Problem(502,'第 '+e.line_id+' 行的模板含无效占位符或缺少固定文本。');}
        const guarded=[];
        for(const m of template.matchAll(/(?:^|\s)([A-Za-z_][\w.-]*)="?\{\{(s\d+)\}\}/g)){
          if(guards.has(m[1]))guarded.push(m[2]);
        }
        item={template,template_id:'T'+(templates.size+1),entries:[],observations:{},guarded,re};
        templates.set(template,item);
      }
      const captured=item.re.exec(records[e.line_id-1].raw)?.groups;
      check(captured,'正则无法覆盖第 '+e.line_id+' 行，请检查样例和分隔符。',502);
      item.entries.push(e);
      for(const [k,v] of Object.entries(captured)){
        const seen=item.observations[k]??=[];
        if(!seen.includes(v))seen.push(v);
      }
    }
  }
  return [...templates.values()];
}

function mappingJob(config,t){
  const payload={dataset_id:config.category,template_id:t.template_id,template:t.template,
    observed_values:Object.fromEntries(Object.entries(t.observations).map(([k,v])=>[k,v.slice(0,16)])),
    poi_definitions:Object.fromEntries(config.fields.map(f=>[f.name,f.description]))};
  const request=hint(job('mapping',config.category,t.entries,phase2,payload),t.template);
  check(request.messages[1].content.length<=100000,'映射上下文过大，请减少样例或 POI 数量。',413);
  return request;
}

function buildRule(config,item,value,records){
  const {template,template_id,observations,guarded,entries}=item;
  const t=value.templates[0];
  check(value.templates.length===1&&t?.template_id===template_id&&value.records.length===0,
    '模型映射未指向对应模板 '+template_id+'。',502);
  const guards=Object.fromEntries(guarded.map(slot=>[slot,observations[slot]]));
  const rule={template,field_mapping:t.field_mapping,guards};
  let engine;
  try{engine=compileAuto([rule],config.fields);}
  catch{throw new Problem(502,'映射规则无效，检查 '+template_id+' 的字段名、占位符、枚举和常量依据。');}
  for(const {line_id} of entries){
    const hit=engine.match(records[line_id-1].raw);
    check(hit&&!hit.issues.length,'映射规则未通过第 '+line_id+' 行回放，请重新生成。',502);
  }
  return rule;
}

export async function generateGLM(client,config,input,docs,cap,signal){
  const {records,files}=docs;
  const calls=[],started=Date.now(),cancel=new AbortController();
  const abort=signal?AbortSignal.any([signal,cancel.signal]):cancel.signal;
  async function execute(jobs){
    const replies=[];
    for(let i=0;i<jobs.length;i+=2){
      try{
        const group=await Promise.all(jobs.slice(i,i+2).map(j=>client.infer(j,abort)));
        for(const reply of group){
          replies.push(reply);
          calls.push(reply.stats);
        }
      }catch(e){cancel.abort();throw e;}
    }
    return replies;
  }
  const jobs=[];
  for(const group of groupRecords(records)){
    for(let i=0;i<group.entries.length;i+=4){
      const entries=group.entries.slice(i,i+4).map(({line_id,content})=>({line_id,content}));
      jobs.push(job('template',config.category,entries,phase1,{entries}));
    }
  }
  const items=groupTemplates(await execute(jobs),config,records);
  const stage1Ms=Date.now()-started;
  const replies=await execute(items.map(t=>mappingJob(config,t)));
  const rules=items.map((t,i)=>buildRule(config,t,replies[i].value,records));
  const corrections=reconcile(rules);
  const engine=compileAuto(rules,config.fields);
  const rows=Array(records.length);
  const formats=engine.rules.map(({re,specificity,...rule})=>{
    const group=items[rule.id].entries.map(e=>records[e.line_id-1]);
    const available=new Set();
    for(const r of group){
      const hit=engine.match(r.raw,rule.id);
      for(const [k,v] of Object.entries(hit.parameters))if(v!==null)available.add(k);
      rows[r.line-1]={...r,format:rule.id,template:rule.template,template_regex:rule.pattern,
        parameters:hit.parameters,evidence:hit.evidence,source:'glm',issues:hit.issues};
    }
    return {...rule,count:group.length,hit:group.length,firstIndex:group[0].line-1,
      available:config.fieldNames.filter(k=>available.has(k)),lines:group.slice(0,cap)};
  });
  // Refuse conflicting interpretations rather than silently changing a value on reuse.
  for(const row of rows){
    const hit=engine.match(row.raw);
    check(hit&&!hit.issues.length&&config.fieldNames.every(k=>row.parameters[k]===hit.parameters[k]),
      '第 '+row.line+' 行存在相互冲突的匹配规则，请按日志格式分开生成。',422);
  }
  const total=rows.length;
  const meta={id:randomUUID(),title:config.name,file:files.map(f=>f.name).join('、'),category:config.category,
    sample:input.source==='preset',model:client.model,status:'complete',total,done:total,
    strategy:'two-stage',corrections,stage1Ms,stage2Ms:Date.now()-started-stage1Ms};
  return {...config,mode:'glm',key:config.category,generationId:meta.id,meta,source:input.source,files,total,
    formats,rows,calls,summary:{total,hit:total,percent:100,counts:formats.map(f=>f.count),misses:[]},defaults:{}};
}
