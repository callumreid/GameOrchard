/* Offline transport contract. No microphone, network, or credentials. */
const assert = require('node:assert/strict');
const {test} = require('node:test');

function mockWebRTC({reject = false} = {}) {
  const requests = [], events = [], peers = [], tracks = [];
  class Channel extends EventTarget {
    readyState = 'connecting';
    open() {
      this.readyState = 'open';
      this.dispatchEvent(new Event('open'));
    }
    emit(data) {
      this.dispatchEvent(new MessageEvent('message', {data: JSON.stringify(data)}));
    }
    send(raw) {
      const event = JSON.parse(raw);
      events.push(event);
      if (event.type === 'session.update') {
        queueMicrotask(() => this.emit({type:'session.updated', event_id:'offline', session:event.session}));
      }
    }
    close() { this.readyState = 'closed'; }
  }
  class Peer {
    constructor() { peers.push(this); }
    createDataChannel(label) {
      assert.equal(label, 'oai-events');
      return this.channel = new Channel();
    }
    addTrack(track) { this.sender = {track}; }
    getSenders() { return this.sender ? [this.sender] : []; }
    getTransceivers() { return this.getSenders().map(sender => ({sender})); }
    async createOffer() {
      assert.equal(this.sender.track.enabled, false, 'mic must be disabled before SDP offer');
      return {type:'offer', sdp:'synthetic SDP'};
    }
    async setLocalDescription(offer) { assert.equal(offer.type, 'offer'); }
    async setRemoteDescription(answer) {
      assert.deepEqual(answer, {type:'answer', sdp:'synthetic answer'});
      this.channel.open();
    }
    close() { this.closed = true; }
  }
  const getUserMedia = async() => {
    const track = {kind:'audio', enabled:true, stop() { this.stopped = true; }};
    tracks.push(track);
    return {getAudioTracks:() => [track], getTracks:() => [track]};
  };
  globalThis.RTCPeerConnection = Peer;
  globalThis.RTCRtpSender = { getCapabilities:() => null };
  Object.defineProperty(navigator, 'mediaDevices', {value:{getUserMedia}, configurable:true});
  globalThis.fetch = async(url, init) => {
    requests.push(String(url));
    assert.equal(String(url), 'https://api.openai.com/v1/realtime/calls');
    assert.equal(init.method, 'POST');
    assert.equal(init.headers['Content-Type'], 'application/sdp');
    assert.equal(init.headers.Authorization, 'Bearer ek_offline');
    assert.equal(init.body, 'synthetic SDP');
    return reject ? new Response('offline rejection', {status:403}) : new Response('synthetic answer');
  };
  return {requests, events, peers, tracks, getUserMedia};
}

function assertConfig(events) {
  const session = events.find(e => e.type === 'session.update').session;
  assert.equal(session.type, 'realtime');
  assert.equal(session.audio.input.turn_detection, null);
  assert.equal(session.audio.input.transcription.model, 'gpt-live-transcribe');
  assert.equal(session.audio.input.format.type, 'audio/pcm');
  assert.equal(session.audio.input.format.rate, 24000);
  assert.ok(!session.input_audio_format);
  assert.ok(!session.turn_detection);
  assert.ok(!session.tracing);
  return session;
}

// Load the actual host, credentials route and game config. Production imports
// rely on the bundler's extensionless TypeScript resolution.
const {readFileSync} = require('node:fs');
const ts = require('typescript');
const {NextRequest} = require('next/server');
const {RealtimeSession, OpenAIRealtimeWebRTC} = require('@openai/agents/realtime');
process.env.HOUSEBOAT_VOICE_PROJECT = 'gameorchard';
const previous = require.extensions['.ts'];
require.extensions['.ts'] = (mod, path) => {
  const output = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true},
  });
  mod._compile(output.outputText, path);
};
const {defaultGameAgentSet} = require('../src/app/agentConfigs/gameHost/index.ts');
const {acceptsGameHost, sessionConfig, WEBRTC_ENDPOINT, REALTIME_MODEL} = require('../src/app/lib/realtimeConfig.ts');
const {prepareVoice} = require('../src/app/lib/prepareVoice.ts');
const {ensureVoiceTrack, stopInput} = require('../src/app/lib/voiceTrack.ts');
const {GET} = require('../src/app/api/session/route.ts');
require.extensions['.ts'] = previous;

function request(origin) {
  return new NextRequest('https://www.gameorchard.beer/api/session/', {
    headers: origin ? {origin} : {},
  });
}

test('Missing key and third-party origins cannot mint credentials', async () => {
  let sent = 0;
  globalThis.fetch = async () => { sent++; throw Error('should not be called') };
  delete process.env.OPENAI_API_KEY;
  assert.equal((await GET(request())).status,503);
  process.env.OPENAI_API_KEY = 'offline-credential';
  assert.equal((await GET(request('https://example.invalid'))).status,403);
  assert.equal(sent,0);
});

test('The server never forwards a long-lived key, metadata, or upstream error text', async () => {
  process.env.OPENAI_API_KEY = 'offline-credential';
  for (const [response, status] of [
    [Response.json({value:'offline-credential'}),502],
    [Response.json({value:'ek_offline',session:{private:true}}),200],
    [new Response('upstream diagnostic', {status:429}),429],
    [new Response('upstream diagnostic', {status:503}),502],
  ]) {
    globalThis.fetch = async () => response;
    const res = await GET(request());
    const result = await res.json();
    assert.equal(res.status,status);
    assert.match(res.headers.get('cache-control'),/no-store/);
    if (status === 200) assert.deepEqual(result,{client_secret:{value:'ek_offline'}});
    else assert.deepEqual(result,{error:'Voice unavailable'});
  }
});

for (const reject of [false,true]) {
  test(reject ? 'WebRTC rejection releases user-provided mic' : 'Game host connects with all tool pairs and push-to-talk on the current SDK', async() => {
    process.env.OPENAI_API_KEY = 'offline-credential';
    const {events,requests,peers,tracks,getUserMedia} = mockWebRTC({reject});
    const rtcRequest = globalThis.fetch;
    let secretCalls = 0;
    globalThis.fetch = async (url,init) => {
      if (String(url) !== 'https://api.openai.com/v1/realtime/client_secrets') return rtcRequest(url,init);
      secretCalls++;
      assert.equal(init.method,'POST');
      assert.equal(init.cache,'no-store');
      assert.equal(init.headers.Authorization,'Bearer offline-credential');
      assert.equal(tracks.length,1);
      assert.equal(tracks[0].enabled,false);
      const {session} = JSON.parse(init.body);
      assert.equal(session.type,'realtime');
      assert.equal(session.model,REALTIME_MODEL);
      assert.equal(session.model,'gpt-realtime-2.1-mini');
      assert.equal(session.audio.input.turn_detection,null);
      return Response.json({value:'ek_offline'});
    };
    const controller=new AbortController();
    const {stream,key}=await prepareVoice(controller.signal,{getUserMedia},async()=>GET(request()),'/api/session/');
    const transport=new OpenAIRealtimeWebRTC({audioElement:{},mediaStream:stream,baseUrl:WEBRTC_ENDPOINT});
    const session=new RealtimeSession(defaultGameAgentSet[0],{...sessionConfig('opus'),transport});
    const raw=[];
    session.on('transport_event',event=>raw.push(event.type));
    session.on('error',()=>{});
    session.mute(true);
    const connecting=session.connect({apiKey:key});
    if(reject) await assert.rejects(connecting,/403/);
    else {
      await connecting;
      const config=assertConfig(events);
      const required=defaultGameAgentSet[0].tools;
      assert.equal(acceptsGameHost(config,required),true);
      assert.equal(acceptsGameHost(undefined,required),false);
      assert.equal(acceptsGameHost({...config,tools:config.tools.slice(1)},required),false);
      assert.equal(acceptsGameHost({...config,tools:[]},required),false);
      assert.equal(acceptsGameHost({...config,audio:{input:{}}},required),false);
      assert.equal(acceptsGameHost({...config,audio:{input:{turn_detection:{type:'server_vad'}}}},required),false);
      const functions=config.tools.map(t=>t.name);
      assert.equal(functions.length,24);
      assert.ok(functions.includes('start_child_advice_game'));
      assert.ok(functions.includes('finish_child_advice_game'));
      for(const name of functions.filter(s=>s.startsWith('start_'))) assert.ok(functions.includes(name.replace(/^start_/,'finish_')));
      assert.equal(tracks.length,1);
      assert.equal(tracks[0].enabled,false);
      session.mute(false);
      assert.equal(tracks[0].enabled,true);
      session.transport.sendEvent({type:'input_audio_buffer.clear'});
      session.mute(true);
      session.transport.sendEvent({type:'input_audio_buffer.commit'});
      session.transport.sendEvent({type:'response.create'});
      assert.deepEqual(events.slice(-3).map(e=>e.type),['input_audio_buffer.clear','input_audio_buffer.commit','response.create']);
      assert.equal(tracks[0].enabled,false);
      peers[0].channel.emit({type:'response.output_audio_transcript.done',event_id:'offline2',response_id:'r1',item_id:'i1',output_index:0,content_index:0,transcript:'offline'});
      assert.ok(raw.includes('response.output_audio_transcript.done'));
    }
    stopInput(peers[0]);
    controller.abort();
    session.close();
    assert.equal(secretCalls,1);
    assert.equal(requests.length,1);
    assert.equal(tracks[0].stopped,true);
    assert.equal(peers[0].closed,true);
  });
}

test('Releasing push-to-talk before a replacement mic arrives keeps it off', async()=>{
  const controller=new AbortController();
  const lateTrack={kind:'audio',enabled:true,stop(){this.stopped=true}};
  const media={getUserMedia:async()=>({getTracks:()=>[lateTrack],getAudioTracks:()=>[lateTrack]})};
  const wait=ensureVoiceTrack({getSenders:()=>[{track:null,replaceTrack:()=>assert.fail()}]},media,controller.signal);
  controller.abort();
  assert.equal(await wait,false);
  assert.equal(lateTrack.stopped,true);
});

test('A resumed mic stays muted before activation and gets stopped if attachment fails',async()=>{
  for (const fails of [false,true]) {
    const controller=new AbortController();
    const replacement={kind:'audio',enabled:true,stop(){this.stopped=true}};
    const media={getUserMedia:async()=>({getTracks:()=>[replacement],getAudioTracks:()=>[replacement]})};
    const sender={track:null,async replaceTrack(next){assert.equal(next.enabled,false);if(fails)throw Error('closed');this.track=next}};
    const pc={getSenders:()=>[sender]};
    const task=ensureVoiceTrack(pc,media,controller.signal);
    if(fails) await assert.rejects(task,/closed/);
    else {assert.equal(await task,true);stopInput(pc)}
    assert.equal(replacement.stopped,true);
  }
});
