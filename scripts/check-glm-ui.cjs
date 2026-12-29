const {JSDOM,VirtualConsole}=require('jsdom');
const {resolve}=require('node:path'),{pathToFileURL}=require('node:url');
const assert=require('node:assert/strict');
const root=resolve(__dirname,'..');
const delay=t=>new Promise(r=>setTimeout(r,t));
(async()=>{
  const {createApp}=await import(pathToFileURL(resolve(root,'server.mjs')));
  const {liveClient}=await import(pathToFileURL(resolve(root,'src/glm.mjs')));
  const fs=require('node:fs');
  const responses=[];
  const configFile=resolve(root,'.env.glm.local');
  if(fs.existsSync(configFile))process.loadEnvFile(configFile);
  const client=liveClient({baseURL:process.env.GLM_BASE_URL,model:process.env.GLM_MODEL,apiKey:process.env.GLM_API_KEY,
    timeout:Number(process.env.GLM_TIMEOUT_MS||300000),onResponse:r=>responses.push(r.stats.stage)});
  const server=createApp({dataFile:null,client});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const base='http://127.0.0.1:'+server.address().port;
  const logs=[],errors=[];
  const vc=new VirtualConsole();vc.on('jsdomError',e=>{errors.push(e);console.error(e.stack)});
  let w,inflight=0;
  try{
    const html=await(await fetch(base)).text();
    const dom=new JSDOM(html,{url:base,pretendToBeVisual:true,runScripts:'outside-only',virtualConsole:vc});
    w=dom.window;
    w.matchMedia=()=>({matches:false,addEventListener(){}});
    w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{};
    w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
    w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
    Object.assign(w,{TextDecoder,TextEncoder,AbortController,fetch:async(path,options)=>{
      const url=new URL(path,base); assert.equal(url.origin,base);
      inflight++;const r=await fetch(url,options);const json=r.json.bind(r);r.json=async()=>{try{return await json()}finally{inflight--;}};logs.push(path+' '+r.status);
      return r;
    }});
    await w.eval(await (await fetch(base+'/wizard.js')).text());
    const d=w.document,$=s=>d.querySelector(s),all=s=>[...d.querySelectorAll(s)];
    const wait=async (fn,label='')=>{for(let i=0;i<90000;i++){if(fn())return;await delay(10);}throw Error('timeout '+label);};
    const settle=async()=>{await delay(10);await wait(()=>inflight===0,'response');await delay(15);};
    const click=async s=>{
      await wait(() =>$(s)&&!$(s).disabled,s);
      $(s).click();await settle();
    };
    const act=(action,extra='')=>click('[data-action="studio-'+action+'"]'+extra);
    const file=async(s,contents,name='file.log')=>{
      const f=$(s);
      assert.ok(f,s);
      Object.defineProperty(f,'files',{value:[new File([contents],name)],configurable:true});
      f.dispatchEvent(new w.Event('change',{bubbles:true}));await settle();
    };
    const input=(s,v)=>{$(s).value=v;$(s).dispatchEvent(new w.Event('input',{bubbles:true}));};
    assert.ok($('#loading').hidden,$('#loading').textContent);
    assert.ok($('#model-name').textContent.includes(client.model));
    const line=fs.readFileSync(resolve(root,'samples/firewall_cli.txt'),'utf8')
      .trim().replaceAll('admin=operator01','admin=operator42').replaceAll('dname=themis','dname=edge72')
      .replaceAll('from=192.0.2.50','from=198.51.100.42');
    const another=line.split(/\r?\n/)[0].replace('operator42','operator99').replace('edge72','edge73');
    await click('#model-info');
    assert.ok($('#dialog').textContent.includes(String(client.port)));
    await click('#dialog [data-action="close"]');
    await click('#logparse-tab');
    await act('choose','[data-key="firewall_cli"]');
    await click('#to-samples');
    await file('#sample-files',line,'new.log');
    assert.ok($('#sample-preview').textContent.includes('预分组'));
    assert.equal(responses.length,0);
    await click('#generate-template');
    if(!$('.s-pattern'))throw Error('Missing pattern '+$('#banner').textContent);
    assert.ok(responses.includes('template')&&responses.includes('mapping'));
    const n=responses.length;
    await act('full');
    assert.ok($('#raw-detail').textContent.includes('operator42'));
    const values=all('.param-line .value').map(el=>el.textContent);
    for(const expected of ['operator42','edge72','198.51.100.42'])assert.ok(values.includes(expected),expected);
    await click('#dialog [data-action="close"]');
    await act('to-validation');
    await file('#validation-file',another+'\nunrecognized','validation.log');
    assert.match($('.s-summary').textContent,/50%/);
    await act('publish');await act('confirm');
    assert.equal(all('.s-assets tbody tr').length,1);
    await act('open');
    input('#reuse-text',another);
    await click('#reuse-run');
    assert.ok($('#raw-detail').textContent.includes('operator99'));
    assert.ok(all('.param-line .value').some(el=>el.textContent.includes('operator99')));
    await click('#dialog [data-action="close"]');
    await click('#templates-tab');
    await click('#template-tree [data-action="choose"][data-key="firewall_cli"]');
    await wait(()=>!!$('.pattern'),'published');
    assert.ok($('.regex-block'));
    assert.ok($('[data-action="studio-reuse"]'));
    assert.equal(responses.length,n);
    assert.equal(errors.length,0);
    console.log('Live UI OK',client.model,JSON.stringify(responses),'validation 1 / 2, publish, reuse, library',logs.length);
  }catch(error){
    if(w)for(const id of ['loading','banner','toast','dialog-msg']){const el=w.document.getElementById(id);if(el&&!el.hidden)console.log(id,el.textContent.slice(0,320));}
    console.error(logs.slice(-6),w?.location.hash);
    throw error;
  }finally{w?.close();server.closeAllConnections();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
