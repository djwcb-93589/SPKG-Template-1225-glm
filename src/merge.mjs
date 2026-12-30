import {Problem,check} from './catalog.mjs';
import {compileAuto} from './rules.mjs';

// The compiler numbers slots from left to right. Horizontal whitespace outside
// a capture has the same meaning in the generated expressions. Never collapse
// two otherwise equal layouts that admit different discriminator values.
function signature(rule){
  const guards=Object.keys(rule.guards??{}).sort().map(k=>[k,[...new Set(rule.guards[k])].sort()]);
  return JSON.stringify([rule.template.replace(/[ \t]+/g,' '),guards]);
}

const slot=op=>typeof op==='string'?op:op.slot;

function combineMapping(old,next){
  for(const [key,op] of Object.entries(next)){
    if(!Object.hasOwn(old,key)){
      old[key]=structuredClone(op);
      continue;
    }
    const prev=old[key];
    const conflict=()=>{throw new Problem(422,'相同子模板的 '+key+' 映射冲突，已保留原版。请核对 POI 定义和日志类型。');};
    if(prev.constant&&prev.constant===op.constant)continue;
    if(prev.join&&prev.separator===op.separator&&JSON.stringify(prev.join)===JSON.stringify(op.join))continue;
    if(!slot(prev)||slot(prev)!==slot(op)||!!prev.map!==!!op.map)conflict();
    if(prev.map){
      for(const [code,value] of Object.entries(op.map)){
        if(Object.hasOwn(prev.map,code)&&prev.map[code]!==value)conflict();
      }
      prev.map={...prev.map,...op.map};
    }
  }
}

// Nothing from prior uploads goes to GLM. The candidate is built in memory
// and used without modification by /validate and /publish.
export function mergeReport(batch,assets,previewLimit){
  const entries=[],index=new Map(),fields=new Map();
  const addFields=list=>{for(const f of list)fields.set(f.name,f);};
  function incorporate(rules){
    return rules.map(rule=>{
      const key=signature(rule);
      let entry=index.get(key);
      if(!entry){
        const {template,guards,field_mapping}=rule;
        entry={id:entries.length,template,guards,field_mapping:structuredClone(field_mapping)};
        index.set(key,entry);
        entries.push(entry);
      }else combineMapping(entry.field_mapping,rule.field_mapping);
      return entry.id;
    });
  }

  const history=assets.map(asset=>{
    addFields(asset.fields);
    return {ids:incorporate(asset.rules),rows:asset.snapshot.rows};
  });
  const previous=entries.length;
  addFields(batch.fields);
  const ids=incorporate(batch.formats);
  const added=entries.length-previous;
  const merge={previous,generated:batch.formats.length,added,duplicates:ids.length-added,total:entries.length};
  if(!previous&&added===ids.length){
    return {...batch,formats:batch.formats.map(f=>({...f,origin:'added'})),merge,historicalRows:[]};
  }

  const definitions=[...fields.values()];
  let engine;
  try{engine=compileAuto(entries,definitions);}
  catch{throw new Problem(422,'合并后规则无法编译，请核对占位符、枚举和取值依据。');}
  function project(row,id){
    const own=engine.match(row.raw,id);
    const best=engine.match(row.raw);
    // A new, more specific rule must not silently change prior extraction.
    check(own&&!own.issues.length&&best&&!best.issues.length&&definitions.every(({name})=>
      best.parameters[name]===own.parameters[name]&&
      (row.parameters[name]==null||row.parameters[name]===own.parameters[name])),
      '合并后子模板对同一条日志的解释冲突，请核对原文和 POI 映射。',422);
    return {...row,format:id,template:own.rule.template,template_regex:own.rule.pattern,
      parameters:own.parameters,evidence:own.evidence};
  }
  const groups=entries.map(()=>[]);
  const rows=batch.rows.map((row,i)=>{
    const id=ids[row.format];
    groups[id].push(i);
    return project(row,id);
  });
  const historicalRows=[];
  for(const previousBatch of history){
    for(const row of previousBatch.rows){
      const id=previousBatch.ids[row.format];
      const sample=project(row,id);
      if(groups[id].length)continue;
      // Prefer an example that actually exhibits the retained POIs, even if
      // the first line of the original batch had empty captures.
      const score=Object.keys(sample.evidence).length;
      const entry=entries[id];
      if(score>(entry.score??-1)){
        entry.example=sample;
        entry.score=score;
      }
    }
  }
  const formats=engine.rules.map(({re,specificity,...rule})=>{
    const {id}=rule,group=groups[id],count=group.length;
    const samples=group.map(i=>rows[i]);
    if(!count){
      const row={...entries[id].example,historical:true};
      historicalRows.push(row);
      samples.push(row);
    }
    const available=definitions.map(f=>f.name).filter(k=>samples.some(row=>row.parameters[k]!=null));
    const origin=id>=previous?'added':count?'duplicate':'retained';
    return {...rule,origin,count,hit:count,available,firstIndex:group[0]??null,
      lines:samples.slice(0,previewLimit).map(({line,raw,sourceLine,file})=>({line,raw,sourceLine,file}))};
  });
  const corrections=batch.meta.corrections.map(c=>({...c,format:ids[c.format]}));
  return {...batch,merge,formats,rows,historicalRows,fields:definitions,fieldNames:[...fields.keys()],
    meta:{...batch.meta,corrections},summary:{...batch.summary,counts:formats.map(f=>f.count)}};
}

// Keep the most recent batch and one representative row for each absent layout.
// Re-uploading the same template never appends an unbounded archive of samples.
export function snapshotOf(report){
  const {rows,historicalRows,fields,meta,formats,merge,summary}=report;
  const all=rows.concat(historicalRows);
  const counts=formats.map(()=>0),first=[];
  all.forEach((r,i)=>{counts[r.format]++;first[r.format]??=i;});
  return {rows:all,fields,merge,meta:{...meta,historicalCount:historicalRows.length,total:all.length,done:all.length},
    formats:formats.map(f=>({...f,firstIndex:first[f.id],hit:counts[f.id],count:counts[f.id]})),
    summary:{...summary,counts,total:all.length,hit:all.length},defaults:{}};
}
