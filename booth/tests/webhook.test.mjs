import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { send } from "./helpers.mjs";
import { count, customer, sharedEnv } from "./journey.mjs";
import { signPayload, verifySignature } from "../functions/_lib/pay/stripe.js";

const SECRET = "webhook-secret-for-tests";
const KEY = ["sk", "test", "x"].join("_");
let ctx, env, me, stripe, calls;
test.before(async () => { ctx = await sharedEnv(); });
test.after(async () => { await ctx.dispose(); });
test.beforeEach(async () => {
  calls = [];
  stripe = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => {
      calls.push({ url: req.url, auth: req.headers.authorization, version: req.headers["stripe-version"], key: req.headers["idempotency-key"], form: new URLSearchParams(body) });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "cs_test_1", url: "https://checkout.example.com/cs_test_1" }));
    });
  });
  await new Promise((r) => stripe.listen(0, "127.0.0.1", r));
  env = await ctx.fresh({ STRIPE_SECRET_KEY: KEY, STRIPE_WEBHOOK_SECRET: SECRET, STRIPE_API_BASE: `http://127.0.0.1:${stripe.address().port}` });
  me = await customer(env);
});
test.afterEach(async () => { stripe.close(); });

const event = (checkout, over = {}, object = {}) => JSON.stringify({
  id: "evt_1", type: "checkout.session.completed", livemode: false,
  data: { object: { id: "cs_test_1", payment_status: "paid", amount_total: 100, currency: "usd", metadata: { checkout_id: checkout }, ...object } }, ...over,
});
const hook = async (payload, signature) => send(env, { method: "POST", path: "/api/stripe/webhook", body: payload, headers: { "stripe-signature": signature ?? (await signPayload(payload, SECRET)) } });
const start = async () => { const { checkout } = await me.open(); const r = await me.pay(checkout.id); return { id: checkout.id, r }; };

test("with test keys the customer goes to Stripe's page with the locked price, and nothing is made until the webhook", async () => {
  const { id, r } = await start();
  assert.deepEqual([r.body.next, r.body.url], ["stripe", "https://checkout.example.com/cs_test_1"]);
  assert.equal(calls[0].url, "/v1/checkout/sessions");
  assert.equal(calls[0].auth, `Bearer ${KEY}`);
  assert.equal(calls[0].form.get("line_items[0][price_data][unit_amount]"), "100");
  assert.equal(calls[0].form.get("allowed_payment_method_types[0]"), "card", "cards only: a bank payment takes days");
  assert.deepEqual([calls[0].version, calls[0].form.get("payment_method_types[0]")], ["2026-09-30.endive", null]);
  assert.equal(calls[0].form.get("metadata[checkout_id]"), id);
  assert.match(calls[0].form.get("success_url"), /^https:\/\/booth\.test\/pay\/sample\?checkout=/);
  assert.equal(await count(env, "orders"), 0);
  assert.equal((await me.post("/api/checkout/simulate", { checkout: id })).body.error, "simulator_off");
  assert.equal((await me.post("/api/checkout/promo", { checkout: id, code: "FREETEST" })).status, 409, "no price change after Stripe has the price");
});

test("a good event twice (and at once) makes one order; a bad signature makes none", async () => {
  const { id } = await start();
  const payload = event(id);
  for (const bad of ["", "t=1,v1=00", await signPayload(payload, "another-secret"), await signPayload(payload, SECRET, new Date(Date.now() - 600000)), await signPayload(`${payload} `, SECRET)]) {
    const r = await hook(payload, bad);
    assert.equal(r.status, 400);
    assert.equal(r.body.error, "bad_signature");
  }
  assert.equal(await count(env, "orders"), 0);
  const rs = await Promise.all([hook(payload), hook(payload)]);
  assert.deepEqual(rs.map((r) => r.status), [200, 200]);
  assert.equal((await hook(payload)).body.created, false);
  assert.equal(await count(env, "orders"), 1);
  assert.equal(await count(env, "access_codes"), 1);
  assert.equal((await env.DB.prepare("SELECT payment_kind FROM orders").first()).payment_kind, "stripe_test");
  assert.equal((await me.status(id)).code.state, "unused");
});

test("a live event, a wrong amount, an unpaid session and an unknown checkout never make an order", async () => {
  const { id } = await start();
  assert.equal((await hook(event(id, { livemode: true }))).status, 400);
  assert.equal((await hook(event(id, {}, { amount_total: 1 }))).body.error, "amount_mismatch");
  assert.equal((await hook(event(id, {}, { currency: "eur" }))).status, 400);
  assert.equal((await hook(event(id, {}, { payment_status: "unpaid" }))).body.ignored, "not_paid_yet");
  assert.equal((await hook(event("nope"))).status, 200);
  assert.equal((await hook(event(id, { type: "charge.refunded" }))).body.ignored, "charge.refunded");
  assert.equal(await count(env, "orders"), 0);
});

test("two Stripe pages paid for one checkout: one order, and the second payment is written down", async () => {
  const { id } = await start();
  await hook(event(id));
  await hook(event(id, { id: "evt_2" }, { id: "cs_test_2" }));
  assert.equal(await count(env, "orders"), 1);
  assert.equal(await count(env, "booth_events", "type = 'payment_duplicate'"), 1);
});

test("the simulated payment and the webhook are signed and checked by the same code, with different secrets", async () => {
  const p = "{}";
  assert.equal(await verifySignature(p, await signPayload(p, "a"), "a"), true);
  assert.equal(await verifySignature(p, await signPayload(p, "a"), "b"), false);
  assert.equal(await verifySignature(p, await signPayload(p, "a"), ""), false, "no secret is a refusal, never a pass");
});

test("without Stripe keys the webhook answers a named refusal", async () => {
  const bare = { ...env, STRIPE_SECRET_KEY: undefined, STRIPE_WEBHOOK_SECRET: undefined };
  const r = await send(bare, { method: "POST", path: "/api/stripe/webhook", body: "{}" });
  assert.deepEqual([r.status, r.body.error], [503, "webhook_unconfigured"]);
});
