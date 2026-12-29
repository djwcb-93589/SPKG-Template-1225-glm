import {createServer} from 'node:http';
import {existsSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {Problem, check, bank} from './src/catalog.mjs';
import {liveClient} from './src/glm.mjs';
import {createWorkflow, limits} from './src/workflow.mjs';

const root = fileURLToPath(new URL('.',import.meta.url));
function send(res,code,data,type='application/json'){
  const body=Buffer.isBuffer(data)?data:Buffer.from(JSON.stringify(data));
  res.writeHead(code,{'Content-Type':type+'; charset=utf-8','Content-Length':body.length,
    'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY'});
  res.end(body);
}
async function readJson(req){
  check(req.headers['content-type']?.split(';')[0].trim().toLowerCase()==='application/json',
    '请使用 application/json。',415);
  const max=limits.bodyBytes;
  check(!(Number(req.headers['content-length'])>max),'请求体超过 16 MiB。',413);
  const chunks=[];
  let size=0;
  for await(const chunk of req){
    size+=chunk.length;
    check(size<=max,'请求体超过 16 MiB。',413);
    chunks.push(chunk);
  }
  let body;
  try{body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}
  catch{throw new Problem(400,'请求体必须是 UTF-8 JSON。');}
  check(body && typeof body==='object' && !Array.isArray(body),'请求体必须为 JSON 对象。');
  return body;
}

export function configuredClient(env=process.env){
  if(env.SPKG_MODE&&env.SPKG_MODE!=='glm')throw new Problem(500,'此版本仅支持 GLM 模式，请取消旧的 SPKG_MODE 配置。');
  if(!env.GLM_BASE_URL?.trim())throw new Problem(500,'请设置 GLM_BASE_URL。请按 README.md 创建 .env.glm.local。');
  return liveClient({baseURL:env.GLM_BASE_URL,model:env.GLM_MODEL?.trim()||undefined,apiKey:env.GLM_API_KEY,
    timeout:Number(env.GLM_TIMEOUT_MS||300000)});
}
export function createApp({dataFile,client=configuredClient()}={}){
  if(dataFile===undefined)dataFile=resolve(process.env.DATA_DIR||resolve(root,'var'),'glm-two-stage.json');
  const hasUI=existsSync(resolve(root,'public/1225版.html'));
  const ui=hasUI && readFileSync(resolve(root,'public/1225版.html'));
  const script=hasUI && readFileSync(resolve(root,'public/wizard.js'));
  const workflow=createWorkflow(dataFile,client);
  const routes=new Map([
    ['GET /health',()=>({ok:true,mode:'glm',strategy:'two-stage',model:client.model,modelCalls:true,version:bank.version})],
    ['GET /catalog',workflow.catalog],
    ['GET /fields',()=>({fields:workflow.inventory()})],
    ['PUT /fields',workflow.setFields],
    ['POST /selection',workflow.select],
    ['POST /samples/preview',workflow.preview],
    ['POST /generate',workflow.generate],
    ['POST /validate',workflow.validate],
    ['GET /templates',()=>({assets:workflow.list()})],
    ['POST /drafts',workflow.draft],
    ['POST /publish',workflow.publish]
  ]);
  const server=createServer(async (req,res)=>{
    try{
      const path=req.url.split('?')[0],method=req.method;
      if(hasUI&&method==='GET'){
        if(path==='/'||path==='/index.html'||path==='/1225%E7%89%88.html')return send(res,200,ui,'text/html');
        if(path==='/wizard.js')return send(res,200,script,'text/javascript');
      }
      check(path.startsWith('/api/v1/'),'接口不存在。',404);
      const route=path.slice(7);
      const origin=req.headers.origin;
      if(origin)check(origin==='http://'+req.headers.host || origin==='https://'+req.headers.host,
        '请通过同源页面使用此接口。',403);
      const handler=routes.get(method+' '+route);
      if(handler){
        const input=method==='GET'?undefined:await readJson(req);
        const controller=new AbortController();
        res.once('close',()=>{if(!res.writableEnded)controller.abort();});
        const result=await handler(input,controller.signal);
        if(!res.destroyed)return send(res,200,result);
        return;
      }
      const cat=route.match(/^\/categories\/([a-z_]+)(?:\/(sample|reference))?$/);
      if(cat&&method==='GET'){
        const source=cat[2]==='sample'?workflow.sample:cat[2]==='reference'?workflow.reference:workflow.category;
        return send(res,200,source(cat[1]));
      }
      const parse=route.match(/^\/templates\/([A-Za-z0-9_-]+)\/parse$/);
      if(parse&&method==='POST')return send(res,200,workflow.parse(parse[1],await readJson(req)));
      const result=route.match(/^\/templates\/([A-Za-z0-9_-]+)\/result$/);
      if(result&&method==='GET')return send(res,200,workflow.result(result[1]));
      const asset=route.match(/^\/templates\/([A-Za-z0-9_-]+)$/);
      if(asset&&method==='GET')return send(res,200,workflow.detail(asset[1]));
      if(asset&&method==='DELETE')return send(res,200,workflow.deleteDraft(asset[1]));
      throw new Problem(404,'接口或请求方法不存在。');
    }catch(err){
      const known=err instanceof Problem;
      if(!known)console.error('Server error:',err.code||err.name);
      if(!res.headersSent)send(res,known?err.status:500,{error:{message:known?err.message:'服务内部错误，请检查数据目录。'}});
    }
  });
  server.on('close',workflow.close);
  server.requestTimeout=30000;
  return server;
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const envFile=resolve(root,'.env.glm.local');
  if(existsSync(envFile))process.loadEnvFile(envFile);
  const host=process.env.HOST||'127.0.0.1', port=Number(process.env.PORT??8765);
  if(!Number.isInteger(port)||port<0||port>65535)throw Error('Invalid PORT');
  let app;
  try{app=createApp();}
  catch(e){
    console.error(e instanceof Problem?e.message:'启动失败，请检查本地配置文件和状态文件。');
    process.exitCode=1;
  }
  if(app){
    app.on('error',err=>{console.error('Unable to start:',err.code||err.message);process.exitCode=1;});
    app.listen(port,host,()=>console.log('SPKG 1225 | GLM two-stage | http://'+host+':'+app.address().port+'/'));
  }
}
