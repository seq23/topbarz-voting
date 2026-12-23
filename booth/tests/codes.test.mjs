import test from "node:test";
import assert from "node:assert/strict";
import { age, count, customer, sharedEnv } from "./journey.mjs";

let ctx, env, me;
test.before(async () => { ctx = await sharedEnv(); });
test.after(async () => { await ctx.dispose(); });
test.beforeEach(async () => { env = await ctx.fresh(); me = await customer(env); });
const wrongCode = (...codes) => ["1111", "2222", "3333"].find((c) => !codes.includes(c));
const stateOf = async (code) => (await env.DB.prepare("SELECT state FROM access_codes WHERE code = ?1 ORDER BY updated_at DESC").bind(code).first()).state;

test("a code opens the door once: two at the same time, exactly one wins, and it never works again", async () => {
  const { code } = await me.buy();
  const both = await Promise.all([me.unlock(code), me.unlock(code)]);
  assert.deepEqual(both.map((r) => r.status === 200).sort(), [false, true]);
  const again = await me.unlock(code);
  assert.equal(again.status, 403);
  assert.equal(again.body.message, "INVALID CODE, TRY AGAIN");
  const { session } = (await me.post("/api/session/start", { booth: "sample" })).body;
  assert.equal((await me.unlock(code)).status, 403);
  await me.leave(session);
  assert.equal(await stateOf(code), "used");
  assert.equal((await me.unlock(code)).status, 403);
});

test("two different codes at once open the door for one person; the other reads OCCUPIED and keeps their code", async () => {
  const a = await me.buy();
  const b = await me.buy();
  const rs = await Promise.all([me.unlock(a.code), me.unlock(b.code)]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
  assert.equal(rs.find((r) => r.status === 409).body.message, "OCCUPIED");
  assert.equal((await me.door()).state, "occupied");
  assert.equal(await count(env, "access_codes", "state = 'unused'"), 1);
});

test("a code works at its own booth only", async () => {
  const { code } = await me.buy();
  const other = await customer(env, "sample-2");
  assert.equal((await other.unlock(code)).status, 403);
  assert.equal((await me.unlock(code)).status, 200);
});

test("five wrong tries rest the keypad for 30 seconds, even for the right code; every try is kept", async () => {
  const { code } = await me.buy();
  for (let i = 0; i < 5; i++) assert.equal((await me.unlock(wrongCode(code))).status, 403);
  const r = await me.unlock(code);
  assert.equal(r.status, 429);
  assert.ok(r.body.wait_seconds > 0 && r.body.wait_seconds <= 30);
  assert.equal(await count(env, "code_attempts", "ok = 0"), 5);
  await age(env, "code_attempts", ["created_at"], 31);
  assert.equal((await me.unlock(code)).status, 200);
  assert.equal((await me.unlock("12")).status, 400);
});

test("the 15 minutes start at the customer's turn; an expired code says so", async () => {
  const { code } = await me.buy();
  const row = () => env.DB.prepare("SELECT turn_started_at, expires_at FROM access_codes WHERE code = ?1").bind(code).first();
  await me.door();
  const t = await row();
  assert.equal(Date.parse(t.expires_at) - Date.parse(t.turn_started_at), 15 * 60000);
  await age(env, "access_codes", ["turn_started_at", "expires_at"], 16 * 60);
  const r = await me.unlock(code);
  assert.deepEqual([r.status, r.body.message], [410, "CODE EXPIRED"]);
  assert.equal(await stateOf(code), "expired");
});

test("waiting for someone else never uses up the time: both people get their turn", async () => {
  const a = await me.buy({ name: "Ana" });
  const b = await me.buy({ name: "Ben" });
  await me.unlock(b.code); // the second person goes first
  assert.equal((await env.DB.prepare("SELECT expires_at FROM access_codes WHERE code = ?1").bind(a.code).first()).expires_at, null, "the clock stopped");
  const { session } = (await me.post("/api/session/start", { booth: "sample" })).body;
  assert.deepEqual([(await me.status(a.checkout)).code.people_ahead, (await me.status(a.checkout)).code.busy], [1, true]);
  await me.leave(session);
  assert.equal((await me.status(a.checkout)).code.people_ahead, 0);
  assert.ok((await me.status(a.checkout)).code.expires_at, "their clock starts now");
  assert.equal((await me.unlock(a.code)).status, 200);
});

test("the door opens and nobody starts for 60 seconds: the booth is free and the same code still works", async () => {
  const { code } = await me.buy();
  await me.unlock(code);
  await age(env, "access_codes", ["updated_at"], 61);
  assert.equal((await me.door()).state, "idle");
  assert.equal((await me.unlock(code)).status, 200);
});

test("leaving before START keeps the code; a session nobody ends is closed after 20 minutes", async () => {
  const { code } = await me.buy();
  await me.unlock(code);
  assert.equal((await me.leave()).body.code, "unused");
  assert.equal((await me.unlock(code)).status, 200);
  await me.post("/api/session/start", { booth: "sample" });
  await age(env, "sessions", ["started_at"], 21 * 60);
  assert.notEqual((await me.door()).state, "occupied");
  assert.equal(await stateOf(code), "used");
  assert.equal((await env.DB.prepare("SELECT state FROM sessions").first()).state, "abandoned");
});

test("the door says WRAPPING UP just after a session, then idle", async () => {
  const s = await me.enter();
  await me.leave(s.session);
  assert.equal((await me.door()).state, "finishing");
  await age(env, "sessions", ["ended_at"], 11);
  assert.equal((await me.door()).state, "idle");
});

test("a booth that never checked in is unknown, never good", async () => {
  assert.equal((await me.door()).health.state, "unknown");
});
