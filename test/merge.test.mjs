import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createWorkflow} from '../src/workflow.mjs';
import {createApp} from '../server.mjs';
import {once} from 'node:events';

const category='firewall_cli';
const line=(id,user='alice',mod='cli')=>id+' mod='+mod+' admin='+user;
const rows=(ids,mod)=>[...ids].map(id=>line(id,id.toLowerCase(),mod)).join('\n');
const request=(ids,opts={})=>({category,fieldNames:['user'],source:'text',text:rows(ids),...opts});
const templates=report=>report.formats.map(f=>f.template[0]).join('');
const temp=t=>{
  const root=mkdtempSync(join(tmpdir(),'spkg-merge-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  return join(root,'state.json');
};
function model(){
  const seen=[];
  return {model:'in-process',seen,async infer(job){
    const payload=JSON.parse(job.messages[1].content);
    seen.push(payload);
    const value={templates:[],records:[]};
    if(job.stage==='template'){
      for(const entry of payload.entries){
        const template_id=entry.content[0];
        const admin=entry.content.includes('admin="')?'"<*>"':'<*>';
        if(!value.templates.some(t=>t.template_id===template_id))
          value.templates.push({template_id,template:template_id+' mod=<*> admin='+admin});
        value.records.push({line_id:entry.line_id,template_id});
      }
    }else{
      const field_mapping={};
      if(payload.poi_definitions.user)field_mapping.user=this.user??'s2';
      if(payload.poi_definitions.module)field_mapping.module='s1';
      value.templates.push({template_id:payload.template_id,field_mapping});
    }
    return {job,value,stats:{stage:job.stage}};
  }};
}
function setup(t,file=null,client=model()){
  const workflow=createWorkflow(file,client);
  t.after(()=>workflow.close());
  return workflow;
}
function publish(w,report,text,id){
  const {generationId}=report;
  const {validationId}=w.validate({generationId,text});
  return w.publish({generationId,validationId,id});
}

test('HTTP: A/B + A/C has one published identity, A/B/C counts, snapshots, restart and reuse',async t=>{
  const file=temp(t),client=model(),app=createApp({dataFile:file,client});
  app.listen(0,'127.0.0.1');await once(app,'listening');
  t.after(()=>{app.closeAllConnections();app.close();});
  const api=async(path,body)=>{
    const res=await fetch('http://127.0.0.1:'+app.address().port+'/api/v1/'+path,
      body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
    const v=await res.json();assert.equal(res.status,200,v.error?.message??path);return v;
  };
  async function publishHttp({generationId},text){
    const checked=await api('validate',{generationId,text});
    assert.equal(checked.percent,100);
    return api('publish',{generationId,validationId:checked.validationId});
  }
  const first=await api('generate',request('AB'));
  const saved=await publishHttp(first,rows('AB'));
  assert.equal(saved.name,'CLI 登录退出日志模板');
  const count=client.seen.length;
  const second=await api('generate',request('AC',{name:'another name',text:line('A','new')+'\n'+line('C')}));
  assert.equal(templates(second),'ABC');
  assert.deepEqual(second.merge,{previous:2,generated:2,duplicates:1,added:1,total:3});
  assert.deepEqual(second.summary.counts,[1,0,1]);
  assert.deepEqual(second.rows.map(r=>r.format),[0,2]);
  assert.equal(second.rows[0].parameters.user,'new');
  assert.equal(second.historicalRows.length,1);
  assert.equal(second.historicalRows[0].parameters.user,'b');
  assert.equal(second.formats[1].firstIndex,null);
  assert.ok(!JSON.stringify(client.seen.slice(count)).includes('B mod='));
  const generatedCalls=client.seen.length;
  assert.equal((await api('templates/'+saved.id+'/parse',{text:rows('ABC')})).summary.hit,2);
  const checked=await api('validate',{generationId:second.generationId,text:rows('ABC')});
  assert.deepEqual(checked.counts,[1,1,1]);
  const merged=await api('publish',{generationId:second.generationId,validationId:checked.validationId});
  assert.equal(merged.id,saved.id);
  assert.equal(merged.formatCount,3);
  assert.equal((await api('templates')).assets.length,1);
  const result=await api('templates/'+merged.id+'/result');
  assert.equal(templates(result),'ABC');
  assert.equal(result.meta.historicalCount,1);
  assert.equal(result.rows.at(-1).historical,true);
  assert.deepEqual(result.summary.counts,[1,1,1]);
  for(const f of result.formats){
    assert.equal(result.rows[f.firstIndex].format,f.id);
    assert.equal(result.rows[f.firstIndex].template_regex,f.pattern);
  }
  assert.equal(client.seen.length,generatedCalls);
  const restarted=setup(t,file,client);
  assert.equal(restarted.catalog().assets.length,1);
  const replay=restarted.parse(saved.id,{text:rows('ABC')});
  assert.deepEqual(replay.rows.map(r=>r.parameters.user),['a','b','c']);
  assert.deepEqual(replay.summary.counts,[1,1,1]);
  assert.equal(client.seen.length,generatedCalls);
});
test('A repeated upload stays bounded. Draft and edit preserve existing rules',async t=>{
  const w=setup(t);
  const saved=publish(w,await w.generate(request('AB')),rows('AB'));
  const second=await w.generate(request('AC'));
  const draft=w.draft({generationId:second.generationId,id:saved.id});
  assert.notEqual(draft.id,saved.id);
  assert.equal(w.parse(saved.id,{text:rows('C')}).summary.hit,0);
  const merged=publish(w,second,rows('AC'),draft.id);
  assert.equal(merged.id,saved.id);
  assert.deepEqual(merged.removedIds,[draft.id]);
  assert.equal(w.list().length,1);
  for(let i=0;i<3;i++){
    const identical=await w.generate(request('CA'));
    assert.equal(identical.merge.added,0);
    assert.equal(templates(identical),'ABC');
    publish(w,identical,rows('ABC'),saved.id);
    assert.equal(w.result(saved.id).rows.length,3);
  }
  const edit=await w.generate(request('D'));
  publish(w,edit,rows('D'),saved.id);
  assert.equal(templates(w.result(saved.id)),'ABCD');
  assert.equal(w.parse(saved.id,{text:rows('ABCD')}).summary.hit,4);
});
test('Module guards, product/type identity and different field selections are respected',async t=>{
  const w=setup(t);
  const a=publish(w,await w.generate(request('A')),rows('A'));
  const b=await w.generate(request('A',{text:rows('A','ssh')}));
  assert.equal(b.merge.added,1);
  publish(w,b,rows('A','ssh'));
  assert.equal(w.parse(a.id,{text:rows('A','unknown')}).summary.hit,0);
  const extended=await w.generate(request('A',{fieldNames:['module']}));
  assert.equal(extended.formats.length,2);
  assert.deepEqual(extended.rows[0].parameters,{user:'a',module:'cli'});
  publish(w,extended,rows('A'));
  const other=await w.generate(request('AC',{category:'firewall_webui'}));
  assert.equal(other.merge.previous,0);
  assert.throws(()=>publish(w,other,rows('AC'),a.id),{status:409});
  const bId=publish(w,other,rows('AC')).id;
  assert.notEqual(a.id,bId);
  assert.equal(w.list().length,2);
});
test('A stale generation or conflicting POI cannot overwrite a published template',async t=>{
  const client=model(),w=setup(t,null,client);
  const saved=publish(w,await w.generate(request('AB')),rows('AB'));
  const candidate=await w.generate(request('AC'));
  const {validationId}=w.validate({generationId:candidate.generationId,text:rows('ABC')});
  publish(w,await w.generate(request('AD')),rows('AD'));
  assert.throws(()=>w.publish({generationId:candidate.generationId,validationId}),{status:409});
  client.user='s1';
  await assert.rejects(w.generate(request('A')),{status:422});
  assert.equal(templates(w.result(saved.id)),'ABD');
});
test('Historical previews retain an example with a value even when the first capture was empty',async t=>{
  const w=setup(t);
  const a=line('A','""')+'\n'+line('A','"alice"');
  const first=await w.generate(request('A',{text:a}));
  assert.equal(first.rows[0].parameters.user,null);
  const saved=publish(w,first,a);
  const second=await w.generate(request('B'));
  assert.equal(second.historicalRows[0].parameters.user,'alice');
  assert.equal(second.historicalRows[0].sourceLine,2);
  publish(w,second,rows('B'));
  assert.equal(w.parse(saved.id,{text:line('A','"bob"')}).rows[0].parameters.user,'bob');
});
test('Compatible enum codes extend the same slot but a contradictory code leaves the published values intact',async t=>{
  const client=model(),w=setup(t,null,client);
  client.user={slot:'s2',map:{a:'Alice'}};
  const saved=publish(w,await w.generate(request('A')),rows('A'));
  client.user={slot:'s2',map:{b:'Bob'}};
  const pair=rows('A')+'\n'+line('A','b');
  const extra=await w.generate(request('A',{text:line('A','b')}));
  assert.equal(extra.merge.total,1);
  assert.equal(w.parse(saved.id,{text:pair}).summary.hit,1);
  publish(w,extra,pair);
  client.user={slot:'s2',map:{b:'Betty'}};
  await assert.rejects(w.generate(request('A',{text:line('A','b')})),{status:422});
  assert.deepEqual(w.parse(saved.id,{text:pair}).rows.map(row=>row.parameters.user),['Alice','Bob']);
});
test('Existing separate published records consolidate on the next publish, preserving old URLs',async t=>{
  const file=temp(t);
  let first;
  for(const ids of ['AB','AC']){
    const w=setup(t,file);
    const r=await w.generate(request(ids));
    publish(w,r,rows(ids));
    w.close();
    if(ids==='AB'){
      const original=JSON.parse(readFileSync(file,'utf8'));
      first=original.assets[0];
      writeFileSync(file,JSON.stringify({...original,assets:[]}));
    }
  }
  const state=JSON.parse(readFileSync(file,'utf8'));
  state.assets.push(first);
  writeFileSync(file,JSON.stringify(state));
  const w=setup(t,file);
  const merged=await w.generate(request('D'));
  assert.equal(merged.merge.previous,3);
  publish(w,merged,rows('ABCD'));
  assert.equal(w.list().length,1);
  for(const prev of state.assets)assert.equal(w.parse(prev.id,{text:rows('ABCD')}).summary.hit,4);
});
