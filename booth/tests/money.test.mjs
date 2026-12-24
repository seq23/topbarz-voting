// The money line: one ledger decides every total, nothing counts twice, and nothing is called done before the card company says so.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { send } from "./helpers.mjs";
import { age, count, customer, sharedEnv } from "./journey.mjs";
import { team } from "./admin-kit.mjs";
import { createCheckoutSession, signPayload, stripeRequest } from "../functions/_lib/pay/stripe.js";
import { settleMissing } from "../functions/_lib/money/settle.js";
import { earnedSql } from "../functions/_lib/money/db.js";

const SECRET = "webhook-secret-for-tests";
const KEY = ["sk", "test", "x"].join("_");
const LIVE = ["sk", "li" + "ve", "x"].join("_");
let ctx, env, me, server, hq, fake;

test.before(async () => { ctx = await sharedEnv(); });
test.after(async () => { await ctx.dispose(); });
test.beforeEach(async () => {
  // refunds: what the fake card company holds. post: how it answers a new refund.
  fake = { calls: [], refunds: [], post: "ok", list: "ok" };
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => {
      const form = new URLSearchParams(body);
      fake.calls.push({ method: req.method, url: req.url, key: req.headers["idempotency-key"], form });
      const say = (status, json) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(json)); };
      if (req.url === "/v1/checkout/sessions") return say(200, { id: "cs_test_1", url: "https://checkout.example.com/cs_test_1" });
      if (req.url.startsWith("/v1/refunds?")) return fake.list === "ok" ? say(200, { data: fake.refunds }) : say(500, { error: {} });
      if (req.url === "/v1/refunds") {
        if (fake.post === "no") return say(400, { error: { code: "charge_disputed" } });
        if (fake.post === "down") return say(500, { error: {} });
        const made = { id: `re_${fake.refunds.length + 1}`, object: "refund", status: "pending", currency: "usd", amount: Number(form.get("amount")), payment_intent: form.get("payment_intent"), metadata: { refund_id: form.get("metadata[refund_id]") } };
        fake.refunds.push(made);
        // "lost": the card company made it, but its answer never reached us.
        return fake.post === "lost" ? say(500, { error: {} }) : say(200, made);
      }
      say(404, { error: {} });
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  env = await ctx.fresh({ STRIPE_SECRET_KEY: KEY, STRIPE_WEBHOOK_SECRET: SECRET, STRIPE_API_BASE: `http://127.0.0.1:${server.address().port}` });
  me = await customer(env);
  hq = await team(env);
});
test.afterEach(async () => { await mend(); server.close(); });

const hook = async (type, object, { id = `evt_${type}_${object.id}`, signature } = {}) => {
  const payload = JSON.stringify({ id, type, livemode: false, data: { object } });
  return send(env, { method: "POST", path: "/api/stripe/webhook", body: payload, headers: { "stripe-signature": signature ?? (await signPayload(payload, SECRET)) } });
};
// A test-card sale: the checkout page, then the signed "paid" event.
async function sale(intent = "pi_1", session = "cs_test_1", who = me) {
  const { checkout } = await who.open();
  await who.pay(checkout.id);
  const paid = await hook("checkout.session.completed", { id: session, payment_status: "paid", amount_total: 100, currency: "usd", metadata: { checkout_id: checkout.id }, payment_intent: intent }, { id: `evt_paid_${session}` });
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  return { checkout: checkout.id, order: paid.body.order_id };
}
let presses = 0;
const press = (order, extra = {}) => hq.owner.post("/api/admin/order", { order, action: "refund", reason: "booth froze", confirmed: true, request_key: `press-key-${++presses}`, ...extra });
const refundEvent = (status, over = {}) => ({ ...fake.refunds[0], status, ...over });
const rows = async (order) => (await env.DB.prepare("SELECT kind, gross_cents, venue_cents, platform_cents, fee_cents FROM ledger WHERE order_id = ?1 ORDER BY rowid").bind(order).all()).results;
const net = async (order) => (await rows(order)).reduce((n, r) => ({ gross: n.gross + r.gross_cents, venue: n.venue + r.venue_cents, platform: n.platform + r.platform_cents }), { gross: 0, venue: 0, platform: 0 });
const refundRow = () => env.DB.prepare("SELECT * FROM refunds ORDER BY created_at LIMIT 1").first();
const codeState = async (order) => (await env.DB.prepare("SELECT state FROM access_codes WHERE order_id = ?1").bind(order).first()).state;
const earned = async () => (await env.DB.prepare(`SELECT ${earnedSql("'venue-sample-bar'", "0")} AS n, ${earnedSql("'venue-sample-bar'", "1")} AS s`).first());
const total = async () => { const e = await earned(); return e.n + e.s; };
const posts = () => fake.calls.filter((c) => c.method === "POST" && c.url === "/v1/refunds");
const breakTable = (name, when) => env.DB.prepare(`CREATE TRIGGER boom BEFORE ${when} ON ${name} BEGIN SELECT RAISE(ABORT, 'database down'); END`).run();
const mend = () => env.DB.prepare("DROP TRIGGER IF EXISTS boom").run();

test("a refund is booked once, only when the card company confirms it, however often and in whatever order it says so", async () => {
  const { order, checkout } = await sale();
  const share = (await net(order)).venue;
  assert.ok(share > 0, "the bar has a share to give back");
  const asked = await press(order);
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  assert.equal((await rows(order)).length, 1, "asking is not money");
  assert.equal(await total(), 0, "money on its way back is not owed to the bar");
  assert.match((await me.status(checkout)).refunds[0].message, /on its way/);
  await hook("refund.updated", refundEvent("succeeded"));
  await hook("refund.updated", refundEvent("succeeded"));
  await hook("refund.created", refundEvent("pending"));
  assert.deepEqual((await rows(order)).map((r) => r.kind), ["sale", "refund"]);
  assert.deepEqual({ ...(await net(order)), platform: 0 }, { gross: 0, venue: 0, platform: 0 });
  assert.match((await me.status(checkout)).refunds[0].message, /^Refunded\. The card company confirmed it/);
});

test("a confirmed refund the card company later fails is written back to the cent, and a late success books nothing", async () => {
  const { order } = await sale();
  const before = await net(order);
  await press(order);
  await hook("refund.updated", refundEvent("succeeded"));
  await hook("refund.failed", refundEvent("failed"));
  assert.deepEqual(await net(order), before);
  assert.equal(await codeState(order), "expired", "the guest still paid, so headquarters can give a new code");
  await hook("refund.updated", refundEvent("succeeded"), { id: "evt_late" });
  assert.deepEqual(await net(order), before);
  assert.equal((await rows(order)).length, 3);
});

test("a refund made on the card company's own screen that failed is never booked by an older success arriving late", async () => {
  const { order } = await sale();
  const outside = { id: "re_outside", object: "refund", currency: "usd", amount: 100, payment_intent: "pi_1", metadata: {} };
  await hook("refund.failed", { ...outside, status: "failed" });
  await hook("refund.created", { ...outside, status: "succeeded" });
  assert.equal((await rows(order)).length, 1);
  assert.equal(await codeState(order), "unused");
});

test("a forged refund or dispute event changes nothing", async () => {
  const { order } = await sale();
  await press(order);
  const bad = await hook("refund.updated", refundEvent("succeeded"), { signature: `t=${Math.floor(Date.now() / 1000)},v1=${"0".repeat(64)}` });
  assert.equal(bad.status, 400);
  const forged = await hook("charge.dispute.closed", { id: "dp_1", payment_intent: "pi_1", amount: 100, currency: "usd", status: "lost" }, { signature: "v1=nothing" });
  assert.equal(forged.status, 400);
  assert.equal((await rows(order)).length, 1);
  assert.equal(await count(env, "disputes"), 0);
});

test("a live key is refused at every place a key is read, before anything is sent", async () => {
  const live = { ...env, STRIPE_SECRET_KEY: LIVE };
  await assert.rejects(stripeRequest(live, "GET", "/v1/refunds?payment_intent=pi_1"), /BOOTH_LIVE_KEY_REFUSED/);
  await assert.rejects(createCheckoutSession(live, { checkout: { id: "c", price_cents: 100, customer_email: "a@example.com" }, venueName: "Sample", origin: "https://booth.example.com", slug: "sample" }), /BOOTH_LIVE_KEY_REFUSED/);
  await assert.rejects(stripeRequest({ ...env, STRIPE_SECRET_KEY: "not-a-key" }, "GET", "/v1/refunds"), /BOOTH_KEY_NOT_TEST/);
  assert.equal(fake.calls.length, 0);
});

test("two presses at once are one refund, and no press can pay back more than is left", async () => {
  const { order } = await sale();
  await Promise.all([press(order, { request_key: "same-key-twice" }), press(order, { request_key: "same-key-twice" }), press(order)]);
  assert.equal(await count(env, "refunds"), 1);
  assert.equal(fake.refunds.length >= 1, true);
  assert.equal(new Set(posts().map((c) => c.key)).size, 1, "every send carries the one refund's idempotency key");
  const again = await press(order);
  assert.equal(again.status, 409);
  const second = await sale("pi_2", "cs_test_2");
  await press(second.order, { amount_cents: 60 });
  const over = await press(second.order, { amount_cents: 50 });
  assert.equal(over.status, 409);
  assert.equal(over.body.error, "over_amount");
  assert.equal(await count(env, "refunds", "order_id = ?1", second.order), 1);
});

test("card company down is 'not confirmed yet': nothing booked, nothing owed to the bar, and it is sent again", async () => {
  const { order, checkout } = await sale();
  fake.post = "down";
  const asked = await press(order);
  assert.equal(asked.status, 202, JSON.stringify(asked.body));
  assert.match((await me.status(checkout)).refunds[0].message, /not confirmed yet/);
  assert.equal((await rows(order)).length, 1);
  assert.equal(await total(), 0);
  // No answer at all, not even an error.
  const gone = { ...env, STRIPE_API_BASE: "http://127.0.0.1:9" };
  assert.deepEqual(await stripeRequest(gone, "GET", "/v1/refunds"), { ok: false, status: 0, body: null });
  fake.post = "ok";
  await age(env, "refunds", ["updated_at"], 61);
  await me.status(checkout);
  assert.equal((await refundRow()).state, "pending");
});

test("an answer lost on the way is found again, never sent a second time", async () => {
  const { order, checkout } = await sale();
  fake.post = "lost";
  await press(order);
  assert.equal((await refundRow()).state, "unknown");
  await age(env, "refunds", ["updated_at"], 61);
  await me.status(checkout);
  assert.equal(posts().length, 1);
  assert.equal((await refundRow()).stripe_refund_id, "re_1");
});

test("a clear no from the card company is a failed refund: the payment stands and the guest is told", async () => {
  const { order, checkout } = await sale();
  fake.post = "no";
  const asked = await press(order);
  assert.equal(asked.status, 502);
  assert.equal((await rows(order)).length, 1);
  assert.equal(await codeState(order), "expired");
  assert.match((await me.status(checkout)).refunds[0].message, /did not go through, so your payment still stands/);
});

test("the database failing halfway leaves one truth: a refund is never confirmed without its ledger row", async () => {
  const { order } = await sale();
  await press(order);
  await breakTable("ledger", "INSERT");
  // An error here is a 500 to the card company, which sends the event again.
  await assert.rejects(hook("refund.updated", refundEvent("succeeded")), /database down/);
  assert.equal((await refundRow()).state, "pending");
  await mend();
  await hook("refund.updated", refundEvent("succeeded"));
  assert.equal((await refundRow()).state, "succeeded");
  assert.equal((await net(order)).gross, 0);
  // And the other way round: a failure is never recorded while the money still reads as sent back.
  await breakTable("ledger", "INSERT");
  await assert.rejects(hook("refund.failed", refundEvent("failed")), /database down/);
  assert.equal((await refundRow()).state, "succeeded");
  await mend();
});

test("a refund that cannot close the code is not asked at all", async () => {
  const { order } = await sale();
  await breakTable("access_codes", "UPDATE");
  await assert.rejects(press(order), /database down/);
  await mend();
  assert.equal(await count(env, "refunds"), 0);
  assert.equal(posts().length, 0);
});

test("a dispute takes the money only when lost, once, whatever order the events arrive in", async () => {
  const { order } = await sale();
  const share = (await net(order)).venue;
  const dispute = { id: "dp_1", payment_intent: "pi_1", amount: 100, currency: "usd", status: "needs_response" };
  await hook("charge.dispute.created", dispute);
  assert.equal((await rows(order)).length, 1);
  assert.equal(await total(), 0, "held while open");
  await hook("charge.dispute.closed", { ...dispute, status: "lost" });
  await hook("charge.dispute.closed", { ...dispute, status: "lost" }, { id: "evt_again" });
  await hook("charge.dispute.created", dispute, { id: "evt_late" });
  assert.deepEqual((await rows(order)).map((r) => r.kind), ["sale", "dispute"]);
  assert.equal((await net(order)).venue, 0);
  assert.equal(await total(), 0);
  const won = await sale("pi_2", "cs_test_2");
  const other = { ...dispute, id: "dp_2", payment_intent: "pi_2" };
  await hook("charge.dispute.closed", { ...other, status: "won" });
  await hook("charge.dispute.created", other);
  assert.equal((await rows(won.order)).length, 1);
  assert.equal(await total(), share);
});

test("an order from before the ledger gets its rows once", async () => {
  const { order } = await sale();
  await env.DB.prepare("DELETE FROM ledger").run();
  await Promise.all([settleMissing(env), settleMissing(env)]);
  await settleMissing(env);
  assert.deepEqual((await rows(order)).map((r) => r.kind), ["sale"]);
  assert.equal((await net(order)).gross, 100);
});

test("a guest sees their own refund and nobody else's", async () => {
  const mine = await sale();
  const them = await customer(env);
  const theirs = await sale("pi_2", "cs_test_2", them);
  await press(theirs.order);
  assert.deepEqual((await me.status(mine.checkout)).refunds, []);
  assert.equal((await them.status(theirs.checkout)).refunds.length, 1);
  const guess = await me.get(`/api/checkout/status?checkout=${"a".repeat(64)}`);
  assert.equal(guess.body.ok, false);
  assert.equal(guess.body.refunds, undefined);
});

test("details are not deleted while a refund or a dispute is open", async () => {
  const { order } = await sale();
  const erase = () => hq.support.post("/api/admin/customers", { action: "erase", email: "marcus@example.com", reason: "asked us to" });
  await press(order);
  const held = await erase();
  assert.equal(held.status, 409, JSON.stringify(held.body));
  assert.match(JSON.stringify(held.body), /A refund or a payment dispute for this email is not finished/);
  await hook("refund.updated", refundEvent("succeeded"));
  const second = await sale("pi_2", "cs_test_2");
  await hook("charge.dispute.created", { id: "dp_1", payment_intent: "pi_2", amount: 100, currency: "usd", status: "needs_response" });
  assert.match(JSON.stringify((await erase()).body), /A refund or a payment dispute for this email is not finished/);
  await hook("charge.dispute.closed", { id: "dp_1", payment_intent: "pi_2", amount: 100, currency: "usd", status: "won" });
  await press(second.order);
  await hook("refund.updated", { ...fake.refunds[1], status: "succeeded" });
  const done = await erase();
  assert.equal(done.status, 200, JSON.stringify(done.body));
});
