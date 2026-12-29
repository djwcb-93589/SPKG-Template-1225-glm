// Generic slot compiler. No device-specific field names, gold labels or preset lookups.
const identifier=/^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const token=/\{\{([A-Za-z_][A-Za-z0-9_]{0,63})\}\}/g;
const literal=s=>s.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&').replace(/[ \t]+/g,'[ \\t]+');
function requireRule(ok,message){if(!ok)throw Error(message);}
function text(x){return typeof x==='string'&&x.trim()&&x.length<=1024;}
const obj=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
function checkOperation(op,names){
  const slot=x=>typeof x==='string'&&names.has(x);
  if(slot(op))return;
  requireRule(obj(op),'unresolved direct slot');
  const keys=Object.keys(op);
  requireRule(keys.every(k=>(Object.hasOwn(op,'constant')?['constant','evidence']:Object.hasOwn(op,'join')?['join','separator']:['slot','map']).includes(k)),'unknown rule operator');
  if(Object.hasOwn(op,'constant')){
    requireRule(text(op.constant)&&text(op.evidence),'bad constant');
    return;
  }
  if(Object.hasOwn(op,'join')){
    requireRule(Array.isArray(op.join)&&op.join.length>=2&&op.join.length<=8&&op.join.every(slot)&&
      typeof op.separator==='string'&&op.separator.length<=12,'bad composite');
    return;
  }
  requireRule(slot(op.slot),'unknown slot '+op.slot);
  if(op.map!==undefined)requireRule(obj(op.map)&&Object.keys(op.map).length>0&&
    Object.keys(op.map).length<=128&&Object.entries(op.map).every(([k,v])=>text(k)&&text(v)),'bad enum');
}

function compileTemplate(t,fieldNames){
  const s=t?.template, mapping=t?.field_mapping;
  requireRule(typeof s==='string'&&s.length<16384&&!/[\r\n]/.test(s)&&obj(mapping),'invalid template or mapping');
  const labels=new Set(fieldNames);
  const names=new Set(),parts=[],matches=[...s.matchAll(token)];
  requireRule(matches.length>0&&matches.length<=128&&/[a-zA-Z0-9]{2}/.test(s.replace(token,'')),'missing anchor/slots');
  let last=0,quoted=false;
  for(const m of matches){
    const before=s.slice(last,m.index);
    requireRule(before||last===0,'adjacent slots');
    requireRule(identifier.test(m[1])&&!names.has(m[1]),'duplicate slot '+m[1]);
    names.add(m[1]);
    for(const ch of before)if(ch==='"')quoted=!quoted;
    parts.push({before,name:m[1],quoted});
    last=m.index+m[0].length;
  }
  const tail=s.slice(last);
  requireRule([...parts.map(p=>p.before),tail].every(p=>!/\{\{|\}\}|<\*>/.test(p)),'unsupported placeholder');
  for(const [k,op] of Object.entries(mapping)){
    if(op?.constant)requireRule(s.split(token).filter((_,i)=>i%2===0).some(x=>x.includes(op.evidence)),'invalid evidence');
    requireRule(labels.has(k),'unknown POI '+k);
    checkOperation(op,names);
  }
  // A token inside quotes can contain spaces. Unquoted values stay within their field.
  let pattern='^(?:[A-Za-z]{3}\\s+\\d{1,2}\\s+\\d{2}:\\d{2}:\\d{2}\\s+)?';
  const guards=t.guards??{};
  requireRule(obj(guards)&&Object.keys(guards).every(k=>names.has(k)),'invalid discriminator');
  const captured=[];
  for(const [i,p] of parts.entries()){
    const next=parts[i+1]?.before??tail;
    let inner=p.quoted?'[^"\\r\\n]*?':'[^\\s"]+?';
    if(p.quoted&&next.startsWith('"'))inner='[^"\\r\\n]*';
    if(!p.quoted&&(!next||/^\s/.test(next)))inner='[^\\s"]+';
    if(Object.hasOwn(guards,p.name)){
      const values=guards[p.name];
      requireRule(Array.isArray(values)&&values.length&&values.length<=128&&values.every(text),'invalid guard');
      inner='(?:'+values.map(literal).join('|')+')';
    }
    pattern+=literal(p.before)+'(?<'+p.name+'>'+inner+')';
    captured.push(p.name);
  }
  pattern+=literal(tail)+'$';
  const re=new RegExp(pattern,'d');
  const specificity=parts.reduce((n,p)=>n+p.before.length,tail.length);
  return {template:s,field_mapping:mapping,guards,pattern,re,captured,specificity};
}

function extract(rule,m,raw,fields){
  const groups=m.groups,parameters=Object.fromEntries(fields.map(k=>[k,null])),evidence={},issues=[];
  for(const [poi,op] of Object.entries(rule.field_mapping)){
    let v,q;
    if(typeof op==='string'){v=q=groups[op];}
    else if(Object.hasOwn(op,'constant')){
      if(raw.includes(op.evidence)){v=op.constant;q=op.evidence;}
      else issues.push('unsupported constant '+poi);
    }else if(op.join){
      const positions=op.join.map(name=>m.indices.groups[name]);
      q=raw.slice(Math.min(...positions.map(p=>p[0])),Math.max(...positions.map(p=>p[1])));
      if(op.join.every(k=>groups[k]))v=op.join.map(k=>groups[k]).join(op.separator);
    }else{
      q=groups[op.slot];
      if(!op.map)v=q;
      else if(Object.hasOwn(op.map,q))v=op.map[q];
      else if(/^\d+$/.test(q)&&Object.entries(op.map).every(([k,v])=>/^\d+$/.test(k)&&v===k))v=q;
      else issues.push('未知枚举值 '+poi);
    }
    if(typeof v==='string'&&v!==''&&q){
      parameters[poi]=v;
      evidence[poi]=q;
    }
  }
  return {parameters,evidence,issues};
}

export function compileAuto(templates,fields){
  const names=fields.map(f=>f.name);
  const rules=templates.map((t,id)=>({...compileTemplate(t,names),id}));
  const ranked=[...rules].sort((a,b)=>b.specificity-a.specificity);
  function match(raw,only){
    for(const rule of ranked){
      if(only!=null&&rule.id!==only)continue;
      const m=rule.re.exec(raw);
      if(m)return {rule,...extract(rule,m,raw,names)};
    }
    return null;
  }
  return {rules,match};
}
