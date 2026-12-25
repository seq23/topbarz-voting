// A bar's own beats: nothing a bar sends can be heard until headquarters says yes, a takedown stops it at once, and one bar
// never touches another's. Everything goes through the real routes.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { acctCookie, gateCookie, seedExample, send } from "./helpers.mjs";
import { BAR, OTHER, account, as } from "./venue-facts.mjs";
import { count, customer, sharedEnv, wav } from "./journey.mjs";
import { BEAT_LIMIT, BEAT_MAX_BYTES, isMp3 } from "../functions/_lib/venue/beats.js";

const ctx = await sharedEnv();
after(() => ctx.dispose());

// MPEG1 Layer III, 128 kbps, 44.1 kHz: 417 bytes a frame.
function mp3(frames = 8, id3 = 0) {
  const out = new Uint8Array((id3 ? 10 + id3 : 0) + frames * 417);
  let at = 0;
  if (id3) { out.set([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, (id3 >> 7) & 127, id3 & 127]); at = 10 + id3; }
  for (let i = 0; i < frames; i++) out.set([0xff, 0xfb, 0x90, 0x00], at + i * 417);
  return out;
}

async function world(extra) {
  const env = await ctx.fresh(extra);
  const who = async (email, role, venue_id) => as(env, await account(env, { email, role, venue_id }));
  const bar = await who("bar@booth.invalid", "venue_owner", BAR);
  const manager = await who("mgr@booth.invalid", "venue_manager", BAR);
  const lab = await who("lab@booth.invalid", "venue_owner", OTHER);
  const hq = await who("boss@booth.invalid", "hq_owner", null);
  const viewer = await who("look@booth.invalid", "hq_viewer", null);
  const cookies = { booth_gate: await gateCookie(env), booth_acct: await acctCookie(env, "bar@booth.invalid") };
  const upload = (bytes = mp3(), query = "name=Night+Drive&genre=Trap&bpm=140&agreed=1", { declared = bytes.length, as: c = cookies, on = env } = {}) =>
    send(on, { method: "POST", path: `/api/venue/beat?${query}`, body: bytes, cookies: c, headers: { "content-length": String(declared) } });
  const decide = (beat_id, action, reason, by = hq) => by.post("/api/admin/beat", { beat_id, action, reason });
  const mine = async (b = bar) => (await b.get("/api/venue/beats")).body.beats;
  const stored = async () => (await env.MEDIA.list({ prefix: "beats/" })).objects.length;
  return { env, bar, manager, lab, hq, viewer, upload, decide, mine, stored };
}

const sent = async (w) => { const r = await w.upload(); assert.equal(r.status, 200, r.text); return r.body.id; };
const approved = async (w) => { const id = await sent(w); assert.equal((await w.decide(id, "approve")).status, 200); return id; };
// A guest who has paid and is inside the booth.
async function inside(env) {
  const g = await customer(env);
  g.session = await g.enter();
  return g;
}
const offered = async (g) => (await g.current()).beats.map((b) => b.id);
const hear = (g, id) => g.get(`/api/session/beat?booth=sample&id=${id}`);
const startOn = (g, beat_id) => g.take({ ...g.session, beat_id });

test("a beat a bar sends waits for headquarters: the booth does not list it, play it or record over it", async () => {
  const w = await world();
  const id = await sent(w);
  const row = (await w.mine()).find((b) => b.id === id);
  assert.deepEqual([row.status, row.own, row.name, row.bpm], ["waiting", true, "Night Drive", 140]);
  const g = await inside(w.env);
  assert.ok(!(await g.current()).beats.some((b) => b.id === id), "not offered");
  assert.equal((await hear(g, id)).status, 404);
  assert.equal((await startOn(g, id)).status, 400);
  assert.equal((await w.bar.get(`/api/venue/beat?id=${id}`)).status, 200, "the bar can hear what it sent");
  // Even with the beat's own switch forced on, the missing yes still holds it back.
  await w.env.DB.prepare("UPDATE beats SET active = 1 WHERE id = ?1").bind(id).run();
  assert.equal((await hear(g, id)).status, 404);
  assert.equal((await startOn(g, id)).status, 400);
});

test("a beat with no rights record never plays, even one that is switched on", async () => {
  const w = await world();
  const g = await inside(w.env);
  const first = g.session.beat_id;
  // Seeded beats have names only; scripts/load-beats.mjs adds the audio. Add one here, so a 404 below is the rights record and nothing else.
  await w.env.MEDIA.put("beats/seeded.mp3", mp3());
  await w.env.DB.prepare("UPDATE beats SET file_key = 'beats/seeded.mp3' WHERE id = ?1").bind(first).run();
  assert.equal((await hear(g, first)).status, 200, "a seeded beat is approved");
  await w.env.DB.prepare("DELETE FROM beat_rights WHERE beat_id = ?1").bind(first).run();
  assert.equal((await hear(g, first)).status, 404);
  assert.equal((await startOn(g, first)).status, 400);
  assert.ok(!(await g.current()).beats.some((b) => b.id === first));
});

test("only a real MP3 under 15 MB, with the rights box ticked, is kept", async () => {
  const w = await world();
  const before = await w.stored();
  assert.equal((await w.upload(wav())).status, 415, "a WAV");
  assert.equal((await w.upload(new TextEncoder().encode("ID3 not a song ".repeat(500)))).status, 415, "text with an MP3's first letters");
  assert.equal((await w.upload(mp3(3))).status, 415, "too few frames to be a song");
  // The declared size lies; the real bytes are what is measured.
  const big = new Uint8Array(BEAT_MAX_BYTES + 1); big.set(mp3());
  assert.equal((await w.upload(big, undefined, { declared: 100 })).status, 413);
  assert.equal((await w.upload(mp3(), undefined, { declared: BEAT_MAX_BYTES + 1 })).status, 413);
  assert.equal((await w.upload(mp3(), "name=Night&genre=Trap")).body.error, "rights_needed");
  assert.equal((await w.upload(mp3(), "name=&agreed=1")).body.error, "name_needed");
  assert.equal((await w.upload(mp3(), "name=Night&bpm=500&agreed=1")).body.error, "bad_bpm");
  assert.equal(await w.stored(), before, "nothing refused was stored");
  assert.equal(isMp3(mp3(8, 300)), true, "an MP3 with a title tag in front");
  assert.equal(await count(w.env, "beat_rights", "venue_id = ?1", BAR), 0);
});

test("the bar cannot say yes to its own beat, and neither can a look-only account", async () => {
  const w = await world();
  const id = await sent(w);
  assert.equal((await w.decide(id, "approve", undefined, w.bar)).status, 403);
  assert.equal((await w.decide(id, "approve", undefined, w.manager)).status, 403);
  assert.equal((await w.decide(id, "approve", undefined, w.viewer)).status, 403);
  assert.equal((await w.bar.post("/api/venue/beats", { beat_id: id, action: "approve", status: "approved" })).status, 400);
  assert.equal((await w.mine()).find((b) => b.id === id).status, "waiting");
  const seen = (await w.viewer.get("/api/admin/beat")).body;
  assert.equal(seen.can_decide, false);
  assert.ok(!JSON.stringify(seen).includes("@"), "a look-only account sees no address");
  assert.equal((await w.hq.get("/api/admin/beat")).body.beats.find((b) => b.id === id).agreed_email, "bar@booth.invalid");
  assert.equal((await w.hq.get("/api/admin/overview")).body.beats_waiting, 1);
  assert.equal((await w.decide(id, "approve")).status, 200);
  assert.equal((await w.decide(id, "approve")).status, 409, "twice");
  const g = await inside(w.env);
  assert.ok((await g.current()).beats.some((b) => b.id === id));
  assert.equal((await hear(g, id)).status, 200);
  assert.equal((await startOn(g, id)).status, 200);
});

test("another bar cannot hear, switch, feature or even see it; a manager switches but does not upload", async () => {
  const w = await world();
  const id = await approved(w);
  assert.ok(!(await w.mine(w.lab)).some((b) => b.id === id));
  assert.equal((await w.lab.get(`/api/venue/beat?id=${id}`)).status, 404);
  assert.equal((await w.lab.post("/api/venue/beats", { beat_id: id, active: false })).status, 404);
  assert.equal((await w.lab.post("/api/venue/beats", { beat_id: id, featured: true })).status, 409);
  const g = await inside(w.env);
  assert.ok((await offered(g)).includes(id), "still on at its own bar");
  const mgr = { booth_gate: await gateCookie(w.env), booth_acct: await acctCookie(w.env, "mgr@booth.invalid") };
  assert.equal((await w.upload(mp3(), undefined, { as: mgr })).status, 403);
  assert.equal((await w.manager.get("/api/venue/beats")).body.can_upload, false);
  assert.equal((await w.manager.post("/api/venue/beats", { beat_id: id, active: false })).status, 200);
  assert.ok(!(await offered(g)).includes(id), "switched off is not offered");
});

test("the beat the bar picks goes first, and stops being first when it is switched off", async () => {
  const w = await world();
  const id = await sent(w);
  assert.equal((await w.bar.post("/api/venue/beats", { beat_id: id, featured: true })).status, 409, "not approved yet");
  await w.decide(id, "approve");
  assert.equal((await w.bar.post("/api/venue/beats", { beat_id: id, featured: true })).status, 200);
  const g = await inside(w.env);
  const beats = (await g.current()).beats;
  assert.equal(beats[0].id, id);
  assert.equal(Boolean(beats[0].featured), true);
  assert.equal(beats.filter((b) => b.featured).length, 1);
  await w.bar.post("/api/venue/beats", { beat_id: id, active: false });
  assert.equal((await w.mine()).find((b) => b.id === id).featured, false);
  assert.ok(!(await g.current()).beats.some((b) => b.featured));
});

test("taking a beat down while somebody is in the booth stops the next recording; what was recorded stays", async () => {
  const w = await world();
  const id = await approved(w);
  const g = await inside(w.env);
  assert.equal((await startOn(g, id)).status, 200);
  const takes = await count(w.env, "takes");
  assert.equal((await w.decide(id, "take_down")).body.error, "reason_needed");
  assert.equal((await w.decide(id, "refuse", "Not ours")).status, 409, "an approved beat is taken down, not refused");
  assert.equal((await w.decide(id, "take_down", "The producer asked")).status, 200);
  assert.equal((await hear(g, id)).status, 404);
  const again = await startOn(g, id);
  assert.deepEqual([again.status, again.body.error], [400, "unknown_beat"]);
  assert.equal(await count(w.env, "takes"), takes, "nothing recorded before is touched");
  const row = (await w.mine()).find((b) => b.id === id);
  assert.deepEqual([row.status, row.reason], ["taken_down", "The producer asked"]);
  assert.ok((await w.env.MEDIA.head(`beats/${id}.mp3`)) !== null, "the file is kept");
});

test("loading the starter data again does not bring a taken-down beat back", async () => {
  const w = await world();
  const g = await inside(w.env);
  const first = g.session.beat_id;
  assert.equal((await w.decide(first, "take_down", "Licence ended")).status, 200);
  await seedExample(w.env, { passwords: {} });
  assert.equal((await hear(g, first)).status, 404);
  assert.equal((await startOn(g, first)).status, 400);
});

test("a bar can have only so many beats waiting or approved, and the refused file is not left behind", async () => {
  const w = await world();
  const id = await sent(w);
  for (let i = 1; i < BEAT_LIMIT; i++) {
    await w.env.DB.prepare("INSERT INTO beats (id, name, active, created_at) VALUES (?1, 'x', 0, '2026-01-01')").bind(`cap-${i}`).run();
    await w.env.DB.prepare("INSERT INTO beat_rights (beat_id, venue_id, status, statement, agreed_by, agreed_at, is_sample) VALUES (?1, ?2, 'waiting', 'x', 'x', '2026-01-01', 0)").bind(`cap-${i}`, BAR).run();
  }
  const stored = await w.stored();
  const r = await w.upload();
  assert.deepEqual([r.status, r.body.error], [409, "beat_limit"]);
  assert.equal(await w.stored(), stored);
  await w.decide(id, "refuse", "Too loud");
  assert.equal((await w.upload()).status, 200, "a refused one does not count");
});

test("if the record cannot be written the upload says so and its file is removed", async () => {
  const w = await world();
  const stored = await w.stored();
  const broken = { ...w.env, DB: new Proxy(w.env.DB, { get: (db, k) => (k === "batch" ? async () => { throw new Error("down"); } : typeof db[k] === "function" ? db[k].bind(db) : db[k]) }) };
  const r = await w.upload(mp3(), undefined, { on: broken });
  assert.ok(r.status >= 500, `${r.status} ${r.text}`);
  assert.notEqual(r.body?.ok, true);
  assert.equal(await w.stored(), stored);
});
