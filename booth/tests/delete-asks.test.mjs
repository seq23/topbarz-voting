// "Delete my details" when no code can be emailed: the ask is written down, headquarters sees it and acts, nothing is mailed and
// nothing is deleted by the person who typed the address.
import test from "node:test";
import assert from "node:assert/strict";
import { send } from "./helpers.mjs";
import { count, customer, sharedEnv } from "./journey.mjs";
import { team } from "./admin-kit.mjs";

const MARCUS = "marcus@example.com";
let ctx, env;
test.before(async () => { ctx = await sharedEnv(); });
test.after(async () => { await ctx.dispose(); });
// No mail key, as the booth runs today.
test.beforeEach(async () => { env = await ctx.fresh(); });

const ask = (email, ip) => send(env, { method: "POST", path: "/api/lost/request", body: { email }, ip });
const visit = async (email = MARCUS) => (await customer(env)).enter({ email, name: "Marcus", consents: { recording_terms: true, age_21: true, marketing: false } });
const openAsks = () => count(env, "delete_requests", "state = 'open'");
const orders = () => count(env, "orders", "customer_email = ?1", MARCUS);

test("with no email, the page is told so, and the ask is saved once however often it is pressed", async () => {
  await visit();
  const way = await send(env, { path: "/api/lost/request" });
  assert.equal(way.body.code_by_email, false);
  assert.equal(way.body.days, 7);
  assert.equal((await send(env, { method: "POST", path: "/api/lost/code", body: { email: MARCUS } })).body.error, "mail_down", "the page switches on this");
  for (const typed of [MARCUS, ` ${MARCUS.toUpperCase()} `]) assert.deepEqual((await ask(typed)).body, { ok: true, days: 7 });
  assert.equal(await openAsks(), 1);
  assert.equal(await orders(), 1, "typing an address deletes nothing");
  assert.equal(await count(env, "erase_jobs"), 0);
  assert.equal(await count(env, "email_log"), 0, "and sends nothing");
});

test("an address with nothing here gets the same answer", async () => {
  await visit();
  const known = await ask(MARCUS);
  const unknown = await ask("nobody@example.com");
  assert.deepEqual([unknown.status, unknown.body], [known.status, known.body]);
});

test("headquarters sees the ask and its date; a look-only account gets no address", async () => {
  await visit();
  await ask(MARCUS);
  await ask("nobody@example.com");
  const hq = await team(env);
  const { asks } = (await hq.support.get("/api/admin/customers")).body;
  assert.deepEqual(asks.map((a) => [a.email, a.stored]), [[MARCUS, true], ["nobody@example.com", false]]);
  assert.equal(Date.parse(asks[0].due) - Date.parse(asks[0].at), 7 * 86400000);
  assert.deepEqual((await hq.viewer.get("/api/admin/customers")).body.asks.map((a) => a.email), [null, null]);
  assert.equal((await hq.owner.get("/api/admin/overview")).body.delete_asks, 2);
  assert.equal((await hq.owner.get("/api/admin/overview?view=sample")).body.delete_asks, 0);
  assert.deepEqual((await hq.owner.get("/api/admin/customers?view=sample")).body.asks, []);
});

test("deleting from headquarters answers the ask and keeps no address", async () => {
  const me = await customer(env);
  const s = await me.enter({ email: MARCUS, name: "Marcus", consents: { recording_terms: true, age_21: true, marketing: false } });
  const { take } = (await me.take(s)).body;
  await me.upload(s, take, "vocal");
  await me.upload(s, take, "mix");
  await me.post("/api/session/song", { session: s.session, take, title: "Last Call" });
  await me.leave(s.session);
  await ask(MARCUS);
  const hq = await team(env);
  const res = await hq.support.post("/api/admin/customers", { action: "erase", email: MARCUS, reason: "asked on the website" });
  assert.equal(res.status, 200, res.text);
  assert.equal(await openAsks(), 0);
  assert.equal(await count(env, "delete_requests", "state = 'deleted' AND email IS NULL"), 1);
  assert.equal(await orders(), 0);
});

test("an ask for an address with nothing stored is answered by deleting, or closed with a reason", async () => {
  await ask("nobody@example.com");
  await ask("other@example.com");
  const hq = await team(env);
  await hq.support.post("/api/admin/customers", { action: "erase", email: "nobody@example.com", reason: "asked" });
  assert.equal(await openAsks(), 1);
  const id = (await hq.support.get("/api/admin/customers")).body.asks[0].id;
  assert.equal((await hq.viewer.post("/api/admin/customers", { action: "close_ask", id, reason: "no" })).status, 403);
  assert.equal((await hq.support.post("/api/admin/customers", { action: "close_ask", id, reason: " " })).body.error, "reason_needed");
  assert.equal((await hq.support.post("/api/admin/customers", { action: "close_ask", id, reason: "not a customer" })).status, 200);
  assert.equal((await hq.support.post("/api/admin/customers", { action: "close_ask", id, reason: "again" })).body.error, "not_open");
  assert.equal(await openAsks(), 0);
  assert.equal(await count(env, "delete_requests", "email IS NOT NULL"), 0);
  assert.equal(await count(env, "audit_log", "action = 'delete_ask_closed' AND reason = 'not a customer'"), 1);
});

test("one network cannot fill the list, and an address already saved still gets its answer", async () => {
  for (let i = 0; i < 10; i++) assert.equal((await ask(`p${i}@example.com`, "203.0.113.9")).status, 200);
  assert.equal((await ask("p10@example.com", "203.0.113.9")).status, 429);
  assert.equal((await ask("p3@example.com", "203.0.113.9")).status, 200);
  assert.equal((await ask("p10@example.com", "203.0.113.10")).status, 200);
  assert.equal(await openAsks(), 11);
});

test("a database that cannot write never says the request was saved", async () => {
  const real = env.DB;
  const broken = { ...env, DB: { prepare: (sql) => { if (/INSERT OR IGNORE INTO delete_requests/.test(sql)) throw new Error("D1 down"); return real.prepare(sql); }, batch: (s) => real.batch(s) } };
  const res = await send(broken, { method: "POST", path: "/api/lost/request", body: { email: MARCUS } }).catch((e) => ({ status: 500, body: { ok: false, thrown: e.message } }));
  assert.notEqual(res.body?.ok, true);
  assert.ok(res.status >= 500, `answered ${res.status}`);
});

test("a bad address is refused and saves nothing", async () => {
  assert.equal((await ask("not-an-email")).status, 400);
  assert.equal(await count(env, "delete_requests"), 0);
});
