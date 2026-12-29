import {check} from './catalog.mjs';

// Compare only the same raw attribute, same discriminator, same target and same input.
// Each independently generated rule contributes at most one vote for a given code.
export function reconcile(rules){
  const groups=new Map(),changes=[];
  for(const [id,r] of rules.entries()){
    const discriminators=Object.values(r.guards??{}).map(v=>[...v].sort());
    const attrs=new Map([...r.template.matchAll(/(?:^|\s)([A-Za-z_][\w.-]*)="?\{\{(s\d+)\}\}(?=["\s,]|$)/g)]
      .map(m=>[m[2],m[1]]));
    for(const [field,op] of Object.entries(r.field_mapping)){
      if(!op.map||!attrs.has(op.slot))continue;
      const name=attrs.get(op.slot);
      for(const [code,value] of Object.entries(op.map)){
        const key=JSON.stringify([discriminators,field,name,code]);
        if(!groups.has(key))groups.set(key,[]);
        groups.get(key).push({op,id,field,code,value});
      }
    }
  }
  for(const votes of groups.values()){
    const counts=new Map();
    for(const {value} of votes)counts.set(value,(counts.get(value)??0)+1);
    if(counts.size<2)continue;
    const [winner,n]=[...counts].sort((a,b)=>b[1]-a[1])[0];
    check(votes.length>=3&&3*n>=2*votes.length,'同类模板对 '+votes[0].field+' 的枚举解释冲突，请核对 POI 定义或分批生成。',422);
    for(const {op,id,field,code,value} of votes){
      if(value===winner)continue;
      changes.push({format:id,field,code,from:value,to:winner,support:n,rules:votes.length});
      op.map[code]=winner;
    }
  }
  return changes;
}
