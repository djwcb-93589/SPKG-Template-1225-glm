import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,configuredClient} from '../server.mjs';
import {liveClient} from '../src/glm.mjs';
import {compileAuto} from '../src/rules.mjs';
import {reconcile} from '../src/consistency.mjs';
import {randomUUID} from 'node:crypto';

async function listen(t,app){
  app.listen(0,'127.0.0.1');await once(app,'listening');
  t.after(()=>{app.closeAllConnections();app.close();});
  return 'http://127.0.0.1:'+app.address().port;
}
function caller(base){
  return async(path,body,expected=200,method=body?'POST':'GET')=>{
    const r=await fetch(base+'/api/v1/'+path,{method,headers:{'content-type':'application/json'},
      body:body===undefined?undefined:JSON.stringify(body)});
    const result=await r.json();
    assert.equal(r.status,expected,result.error?.message??path);
    return result;
  };
}
const input={name:'Audit',category:'firewall_cli',fieldNames:['user'],source:'text',text:'audit mod=web who=alice'};
test('Configuration is mandatory. Old preset mode and invalid URLs are rejected',()=>{
  assert.throws(()=>configuredClient({}),/GLM_BASE_URL/);
  assert.throws(()=>configuredClient({SPKG_MODE:'preset'}),/GLM/);
  assert.throws(()=>configuredClient({GLM_BASE_URL:'bad-url'}),/GLM/);
  assert.throws(()=>configuredClient({GLM_BASE_URL:'https://test.invalid/?key=ignored'}),/GLM/);
});
test('HTTP over loopback: two model stages, validation, publish, restart and local replay',async t=>{
  const key=randomUUID(),seen=[];
  const upstream=createServer(async(req,res)=>{
    const chunks=[];
    for await(const c of req)chunks.push(c);
    const b=JSON.parse(Buffer.concat(chunks));
    const data=JSON.parse(b.messages[1].content);
    seen.push({path:req.url,data,auth:req.headers.authorization,model:b.model});
    const value=data.entries?{templates:[{template_id:'X',template:'audit mod=<*> who=<*>'}],
      records:data.entries.map(row=>({line_id:row.line_id,template_id:'X'}))}
      :{templates:[{template_id:data.template_id,field_mapping:{user:'s2'}}],records:[]};
    res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(value)}}]}));
  });
  const base=await listen(t,upstream);
  const client=liveClient({baseURL:base+'/v1/',apiKey:key,model:'test-model'});
  const folder=mkdtempSync(join(tmpdir(),'spkg-check-')),dataFile=join(folder,'test.json');
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const app=createApp({client,dataFile});
  const api=caller(await listen(t,app));
  const catalog=await api('catalog');
  assert.equal(catalog.assets.length,0);
  assert.equal(catalog.fields.length,28);
  assert.ok(!JSON.stringify(catalog).includes(key));
  const raw=await api('categories/firewall_cli/reference');
  assert.ok(raw.rows.every(r=>r.raw&&!r.parameters&&!r.template));
  await api('selection',input);
  const files={...input,source:'files',files:[{name:'a.txt',text:'\uFEFF'+input.text+'\r\n\r\n'},
    {name:'b.txt',text:'audit mod=web who=bob'}]};
  assert.equal((await api('samples/preview',files)).total,2);
  assert.equal(seen.length,0);
  const generated=await api('generate',files);
  const {generationId}=generated;
  assert.equal(generated.formats.length,1);
  assert.deepEqual(generated.calls.map(x=>x.stage),['template','mapping']);
  assert.equal(generated.rows[1].parameters.user,'bob');
  assert.equal(generated.rows[1].evidence.user,'bob');
  assert.equal(seen.length,2);
  assert.deepEqual(Object.keys(seen[0].data),['entries']);
  assert.deepEqual(Object.keys(seen[1].data.poi_definitions),['user']);
  assert.ok(seen.every(r=>r.auth==='Bearer '+key&&r.path==='/v1/chat/completions'&&r.model==='test-model'));
  assert.ok(!JSON.stringify(generated).includes(key));
  await api('publish',{generationId,validationId:'invalid'},409);
  const draft=await api('drafts',{generationId});
  await api('templates/'+draft.id+'/parse',{text:input.text},409);
  const check=await api('validate',{generationId,text:'audit mod=web who=julia\nunrelated'});
  assert.equal(check.hit,1);assert.equal(check.percent,50);
  const valid=await api('validate',{generationId,text:'audit mod=web who=kevin\nunknown'});
  await api('publish',{generationId,validationId:check.validationId},409);
  const pub=await api('publish',{generationId,id:draft.id,validationId:valid.validationId});
  assert.equal(pub.id,draft.id);
  const saved=readFileSync(dataFile,'utf8');
  assert.ok(!saved.includes(key)&&!saved.includes('julia')&&!saved.includes('kevin'));
  await new Promise(resolve=>app.close(resolve));
  await new Promise(resolve=>upstream.close(resolve));
  const restarted=caller(await listen(t,createApp({dataFile,client})));
  assert.deepEqual((await restarted('templates/'+pub.id+'/result')).rows,generated.rows);
  const parsed=await restarted('templates/'+pub.id+'/parse',{text:'audit mod=web who=zoe\naudit mod=other who=zz'});
  assert.equal(parsed.rows[0].parameters.user,'zoe');
  assert.equal(parsed.rows[1].matched,false);
  assert.equal(parsed.summary.hit,1);
  await restarted('templates/'+pub.id,undefined,409,'DELETE');
  await restarted('generate',input,502);
  assert.equal(seen.length,2);
});
test('Malformed model output never falls back to sample parameters',async t=>{
  for(const [content,status,expected] of [['not-json',200,502],['{}',200,502],['key rejected',401,502]]){
    const addr=await listen(t,createServer((_req,res)=>{
      res.statusCode=status;
      res.end(JSON.stringify({choices:[{message:{content}}]}));
    }));
    const api=caller(await listen(t,createApp({dataFile:null,client:liveClient({baseURL:addr})})));
    const e=await api('generate',{...input,source:'preset'},expected);
    assert.equal(e.rows,undefined);
    assert.equal((await api('templates')).assets.length,0);
  }
});
test('Missing and duplicate POIs, unknown categories, invalid files and oversized rows fail before inference',async t=>{
  const api=caller(await listen(t,createApp({client:{infer:()=>assert.fail()},dataFile:null})));
  for(const fieldNames of [[],['user','user'],['unknown']])await api('generate',{...input,fieldNames},400);
  await api('generate',{...input,category:'other'},404);
  await api('generate',{...input,source:'files',files:[{name:'../a',text:'hi'}]},400);
  await api('samples/preview',{...input,text:'a'.repeat(16385)},413);
  await api('samples/preview',{...input,text:'\n '},400);
  await api('fields',{fields:[{name:'x',description:'新字段'}]},200,'PUT');
  await api('selection',{...input,fieldNames:['x']});
  await api('selection',input,400);
});
test('Unknown numeric identity codes pass through, semantic enums do not',()=>{
  const rules=[{template:'msg level={{s1}} state={{s2}}',field_mapping:{
    severity:{slot:'s1',map:{'4':'4','6':'6'}},status:{slot:'s2',map:{'0':'ok','1':'error'}}}}];
  const engine=compileAuto(rules,[{name:'severity'},{name:'status'}]);
  const hit=engine.match('msg level=5 state=2');
  assert.equal(hit.parameters.severity,'5');
  assert.equal(hit.parameters.status,null);
  assert.equal(hit.issues.length,1);
});
test('Missing references, invalid evidence, unknown keys and unanchored rules are rejected',()=>{
  for(const field_mapping of [{p:'s9'},{q:'s1'},{p:{constant:'ok',evidence:'invented'}},{p:{slot:'s1',code:'unsupported'}}])
    assert.throws(()=>compileAuto([{template:'msg={{s1}}',field_mapping}],[{name:'p'}]));
  assert.throws(()=>compileAuto([{template:'{{s1}}',field_mapping:{p:'s1'}}],[{name:'p'}]));
});
test('Conflicting labels require at least two thirds consensus and report changes',()=>{
  const rule=v=>({template:'event code={{s1}}',field_mapping:{status:{slot:'s1',map:{'1':v}}}});
  assert.throws(()=>reconcile([rule('ok'),rule('error')]),/冲突/);
  const rules=[rule('ok'),rule('error'),rule('ok')];
  const changes=reconcile(rules);
  assert.equal(changes[0].support,2);
  assert.equal(rules[1].field_mapping.status.map['1'],'ok');
});
