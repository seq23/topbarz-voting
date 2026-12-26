// The test controls: only in test mode, only test data, and sample never meets live.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { age, count, customer, sharedEnv, wav } from "./journey.mjs";
import { ipad, team } from "./admin-kit.mjs";
import { onRequest as demo } from "../functions/api/demo/index.js";

const ctx = await sharedEnv();
after(() => ctx.dispose());
const run = (who, body) => who.post("/api/demo", body);

test("every control is refused with a live key, outside test mode, in production or on a database that is not test", async () => {
  const env = await ctx.fresh();
  await (await customer(env)).buy();
  const acct = { id: "o", role: "hq_owner", name: "o" };
  const direct = async (e, body) => (await demo({ env: e, request: new Request("https://booth.test/api/demo", { method: "POST", body: JSON.stringify(body) }), data: { auth: { acct } } })).json();
  const bad = [{ X: ["sk", "live", "abc"].join("_") }, { BOOTH_MODE: "live" }, { APP_ENV: "production" }];
  for (const extra of bad) for (const action of ["reset", "sample_load", "sample_clear", "simulate", "contest", "votes", "challenge"]) {
    const r = await direct({ ...env, ...extra }, { action, confirm: "RESET", booth: "sample", kind: "offline" });
    assert.match(r.error, /^BOOTH_/, `${action} ${Object.keys(extra)}`);
  }
  await env.DB.prepare("UPDATE meta SET value = 'live' WHERE key = 'mode'").run();
  assert.equal((await direct(env, { action: "reset", confirm: "RESET" })).error, "BOOTH_MODE_NOT_TEST");
  assert.equal(await count(env, "orders"), 1);
});

test("reset asks first, is the owner's, removes live test rows and files only, and the demo runs again", async () => {
  const env = await ctx.fresh();
  const { owner, support } = await team(env);
  const me = await customer(env);
  const pad = await ipad(env);
  await run(owner, { action: "sample_load" });
  const s = await me.enter();
  const take = (await me.take(s)).body.take;
  for (const part of ["vocal", "mix"]) await me.upload(s, take, part, wav());
  await me.post("/api/session/song", { session: s.session, take, title: "Gone soon" });
  await me.leave(s.session);
  await env.MEDIA.put("beats/keep.mp3", "x");
  // The migration wrote a live row (is_sample 0) for every beat that was already there. The beats stay, so their records must.
  await env.DB.prepare("UPDATE beat_rights SET is_sample = 0 WHERE beat_id = ?1").bind(s.beat_id).run();
  const rights = await count(env, "beat_rights");
  await env.DB.prepare("INSERT INTO email_log (id, to_hash, subject, status, created_at, is_sample) VALUES ('m', 'h', 'TEST: x', 'accepted', '2026-01-01', 0)").run();
  await owner.post("/api/admin/command", { booth: "sample", type: "pause_sales" });
  assert.equal((await run(support, { action: "reset", confirm: "RESET" })).body.error, "owner_only");
  assert.match((await run(owner, { action: "reset" })).body.message, /deletes 1 test visit/);
  assert.equal(await count(env, "orders", "is_sample = 0"), 1);
  const samples = await count(env, "orders", "is_sample = 1");
  const audits = await count(env, "audit_log");
  assert.equal((await run(owner, { action: "reset", confirm: "RESET" })).status, 200);
  for (const t of ["orders", "access_codes", "sessions", "takes", "songs", "consents", "checkouts", "booth_events", "booth_commands"]) assert.equal(await count(env, t, "is_sample = 0"), 0, t);
  assert.equal(await count(env, "orders", "is_sample = 1"), samples);
  assert.ok((await count(env, "audit_log")) > audits, "the record of who did what stays");
  assert.equal(await count(env, "email_log"), 1, "the daily email limit is not reset");
  assert.equal((await env.MEDIA.list({ prefix: "live/" })).objects.length, 0);
  assert.ok(await env.MEDIA.head("beats/keep.mp3"));
  assert.equal(await count(env, "beat_rights"), rights, "every beat keeps its rights record");
  assert.ok((await pad.beat()).ok, "the iPad is still paired");
  assert.ok((await me.enter()).session, "and it runs again");
});

test("reset still works after a guest who waited in line was told it was their turn", async () => {
  const env = await ctx.fresh();
  const { owner } = await team(env);
  const first = await customer(env);
  const s = await first.enter();
  const second = await customer(env);
  const theirs = await second.buy();
  await age(env, "access_codes", ["created_at"], 120); // they waited: only then is a turn email recorded
  await first.leave(s.session);
  await second.status(theirs.checkout);
  assert.equal(await count(env, "turn_emails"), 1, "the row that used to block the reset");
  const done = await run(owner, { action: "reset", confirm: "RESET" });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  for (const t of ["turn_emails", "orders", "access_codes"]) assert.equal(await count(env, t), 0, t);
});

test("sample data: made-up booths appear only in the sample view, never add to live, cannot be opened, load once, clear fully", async () => {
  const env = await ctx.fresh();
  const { owner } = await team(env);
  await (await customer(env)).buy();
  const before = { booths: await count(env, "booths"), venues: await count(env, "venues"), prices: await count(env, "prices") };
  const loaded = (await run(owner, { action: "sample_load" })).body.orders;
  assert.ok(loaded > 100);
  await run(owner, { action: "sample_load" });
  assert.equal(await count(env, "orders", "is_sample = 1"), loaded, "loading twice never doubles it");
  const live = (await owner.get("/api/admin/overview?range=all")).body, sample = (await owner.get("/api/admin/overview?range=all&view=sample")).body;
  assert.equal(live.totals.revenue_cents, 100);
  assert.deepEqual(live.booths.map((b) => b.slug).sort(), ["sample", "sample-2"]);
  assert.equal(sample.totals.sessions, loaded);
  const madeUp = sample.booths.filter((b) => b.made_up);
  assert.equal(madeUp.length, 4);
  assert.ok(madeUp.every((b) => /^SAMPLE/.test(b.health.reason)));
  const me = await customer(env, madeUp[0].slug);
  assert.equal((await me.open()).error, "unknown_booth");
  assert.equal((await owner.post("/api/admin/command", { booth: madeUp[0].slug, type: "pause_sales" })).body.error, "sample_booth");
  await run(owner, { action: "sample_clear" });
  assert.deepEqual({ booths: await count(env, "booths"), venues: await count(env, "venues"), prices: await count(env, "prices") }, before);
  assert.equal(await count(env, "orders"), 1);
});

test("this week and this month give different totals and a different ranking over sample data", async () => {
  const env = await ctx.fresh();
  const { owner } = await team(env);
  await run(owner, { action: "sample_load" });
  const [week, month] = await Promise.all(["today", "all"].map(async (r) => (await owner.get(`/api/admin/overview?range=${r}&view=sample`)).body));
  assert.ok(month.totals.sessions > week.totals.sessions);
  assert.ok(month.booths.every((b, i, all) => i === 0 || all[i - 1].revenue_cents >= b.revenue_cents));
});

test("a test contest switches on and off; five test votes are marked and count for the newest song", async () => {
  const env = await ctx.fresh();
  const { owner } = await team(env);
  assert.equal((await run(owner, { action: "votes", booth: "sample" })).body.error, "no_entry");
  await run(owner, { action: "contest", booth: "sample", on: true });
  assert.equal((await run(owner, { action: "contest", booth: "sample", on: true })).body.error, "already_live");
  const me = await customer(env);
  assert.ok((await me.door()).contest);
  const s = await me.enter();
  const take = (await me.take(s)).body.take;
  await me.post("/api/session/song", { session: s.session, take, title: "Vote me" });
  // Through the guest's own button, never straight into the database: a contest number the button refused went unseen (25 Dec 2026).
  const { id: contest } = await env.DB.prepare("SELECT id FROM contests").first();
  const entered = await me.post("/api/contest/enter", { session: s.session, contest, public_ok: true });
  assert.equal(entered.status, 200, JSON.stringify(entered.body));
  assert.equal((await run(owner, { action: "votes", booth: "sample" })).status, 200);
  assert.equal(await count(env, "vote_events", "flag = 'test_vote' AND first_name LIKE 'Test vote%'"), 5);
  assert.equal((await owner.get("/api/admin/songs")).body.songs[0].votes, 5);
  await run(owner, { action: "contest", booth: "sample", on: false });
  assert.equal((await me.door()).contest, null);
});
