// Decision 19: a file that cannot be sent is retried for a day, then kept on the iPad and listed for headquarters.
// The first half runs the real queue (public/js/session/uploads.js) with no IndexedDB, so it keeps files in memory.
import test from "node:test";
import assert from "node:assert/strict";
import { ipad, team } from "./admin-kit.mjs";
import { customer, sharedEnv, wav } from "./journey.mjs";

const HOUR = 3600_000;
const real = { now: Date.now, fetch: globalThis.fetch, setTimeout: globalThis.setTimeout };


// The page: a clock and a network the test controls. Retry timers never fire by themselves; the test runs each pass.
async function queue() {
  let clock = Date.parse("2026-03-07T12:00:00.000Z"), status = 0;
  const sent = [], online = [], seen = [];
  globalThis.window = { addEventListener: (type, fn) => { if (type === "online") online.push(fn); } };
  const q = await import(`../public/js/session/uploads.js?${Math.random()}`);
  Date.now = () => clock;
  globalThis.setTimeout = (fn, ms) => (ms === undefined || ms === null ? real.setTimeout(fn, ms) : { fn, ms });
  globalThis.fetch = async (url) => {
    sent.push(new URL(url, "https://booth.invalid").searchParams.get("take"));
    if (!status) throw new TypeError("offline");
    return new Response("{}", { status });
  };
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
  q.onUploads((left, held) => seen.push([left, held]));
  return {
    q, sent, seen, settle,
    server: (s) => { status = s; },
    at: (hours) => { clock = Date.parse("2026-03-07T12:00:00.000Z") + hours * HOUR; },
    save: async (take, part = "mix") => { await q.save({ session: "s1", take, part, wav: new Blob(["x"]) }); await settle(); },
    pass: async () => { q.retryNow(); await settle(); },
    online: async () => { for (const fn of online) fn(); await settle(); },
    counts: async () => [await q.waiting(), (await q.kept()).length],
  };
}

test.afterEach(() => { Date.now = real.now; globalThis.fetch = real.fetch; globalThis.setTimeout = real.setTimeout; delete globalThis.window; });

test("a file is retried for a day, then it stops and stays on the iPad; nothing sends it again by itself", async () => {
  const p = await queue();
  await p.save("t1");
  p.at(23.9);
  await p.pass();
  assert.deepEqual(await p.counts(), [1, 0]);
  p.at(24);
  await p.pass();
  assert.deepEqual(await p.counts(), [0, 1]);
  assert.deepEqual(p.seen.at(-1), [0, 1]);
  const tries = p.sent.length;
  p.server(200);
  p.at(30);
  await p.pass();
  await p.online();
  assert.equal(p.sent.length, tries);
  assert.deepEqual(await p.q.kept(), [{ session: "s1", take: "t1", part: "mix" }]);
  assert.ok(await p.q.savedMix("t1"), "the song is still on the iPad");
});

test("headquarters asks again: it goes out, or gets another whole day", async () => {
  const p = await queue();
  await p.save("t1");
  p.at(48); // the iPad was off for two days
  await p.pass();
  assert.deepEqual(await p.counts(), [0, 1]);
  await p.q.retryKept();
  await p.settle();
  assert.deepEqual(await p.counts(), [1, 0], "still no line: waiting again, not stopped at once");
  p.server(200);
  await p.pass();
  assert.deepEqual(await p.counts(), [0, 0]);
  assert.equal(await p.q.savedMix("t1"), null, "dropped only once the server said it arrived");
});

test("several files behind one dead line: each gets one more try after a day, none is dropped", async () => {
  const p = await queue();
  p.server(503);
  await p.save("t1");
  await p.save("t2");
  await p.save("t3");
  p.at(25);
  p.sent.length = 0;
  await p.pass();
  assert.deepEqual(p.sent, ["t1", "t2", "t3"]);
  assert.deepEqual(await p.counts(), [0, 3]);
});

test("a file the server can never take is kept for one day and then dropped, and is never shown as waiting", async () => {
  const p = await queue();
  p.server(400);
  await p.save("t1");
  assert.deepEqual(await p.counts(), [0, 0]);
  p.at(23.9);
  await p.pass();
  assert.ok(await p.q.savedMix("t1"));
  p.at(24.1);
  await p.pass();
  assert.equal(await p.q.savedMix("t1"), null);
  assert.equal(p.sent.length, 1, "asked once, never again");
});

test("headquarters lists what the iPad says it kept: this booth's unfinished recordings and nothing else it claims", async (t) => {
  // Made here, not in a hook: the queue tests above stand in for setTimeout, which the database's own timers must never see.
  const ctx = await sharedEnv();
  t.after(() => ctx.dispose());
  const env = await ctx.fresh();
  const hq = await team(env);
  const pad = await ipad(env);
  const guest = await customer(env);
  const s = await guest.enter();
  const { take } = (await guest.take(s)).body;
  const id = take;
  const kept = async () => (await hq.owner.get("/api/admin/booth?slug=sample")).body.kept;
  await pad.beat();
  assert.deepEqual(await kept(), []);
  await pad.beat({ kept: [id, "take_of_somebody_else", 7, null], waiting: 1 });
  const listed = await kept();
  assert.deepEqual(listed.map((k) => k.take), [id]);
  assert.equal(listed[0].attempt_no, 1);
  await env.DB.prepare("INSERT INTO booths (id, venue_id, slug, name, device_mode, is_sample, created_at) SELECT 'booth-second', venue_id, 'second-booth', 'Second booth', device_mode, is_sample, created_at FROM booths WHERE slug = 'sample'").run();
  await env.DB.prepare("INSERT INTO prices (id, booth_id, price_cents, effective_from, set_by, is_sample, created_at) SELECT 'price-second', 'booth-second', price_cents, effective_from, set_by, is_sample, created_at FROM prices LIMIT 1").run();
  const other = await ipad(env, "second-booth");
  await other.beat({ kept: [id] });
  assert.deepEqual((await hq.owner.get("/api/admin/booth?slug=second-booth")).body.kept, [], "another booth's iPad cannot list this booth's recording");
  await guest.upload(s, id, "vocal", wav());
  await guest.upload(s, id, "mix", wav());
  assert.deepEqual(await kept(), [], "once it arrives it is off the list");
});

test("a file the server already holds a different copy of is not sent over and over", async () => {
  const p = await queue();
  p.server(409);
  await p.save("t1");
  const tries = p.sent.length;
  await p.pass();
  assert.equal(p.sent.length, tries);
  assert.deepEqual(await p.counts(), [0, 0]);
  assert.ok(await p.q.savedMix("t1"), "it stays on the iPad for the team");
});
