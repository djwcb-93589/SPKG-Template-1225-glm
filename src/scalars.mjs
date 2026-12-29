export function number(template){
  let i=0;
  return template.replace(/<\*>/g,()=>'{{s'+(++i)+'}}');
}

// Learn discriminators only from the supplied original lines. No use of POI values.
// A scalar is a candidate anchor when constant in this category and distinct from
// all other categories sharing that attribute. Never freeze an existing slot.
const attributes=/(^|\s)([A-Za-z_][\w.-]*)=("[^"]*"|[^\s"]+)/g;
export function scalarMask(sets,category){
  const mine=new Map(),others=new Map();
  for(const s of sets){
    const counts=s.key===category?mine:others;
    for(const row of s.entries){
      for(const [,,k,v] of row.matchAll(attributes)){
        if(!counts.has(k))counts.set(k,[]);
        counts.get(k).push(v.replace(/^"|"$/g,''));
      }
    }
  }
  const n=sets.find(s=>s.key===category).entries.length;
  return template=>number(template.replace(attributes,(full,space,key,value)=>{
    if(value.includes('<*>')||value.startsWith('"'))return full;
    const seen=mine.get(key),outside=others.get(key);
    const anchor=seen?.length===n&&seen.every(x=>x===value)&&outside?.length&&!outside.includes(value);
    if(anchor)return full;
    const suffix=value.match(/[,;]+$/)?.[0]??'';
    return space+key+'=<*>'+suffix;
  }));
}

// Only literal fragments are eligible as evidence of a constant.
// This is a hint, not a substitution. Validation still checks the original template.
export function hint(job,template){
  const msg=job.messages[1];
  const input=JSON.parse(msg.content);
  const literals=template.split(/\{\{s\d+\}\}/).flatMap(piece=>piece.split(/[\s"]+/u))
    .filter(x=>x.length>=2&&!x.endsWith('=')&&!x.endsWith('-')&&/[\p{L}]/u.test(x));
  input.fixed_anchors=[...new Set(literals)];
  msg.content=JSON.stringify(input);
  return job;
}
export const additionalPrompt='For constants use one exact string from fixed_anchors as evidence. Use only slot identifiers for direct values. For each enum representing a binary distinction, include the opposite case even if unobserved. Keep the full original spellings of observed tokens.';
