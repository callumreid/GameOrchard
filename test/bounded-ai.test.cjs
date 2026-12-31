const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const { NextRequest } = require('next/server');
const before=require.extensions['.ts'];
const resolve=Module._resolveFilename;
Module._resolveFilename=function(name,...args){
  return resolve.call(this,name.startsWith('@/')?path.join(__dirname,'../src',name.slice(2)):name,...args);
};
require.extensions['.ts']=(mod,path)=>{
  const result=ts.transpileModule(fs.readFileSync(path,'utf8'),{
    compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true,resolveJsonModule:true}
  });
  mod._compile(result.outputText,path);
};
delete process.env.ALEXA_OPENAI_MODEL;
process.env.HOUSEBOAT_VOICE_PROJECT='gameorchard';
process.env.OPENAI_API_KEY='offline-fixture';
const { POST } = require('../src/app/api/summary/route.ts');
const { GET: session, HEAD: readiness } = require('../src/app/api/session/route.ts');
const { POST: debug } = require('../src/app/api/responses/route.ts');
const { generateScenario, judgeAnswer } = require('../src/app/api/alexa/llm.ts');
const { GAME_KEYS } = require('../src/app/agentConfigs/chatSupervisor/prompts/index.ts');
Module._resolveFilename=resolve;
require.extensions['.ts']=before;
const origin='https://www.gameorchard.beer';
const post=(body,from=origin)=>POST(new NextRequest(origin+'/api/summary/',{
  method:'POST',headers:{'Content-Type':'application/json',origin:from},body:JSON.stringify(body)
}));
const round={name:'Sample game',score:81,success:true,conversation:'x'.repeat(9000)+'private transcript'};
const game={results:[round,round,round],totalScore:243,rounds:3};
test('Never send foreign origins, malformed recaps or excess rounds to a model',async t=>{
  let calls=0;
  t.mock.method(globalThis,'fetch',async()=>{calls++;throw new Error('forbidden')});
  assert.equal((await post(game,'https://example.invalid')).status,403);
  assert.equal((await post({...game,results:[round]})).status,400);
  assert.equal((await post({...game,results:[round,round,round,round],rounds:4})).status,400);
  assert.equal((await post({...game,totalScore:'not a number'})).status,400);
  assert.equal(calls,0);
});
test('Recap uses bounded input and output, excludes transcripts from logs, and never stores a remote response',async t=>{
  const calls=[],logs=[];
  t.mock.method(console,'info',(...entry)=>logs.push(entry));
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    calls.push([String(url),JSON.parse(init.body)]);
    return Response.json({object:'response',output:[{type:'message',content:[{type:'output_text',text:'Offline sample'}]}],
      usage:{input_tokens:100,output_tokens:30,input_tokens_details:{cached_tokens:5,cache_write_tokens:20}}});
  });
  const response=await post(game);
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{summary:'Offline sample'});
  assert.equal(calls.length,1);
  const [url,body]=calls[0];
  assert.equal(url,'https://api.openai.com/v1/responses');
  assert.equal(body.model,'gpt-6-luna');
  assert.deepEqual(body.reasoning,{effort:'none'});
  assert.equal(body.store,false);
  assert.equal(body.max_output_tokens,150);
  assert.ok(body.input.length<6500);
  assert.deepEqual(logs,[['orchard_summary_usage',{model:'gpt-6-luna',input:100,output:30,cached:5,written:20}]]);
});
test('Alexa text backup removes the retiring model and preserves SSML-safe spoken text',async t=>{
  clearProject(t);
  process.env.HOUSEBOAT_ALEXA_TEXT_PROJECT='gameorchard';
  process.env.ALEXA_SKILL_ID='local-synthetic';
  const calls=[];
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.equal(String(url),'https://api.openai.com/v1/chat/completions');
    calls.push(JSON.parse(init.body));
    if(calls.length===1)return Response.json({error:{message:'fixture'}},{status:503});
    return Response.json({choices:[{message:{content:JSON.stringify({brief:'Sample <safe> & scene'})}}]});
  });
  assert.deepEqual(await generateScenario(Object.values(GAME_KEYS)[0]),{brief:'Sample safe and scene'});
  assert.deepEqual(calls.map(c=>c.model),['gpt-5.4-mini','gpt-6-luna']);
  assert.equal(calls[1].reasoning_effort,'none');
  assert.deepEqual(calls[1].response_format,{type:'json_object'});
});

test('A logging failure cannot discard an already generated recap',async t=>{
  let calls=0;
  t.mock.method(console,'info',()=>{throw Error('simulated collector failure')});
  t.mock.method(globalThis,'fetch',async()=>{
    calls++;
    return Response.json({object:'response',output:[{type:'message',content:[{type:'output_text',text:'Prepared'}]}],
      usage:{input_tokens:100,output_tokens:30}});
  });
  const result=await post(game);
  assert.equal(result.status,200);
  assert.deepEqual(await result.json(),{summary:'Prepared'});
  assert.equal(calls,1);
});

test('An abandoned recap cancels the single provider request',{timeout:4000},async t=>{
  const controller=new AbortController();
  const req=new NextRequest(origin+'/api/summary/',{method:'POST',signal:controller.signal,
    headers:{'Content-Type':'application/json',origin},body:JSON.stringify(game)});
  let calls=0,closed=0;
  t.mock.method(console,'error',()=>{});
  t.mock.method(globalThis,'fetch',async(_url,options)=>{
    calls++;
    const work=new Promise((_,reject)=>options.signal.addEventListener('abort',()=>{
      closed++;
      reject(new DOMException('interrupted','AbortError'));
    },{once:true}));
    controller.abort();
    return work;
  });
  const result=await POST(req);
  assert.equal(calls,1);assert.equal(closed,1);
  assert.equal(result.status,500);
  assert.deepEqual(await result.json(),{error:'Failed to generate summary'});
});

function clearProject(t) {
  const names=['HOUSEBOAT_VOICE_PROJECT','HOUSEBOAT_ALEXA_TEXT_PROJECT','ALEXA_SKILL_ID',
    'VOICE_DISABLED','VERCEL','VERCEL_ENV','VERCEL_TARGET_ENV','NODE_ENV'];
  for(const name of names) {
    const old=process.env[name];
    t.after(()=>{if(old===undefined)delete process.env[name];else process.env[name]=old;});
    delete process.env[name];
  }
  process.env.HOUSEBOAT_VOICE_PROJECT='gameorchard';
}
const checkRequest=(method='HEAD',headers={})=>new NextRequest(origin+'/api/session/',{
  method,headers:{origin,...headers}
});

test('status checks are empty, local and preserve the complete session allowance',async t=>{
  clearProject(t);
  const first=Date.UTC(2026,0,1);
  let now=first,calls=0;
  t.mock.method(Date,'now',()=>now);
  t.mock.method(globalThis,'fetch',async()=>{
    calls++;return Response.json({value:'ek_fixture'});
  });
  const ask=method=>checkRequest(method,{'x-forwarded-for':'192.0.2.44'});
  assert.equal(readiness(checkRequest('HEAD',{origin:'https://example.invalid'})).status,403);
  assert.equal(readiness(checkRequest('HEAD',{'sec-purpose':'prefetch'})).status,503);
  for(let n=0;n<31;n++){
    const r=readiness(ask('HEAD'));
    assert.equal(r.status,204);assert.equal(r.body,null);
    assert.match(r.headers.get('Cache-Control'),/no-store/);
  }
  assert.equal(calls,0);
  for(let n=0;n<30;n++)assert.equal((await session(ask('GET'))).status,200);
  const limited=readiness(ask('HEAD'));
  assert.equal(limited.status,429);assert.equal(limited.body,null);
  assert.equal(limited.headers.get('Retry-After'),'900');
  assert.equal((await session(ask('GET'))).status,429);assert.equal(calls,30);
  now+=900000;
  assert.equal(readiness(ask('HEAD')).status,204);
  assert.equal((await session(ask('GET'))).status,200);assert.equal(calls,31);
});

test('Alexa keeps the built-in free scenario and judge with spend off or no separate approval',async t=>{
  clearProject(t);
  let calls=0;
  t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('Unexpected provider call');});
  for(const env of [
    {},{ALEXA_SKILL_ID:'local-synthetic'},{HOUSEBOAT_ALEXA_TEXT_PROJECT:'gameorchard'},
    {ALEXA_SKILL_ID:'local-synthetic',HOUSEBOAT_ALEXA_TEXT_PROJECT:'gameorchard',VOICE_DISABLED:'1'},
    {ALEXA_SKILL_ID:'local-synthetic',HOUSEBOAT_ALEXA_TEXT_PROJECT:'gameorchard',VERCEL_ENV:'preview'},
    {ALEXA_SKILL_ID:'local-synthetic',HOUSEBOAT_ALEXA_TEXT_PROJECT:'gameorchard',VERCEL_TARGET_ENV:'staging'},
    {ALEXA_SKILL_ID:'local-synthetic',HOUSEBOAT_ALEXA_TEXT_PROJECT:'gameorchard',HOUSEBOAT_VOICE_PROJECT:'other'},
  ]) {
    for(const k of ['ALEXA_SKILL_ID','HOUSEBOAT_ALEXA_TEXT_PROJECT','VOICE_DISABLED','VERCEL_ENV','VERCEL_TARGET_ENV'])delete process.env[k];
    Object.assign(process.env,env);
    for(const key of Object.values(GAME_KEYS)){
      const {brief}=await generateScenario(key);assert.match(brief,/scenario machine jammed/);
      const decision=await judgeAnswer(key,brief,'Local answer');
      assert.equal(decision.score,75);assert.equal(decision.success,true);
    }
  }
  assert.equal(calls,0);
});

test('the pause covers the development proxy too and production still hides it',async t=>{
  clearProject(t);
  let calls=0;
  t.mock.method(globalThis,'fetch',async()=>{calls++;return Response.json({output_text:'local'});});
  const request=()=>new NextRequest(origin+'/api/responses/',{method:'POST',
    headers:{origin,'content-type':'application/json'},body:JSON.stringify({input:'Example',model:'fixture'})});
  process.env.NODE_ENV='production';
  assert.equal((await debug(request())).status,404);
  process.env.NODE_ENV='development';process.env.VOICE_DISABLED='1';
  assert.equal((await debug(request())).status,503);
  assert.equal(readiness(checkRequest()).status,503);
  assert.equal((await session(checkRequest('GET'))).status,503);
  assert.equal((await post(game)).status,503);
  assert.equal(calls,0);
  delete process.env.VOICE_DISABLED;
  assert.equal((await debug(request())).status,200);
  assert.equal(calls,1);
});
