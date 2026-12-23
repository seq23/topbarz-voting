// Get paid: the five states, a simulated payout from "available" to "on the way" to "paid out", and nothing paid twice.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT, makeEnv } from "./helpers.mjs";
import { BAR, OTHER, OWNER, account, as, order } from "./venue-facts.mjs";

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

test("connecting, paying out and a payout that fails call nobody, also when Stripe test keys are set", async () => {
  const { env, dispose } = await makeEnv({ STRIPE_SECRET_KEY: "sk_test_x", STRIPE_PUBLISHABLE_KEY: "pk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x" });
  const real = globalThis.fetch;
  const called = [];
  // The local database may use fetch on this machine; anything else is written down and never leaves.
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) return real(input, init);
    called.push(url.href);
    return new Response("{}", { status: 200 });
  };
  try {
    const bar = await as(env, OWNER);
    await order(env, { price_cents: 1000, venue_cents: 300 });
    await connect(bar);
    for (const body of [{ fail: true }, {}]) { assert.equal((await bar.post("/api/connect/payout", body)).status, 200); await land(env); }
    assert.equal((await view(bar)).state, "paid");
    assert.deepEqual(called, []);
    assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM payout_records WHERE simulated = 1").first()).n, 2);
    assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM connect_accounts WHERE simulated <> 1").first()).n, 0);
  } finally { globalThis.fetch = real; await dispose(); }
});

test("the simulated payout code reaches no network and stores no bank number", () => {
  const files = [...fs.readdirSync(path.join(ROOT, "functions/_lib/venue")).map((f) => `functions/_lib/venue/${f}`), ...fs.readdirSync(path.join(ROOT, "functions/api/connect")).map((f) => `functions/api/connect/${f}`)];
  for (const f of files) assert.ok(!/\bfetch\(|account_number|routing_number|\biban\b/i.test(fs.readFileSync(path.join(ROOT, f), "utf8")), f);
});
