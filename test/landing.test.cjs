// Offline only. Exercise the same browser and server predicates as the page.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const home = "https://www.gameorchard.beer/";

function load(name, context) {
  const filename = path.join(__dirname, "../src/app/lib", name);
  const js = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  }).outputText;
  const exports = {};
  Function("exports", ...Object.keys(context), js)(exports, ...Object.values(context));
  return exports;
}
function visit(gamesAvailable, change = () => {}) {
  const env = { NODE_ENV: "production", NEXT_PUBLIC_VERCEL_ENV: "production" };
  const w = { location: new URL(home), localStorage: { getItem: () => null } };
  w.top = w.self = w;
  const ctx = { window:w, navigator:{}, document:{referrer:""}, process:{env} };
  change(ctx);
  const received = [];
  let hooks = 0;
  let filter;
  const analytics = {
    inject: o => { hooks++; filter = o.beforeSend; },
    track: name => received.push(name),
  };
  const lib = load("orchardEvents.tsx", {
    ...ctx, require(id) {
      if (id === "react") return { useEffect: f => f() };
      assert.equal(id, "@vercel/analytics");
      return analytics;
    }
  });
  lib.OrchardAnalytics({ gamesAvailable });
  lib.OrchardAnalytics({ gamesAvailable });
  return { ctx, ...lib, received, hooks, filter };
}
test("Only an explicitly selected voice project may issue new sessions", () => {
  const env = { VERCEL: "1", VERCEL_ENV:"production", OPENAI_API_KEY:"fixture" };
  const voice = load("voiceBudget.ts", {process:{env}});
  assert.equal(voice.voiceAvailable(),false);
  env.HOUSEBOAT_VOICE_PROJECT="gameorchard";
  assert.equal(voice.voiceAvailable(),true);
  for (const [key,value] of Object.entries({
    VERCEL_ENV:"preview", VERCEL_TARGET_ENV:"test", NEXT_PUBLIC_VERCEL_ENV:"preview",
    VOICE_DISABLED:"1", OPENAI_API_KEY:"", HOUSEBOAT_VOICE_PROJECT:"other"
  })) {
    const prior=env[key];
    env[key]=value;
    assert.equal(voice.voiceAvailable(),false,key);
    env[key]=prior;
  }
  assert.equal(voice.voiceApproved(new Headers({"sec-purpose":"prefetch"})),false);
  assert.equal(voice.voiceApproved(new Headers()),true);
});
test("Puzzle visits cannot count as a voice start or completion", () => {
  const {hooks,filter,track,received}=visit(false);
  assert.equal(hooks,1);
  for(const name of ["game_started","game_completed","round_completed"]) {
    track(name);
    assert.equal(filter({type:"event",url:home,payload:{name}}),null);
  }
  assert.deepEqual(received,[]);
  assert.deepEqual(filter({type:"pageview",url:home,extra:"remove"}),{type:"pageview",url:home});
});
test("Game events use a closed name list and drop extra data", () => {
  const {ctx,filter,track,received}=visit(true);
  const name="game_completed", data={type:"event",url:home,payload:{name}};
  track("unknown");track(name);
  assert.deepEqual(received,[name]);
  assert.equal(filter({...data,payload:{name:"unknown"}}),null);
  assert.deepEqual(filter({...data,text:"remove",payload:{name,score:5}}),data);
  ctx.navigator.globalPrivacyControl=true;
  track(name);
  assert.deepEqual(received,[name]);
  assert.equal(filter(data),null);
});
test("Do not start measurement for non-public visits or opt-outs", () => {
  for (const change of [
    ({window})=>{window.top={}},
    ({window})=>{window.localStorage.getItem=()=>{throw Error("Unavailable")}},
    ({window})=>{window.localStorage.__va_attribution="stored"},
    ({document})=>{document.referrer="https://example.org/personal"},
    ({process})=>{process.env.NEXT_PUBLIC_VERCEL_ENV="preview"},
    ({navigator})=>{navigator.msDoNotTrack="1"},
    ({navigator})=>{navigator.doNotTrack="yes"},
    ({navigator})=>{navigator.globalPrivacyControl=true},
    ({navigator})=>{navigator.webdriver=true},
    ...["?qa=1","?tv=1","?debug=1","#test","?extra=1"].map(s=>({window})=>{window.location=new URL(home+s)})
  ]) {
    const {hooks,track,received}=visit(true,change);
    track("game_started");
    assert.equal(hooks,0);
    assert.deepEqual(received,[]);
  }
});
