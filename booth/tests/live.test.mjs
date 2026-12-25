// Real money: built, and off. The default production state takes nothing; live opens only when every switch agrees; a payment
// is booked only when Stripe's event is of the same mode as the deployment.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT, makeEnv, seedExample, send } from "./helpers.mjs";
import { CONSENT, customer } from "./journey.mjs";
import { checkGuard, checkTestOnly, modeWord, stripeSecretKey, STOPS } from "../functions/_lib/core/guard.js";
import { handlePaymentEvent } from "../functions/_lib/pay/fulfil.js";
import { signPayload } from "../functions/_lib/pay/stripe.js";
import { handleConnectEvent } from "../functions/_lib/venue/stripe-connect.js";

// Keys built at run time, so this file never holds a live-key literal.
const live = (prefix) => `${prefix}_${"li" + "ve"}_${"x".repeat(24)}`;
const hookKey = (name) => ["whsec", name].join("_");
const SECRETS = { STRIPE_WEBHOOK_SECRET: hookKey("payments"), STRIPE_CONNECT_WEBHOOK_SECRET: hookKey("accounts") };
const liveEnv = (env) => ({ ...env, APP_ENV: "production", BOOTH_MODE: "live", STRIPE_SECRET_KEY: live("sk"), ...SECRETS });
const markLive = (env) => env.DB.prepare("UPDATE meta SET value = 'live' WHERE key = 'mode'").run();
const count = async (env, table) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).n;

test("the repo as shipped: production is closed, no Stripe key is set, and a closed deployment takes no money on any payment route", async () => {
  const toml = fs.readFileSync(path.join(ROOT, "wrangler.toml"), "utf8");
  const production = toml.split(/^\[env\./m)[0];
  assert.match(production, /^APP_ENV = "production"$/m);
  assert.match(production, /^BOOTH_MODE = "closed"$/m);
  assert.doesNotMatch(toml, /^\s*STRIPE_[A-Z_]*\s*=/m);
  const { env, dispose } = await makeEnv({ APP_ENV: "production", BOOTH_MODE: "closed" });
  try {
    for (const route of ["/api/checkout/open", "/api/checkout/pay", "/api/checkout/simulate", "/api/stripe/webhook"]) {
      const r = await send(env, { method: "POST", path: route, body: { booth: "sample" } });
      assert.equal(r.status, 503, route);
      assert.match(r.text, /BOOTH_CLOSED/, route);
    }
    assert.equal(await count(env, "orders"), 0);
    assert.equal(await count(env, "ledger"), 0);
    // And production switched to 'test' by mistake still refuses.
    assert.equal((await checkGuard({ ...env, BOOTH_MODE: "test" })).stop, STOPS.ENV_PRODUCTION);
  } finally { await dispose(); }
});

test("no migration marks a database live: with every other switch set, a freshly built database still refuses", async () => {
  const { env, dispose } = await makeEnv({}, { seed: false });
  try {
    assert.equal((await checkGuard(liveEnv(env))).stop, STOPS.META_MISSING);
    await seedExample(env);
    assert.equal((await checkGuard(liveEnv(env))).stop, STOPS.DB_NOT_LIVE);
  } finally { await dispose(); }
});

test("live mode: every switch must agree, and each missing one is named", async () => {
  const { env, dispose } = await makeEnv();
  try {
    await markLive(env);
    const on = liveEnv(env);
    assert.deepEqual(await checkGuard(on), { ok: true });
    const cases = [
      [{ APP_ENV: "preview" }, STOPS.LIVE_ENV],
      [{ APP_ENV: undefined }, STOPS.LIVE_ENV],
      [{ STRIPE_SECRET_KEY: undefined }, STOPS.KEY_NOT_LIVE],
      [{ STRIPE_SECRET_KEY: "sk_test_abc" }, STOPS.KEY_NOT_LIVE],
      [{ STRIPE_PUBLISHABLE_KEY: "pk_test_abc" }, STOPS.KEY_NOT_LIVE],
      [{ SOME_OTHER_NAME: live("sk") }, STOPS.LIVE_KEY],
      [{ STRIPE_WEBHOOK_SECRET: undefined }, STOPS.WEBHOOK_SECRET_MISSING],
      [{ STRIPE_CONNECT_WEBHOOK_SECRET: "" }, STOPS.WEBHOOK_SECRET_MISSING],
      [{ DB: undefined }, STOPS.DB_UNKNOWN],
      [{ DB: { prepare: () => { throw new Error("D1 is down"); } } }, STOPS.DB_UNKNOWN],
    ];
    for (const [change, stop] of cases) assert.equal((await checkGuard({ ...on, ...change })).stop, stop, `${Object.keys(change)[0]} -> ${stop}`);
  } finally { await dispose(); }
});

test("a live key goes on the wire only from a production deployment in live mode, and test tools are off there", async () => {
  const { env, dispose } = await makeEnv();
  try {
    await markLive(env);
    assert.equal(stripeSecretKey(liveEnv(env)), live("sk"));
    for (const change of [{ APP_ENV: "preview" }, { BOOTH_MODE: "test" }]) assert.throws(() => stripeSecretKey({ ...liveEnv(env), ...change }), { stop: STOPS.LIVE_KEY });
    assert.throws(() => stripeSecretKey({ ...liveEnv(env), STRIPE_SECRET_KEY: "sk_test_abc" }), { stop: STOPS.KEY_NOT_LIVE });
    assert.equal((await checkTestOnly(liveEnv(env))).stop, STOPS.TEST_ONLY);
  } finally { await dispose(); }
});

// A checkout with the guest's name, email and consents on it, waiting to be paid (made in test mode).
async function waiting(env) {
  const guest = await customer(env);
  const { checkout } = await guest.open();
  const paid = await guest.pay(checkout.id, { consents: CONSENT });
  assert.equal(paid.body.next, "simulate");
  return env.DB.prepare("SELECT * FROM checkouts WHERE id = ?1").bind(checkout.id).first();
}

async function stripeSays(env, checkout, livemode, secret = SECRETS.STRIPE_WEBHOOK_SECRET) {
  const payload = JSON.stringify({
    id: `evt_${checkout.id}_${livemode}`, type: "checkout.session.completed", livemode,
    data: { object: { id: `cs_${checkout.id}`, payment_status: "paid", amount_total: checkout.price_cents, currency: "usd", payment_intent: "pi_x", metadata: { checkout_id: checkout.id } } },
  });
  return handlePaymentEvent(env, { payload, signature: await signPayload(payload, secret), secret, payment_kind: "stripe_test" });
}

test("a payment is booked only when Stripe's event is of the deployment's own mode, and the order keeps which it was", async () => {
  const { env, dispose } = await makeEnv();
  try {
    const checkout = await waiting(env);
    const inTest = await stripeSays(env, checkout, true);
    assert.deepEqual([inTest.status, inTest.body.error], [400, "live_event_refused"]);
    await markLive(env);
    const inLive = await stripeSays(liveEnv(env), checkout, false);
    assert.deepEqual([inLive.status, inLive.body.error], [400, "test_event_refused"]);
    assert.equal(await count(env, "orders"), 0);

    const real = await stripeSays(liveEnv(env), checkout, true);
    assert.equal(real.status, 200);
    const order = await env.DB.prepare("SELECT stripe_livemode FROM orders WHERE id = ?1").bind(real.body.order_id).first();
    assert.equal(order.stripe_livemode, 1);
    assert.equal(modeWord(order), "Live");
    assert.equal(modeWord({ stripe_livemode: 0 }), "Test");
    assert.equal(modeWord({ stripe_livemode: null }), "Test");

    for (const [e, livemode, error] of [[env, true, "live_event_refused"], [liveEnv(env), false, "test_event_refused"]]) {
      const payload = JSON.stringify({ id: "evt_a", type: "account.updated", livemode, account: "acct_x" });
      const r = await handleConnectEvent(e, { payload, signature: await signPayload(payload, hookKey("accounts")), secret: hookKey("accounts") });
      assert.deepEqual([r.status, r.body.error], [400, error]);
    }
  } finally { await dispose(); }
});

test("a bar's tax rate is inside the price: taken out first, the split is on the rest, and the ledger still adds up", async () => {
  const { env, dispose } = await makeEnv();
  try {
    const checkout = await waiting(env);
    const venue = await env.DB.prepare("SELECT * FROM venues WHERE id = ?1").bind(checkout.venue_id).first();
    await env.DB.prepare("INSERT INTO venue_tax (venue_id, answer, rate_bps, adviser, confirmed_on, saved_by, saved_at) VALUES (?1, 'rate', 890, 'A. Adviser', '2026-12-01', 'hq', '2026-12-01T00:00:00.000Z')").bind(venue.id).run();
    const r = await stripeSays({ ...env, STRIPE_WEBHOOK_SECRET: SECRETS.STRIPE_WEBHOOK_SECRET }, checkout, false);
    const order = await env.DB.prepare("SELECT * FROM orders WHERE id = ?1").bind(r.body.order_id).first();
    const tax = checkout.price_cents - Math.round((checkout.price_cents * 10000) / 10890);
    assert.equal(order.tax_cents, tax);
    assert.ok(tax > 0);
    assert.equal(order.price_cents, checkout.price_cents);
    assert.equal(order.stripe_livemode, 0);
    const net = checkout.price_cents - tax;
    const base = venue.share_basis === "gross_sale" ? net : net - order.fee_cents;
    assert.equal(order.venue_cents, Math.floor((base * venue.venue_share_bps) / 10000));
    const row = await env.DB.prepare("SELECT * FROM ledger WHERE order_id = ?1").bind(order.id).first();
    assert.equal(row.fee_cents + row.venue_cents + row.platform_cents, checkout.price_cents);
  } finally { await dispose(); }
});

test("seeding refuses a live database and never turns it back to test", async () => {
  const { env, dispose } = await makeEnv();
  try {
    await markLive(env);
    await env.DB.prepare("UPDATE venues SET name = 'Kept as it is'").run();
    await assert.rejects(seedExample(env));
    assert.equal((await env.DB.prepare("SELECT value FROM meta WHERE key = 'mode'").first()).value, "live");
    assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM venues WHERE name <> 'Kept as it is'").first()).n, 0);
  } finally { await dispose(); }
});
