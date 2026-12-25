// Fix it: what headquarters can send, what it can never do, and how one customer is helped.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./helpers.mjs";
import { age, count, customer, sharedEnv, wav } from "./journey.mjs";
import { ipad, team } from "./admin-kit.mjs";
import { COMMANDS } from "../functions/_lib/admin/commands.js";

const ctx = await sharedEnv();
after(() => ctx.dispose());
const cmd = (who, type, extra = {}) => who.post("/api/admin/command", { booth: "sample", type, ...extra });
const states = async (env) => (await env.DB.prepare("SELECT type, state, result FROM booth_commands ORDER BY rowid").all()).results;

test("no command, and no state a code can be in, keeps anyone inside", async () => {
  assert.deepEqual(Object.keys(COMMANDS).sort(), ["mic_test", "open_door", "pause_sales", "play_test_sound", "reload", "reset_session", "resume_sales", "retry_uploads"]);
  assert.ok(!Object.keys(COMMANDS).some((k) => /lock|close|hold|shut/.test(k)));
  const env = await ctx.fresh();
  const { owner } = await team(env);
  for (const type of ["lock", "lock_door", "close_door", "constructor", ""]) assert.equal((await cmd(owner, type, { confirmed: true })).body.error, "unknown_command", type);
  await assert.rejects(env.DB.prepare("INSERT INTO booth_commands (id, booth_id, type, state, created_at, updated_at, is_sample) VALUES ('x', 'booth-sample-1', 'lock_door', 'queued', '', '', 0)").run(), /CHECK/);
  assert.ok(!/'locked'/.test(fs.readFileSync(path.join(ROOT, "migrations/0001_booth.sql"), "utf8").replace(/--.*$/gm, "")));
});

test("a command goes sent, received, finished or failed, once, and only the iPad's own booth answers it", async () => {
  const env = await ctx.fresh();
  const { owner } = await team(env);
  const pad = await ipad(env), other = await ipad(env, "sample-2");
  await pad.beat();
  assert.equal((await cmd(owner, "mic_test")).body.state, "queued");
  assert.deepEqual((await other.beat()).commands, []);
  const got = (await pad.beat()).commands;
  assert.equal(got[0].type, "mic_test");
  assert.deepEqual((await pad.beat()).commands, [], "handed out once");
  assert.equal((await states(env))[0].state, "received");
  await other.beat({}, { results: [{ id: got[0].id, ok: true, note: "no" }] });
  assert.equal((await states(env))[0].state, "received");
  await pad.beat({}, { results: [{ id: got[0].id, ok: true, note: "Heard sound" }] });
  assert.deepEqual((await states(env))[0], { type: "mic_test", state: "finished", result: "Heard sound" });
});

test("a command nobody picked up fails; it is never replayed later", async () => {
  const env = await ctx.fresh();
  const { owner } = await team(env);
  const pad = await ipad(env);
  await cmd(owner, "reload", { confirmed: true });
  await age(env, "booth_commands", ["created_at"], 301);
  assert.deepEqual((await pad.beat()).commands, []);
  assert.equal((await states(env))[0].state, "failed");
});

test("reload, reset and open door ask first; with someone inside they warn, and the mic test waits", async () => {
  const env = await ctx.fresh();
  const { owner } = await team(env);
  for (const type of ["reload", "reset_session", "open_door"]) assert.equal((await cmd(owner, type)).body.error, "confirm_first", type);
  const me = await customer(env);
  const s = await me.enter();
  for (const type of ["reload", "reset_session", "open_door"]) assert.equal((await cmd(owner, type)).body.error, "someone_inside", type);
  for (const type of ["mic_test", "play_test_sound"]) assert.equal((await cmd(owner, type, { confirmed: true })).body.error, "booth_in_use", type);
  assert.equal(await count(env, "booth_commands"), 0);
  assert.equal((await cmd(owner, "reset_session", { confirmed: true })).status, 200);
  assert.equal(await count(env, "sessions", "id = ?1 AND state = 'abandoned'", s.session), 1);
  assert.equal((await me.current()).phase, "none");
});

test("pause stops sales, restart brings them back", async () => {
  const env = await ctx.fresh();
  const { support } = await team(env);
  const me = await customer(env);
  await cmd(support, "pause_sales");
  assert.equal((await me.open()).error, "sales_paused");
  await cmd(support, "resume_sales");
  assert.ok((await me.open()).checkout);
});

test("a stuck upload is really stuck: found, retried from headquarters, delivered", async () => {
  const env = await ctx.fresh({ BOOTH_EMAIL_ALLOW: "marcus@example.com", BOOTH_EMAIL_FROM: "booth@booth.invalid", RESEND_API_KEY: "x", BOOTH_RESEND_ENDPOINT: "https://mail.invalid/" });
  const { owner } = await team(env);
  const me = await customer(env);
  const pad = await ipad(env);
  await pad.beat();
  const s = await me.enter();
  await owner.post("/api/demo", { action: "simulate", booth: "sample", kind: "upload_stuck" });
  const take = (await me.take(s)).body.take;
  for (const part of ["vocal", "mix"]) assert.equal((await me.upload(s, take, part, wav())).body.error, "sim_upload_stuck");
  await me.post("/api/session/song", { session: s.session, take, title: "Stuck One" });
  assert.equal((await me.post("/api/session/send", { session: s.session })).body.status, "waiting_upload");
  await me.leave(s.session);
  const find = async (status) => (await owner.get(`/api/admin/songs?status=${status}`)).body.songs;
  assert.equal((await find("upload"))[0].title, "Stuck One");
  assert.equal((await find("undelivered")).length, 1);
  assert.equal((await owner.get("/api/admin/overview")).body.attention[0].kind, "uploads");
  await cmd(owner, "retry_uploads");
  const real = globalThis.fetch;
  const mails = [];
  globalThis.fetch = async (u, o) => (String(u).startsWith("https://mail.invalid") ? (mails.push(JSON.parse(o.body)), new Response("{}", { status: 200 })) : real(u, o));
  try { for (const part of ["vocal", "mix"]) assert.equal((await me.upload(s, take, part, wav())).status, 200); } finally { globalThis.fetch = real; }
  assert.equal(mails.length, 1);
  assert.equal((await find("upload")).length, 0);
  assert.equal((await find("undelivered")).length, 0);
});

test("a new code gives a full new turn on the same order; the old code is dead; it is refused while they are inside", async () => {
  const env = await ctx.fresh();
  const { support } = await team(env);
  const me = await customer(env);
  const s = await me.enter();
  const { order_id } = (await support.get("/api/admin/booth?slug=sample")).body.visits[0];
  const give = (extra) => support.post("/api/admin/order", { order: order_id, action: "new_code", ...extra });
  assert.equal((await give({ reason: "Mic failed" })).body.error, "someone_inside");
  await me.leave(s.session);
  assert.equal((await give({})).body.error, "reason_required");
  const { code } = (await give({ reason: "Mic failed" })).body;
  if (code !== s.code) assert.equal((await me.unlock(s.code)).body.error, "invalid");
  assert.equal((await me.unlock(code)).status, 200);
  assert.equal((await me.post("/api/session/start", { booth: "sample" })).status, 200);
  assert.equal(await count(env, "orders"), 1);
  assert.equal(await count(env, "audit_log", "action = 'new_code' AND reason = 'Mic failed'") >= 1, true);
});

test("a refund is an owner's, asks first, stops the code and leaves the sales", async () => {
  const env = await ctx.fresh();
  const { owner, support } = await team(env);
  const me = await customer(env);
  const { code } = await me.buy();
  const { order_id } = (await owner.get("/api/admin/booth?slug=sample")).body.visits[0];
  const body = { order: order_id, action: "refund", reason: "Changed their mind", confirmed: true, request_key: "test-press-0001" };
  assert.equal((await support.post("/api/admin/order", body)).body.error, "owner_only");
  assert.equal((await owner.post("/api/admin/order", { ...body, confirmed: false })).body.error, "confirm_first");
  assert.equal((await owner.get("/api/admin/overview")).body.totals.revenue_cents, 100);
  assert.match((await owner.post("/api/admin/order", body)).body.message, /SIMULATED/);
  assert.equal((await owner.post("/api/admin/order", body)).body.error, "already_refunded");
  assert.equal((await me.unlock(code)).body.error, "invalid");
  assert.equal((await owner.get("/api/admin/overview")).body.totals.revenue_cents, 0);
});
