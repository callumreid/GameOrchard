// Exercise actual production Next routing, including middleware and headers.
// Use an empty key so route guards can be verified without a paid request.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('node:http');
process.env.NODE_ENV = 'production';
process.env.OPENAI_API_KEY = '';
process.env.NEXT_TELEMETRY_DISABLED = '1';
delete process.env.VERCEL;
const next = require('next');
const localFetch = (url,init={}) => fetch(url,{...init,signal:AbortSignal.timeout(6000)});
async function run() {
  const app = next({dev:false,hostname:'127.0.0.1'});
  await app.prepare();
  const server = createServer(app.getRequestHandler());
  try {
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const origin='http://127.0.0.1:'+server.address().port;
    const html = await localFetch(origin);
    assert.equal(html.status,200);
    const page=await html.text();
    // The static landing reflects the build setting. Runtime routes must
    // refuse all provider calls here regardless of what was built.
    if (process.argv.includes('--voice-page')) {
      assert.match(page,/Enable microphone/);
      assert.match(page,/Play Fruit Flight free without a microphone/);
    } else {
      assert.match(page,/Voice games are currently unavailable/);
      assert.match(page,/Play Fruit Flight/);
      assert.doesNotMatch(page,/<audio|<video|<canvas|Enable microphone/);
    }
    assert.match(page,/href="https:\/\/houseboatstudios\.com\/fruit-flight\?qa=1"/);
    assert.doesNotMatch(page,/HOUSEBOAT_VOICE_PROJECT|OPENAI_API_KEY/);
    assert.ok(!page.includes('venice_sunset'));
    const scripts=Array.from(page.matchAll(/<script[^>]* src="([^"]+)"/g),m=>m[1]);
    assert.ok(scripts.length>1);
    for(const path of scripts) {
      const url=new URL(path,origin);
      assert.equal(url.origin,origin);
      const response=await localFetch(url);
      assert.equal(response.status,200);
      await response.arrayBuffer();
    }
    console.log('GET / 200, '+scripts.length+' local scripts');
    const foreign='https://example.invalid';
    for (const [path,method,from,expected] of [
      ['/api/session/','HEAD',origin,503],
      ['/api/session/','HEAD',foreign,403],
      ['/api/session/','GET',origin,503],
      ['/api/session/','GET',foreign,403],
      ['/api/session/','OPTIONS',origin,204],
      ['/api/session/','OPTIONS',foreign,403],
      ['/api/summary/','POST',origin,503],
      ['/api/summary/','POST',foreign,403],
      ['/api/summary/','OPTIONS',origin,204],
      ['/api/responses/','POST',origin,404],
    ]) {
      const response=await localFetch(origin+path,{method,headers:{Origin:from},redirect:'manual'});
      assert.equal(response.status,expected);
      assert.equal(response.headers.get('Access-Control-Allow-Origin'),from===origin?origin:null);
      assert.match(response.headers.get('Cache-Control'),/no-store/);
      console.log(method,path,from===origin?'same-origin':'foreign',response.status);
    }
  } finally {
    server.closeAllConnections();
    server.close();
    await app.close();
  }
}
run().then(()=>process.exit(0)).catch(err=>{console.error(err);process.exit(1)});
