import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareVoice } from "../src/app/lib/prepareVoice.ts";

function fixtures(request) {
  const events = [];
  const controller = new AbortController();
  const track = { enabled: true, stop(){ events.push("stopped"); } };
  const media = {
    async getUserMedia() {
      events.push("requested");
      return { getTracks: () => [track], getAudioTracks: () => [track] };
    },
  };
  const run = () => prepareVoice(controller.signal, media, async (url, options) => {
    events.push("session");
    assert.equal(track.enabled, false);
    assert.equal(options.cache, "no-store");
    assert.equal(options.signal, controller.signal);
    assert.equal(url, "/api/session/");
    return request();
  }, "/api/session/");
  return { events, controller, track, media, run };
}

test("nothing requested on import, denied mic never mints session", async () => {
  const f = fixtures(() => assert.fail());
  assert.deepEqual(f.events, []);
  f.media.getUserMedia = async () => { throw new Error("denied"); };
  await assert.rejects(f.run(), /denied/);
  assert.deepEqual(f.events, []);
});
test("session follows microphone grant and muted input, released on abort", async () => {
  const f = fixtures(() => Response.json({client_secret: {value: "test-only"}}));
  const {stream} = await f.run();
  assert.equal(stream.getAudioTracks()[0].enabled, false);
  assert.deepEqual(f.events, ["requested","session"]);
  f.controller.abort();
  assert.deepEqual(f.events, ["requested","session","stopped"]);
});
test("aborting a pending prompt releases late microphone without minting", async () => {
  const f = fixtures(() => assert.fail());
  const pending = f.run();
  f.controller.abort();
  await assert.rejects(pending, {name:"AbortError"});
  assert.deepEqual(f.events, ["requested","stopped"]);
});
for (const [label, response] of [
  ["server error", () => Response.json({}, {status:503})],
  ["invalid key", () => Response.json({client_secret:{value:" "}})],
  ["network failure", () => {throw new TypeError("offline");}],
  ["malformed response", () => new Response("<html>")],
]) {
  test(label + " releases microphone",async () => {
    const f = fixtures(response);
    await assert.rejects(f.run());
    assert.deepEqual(f.events, ["requested","session","stopped"]);
  });
}
