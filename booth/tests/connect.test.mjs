// Get paid: the five states, a simulated payout from "available" to "on the way" to "paid out", nothing paid twice, and the bar's Stripe test account.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { ROOT, makeEnv, send } from "./helpers.mjs";
import { BAR, OTHER, OWNER, account, as, order } from "./venue-facts.mjs";
import { signPayload } from "../functions/_lib/pay/stripe.js";

async function withBar(fn) {
  const { env, dispose } = await makeEnv();
  try { await fn(env, await as(env, OWNER)); } finally { await dispose(); }
}
const view = async (bar, v = "live") => { const r = await bar.get(`/api/connect?view=${v}`); assert.equal(r.status, 200, r.text); return r.body; };
const land = (env) => env.DB.prepare("UPDATE payout_records SET settles_at = '2026-01-01T00:00:00.000Z' WHERE state = 'pending'").run();
const connect = (bar, result = "finished") => bar.post("/api/connect/onboard", { result });

test("the five states, each with plain words: not connected, more information, ready, paid, failed", async () => withBar(async (env, bar) => {
  await order(env, { price_cents: 1000, venue_cents: 300 });
  const states = [];
  const see = async () => { const v = await view(bar); assert.ok(v.message.length > 10); assert.equal(v.simulated, true); states.push(v.state); return v; };
  assert.equal((await see()).bank, null);
  assert.equal((await bar.post("/api/connect/payout", {})).body.error, "not_connected");
  await connect(bar, "left_early"); await see();
  assert.equal((await bar.post("/api/connect/payout", {})).body.error, "not_connected");
  await connect(bar);
  const ready = await see();
  assert.equal(ready.bank.last4.length, 4);
  assert.match(ready.next_payout, /^\d{4}-\d{2}-\d{2}$/);
  await bar.post("/api/connect/payout", { fail: true }); await land(env); await see();
  await bar.post("/api/connect/payout", {}); await land(env); await see();
  assert.deepEqual(states, ["not_connected", "more_info_needed", "ready", "failed", "paid"]);
  await connect(bar, "disconnect");
  assert.equal((await view(bar)).state, "not_connected");
  assert.equal((await connect(bar, "toString")).status, 400);
}));

test("a payout moves the money: available, then on the way, then paid out; a failed one comes back", async () => withBar(async (env, bar) => {
  await order(env, { price_cents: 1000, venue_cents: 300 });
  await connect(bar);
  const sums = (v) => [v.available_cents, v.on_the_way_cents, v.paid_out_cents];
  assert.deepEqual(sums(await view(bar)), [300, 0, 0]);
  assert.deepEqual(sums((await bar.post("/api/connect/payout", { fail: true })).body), [0, 300, 0]);
  await land(env);
  const failed = await view(bar);
  assert.deepEqual(sums(failed), [300, 0, 0]);
  assert.match(failed.payouts[0].failure_reason, /simulated/);
  await bar.post("/api/connect/payout", {});
  assert.deepEqual(sums(await view(bar)), [0, 300, 0], "it does not land before its time");
  await land(env);
  assert.deepEqual(sums(await view(bar)), [0, 0, 300]);
  await order(env, { price_cents: 100, venue_cents: 30 });
  assert.deepEqual(sums(await view(bar)), [30, 0, 300]);
}));

test("two taps at once pay out once; an amount in the body is ignored; nothing available is refused", async () => withBar(async (env, bar) => {
  await connect(bar);
  assert.equal((await bar.post("/api/connect/payout", {})).body.error, "nothing_available");
  await order(env, { price_cents: 1000, venue_cents: 300 });
  const both = await Promise.all([bar.post("/api/connect/payout", { amount_cents: 999999 }), bar.post("/api/connect/payout", {})]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  const rows = (await env.DB.prepare("SELECT amount_cents, simulated FROM payout_records").all()).results;
  assert.deepEqual(rows, [{ amount_cents: 300, simulated: 1 }]);
}));

test("a refund after a payout shows nothing available, never a minus, and cannot be paid out", async () => withBar(async (env, bar) => {
  const id = await order(env, { price_cents: 1000, venue_cents: 300 });
  await connect(bar); await bar.post("/api/connect/payout", {}); await land(env);
  await env.DB.prepare("UPDATE orders SET status = 'refunded' WHERE id = ?1").bind(id).run();
  assert.equal((await view(bar)).available_cents, 0);
  assert.equal((await bar.post("/api/connect/payout", {})).status, 409);
}));

test("sample sales, $0 sessions and other bars are never paid out", async () => withBar(async (env, bar) => {
  await connect(bar);
  await order(env, { price_cents: 1000, venue_cents: 300, is_sample: 1 });
  await order(env, { price_cents: 0, payment_kind: "freetest" });
  await order(env, { price_cents: 1000, venue_cents: 300, venue_id: OTHER });
  assert.equal((await view(bar)).available_cents, 0);
  assert.equal((await view(bar, "sample")).available_cents, 300);
  assert.equal((await bar.post("/api/connect/payout", {})).status, 409);
}));

test("a manager runs the bar but never sees or touches payouts; another bar's owner sees only its own", async () => withBar(async (env, bar) => {
  await order(env, { price_cents: 1000, venue_cents: 300 });
  await connect(bar);
  const manager = await as(env, await account(env, { email: "manager@booth.invalid", role: "venue_manager", venue_id: BAR }));
  assert.equal((await manager.get("/api/venue/live")).status, 200);
  assert.equal((await manager.post("/api/venue/price", { booth: "sample", price_cents: 200 })).status, 200);
  assert.equal((await manager.get("/api/connect")).body.error, "owner_only");
  assert.equal((await manager.post("/api/connect/payout", {})).status, 403);
  assert.equal((await manager.post("/api/connect/onboard", { result: "disconnect" })).status, 403);
  const other = await as(env, await account(env, { email: "lab@booth.invalid", role: "venue_owner", venue_id: OTHER }));
  const v = await view(other);
  assert.equal(v.state, "not_connected");
  assert.equal(v.available_cents, 0);
  await connect(other, "disconnect");
  assert.equal((await view(bar)).state, "ready");
}));

// The bar's share with a Stripe TEST key: a local stand-in answers as Stripe, so no test ever leaves this machine.
const KEY = ["sk", "test", "x"].join("_");
const PAY_SECRET = "webhook-secret-for-tests";
const CONNECT_SECRET = "connect-secret-for-tests";
const UP = { details_submitted: true, payouts_enabled: true };

async function withStripe(fn) {
  const fake = { calls: [], account: "ok", link: "ok", read: "ok", facts: {} };
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => {
      fake.calls.push({ method: req.method, url: req.url, key: req.headers["idempotency-key"], form: new URLSearchParams(body) });
      const say = (status, json) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(json)); };
      if (req.method === "POST" && req.url === "/v1/accounts") return fake.account === "ok" ? say(200, { id: "acct_1" }) : fake.account === "off" ? say(400, { error: { message: "Connect is not switched on" } }) : say(500, { error: {} });
      if (req.url === "/v1/account_links") return fake.link === "ok" ? say(200, { url: "https://connect.example.com/setup/abc" }) : say(500, { error: {} });
      if (req.url === "/v1/accounts/acct_1") return fake.read === "ok" ? say(200, { id: "acct_1", ...fake.facts }) : say(500, { error: {} });
      say(404, { error: {} });
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { env, dispose } = await makeEnv({ STRIPE_SECRET_KEY: KEY, STRIPE_WEBHOOK_SECRET: PAY_SECRET, STRIPE_CONNECT_WEBHOOK_SECRET: CONNECT_SECRET, STRIPE_API_BASE: `http://127.0.0.1:${server.address().port}` });
  try { await fn(env, await as(env, OWNER), fake); } finally { server.close(); await dispose(); }
}
const start = (bar) => bar.post("/api/connect/onboard", { result: "start" });
const tell = async (env, { secret = CONNECT_SECRET, path: to = "/api/stripe/connect-webhook", type = "account.updated", livemode = false, account = "acct_1", object = { id: "acct_1" }, signature } = {}) => {
  const payload = JSON.stringify({ id: "evt_1", type, livemode, account, data: { object } });
  return send(env, { method: "POST", path: to, body: payload, headers: { "stripe-signature": signature ?? (await signPayload(payload, secret)) } });
};
const creates = (fake) => fake.calls.filter((c) => c.method === "POST" && c.url === "/v1/accounts");

test("with a test key the owner gets Stripe's own setup link, and nothing counts as connected until Stripe says so", async () => withStripe(async (env, bar, fake) => {
  await order(env, { price_cents: 1000, venue_cents: 300 });
  const r = await start(bar);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.body.url, "https://connect.example.com/setup/abc");
  const [account, link] = fake.calls;
  assert.match(account.key, new RegExp(`^booth-connect-${BAR}-\\d{4}-\\d{2}-\\d{2}T\\d{2}$`));
  assert.equal(account.form.get("controller[stripe_dashboard][type]"), "express");
  assert.deepEqual([link.form.get("account"), link.form.get("type"), link.form.get("return_url"), link.form.get("refresh_url")],
    ["acct_1", "account_onboarding", "https://booth.test/venue?connect=back", "https://booth.test/venue?connect=again"]);
  const v = await view(bar);
  assert.deepEqual([v.mode, v.state, v.connected, v.bank, v.simulated], ["stripe_test", "more_info_needed", false, null, true]);
  assert.match(v.message, /Stripe/);
  assert.equal((await bar.post("/api/connect/payout", {})).body.error, "not_connected");
  // The stand-in's "finished" button means nothing here: only Stripe can say the account is set up.
  assert.equal((await connect(bar)).status, 400);
  assert.equal((await view(bar)).connected, false);
  // A second press is the same account.
  assert.equal((await start(bar)).status, 200);
  assert.equal(creates(fake).length, 1);
}));

test("account.updated makes the bar ready by reading the account back, so a replayed or late event cannot put an old state back", async () => withStripe(async (env, bar, fake) => {
  await start(bar);
  fake.facts = UP;
  assert.equal((await tell(env)).body.state, "ready");
  assert.equal((await tell(env)).body.state, "ready");
  // An old event that says "not set up yet" arrives late: what Stripe says now wins.
  assert.equal((await tell(env, { object: { id: "acct_1", details_submitted: false } })).body.state, "ready");
  const v = await view(bar);
  assert.deepEqual([v.state, v.connected, v.bank], ["ready", true, null]);
  assert.match(v.message, /simulated/);
  fake.facts = { details_submitted: true, payouts_enabled: false };
  await tell(env, { object: { id: "acct_1", ...UP } });
  assert.equal((await view(bar)).connected, false);
  assert.equal((await tell(env, { account: "acct_other", object: { id: "acct_other" } })).body.ignored, "not_a_booth_bar");
}));

test("the Connected-accounts endpoint refuses a forged, wrongly signed, live or unconfigured event, and is never ready on no answer", async () => withStripe(async (env, bar, fake) => {
  await start(bar);
  fake.facts = UP;
  fake.read = "down";
  const reads = () => fake.calls.filter((c) => c.method === "GET").length;
  assert.equal((await tell(env, { signature: "t=1,v1=00" })).status, 400);
  assert.equal((await tell(env, { secret: PAY_SECRET })).status, 400);
  assert.equal((await tell(env, { livemode: true })).status, 400);
  assert.equal((await tell({ ...env, STRIPE_CONNECT_WEBHOOK_SECRET: undefined })).status, 503);
  assert.equal(reads(), 0, "none of those asked Stripe anything");
  assert.equal((await tell(env)).status, 500, "no answer: Stripe is asked to send it again");
  assert.equal((await view(bar)).state, "more_info_needed", "and the page does not guess");
  fake.read = "ok";
  assert.equal((await view(bar)).state, "ready", "back from Stripe before the event: the page asks");
}));

test("an event from a bar's account sent to the payments endpoint books nothing", async () => withStripe(async (env) => {
  const paid = { id: "cs_1", payment_status: "paid", metadata: { order_id: "ord-x" } };
  const wrong = await tell(env, { path: "/api/stripe/webhook", type: "checkout.session.completed", object: paid });
  assert.equal(wrong.status, 400, "signed with the connect secret");
  const signed = await tell(env, { path: "/api/stripe/webhook", secret: PAY_SECRET, type: "checkout.session.completed", object: paid });
  assert.equal(signed.body.ignored, "connected_account_event", signed.text);
}));

test("Stripe down means nothing is connected yet, and the retry reuses the same account", async () => withStripe(async (env, bar, fake) => {
  fake.account = "down";
  let r = await start(bar);
  assert.deepEqual([r.status, r.body.error], [502, "stripe_unsure"]);
  assert.equal((await view(bar)).state, "not_connected");
  fake.account = "ok"; fake.link = "down";
  r = await start(bar);
  assert.equal(r.status, 502);
  assert.equal((await view(bar)).connected, false);
  fake.link = "ok";
  assert.equal((await start(bar)).status, 200);
  assert.equal(creates(fake).length, 2, "one refused, one made, none after");
}));

test("when Stripe says no, the bar is not told to try again, and headquarters can read why", async () => withStripe(async (env, bar, fake) => {
  fake.account = "off";
  const r = await start(bar);
  assert.deepEqual([r.status, r.body.error], [502, "stripe_not_ready"]);
  assert.match(r.body.message, /Top Barz has to finish its own Stripe setup/);
  assert.equal((await view(bar)).state, "not_connected");
  const kept = await env.DB.prepare("SELECT detail FROM audit_log WHERE action = 'connect_refused'").first();
  assert.match(kept.detail, /Connect is not switched on/);
  fake.account = "ok";
  assert.equal((await start(bar)).status, 200, "it works as soon as the setup is finished");
}));

test("only the owner starts it, and a disconnected bar stays disconnected whatever Stripe sends later", async () => withStripe(async (env, bar, fake) => {
  const manager = await as(env, await account(env, { email: "manager@booth.invalid", role: "venue_manager", venue_id: BAR }));
  assert.equal((await start(manager)).status, 403);
  assert.equal(fake.calls.length, 0);
  await start(bar);
  fake.facts = UP;
  await tell(env);
  await connect(bar, "disconnect");
  await tell(env);
  assert.equal((await view(bar)).state, "not_connected");
  assert.equal((await start(bar)).status, 200);
  await tell(env);
  assert.equal((await view(bar)).state, "ready");
}));

test("a stand-in bank is never taken for a Stripe account, or the other way round", async () => withStripe(async (env, bar, fake) => {
  await order(env, { price_cents: 1000, venue_cents: 300 });
  const standIn = await as({ ...env, STRIPE_SECRET_KEY: undefined, STRIPE_WEBHOOK_SECRET: undefined }, OWNER);
  await connect(standIn);
  assert.equal((await view(standIn)).state, "ready");
  assert.equal((await view(bar)).state, "not_connected");
  assert.equal((await bar.post("/api/connect/payout", {})).status, 409);
  await start(bar);
  fake.facts = UP;
  await tell(env);
  assert.equal((await view(bar)).state, "ready");
  assert.equal((await view(standIn)).state, "not_connected");
  assert.equal((await standIn.post("/api/connect/payout", {})).status, 409);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM payout_records").first()).n, 0);
}));

test("paying out with a test account is still simulated: nothing is sent to Stripe", async () => withStripe(async (env, bar, fake) => {
  await order(env, { price_cents: 1000, venue_cents: 300 });
  await start(bar);
  fake.facts = UP;
  await tell(env);
  const before = fake.calls.length;
  for (const body of [{ fail: true }, {}]) { assert.equal((await bar.post("/api/connect/payout", body)).status, 200); await land(env); }
  assert.equal((await view(bar)).state, "paid");
  assert.equal(fake.calls.length, before);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM payout_records WHERE simulated = 1").first()).n, 2);
}));

test("a live key connects nothing and calls nobody", async () => withStripe(async (env, bar, fake) => {
  const live = { ...env, STRIPE_SECRET_KEY: ["sk", "li" + "ve", "x"].join("_") };
  const r = await start(await as(live, OWNER));
  assert.ok(r.status >= 400, r.text);
  assert.equal(fake.calls.length, 0);
}));

test("the payout code calls no network itself and stores no bank number", () => {
  const files = [...fs.readdirSync(path.join(ROOT, "functions/_lib/venue")).map((f) => `functions/_lib/venue/${f}`), ...fs.readdirSync(path.join(ROOT, "functions/api/connect")).map((f) => `functions/api/connect/${f}`)];
  for (const f of files) assert.ok(!/\bfetch\(|account_number|routing_number|\biban\b/i.test(fs.readFileSync(path.join(ROOT, f), "utf8")), f);
});
