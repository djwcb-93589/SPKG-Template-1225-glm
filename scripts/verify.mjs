// A real end-to-end acceptance run, isolated from the deployment state.
import {readFileSync,existsSync} from 'node:fs';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {createApp} from '../server.mjs';
import assert from 'node:assert/strict';
const env=fileURLToPath(new URL('../.env.glm.local',import.meta.url));
if(existsSync(env))process.loadEnvFile(env);
const read=name=>readFileSync(new URL('../samples/'+name+'.txt',import.meta.url),'utf8');
let app;
try{
  app=createApp({dataFile:null});
  app.listen(0,'127.0.0.1');await once(app,'listening');
  const base='http://127.0.0.1:'+app.address().port+'/api/v1/';
  async function api(path,data){
    const response=await fetch(base+path,data?{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(data)}:undefined);
    const body=await response.json();
    if(!response.ok)throw Error(path+' HTTP '+response.status+' '+body.error?.message);
    return body;
  }
  const info=await api('catalog');
  assert.equal(info.strategy,'two-stage');
  console.log('正在连接模型',info.model);
  const input={category:'firewall_cli',name:'CLI 验收',fieldNames:info.fields.map(f=>f.name),
    source:'files',files:[{name:'firewall_cli.txt',text:read('firewall_cli')}]};
  await api('selection',input);
  const preview=await api('samples/preview',input);
  assert.equal(preview.total,2);
  const result=await api('generate',input);
  const {generationId}=result;
  const calls=stage=>result.calls.filter(c=>c.stage===stage).length;
  assert.ok(calls('template')>0&&calls('mapping')>0,'未完成两阶段请求');
  assert.equal(result.rows.length,2);
  for(const r of result.rows){
    assert.equal(r.parameters.user,'operator01','检查账号提取');
    assert.ok(r.template_regex&&r.raw.includes(r.evidence.user),'检查正则和取值依据');
  }
  console.log('生成完成，模板请求',calls('template'),'次，映射请求',calls('mapping'),'次。');
  const text=read('cli_mixed');
  const validation=await api('validate',{generationId,text,file:'cli_mixed.txt'});
  assert.equal(validation.hit,1,'验证命中数应为 1');
  assert.equal(validation.total,2);
  const {id}=await api('publish',{generationId,validationId:validation.validationId});
  const parsed=await api('templates/'+id+'/parse',{text});
  assert.equal(parsed.rows[0].parameters.user,'demo_operator','检查新参数');
  assert.equal(parsed.rows[0].parameters.management_ip,'192.0.2.15','检查管理地址');
  assert.equal(parsed.rows[1].matched,false);
  assert.equal(parsed.calls.length,0);
  console.log('验收通过。验证命中 1/2，发布后复用正确，未写入用户模板库。');
}catch(e){
  console.error('验收失败',e.message);process.exitCode=1;
}finally{if(app){app.closeAllConnections();app.close();}}
