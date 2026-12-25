import test from "node:test";
import assert from "node:assert/strict";
import { passCookie, send } from "./helpers.mjs";
import { CONSENT, age, count, customer, sharedEnv } from "./journey.mjs";
import { CONSENTS } from "../functions/_lib/pay/consents.js";
import { drawCode, estimateFee, fulfil } from "../functions/_lib/pay/fulfil.js";

let ctx, env, me;
test.before(async () => { ctx = await sharedEnv(); });
test.after(async () => { await ctx.dispose(); });
test.beforeEach(async () => { env = await ctx.fresh(); me = await customer(env); });

test("the simulated $1 payment makes one order, one code and its consents, and the split adds up", async () => {
  const o = await me.open();
  assert.equal(o.checkout.price_cents, 100);
  assert.equal(o.payments, "simulated");
  assert.equal(o.people_ahead, 0);
  assert.equal((await me.pay(o.checkout.id)).body.next, "simulate");
  assert.equal(await count(env, "orders"), 0, "nothing is made before the payment");
  const pay = () => me.post("/api/checkout/simulate", { checkout: o.checkout.id });
  const both = await Promise.all([pay(), pay()]); // a double tap
  assert.deepEqual(both.map((r) => r.body.next), ["code", "code"]);
  assert.equal(await count(env, "orders"), 1);
  assert.equal(await count(env, "access_codes"), 1);
  const order = await env.DB.prepare("SELECT * FROM orders").first();
  assert.equal(order.payment_kind, "simulated");
  assert.equal(order.is_sample, 0, "a person at a booth is live test data");
  assert.equal(order.venue_cents + order.platform_cents + order.fee_cents, 100);
  assert.equal(order.venue_cents, 50);
  const status = await me.status(o.checkout.id);
  assert.match(status.code.value, /^\d{4}$/);
  assert.equal(status.code.state, "unused");
  const rows = (await env.DB.prepare("SELECT kind, wording, given FROM consents ORDER BY kind").all()).results;
  assert.deepEqual(rows.map((r) => [r.kind, r.given]), [["age_21", 1], ["marketing", 0], ["recording_terms", 1]]);
  for (const r of rows) assert.equal(r.wording, CONSENTS.find((c) => c.kind === r.kind).wording, "the exact words shown are kept");
  assert.deepEqual(o.consents.map((c) => c.wording), CONSENTS.map((c) => c.wording));
});

test("FREETEST makes a $0 order with a real code and never touches a payment event", async () => {
  const bought = await me.buy({ promo: "freetest" });
  assert.match(bought.code, /^\d{4}$/);
  const order = await env.DB.prepare("SELECT * FROM orders").first();
  assert.deepEqual([order.price_cents, order.payment_kind, order.promo_code, order.fee_cents, order.venue_cents, order.platform_cents], [0, "freetest", "FREETEST", 0, 0, 0]);
  assert.equal(await count(env, "stripe_events"), 0);
});

test("an order is refused at the point of sale too: not in test mode, or a live key present, makes no order even when called directly", async () => {
  const { checkout } = await me.open();
  await me.pay(checkout.id);
  const sell = (over = {}) => fulfil({ ...env, ...over }, { checkout_id: checkout.id, payment_kind: "simulated" });
  await assert.rejects(sell({ BOOTH_MODE: "live" }), /BOOTH_LIVE_NOT_PRODUCTION/);
  await assert.rejects(sell({ APP_ENV: "production" }), /BOOTH_ENV_PRODUCTION/);
  await assert.rejects(sell({ STRIPE_SECRET_KEY: ["sk", "li" + "ve", "x"].join("_") }), /BOOTH_LIVE_KEY_REFUSED/);
  await env.DB.prepare("UPDATE meta SET value = 'live' WHERE key = 'mode'").run();
  await assert.rejects(sell(), /BOOTH_MODE_NOT_TEST/);
  assert.equal(await count(env, "orders"), 0);
  assert.equal(await count(env, "access_codes"), 0);
});

test("a promo code that is unknown, off or another venue's is refused and the price stays", async () => {
  const { checkout } = await me.open();
  await env.DB.prepare("INSERT INTO promo_codes (code, venue_id, price_cents, active, is_sample, created_at) VALUES ('OFFCODE', NULL, 0, 0, 0, 'x'), ('LABONLY', 'venue-sample-lab', 0, 1, 0, 'x')").run();
  for (const code of ["NOPE", "", "OFFCODE", "LABONLY", "' OR 1=1"]) assert.equal((await me.post("/api/checkout/promo", { checkout: checkout.id, code })).status, 404, code);
  assert.equal((await me.status(checkout.id)).checkout.price_cents, 100);
});

test("the price is locked when the page opens; the next page and the door show the new one", async () => {
  const first = (await me.open()).checkout;
  await env.DB.prepare("INSERT INTO prices (id, booth_id, price_cents, effective_from, set_by, is_sample, created_at) VALUES ('p2', 'booth-sample-1', 700, ?1, 't', 0, ?1)").bind(new Date(Date.now() - 1000).toISOString()).run();
  assert.equal((await me.door()).price_cents, 700);
  assert.equal((await me.open()).checkout.price_cents, 700);
  await me.pay(first.id);
  await me.post("/api/checkout/simulate", { checkout: first.id });
  assert.equal((await env.DB.prepare("SELECT price_cents FROM orders").first()).price_cents, 100);
});

test("terms and 21+ are required, a name and an email are required, and nothing is saved without them", async () => {
  const { checkout } = await me.open();
  for (const [extra, error] of [
    [{ consents: { ...CONSENT, recording_terms: false } }, "consent_recording_terms"], [{ consents: { ...CONSENT, age_21: "yes" } }, "consent_age_21"], [{ consents: undefined }, "consent_recording_terms"],
    [{ name: "  " }, "name"], [{ name: "x".repeat(41) }, "name"], [{ email: "nope" }, "email"], [{ email: "a@example.com, b@example.com" }, "email"],
  ]) {
    const r = await me.pay(checkout.id, extra);
    assert.equal(r.status, 400);
    assert.equal(r.body.error, error);
    assert.ok(r.body.message);
  }
  assert.equal((await me.post("/api/checkout/simulate", { checkout: checkout.id })).body.error, "details_first");
  assert.equal(await count(env, "orders"), 0);
});

test("a booth that is down or paused takes no payment, at the start or in the middle", async () => {
  const { checkout } = await me.open();
  await env.DB.prepare("UPDATE booths SET sales_paused = 1 WHERE slug = 'sample'").run();
  assert.equal((await me.open()).error, "sales_paused");
  assert.equal((await me.pay(checkout.id)).body.error, "sales_paused");
  await env.DB.prepare("UPDATE booths SET sales_paused = 0 WHERE slug = 'sample'").run();
  // A bar with nothing to record over sells nothing, not even a free session.
  await env.DB.prepare("UPDATE venue_beats SET active = 0 WHERE venue_id = (SELECT venue_id FROM booths WHERE slug = 'sample')").run();
  assert.equal((await me.open()).error, "no_beats");
  assert.equal((await me.pay(checkout.id)).body.error, "no_beats");
  assert.equal((await me.door()).shut, "no_beats", "the door says so before anyone scans");
  await env.DB.prepare("UPDATE venue_beats SET active = 1 WHERE venue_id = (SELECT venue_id FROM booths WHERE slug = 'sample')").run();
  const checkin = (id, kind, ago) => env.DB.prepare("INSERT INTO device_checkins (id, booth_id, kind, created_at, is_sample) VALUES (?1, 'booth-sample-1', ?2, ?3, 0)").bind(id, kind, new Date(Date.now() - ago * 1000).toISOString()).run();
  await checkin("c1", "heartbeat", 1000);
  assert.equal((await me.open()).error, "booth_down");
  assert.equal((await me.pay(checkout.id)).body.error, "booth_down");
  assert.equal((await me.door()).state, "down");
  await checkin("c2", "heartbeat", 400);
  assert.equal((await me.open()).ok, true, "a dozing iPad still sells");
  await checkin("c3", "closing", 130);
  assert.equal((await me.open()).error, "booth_down");
  await checkin("c4", "closing", 1);
  assert.equal((await me.open()).ok, true, "a goodbye a moment old is a reload");
  assert.equal(await count(env, "orders"), 0);
});

test("a page left open too long starts again; a payment already made is still honoured", async () => {
  const { checkout } = await me.open();
  await me.pay(checkout.id);
  await age(env, "checkouts", ["expires_at"], 3600);
  assert.equal((await me.post("/api/checkout/simulate", { checkout: checkout.id })).status, 410);
  assert.equal((await fulfil(env, { checkout_id: checkout.id, payment_kind: "simulated" })).created, true);
});

test("a link pass pays only at its own booth, and reaches neither the door nor the session", async () => {
  const booth_pass = await passCookie(env, { b: "sample" });
  const as = (path, body, method = "POST") => send(env, { method, path, body, cookies: { booth_pass } });
  const mine = await as("/api/checkout/open", { booth: "sample" });
  assert.equal(mine.status, 200);
  assert.equal((await as("/api/checkout/open", { booth: "sample-2" })).status, 403);
  const other = (await (await customer(env, "sample-2")).open()).checkout;
  assert.equal((await as("/api/checkout/pay", { checkout: other.id })).status, 403);
  assert.equal((await as(`/api/checkout/status?checkout=${other.id}`, undefined, "GET")).status, 403);
  assert.equal((await as("/api/door/unlock", { booth: "sample", code: "0000" })).status, 401);
  assert.equal((await as("/api/session/start", { booth: "sample" })).status, 401);
  assert.equal((await send(env, { path: "/js/pay.js" })).status, 200, "the page a pass opens can load its script");
});

test("the QR on the door opens this booth's pay page without a password, and does not change on every poll", async () => {
  const a = (await me.door()).pay_url;
  assert.equal((await me.door()).pay_url, a);
  const url = new URL(a);
  const r = await send(env, { path: url.pathname + url.search });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get("location"), "/pay/sample");
  assert.match(r.headers.get("set-cookie"), /booth_pass=/);
  assert.equal((await me.get("/pay/nope")).status, 404);
});

test("codes: drawn from 0001 to 9999, never 0000, and a code that is live at the booth is drawn again", async (t) => {
  for (let i = 0; i < 200; i++) assert.match(drawCode(), /^\d{4}$/);
  const numbers = [0, 10000, 50000, 65000, 10042];
  const forced = t.mock.method(crypto, "getRandomValues", (buf) => { buf[0] = numbers.shift(); return buf; });
  assert.equal(drawCode(), "0042", "every number that would read 0000 is drawn again");
  forced.mock.restore();
  const buy = async (draw) => { const { checkout } = await me.open(); await me.pay(checkout.id); return fulfil(env, { checkout_id: checkout.id, payment_kind: "simulated", draw }); };
  assert.equal((await buy(() => "1234")).order.code, "1234");
  const draws = ["1234", "1234", "0042"];
  assert.equal((await buy(() => draws.shift())).order.code, "0042");
  assert.equal(await count(env, "orders"), 2);
  await assert.rejects(buy(() => "1234"), /UNIQUE/i);
  assert.equal(await count(env, "orders"), 2, "no order is left without a code");
});

test("the estimated fee never blocks a cheap sale", () => {
  assert.equal(estimateFee({ price_cents: 1000, venue_share_bps: 5000, bps: 290, fixed_cents: 30 }), 59);
  for (let p = 0; p < 120; p++) {
    const fee = estimateFee({ price_cents: p, venue_share_bps: 5000, bps: 290, fixed_cents: 30 });
    assert.ok(fee >= 0 && fee + Math.floor(p / 2) <= p, `price ${p}`);
  }
});
