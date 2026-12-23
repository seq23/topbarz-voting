// No Stripe key must never mean a free session in production: the simulator is for tests and previews only, and production says "not set up".
import test from "node:test";
import assert from "node:assert/strict";
import { CONSENT, customer, sharedEnv } from "./journey.mjs";
import { onRequest as payRoute } from "../functions/api/checkout/pay.js";
import { onRequest as simulateRoute } from "../functions/api/checkout/simulate.js";
import { paymentsMode } from "../functions/_lib/pay/stripe.js";

let ctx, env;
test.before(async () => { ctx = await sharedEnv(); });
test.after(async () => { await ctx.dispose(); });
test.beforeEach(async () => { env = await ctx.fresh(); });

// The guard in front of every route already refuses production, so these call the two handlers themselves: the handlers must be safe alone.
const call = async (route, withEnv, body) => {
  const res = await route({ request: new Request("https://booth.test/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), env: withEnv, params: {}, data: { auth: { kind: "gate" } }, waitUntil() {}, next() {} });
  return { status: res.status, body: await res.json() };
};
const orders = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM orders").first()).n;

test("the payment mode: simulated only outside production; production with no key is 'not set up'; a key means Stripe", () => {
  assert.equal(paymentsMode({ APP_ENV: "test" }), "simulated");
  assert.equal(paymentsMode({}), "simulated");
  assert.equal(paymentsMode({ APP_ENV: "production" }), "not_set_up");
  assert.equal(paymentsMode({ APP_ENV: "production", STRIPE_SECRET_KEY: "" }), "not_set_up");
  assert.equal(paymentsMode({ APP_ENV: "production", STRIPE_SECRET_KEY: "sk_test_x" }), "stripe_test");
  assert.equal(paymentsMode({ APP_ENV: "test", STRIPE_SECRET_KEY: "sk_test_x" }), "stripe_test");
});

test("in production with no key the pay and simulate routes sell nothing; in test they work", async () => {
  const me = await customer(env, "sample");
  const { checkout } = await me.open();
  assert.ok(checkout.price_cents > 0);
  const details = { checkout: checkout.id, name: "Marcus", email: "marcus@example.invalid", consents: CONSENT };
  const prod = { ...env, APP_ENV: "production" };
  const pay = await call(payRoute, prod, details);
  assert.deepEqual([pay.status, pay.body.error], [409, "payments_not_set_up"]);
  assert.match(pay.body.message, /not set up/i);
  const sim = await call(simulateRoute, prod, { checkout: checkout.id });
  assert.deepEqual([sim.status, sim.body.error], [409, "simulator_off"]);
  assert.equal(await orders(), 0, "no session was given");
  // a key in production changes nothing about the simulator
  assert.equal((await call(simulateRoute, { ...prod, STRIPE_SECRET_KEY: "sk_test_x" }, { checkout: checkout.id })).body.error, "simulator_off");
  assert.equal(await orders(), 0);
  // the same two calls outside production still work, so the refusals above are the production rule and not a broken route
  const ok = await call(payRoute, env, details);
  assert.deepEqual([ok.status, ok.body.next], [200, "simulate"]);
  assert.equal((await call(simulateRoute, env, { checkout: checkout.id })).status, 200);
  assert.equal(await orders(), 1);
});
