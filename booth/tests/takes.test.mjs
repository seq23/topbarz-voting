import test from "node:test";
import assert from "node:assert/strict";
import { passCookie, send } from "./helpers.mjs";
import { count, customer, sharedEnv, wav } from "./journey.mjs";
import { parseRange } from "../functions/_lib/session/audio.js";
import { readWav } from "../functions/_lib/session/rules.js";

let ctx, env, me;
test.before(async () => { ctx = await sharedEnv(); });
test.after(async () => { await ctx.dispose(); });
test.beforeEach(async () => { env = await ctx.fresh(); me = await customer(env); });

test("three attempts, never a fourth: not after a refresh, not with taps at the same time", async () => {
  const s = await me.enter();
  const burst = await Promise.all([me.take(s), me.take(s), me.take(s), me.take(s), me.take(s)]);
  assert.deepEqual(burst.map((r) => r.status).sort(), [200, 200, 200, 409, 409]);
  assert.deepEqual(burst.filter((r) => r.status === 200).map((r) => r.body.attempt_no).sort(), [1, 2, 3]);
  const now = await me.current(); // the page reloaded
  assert.equal(now.phase, "active");
  assert.equal(now.takes.length, 3);
  const again = await me.post("/api/session/start", { booth: "sample" });
  assert.equal(again.body.session, s.session, "START again is the same session");
  const r = await me.take(s);
  assert.deepEqual([r.status, r.body.error], [409, "no_attempts_left"]);
  assert.equal(await count(env, "takes"), 3);
});

test("the attempts are a setting, fixed when the session starts", async () => {
  await env.DB.prepare("UPDATE settings SET value = '2' WHERE key = 'total_attempts'").run();
  const s = await me.enter();
  await env.DB.prepare("UPDATE settings SET value = '9' WHERE key = 'total_attempts'").run();
  await me.take(s); await me.take(s);
  assert.equal((await me.take(s)).status, 409);
});

test("no session, no take: an ended session, a made-up one and a beat this venue does not have", async () => {
  const s = await me.enter();
  assert.equal((await me.take({ ...s, beat_id: "beat-nope" })).status, 400);
  assert.equal((await me.take({ ...s, session: "ses_AAAAAAAAAAAAAAAA" })).status, 404);
  await me.leave(s.session);
  assert.equal((await me.take(s)).status, 409);
  assert.equal(await count(env, "takes"), 0);
});

test("START needs an open door", async () => {
  assert.equal((await me.post("/api/session/start", { booth: "sample" })).body.error, "nobody_inside");
  assert.equal((await me.current()).phase, "none");
});

test("both files make a take uploaded; the same file twice is fine; it is still accepted after the session ended", async () => {
  const s = await me.enter();
  const { take } = (await me.take(s)).body;
  assert.equal((await me.upload(s, take, "vocal")).body.state, "started");
  await me.leave(s.session);
  assert.equal((await me.upload(s, take, "mix", wav({ channels: 2, frames: 44100 }))).body.state, "uploaded");
  assert.equal((await me.upload(s, take, "mix", wav({ channels: 2, frames: 44100 }))).status, 200);
  const row = await env.DB.prepare("SELECT * FROM takes").first();
  assert.equal(row.mix_key, `live/${s.session}/${take}-mix.wav`);
  assert.equal(row.duration_ms, 1000);
  assert.ok(await env.MEDIA.head(row.vocal_key));
  assert.equal(await count(env, "booth_events", "type = 'take_uploaded'"), 1);
});

test("only a whole WAV is stored, and only for a take of that session", async () => {
  const s = await me.enter();
  const { take } = (await me.take(s)).body;
  const good = wav();
  assert.equal((await me.upload(s, take, "vocal", new TextEncoder().encode("<script>".repeat(20)))).status, 400);
  assert.equal((await me.upload(s, take, "vocal", good.slice(0, good.length - 100))).status, 400, "cut off on the way");
  assert.equal((await me.upload(s, take, "cover", good)).status, 400);
  assert.equal((await me.upload(s, "take_AAAAAAAAAAAAAAAA", "vocal", good)).status, 404);
  assert.equal((await me.upload(s, "../../x", "vocal", good)).status, 400);
  assert.equal(readWav(good.buffer).duration_ms, 100);
});

test("the booth can play a take back during the session and never after it", async () => {
  const s = await me.enter();
  const { take } = (await me.take(s)).body;
  await me.upload(s, take, "mix");
  const path = `/api/session/takes/audio?session=${s.session}&take=${take}`;
  const r = await send(env, { path, cookies: me.cookies, headers: { range: "bytes=0-43" } });
  assert.equal(r.status, 206);
  assert.equal(r.bytes.length, 44);
  assert.equal(r.headers.get("content-range"), "bytes 0-43/8864");
  await me.leave(s.session);
  assert.equal((await me.get(path)).status, 404);
  assert.equal((await send(env, { path, cookies: { booth_pass: await passCookie(env, { b: "sample" }) } })).status, 401);
});

test("a session reaches only its own files: another booth's session can not hear, replace or keep this one's take", async () => {
  const a = await me.enter();
  const { take } = (await me.take(a)).body;
  await me.upload(a, take, "vocal"); await me.upload(a, take, "mix");
  const next = await customer(env, "sample-2");
  const b = await next.enter({ name: "Dee" });
  assert.notEqual(b.session, a.session);
  assert.equal((await next.get(`/api/session/takes/audio?session=${b.session}&take=${take}`)).status, 404, "hear");
  assert.equal((await next.upload(b, take, "mix", wav({ frames: 8820 }))).status, 404, "replace");
  assert.equal((await next.post("/api/session/song", { session: b.session, take, title: "Mine now" })).status, 404, "keep");
  const row = await env.DB.prepare("SELECT vocal_key, mix_key FROM takes WHERE id = ?1").bind(take).first();
  assert.deepEqual([row.vocal_key, row.mix_key], ["vocal", "mix"].map((p) => `live/${a.session}/${take}-${p}.wav`));
  assert.equal((await env.MEDIA.head(row.mix_key)).size, wav().length);
  assert.equal((await env.MEDIA.list({ prefix: `live/${b.session}/` })).objects.length, 0);
});

test("beats: the venue's own list, in order; a beat with no file says so", async () => {
  await me.enter();
  const { beats } = await me.current();
  assert.deepEqual(beats.map((b) => [b.name, b.has_file]), [["Sample Beat 1", false], ["Sample Beat 2", false], ["Sample Beat 3", false]]);
  assert.equal((await me.get(`/api/session/beat?booth=sample&id=${beats[0].id}`)).status, 404);
  await env.MEDIA.put("beats/x.wav", wav(), { httpMetadata: { contentType: "audio/wav" } });
  await env.DB.prepare("UPDATE beats SET file_key = 'beats/x.wav' WHERE id = ?1").bind(beats[0].id).run();
  const r = await me.get(`/api/session/beat?booth=sample&id=${beats[0].id}`);
  assert.deepEqual([r.status, r.headers.get("content-type"), r.bytes.length], [200, "audio/wav", 8864]);
  await env.DB.prepare("UPDATE venue_beats SET active = 0 WHERE beat_id = ?1").bind(beats[0].id).run();
  assert.equal((await me.get(`/api/session/beat?booth=sample&id=${beats[0].id}`)).status, 404);
});

test("byte ranges: start, end, tail and out of bounds", () => {
  assert.deepEqual(parseRange("bytes=0-1", 100), { offset: 0, length: 2 });
  assert.deepEqual(parseRange("bytes=90-", 100), { offset: 90, length: 10 });
  assert.deepEqual(parseRange("bytes=-10", 100), { offset: 90, length: 10 });
  assert.deepEqual(parseRange("bytes=90-500", 100), { offset: 90, length: 10 });
  assert.equal(parseRange("bytes=100-", 100), "unsatisfiable");
  assert.equal(parseRange("bytes=-", 100), null);
  assert.equal(parseRange(null, 100), null);
});

// The bucket with some of its calls failing, as R2 does in an outage.
const outage = (...down) => {
  const media = env.MEDIA;
  env.MEDIA = Object.fromEntries(["get", "head", "put", "delete", "list"].map((k) => [k, down.includes(k) ? async () => { throw new Error("storage is down"); } : media[k].bind(media)]));
  return () => { env.MEDIA = media; };
};

test("storage down while saving: the take is not marked uploaded, the booth is told to send it again, and it lands later", async () => {
  const s = await me.enter();
  const { take } = (await me.take(s)).body;
  await me.upload(s, take, "vocal");
  for (const down of ["put", "get"]) {
    const restore = outage(down);
    const r = await me.upload(s, take, "mix");
    restore();
    assert.deepEqual([r.status, r.body.error], [503, "storage_unavailable"], down);
    const row = await env.DB.prepare("SELECT state, mix_key FROM takes WHERE id = ?1").bind(take).first();
    assert.deepEqual([row.state, row.mix_key], ["started", null], down);
  }
  assert.equal((await me.upload(s, take, "mix")).body.state, "uploaded", "the same file, sent again");
});

test("storage down while reading: the answer is not known right now, never not found", async () => {
  const s = await me.enter();
  const { take } = (await me.take(s)).body;
  await me.upload(s, take, "mix");
  const path = `/api/session/takes/audio?session=${s.session}&take=${take}`;
  for (const down of ["head", "get"]) {
    const restore = outage(down);
    const r = await me.get(path);
    restore();
    assert.deepEqual([r.status, r.body.error], [503, "storage_unavailable"], down);
  }
  assert.equal((await me.get(path)).status, 200);
});

test("a saved file is never replaced: the same one again is fine, a different one is refused, even after the session", async () => {
  const s = await me.enter();
  const { take } = (await me.take(s)).body;
  await me.upload(s, take, "vocal"); await me.upload(s, take, "mix");
  for (const ended of [false, true]) {
    if (ended) await me.leave(s.session);
    for (const part of ["vocal", "mix"]) {
      const other = await me.upload(s, take, part, wav({ frames: 8820 }));
      assert.deepEqual([other.status, other.body.error], [409, "already_saved"], `${part}, ended: ${ended}`);
      assert.equal((await me.upload(s, take, part)).status, 200);
      assert.equal((await env.MEDIA.head(`live/${s.session}/${take}-${part}.wav`)).size, wav().length);
    }
  }
});

test("two simultaneous uploads keep the first saved recording", async () => {
  const s = await me.enter();
  const { take } = (await me.take(s)).body;
  const media = env.MEDIA;
  const { promise: bothReady, resolve } = Promise.withResolvers();
  let ready = 0;
  env.MEDIA = {
    get: media.get.bind(media),
    async put(...args) {
      if (++ready === 2) resolve();
      await bothReady;
      return media.put(...args);
    },
  };
  const recordings = [wav(), wav({ frames: 8820 })];
  const results = await Promise.all(recordings.map((file) => me.upload(s, take, "vocal", file)));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal(results.find((r) => r.status === 409).body.error, "already_saved");
  const saved = await media.get(`live/${s.session}/${take}-vocal.wav`);
  assert.deepEqual(new Uint8Array(await saved.arrayBuffer()), new Uint8Array(recordings[results.findIndex((r) => r.status === 200)]));
});
