// The go-live page and the live sales gate: off until the owner turns it on, on only with every line green, and anything that
// stops being true or cannot be read stops the sale.
import test from "node:test";
import assert from "node:assert/strict";
import { HQ_PASSWORD, acctCookie, gateCookie, makeEnv, send } from "./helpers.mjs";
import { CONSENT, customer } from "./journey.mjs";
import { checklist, saleStop, setSwitch, switchState } from "../functions/_lib/live/gate.js";
import { paymentCheck, watch } from "../functions/_lib/live/watch.js";
import { tick } from "../functions/_lib/clock/run.js";
import { POLICY } from "../functions/_lib/live/policies.js";
import { payBooth } from "../functions/_lib/pay/db.js";
import { handlePaymentEvent } from "../functions/_lib/pay/fulfil.js";
import { signPayload } from "../functions/_lib/pay/stripe.js";
import { requestRefund } from "../functions/_lib/money/refunds.js";
import { LIVE_DAILY_EMAIL_CAP, LIVE_SHARE, LIVE_WARN_AT, mailReady, sendMail } from "../functions/_lib/core/mail.js";

const hookKey = (name) => ["whsec", name].join("_"); // built here, never a literal secret

// Keys built at run time, so this file never holds a live-key literal.
const key = `sk_${"li" + "ve"}_${"x".repeat(24)}`;
const ACCOUNT = "acct_topbarz12345";
const run = (env, sql, ...args) => env.DB.prepare(sql).bind(...args).run();
const count = async (env, table) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).n;
const clockNow = (env, at = new Date()) => run(env, "INSERT OR REPLACE INTO meta (key, value, updated_at) VALUES ('clock_last', ?1, ?2)", JSON.stringify({ at: at.toISOString(), ok: true }), at.toISOString());

// A live deployment where everything is true except the draft policies: a real bar with hours, tax, bank, price and a beat.
async function liveBar(fn) {
  const made = await makeEnv({ RESEND_API_KEY: "test-key-not-real", BOOTH_EMAIL_FROM: "booth@team.invalid" });
  const paid = made.env; // still in test mode: one simulated sale, so disputes and refunds have an order to belong to
  const stripe = { account: ACCOUNT, down: false, expired: [], sessions: [], refunds: [], mail: [], paid: [[]], listed: [], noRefunds: false };
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("api.resend.com")) { stripe.mail.push(JSON.parse(init.body)); return new Response("{}", { status: 200 }); }
    if (!u.includes("api.stripe.com")) return real(url, init);
    if (stripe.down) return new Response("nope", { status: 500 });
    if (u.endsWith("/v1/account")) return Response.json({ id: stripe.account });
    if (u.endsWith("/v1/checkout/sessions")) { stripe.sessions.push(String(init.body)); return Response.json({ id: `cs_live_${stripe.sessions.length}`, url: "https://checkout.invalid/pay" }); }
    if (u.includes("/v1/checkout/sessions?")) { // Stripe's list of finished pages, one inner array per page of results
      stripe.listed.push(decodeURIComponent(u));
      const after = new URL(u).searchParams.get("starting_after");
      const at = after ? stripe.paid.findIndex((p) => p.some((x) => x.id === after)) + 1 : 0;
      return Response.json({ object: "list", data: stripe.paid[at] || [], has_more: at + 1 < stripe.paid.length });
    }
    if (u.endsWith("/v1/refunds") && init.method === "POST" && stripe.noRefunds) return new Response("nope", { status: 500 });
    if (u.endsWith("/v1/refunds") && init.method === "POST") { stripe.refunds.push(String(init.body)); return Response.json({ id: `re_${stripe.refunds.length}`, status: "pending" }); }
    const expire = u.match(/sessions\/([^/]+)\/expire$/);
    if (expire) { stripe.expired.push(expire[1]); return Response.json({ status: "expired" }); }
    return new Response("{}", { status: 404 });
  };
  try {
    const me = await customer(paid);
    const { checkout } = await me.open();
    await me.pay(checkout.id);
    const sim = await me.post("/api/checkout/simulate", { checkout: checkout.id, outcome: "success" });
    assert.equal(sim.body.ok, true, sim.text);
    const venue = (await paid.DB.prepare("SELECT id FROM venues LIMIT 1").first()).id;
    const booth = (await paid.DB.prepare("SELECT id FROM booths WHERE slug = 'sample'").first()).id;
    await run(paid, "UPDATE venues SET is_sample = 0 WHERE id = ?1", venue);
    await run(paid, "UPDATE booths SET is_sample = 0 WHERE venue_id = ?1", venue);
    await run(paid, "UPDATE beats SET file_key = 'beats/' || id || '.mp3'");
    await run(paid, "INSERT OR REPLACE INTO beat_rights (beat_id, status, statement, agreed_by, agreed_at, is_sample) SELECT id, 'approved', 'x', 'x', '2026-01-01', 0 FROM beats");
    for (let d = 0; d < 7; d += 1) await run(paid, "INSERT OR REPLACE INTO venue_hours (venue_id, weekday, open_time, close_time, updated_at) VALUES (?1, ?2, '00:00', '00:00', '2026-01-01')", venue, d); // the same time twice = open all day; 23:59 closed the bar for a minute and failed near midnight
    await run(paid, "INSERT OR REPLACE INTO venue_tax (venue_id, answer, rate_bps, adviser, confirmed_on, saved_by, saved_at) VALUES (?1, 'rate', 825, 'A. Countant', '2026-12-01', 'acct-hq-owner', '2026-12-01')", venue);
    await run(paid, "INSERT OR REPLACE INTO connect_accounts (venue_id, stripe_account_id, state, simulated, updated_at, is_sample) VALUES (?1, 'acct_bar000000001', 'ready', 0, '2026-12-01', 0)", venue);
    await run(paid, "UPDATE meta SET value = 'live' WHERE key = 'mode'");
    await run(paid, "UPDATE accounts SET second_on = 1 WHERE role LIKE 'hq_%'"); // live asks the team for their second step
    await run(paid, "INSERT OR REPLACE INTO meta (key, value, updated_at) VALUES ('support_email', 'team@booth.invalid', '2026-12-01')");
    await run(paid, "INSERT OR REPLACE INTO meta (key, value, updated_at) VALUES ('topbarz_stripe_account_id', ?1, ?2)", ACCOUNT, new Date().toISOString());
    await run(paid, "INSERT OR REPLACE INTO meta (key, value, updated_at) VALUES ('live_health', ?1, ?2)", JSON.stringify({ at: new Date().toISOString(), ok: true, livemode: true }), new Date().toISOString());
    await clockNow(paid);
    const env = { ...paid, APP_ENV: "production", BOOTH_MODE: "live", STRIPE_SECRET_KEY: key, STRIPE_WEBHOOK_SECRET: hookKey("payments"), STRIPE_CONNECT_WEBHOOK_SECRET: hookKey("accounts") };
    const as = async (email) => {
      const cookies = { booth_gate: await gateCookie(env, new Date()), booth_acct: await acctCookie(env, email) };
      return { get: () => send(env, { path: "/api/admin/golive", cookies }), post: (body) => send(env, { method: "POST", path: "/api/admin/golive", body, cookies }) };
    };
    const order = (await paid.DB.prepare("SELECT id FROM orders LIMIT 1").first()).id;
    await fn({ env, paid, venue, booth, stripe, order, owner: await as("hq-owner@booth.invalid"), bar: await as("venue-owner@booth.invalid"), row: () => payBooth(env, "sample") });
  } finally {
    globalThis.fetch = real;
    POLICY.draft = true;
    await made.dispose();
  }
}

const on = (env) => setSwitch(env, "on", null, new Date(Date.now() - 60000));
const red = (rows) => rows.filter((r) => !r.ok).map((r) => r.key);

test("with everything else ready, the draft policies alone keep real money off, and the page says so", () => liveBar(async ({ env, owner, bar }) => {
  const page = await owner.get();
  assert.equal(page.status, 200, page.text);
  assert.equal(page.body.state, "off");
  assert.deepEqual(red(page.body.rows), ["policies"]);
  const tried = await owner.post({ action: "turn_on", password: HQ_PASSWORD, venue_name: page.body.venues[0].name });
  assert.equal(tried.body.error, "not_ready", tried.text);
  assert.equal((await switchState(env)).state, "off");
  assert.equal((await bar.get()).status, 403);
  assert.equal((await bar.post({ action: "turn_on", password: HQ_PASSWORD })).status, 403);
}));

test("the policy pages show the contact an owner saved; with none, or none readable, they name no address and live stays off", () => liveBar(async ({ env, paid, owner }) => {
  POLICY.draft = false;
  const said = async (on, path) => (await send(on, { path })).text;
  assert.equal((await owner.post({ action: "contact", email: "not an address" })).body.error, "bad_email");
  assert.equal((await owner.post({ action: "contact", email: "desk@booth.invalid" })).body.ok, true);
  assert.equal((await owner.get()).body.contact, "desk@booth.invalid");
  for (const path of ["/terms", "/refunds", "/privacy"]) assert.ok((await said(env, path)).includes("mailto:desk@booth.invalid"), path);

  await run(paid, "DELETE FROM meta WHERE key = 'support_email'");
  const page = await owner.get();
  assert.deepEqual(red(page.body.rows), ["contact"]);
  assert.equal((await owner.post({ action: "turn_on", password: HQ_PASSWORD, venue_name: page.body.venues[0].name })).body.error, "not_ready");
  const none = await said(env, "/terms");
  assert.match(none, /Questions: ask the team at the bar\./);
  assert.doesNotMatch(none, /mailto:/);

  await run(paid, "UPDATE meta SET value = 'test' WHERE key = 'mode'");
  const broken = { prepare: (sql) => { const real = paid.DB.prepare(sql); return { bind: (...args) => (args[0] === "support_email" ? { first: async () => { throw new Error("DB_DOWN"); } } : real.bind(...args)), first: () => real.first(), all: () => real.all(), run: () => real.run() }; }, batch: (s) => paid.DB.batch(s) };
  const down = await send({ ...paid, DB: broken }, { path: "/terms" });
  assert.equal(down.status, 200, down.text);
  assert.match(down.text, /Questions: ask the team at the bar\./);
}));

test("blank opening hours are a red row, and real money cannot be turned on", () => liveBar(async ({ env, paid, venue, owner }) => {
  await run(paid, "DELETE FROM venue_hours WHERE venue_id = ?1", venue);
  const page = await owner.get();
  const bar_row = page.body.rows.find((r) => r.key === `venue:${venue}`);
  assert.equal(bar_row.ok, false);
  assert.match(bar_row.note, /no opening hours/);
  const tried = await owner.post({ action: "turn_on", password: HQ_PASSWORD, venue_name: page.body.venues[0].name });
  assert.equal(tried.body.error, "not_ready", tried.text);
  assert.equal((await switchState(env)).state, "off");
}));

test("the master password is taken where the owner's own is, and still needs the bar's name", () => liveBar(async ({ env, owner }) => {
  POLICY.draft = false;
  env.BOOTH_MASTER_PASSWORD = "test-master-value";
  const name = (await owner.get()).body.venues[0].name;
  assert.equal((await owner.post({ action: "turn_on", password: "test-master-value", venue_name: `${name} x` })).body.error, "name_mismatch");
  assert.equal((await owner.post({ action: "turn_on", password: "test-master-value", venue_name: name })).body.ok, true);
}));

test("turning on is the owner's own step: the password again and the bar's name", () => liveBar(async ({ env, owner }) => {
  POLICY.draft = false;
  const page = await owner.get();
  assert.equal(page.body.state, "ready", page.text);
  const name = page.body.venues[0].name;
  assert.equal((await owner.post({ action: "turn_on", password: "not it", venue_name: name })).body.error, "bad_password");
  assert.equal((await owner.post({ action: "turn_on", password: HQ_PASSWORD, venue_name: `${name} x` })).body.error, "name_mismatch");
  assert.equal((await switchState(env)).state, "off");
  const done = await owner.post({ action: "turn_on", password: HQ_PASSWORD, venue_name: name });
  assert.equal(done.body.ok, true, done.text);
  assert.equal((await owner.get()).body.state, "on");
  assert.equal((await owner.post({ action: "turn_off" })).body.ok, true);
  assert.equal((await owner.get()).body.state, "stopped");
  for (let i = 0; i < 5; i += 1) await owner.post({ action: "turn_on", password: "not it", venue_name: name });
  assert.equal((await owner.post({ action: "turn_on", password: HQ_PASSWORD, venue_name: name })).status, 429);
}));

test("the owner saves each bar's tax answer and the Stripe account on the page", () => liveBar(async ({ env, paid, venue, owner }) => {
  const tax = (extra) => owner.post({ action: "tax", venue_id: venue, adviser: "A. Countant", confirmed_on: "2026-12-01", ...extra });
  assert.equal((await tax({ answer: "not_taxable" })).body.ok, true);
  assert.equal((await owner.get()).body.venues[0].answer, "not_taxable");
  assert.equal((await tax({ answer: "rate", rate_percent: "8.25" })).body.ok, true);
  assert.equal((await owner.get()).body.venues[0].rate_bps, 825);
  for (const rate_percent of ["0", "0.001", "21", "abc"]) assert.equal((await tax({ answer: "rate", rate_percent })).body.error, "bad_rate", rate_percent);
  assert.equal((await tax({ answer: "rate", rate_percent: "8", confirmed_on: "2099-01-01" })).body.error, "bad_date");
  assert.equal((await owner.post({ action: "account", account_id: "not an id" })).status, 400);
  assert.equal((await owner.post({ action: "account", account_id: "acct_newaccount99" })).body.ok, true);
  assert.equal((await owner.get()).body.account_id, "acct_newaccount99");
}));

test("in test mode the page cannot turn real money on, whatever the switch row says", () => liveBar(async ({ env, paid }) => {
  await run(paid, "UPDATE meta SET value = 'test' WHERE key = 'mode'");
  await on(paid);
  const cookies = { booth_gate: await gateCookie(paid, new Date()), booth_acct: await acctCookie(paid, "hq-owner@booth.invalid") };
  const page = await send(paid, { path: "/api/admin/golive", cookies });
  assert.equal(page.body.state, "off", page.text);
  const tried = await send(paid, { method: "POST", path: "/api/admin/golive", cookies, body: { action: "turn_on", password: HQ_PASSWORD } });
  assert.equal(tried.body.error, "not_live_mode", tried.text);
}));

test("switch off: a live booth sells nothing", () => liveBar(async ({ env, paid }) => {
  const before = await count(paid, "orders");
  const me = await customer(env);
  const opened = await me.open();
  assert.equal(opened.error, "not_selling", JSON.stringify(opened));
  assert.equal(await count(paid, "orders"), before);
}));

test("once on, each thing that stops being true or cannot be read stops the sale", () => liveBar(async ({ env, paid, venue, booth, stripe, row }) => {
  await on(env);
  const ask = async (price_cents = 1500, e = env) => (await saleStop(e, await row(), { price_cents }))?.error ?? null;
  assert.equal(await ask(), null);
  assert.equal(await ask(0), "no_free_live");
  // A disagreement switches sales off and stays off; a thing that only could not be read does not.
  const stopped = async (why) => {
    const sw = await switchState(env);
    assert.deepEqual([sw.state, sw.reason], ["stopped", why]);
    await on(env);
  };
  stripe.account = "acct_someoneelse1";
  assert.equal(await ask(), "not_selling", "wrong account");
  stripe.account = ACCOUNT;
  await stopped("the Stripe key belongs to another account");
  stripe.down = true;
  assert.equal(await ask(), "not_selling", "Stripe down");
  stripe.down = false;
  assert.equal((await switchState(env)).state, "on", "Stripe down is not a disagreement");
  await run(paid, "INSERT INTO ledger (id, ref, order_id, venue_id, booth_id, kind, gross_cents, fee_cents, venue_cents, platform_cents, is_sample, created_at) SELECT 'led_big', 'sale:big', id, venue_id, booth_id, 'sale', 97000, 0, 0, 97000, 0, ?1 FROM orders LIMIT 1", new Date().toISOString());
  assert.equal(await ask(3500), "not_selling", "over the day's limit");
  await stopped("a booth reached its daily sales limit");
  assert.equal(await ask(900), null, "under it");
  await run(paid, "DELETE FROM ledger WHERE id = 'led_big'");
  const broken = [
    ["clock stale", () => clockNow(paid, new Date(Date.now() - 31 * 60000)), async () => { await clockNow(paid); await stopped("the clock has not run for 30 minutes"); }],
    ["no tax answer", () => run(paid, "DELETE FROM venue_tax"), () => run(paid, "INSERT INTO venue_tax (venue_id, answer, rate_bps, adviser, confirmed_on, saved_by, saved_at) VALUES (?1, 'not_taxable', 0, 'A', '2026-12-01', 'x', 'x')", venue)],
    ["bank is made up", () => run(paid, "UPDATE connect_accounts SET simulated = 1"), () => run(paid, "UPDATE connect_accounts SET simulated = 0")],
    ["no beat", () => run(paid, "UPDATE venue_beats SET active = 0"), () => run(paid, "UPDATE venue_beats SET active = 1")],
    ["made-up booth", () => run(paid, "UPDATE booths SET is_sample = 1 WHERE id = ?1", booth), () => run(paid, "UPDATE booths SET is_sample = 0 WHERE id = ?1", booth)],
    ["switch unreadable", () => run(paid, "UPDATE meta SET value = 'nonsense' WHERE key = 'live_switch'"), () => on(env)],
  ];
  for (const [name, breakIt, mend] of broken) {
    await breakIt();
    assert.equal(await ask(), "not_selling", name);
    await mend();
    assert.equal(await ask(), null, `${name} mended`);
  }
  assert.equal(await ask(1500, { ...env, DB: { prepare: () => { throw new Error("down"); } } }), "not_selling", "database down");
}));

test("two disputes in 30 days stop every booth once, and close the open payment pages", () => liveBar(async ({ env, paid, order, stripe, row }) => {
  await on(env);
  await run(paid, "INSERT INTO checkouts (id, booth_id, venue_id, order_id, code_id, price_cents, price_source, state, stripe_session_id, created_at, expires_at, is_sample) SELECT 'chk_open', booth_id, venue_id, 'ord_open', 'code_open', 1500, 'base', 'open', 'cs_open_1', '2026-12-24', '2099-01-01', 0 FROM checkouts LIMIT 1");
  const dispute = (id) => run(paid, "INSERT INTO disputes (id, order_id, amount_cents, state, is_sample, created_at, updated_at) VALUES (?1, ?2, 1500, 'open', 0, ?3, ?3)", id, order, new Date().toISOString());
  await dispute("dp_1");
  assert.equal(await saleStop(env, await row()), null, "one dispute is not two");
  await dispute("dp_2");
  assert.equal((await saleStop(env, await row())).error, "not_selling");
  const sw = await switchState(env);
  assert.equal(sw.state, "stopped");
  assert.match(sw.reason, /disputes/);
  assert.deepEqual(stripe.expired, ["cs_open_1"]);
}));

test("a refund that failed since it was turned on stops sales", () => liveBar(async ({ env, paid, order, row }) => {
  await on(env);
  await run(paid, "INSERT INTO refunds (id, order_id, venue_id, booth_id, amount_cents, state, simulated, request_key, absorb, asked_by, is_sample, created_at, updated_at) SELECT 'rf_1', ?1, venue_id, booth_id, 100, 'failed', 0, 'k', 'platform', 'guest', 0, ?2, ?2 FROM ledger LIMIT 1", order, new Date().toISOString());
  assert.equal((await saleStop(env, await row())).error, "not_selling");
  assert.match((await switchState(env)).reason, /refund/);
}));

test("a live deployment whose safety check fails turns its own switch off", () => liveBar(async ({ env }) => {
  await on(env);
  const r = await send({ ...env, STRIPE_WEBHOOK_SECRET: "" }, { method: "POST", path: "/api/checkout/open", body: { booth: "sample" } });
  assert.equal(r.status, 503, r.text);
  assert.equal((await switchState(env)).state, "stopped");
}));

test("one database hiccup refuses that request and leaves the switch on", () => liveBar(async ({ env }) => {
  await on(env);
  let failures = 1;
  const DB = {
    prepare: (sql) => { if (failures > 0) { failures -= 1; throw new Error("D1_ERROR: network connection lost"); } return env.DB.prepare(sql); },
    batch: (list) => env.DB.batch(list),
  };
  const r = await send({ ...env, DB }, { method: "POST", path: "/api/checkout/open", body: { booth: "sample" } });
  assert.equal(r.status, 503, r.text);
  assert.match(r.text, /BOOTH_DB_UNKNOWN/);
  assert.equal((await switchState(env)).state, "on");
}));

test("a paid session asks again with its price: a free code is refused at pay", () => liveBar(async ({ env, paid }) => {
  await on(env);
  const me = await customer(env);
  const opened = await me.open();
  assert.ok(opened.checkout, JSON.stringify(opened));
  await run(paid, "UPDATE checkouts SET price_cents = 0 WHERE id = ?1", opened.checkout.id);
  const r = await me.pay(opened.checkout.id, { consents: CONSENT });
  assert.equal(r.body.error, "no_free_live", r.text);
}));

test("a live sale sends the bar its share to its own account, the ledger books what was sent, and a refund takes it back", () => liveBar(async ({ env, paid, stripe }) => {
  await on(env);
  const me = await customer(env);
  const { checkout } = await me.open();
  const paying = await me.pay(checkout.id);
  assert.equal(paying.body.next, "stripe", paying.text);
  const form = new URLSearchParams(stripe.sessions.at(-1));
  assert.equal(form.get("payment_intent_data[transfer_data][destination]"), "acct_bar000000001");
  const sent = Number(form.get("payment_intent_data[transfer_data][amount]"));
  assert.equal(form.get("metadata[venue_cents]"), String(sent));
  const price = Number(form.get("line_items[0][price_data][unit_amount]"));
  assert.ok(sent > 0 && sent < price, `sent ${sent} of ${price}`);

  // The share is edited while the guest is on Stripe's page: the ledger still says what Stripe was told to send.
  await run(paid, "UPDATE venues SET venue_share_bps = venue_share_bps - 500");
  const payload = JSON.stringify({ id: "evt_live_share", type: "checkout.session.completed", livemode: true, data: { object: {
    id: "cs_live_1", payment_status: "paid", payment_intent: "pi_live_1", amount_total: price, currency: "usd", metadata: { checkout_id: checkout.id, venue_cents: String(sent) },
  } } });
  const booked = await handlePaymentEvent(env, { payload, signature: await signPayload(payload, hookKey("payments")), secret: hookKey("payments"), payment_kind: "stripe_test" });
  assert.equal(booked.status, 200, JSON.stringify(booked.body));
  const order = await env.DB.prepare("SELECT venue_cents, platform_cents, fee_cents, price_cents, stripe_livemode FROM orders WHERE id = ?1").bind(booked.body.order_id).first();
  assert.equal(order.venue_cents, sent);
  assert.equal(order.venue_cents + order.platform_cents + order.fee_cents, order.price_cents);
  assert.equal(order.stripe_livemode, 1);

  const asked = await requestRefund(env, { order_id: booked.body.order_id, amount_cents: 100, request_key: "hq:live-refund-1", asked_by: "acct-hq-owner" });
  assert.ok(asked.refund, JSON.stringify(asked));
  assert.equal(new URLSearchParams(stripe.refunds.at(-1)).get("reverse_transfer"), "true");
}));

test("a bar sent more than the sale leaves is booked as sent, the platform goes below zero, and sales stop", () => liveBar(async ({ env, paid, stripe }) => {
  await run(paid, "UPDATE venues SET venue_share_bps = 8500, share_basis = 'net_of_fees', fee_payer = 'platform'");
  await on(env);
  const me = await customer(env);
  const { checkout } = await me.open();
  const paying = await me.pay(checkout.id);
  assert.equal(paying.body.next, "stripe", paying.text);
  const form = new URLSearchParams(stripe.sessions.at(-1));
  const sent = Number(form.get("payment_intent_data[transfer_data][amount]"));
  const price = Number(form.get("line_items[0][price_data][unit_amount]"));

  // The bar's tax rate is raised while the guest is on Stripe's page: the sale now leaves less than the share already set.
  await run(paid, "UPDATE venue_tax SET rate_bps = 2999");
  const payload = JSON.stringify({ id: "evt_live_over", type: "checkout.session.completed", livemode: true, data: { object: {
    id: "cs_live_1", payment_status: "paid", payment_intent: "pi_live_1", amount_total: price, currency: "usd", metadata: { checkout_id: checkout.id, venue_cents: String(sent) },
  } } });
  const booked = await handlePaymentEvent(env, { payload, signature: await signPayload(payload, hookKey("payments")), secret: hookKey("payments"), payment_kind: "stripe_test" });
  assert.equal(booked.status, 200, JSON.stringify(booked.body));
  const order = await env.DB.prepare("SELECT venue_cents, platform_cents, fee_cents, price_cents FROM orders WHERE id = ?1").bind(booked.body.order_id).first();
  assert.equal(order.venue_cents, sent);
  assert.equal(order.venue_cents + order.platform_cents + order.fee_cents, price);
  const line = await env.DB.prepare("SELECT venue_cents, platform_cents FROM ledger WHERE ref = ?1").bind(`sale:${booked.body.order_id}`).first();
  assert.deepEqual(line, { venue_cents: sent, platform_cents: order.platform_cents });
  const after = await switchState(env);
  assert.equal(after.state, "stopped");
  assert.match(after.reason, /the bar was sent \$\d+\.\d\d, but this sale only leaves \$\d+\.\d\d/);
}));

test("a live booth whose bar account is gone opens no payment page and takes nothing", () => liveBar(async ({ env, paid, stripe }) => {
  await on(env);
  const me = await customer(env);
  const { checkout } = await me.open();
  await run(paid, "UPDATE connect_accounts SET stripe_account_id = NULL WHERE simulated = 0");
  const paying = await me.pay(checkout.id);
  assert.equal(paying.body.ok, false, paying.text);
  assert.equal(stripe.sessions.length, 0);
}));

// Stripe as the money checks see it: one page per check, one payment per live order.
function seeing(stripe, { page = {}, paid = false, intent = null } = {}) {
  const inner = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (stripe.down) return inner(url, init);
    if (u.includes("/v1/payment_intents/")) return intent ? Response.json(intent) : new Response("nope", { status: 500 });
    if (init?.method === "GET" && /\/v1\/checkout\/sessions\/[^/]+$/.test(u)) {
      const sent = new URLSearchParams(stripe.sessions.at(-1) || "");
      return Response.json({ amount_total: Number(sent.get("line_items[0][price_data][unit_amount]")), currency: "usd", livemode: true, payment_status: paid ? "paid" : "unpaid", ...page });
    }
    return inner(url, init);
  };
}

test("the payment check opens a page with the bar's share and closes it; two failures in a row stop sales", () => liveBar(async ({ env, paid, stripe, owner }) => {
  await on(env);
  seeing(stripe);
  const books = async () => (await paid.DB.prepare("SELECT (SELECT COUNT(*) FROM orders) AS o, (SELECT COUNT(*) FROM checkouts) AS c, (SELECT COUNT(*) FROM ledger) AS l").first());
  const before = await books();
  const good = await owner.post({ action: "health" });
  assert.equal(good.body.message, "The live payment check passed. Nobody was charged.", good.text);
  const sent = new URLSearchParams(stripe.sessions.at(-1));
  assert.equal(sent.get("payment_intent_data[transfer_data][destination]"), "acct_bar000000001");
  assert.equal(sent.get("payment_intent_data[receipt_email]"), "check@booth.invalid", "live pages ask Stripe for a receipt");
  assert.equal(stripe.expired.at(-1), `cs_live_${stripe.sessions.length}`, "the check's page is closed");
  assert.deepEqual(await books(), before, "a check is in no total");
  stripe.sessions.length = 0;
  seeing(stripe, { page: { amount_total: 1 } });
  const first = await owner.post({ action: "health" });
  assert.equal(first.status, 409);
  assert.match(first.body.message, /Stripe has a different amount/);
  assert.equal((await switchState(env)).state, "on", "one failure does not switch sales off");
  await owner.post({ action: "health" });
  assert.deepEqual([(await switchState(env)).state, (await switchState(env)).reason], ["stopped", "the payment check failed twice in a row"]);
}));

test("a payment check run with a test key never counts as the live one", () => liveBar(async ({ env, paid, stripe }) => {
  seeing(stripe, { page: { livemode: false } });
  const testKey = `sk_test_${"x".repeat(24)}`;
  const r = await paymentCheck({ ...paid, STRIPE_SECRET_KEY: testKey }, { origin: "https://booth.invalid" });
  assert.deepEqual([r.ran, r.livemode], [true, false], r.detail);
  const row = (await checklist(env)).rows.find((x) => x.key === "health");
  assert.equal(row.ok, false);
  assert.match(row.note, /^Live check not run\./);
}));

// A checkout left the way the booth would leave it, and the page Stripe says was paid for it.
async function lost(paid, n, { session = null, released = null, email = "guest@person.invalid" } = {}) {
  await run(paid, "INSERT INTO checkouts (id, booth_id, venue_id, campaign_id, order_id, code_id, price_cents, price_source, promo_code, customer_name, customer_email, consents, state, stripe_session_id, created_at, expires_at, is_sample, released_at, terms_version) SELECT ?1, booth_id, venue_id, campaign_id, ?2, ?3, price_cents, price_source, promo_code, customer_name, ?4, consents, 'open', ?5, created_at, expires_at, 0, ?6, terms_version FROM checkouts WHERE state = 'paid' LIMIT 1",
    `co_${n}`, `ord_${n}`, `code_${n}`, email, session, released);
  await run(paid, "INSERT OR REPLACE INTO meta (key, value, updated_at) VALUES ('live_compare', ?1, ?2)", JSON.stringify({ at: new Date().toISOString() }), new Date().toISOString());
  return (await paid.DB.prepare("SELECT price_cents FROM checkouts WHERE id = ?1").bind(`co_${n}`).first()).price_cents;
}
const sold = (n, price, { id = `cs_${n}`, intent = `pi_${n}`, refunded = false, amount = price } = {}) => ({
  id, livemode: true, payment_status: "paid", currency: "usd", amount_total: amount,
  payment_intent: { id: intent, latest_charge: { refunded } }, metadata: { checkout_id: `co_${n}`, venue_cents: "40" },
});
const orderOf = (paid, n) => paid.DB.prepare("SELECT stripe_session_id, stripe_livemode, venue_cents FROM orders WHERE id = ?1").bind(`ord_${n}`).first();
const look = (env) => watch(env, { origin: "https://booth.invalid" });

test("a page paid after the guest gave up, or whose checkout was released or moved to another page, is booked and sales stop", () => liveBar(async ({ env, paid, stripe }) => {
  await on(env);
  const price = await lost(paid, "gaveup");
  await lost(paid, "released", { released: new Date().toISOString(), email: null });
  await lost(paid, "moved", { session: "cs_newer" });
  // The third page carries no share: Stripe sent the bar nothing with it, so the ledger says nothing.
  stripe.paid = [[sold("gaveup", price)], [sold("released", price), { ...sold("moved", price), metadata: { checkout_id: "co_moved" } }]];
  assert.equal(await look(env), true);
  assert.equal((await switchState(env)).reason, "a paid session has no booth order");
  for (const [n, sent] of [["gaveup", 40], ["released", 40], ["moved", 0]]) assert.deepEqual(await orderOf(paid, n), { stripe_session_id: `cs_${n}`, stripe_livemode: 1, venue_cents: sent }, n);
  assert.equal(stripe.refunds.length, 0);
  assert.match(stripe.listed[0], /status=complete&limit=100&created\[gte\]=\d+&created\[lte\]=\d+/);
  assert.match(stripe.listed[1], /starting_after=cs_gaveup$/);
  // Seen again, they have their orders: nothing stops and nothing goes back.
  await on(env);
  await look(env);
  assert.equal((await switchState(env)).state, "on");
  assert.equal(stripe.refunds.length, 0);
}));

test("a paid page that cannot become an order goes back to the guest: a second page for one checkout, or a wrong amount", () => liveBar(async ({ env, paid, stripe }) => {
  await on(env);
  const price = await lost(paid, "a");
  await lost(paid, "b");
  stripe.paid = [[sold("a", price)]];
  await look(env);
  stripe.paid = [[sold("a", price, { id: "cs_a2", intent: "pi_a2" })]];
  await on(env);
  assert.equal(await look(env), true);
  assert.equal((await switchState(env)).state, "stopped");
  assert.deepEqual([...new URLSearchParams(stripe.refunds[0])], [["payment_intent", "pi_a2"], ["reverse_transfer", "true"]]);
  assert.equal((await orderOf(paid, "a")).stripe_session_id, "cs_a");
  assert.equal((await paid.DB.prepare("SELECT COUNT(*) AS n FROM booth_events WHERE type = 'payment_duplicate'").first()).n, 1);

  stripe.paid = [[sold("b", price, { amount: price - 1 })]];
  await on(env);
  assert.equal(await look(env), true);
  assert.equal((await switchState(env)).state, "stopped");
  assert.equal(new URLSearchParams(stripe.refunds[1]).get("payment_intent"), "pi_b");
  assert.equal(await orderOf(paid, "b"), null);
  // Once Stripe shows it refunded it is left alone.
  stripe.paid = [[sold("b", price, { amount: price - 1, refunded: true })]];
  await on(env);
  await look(env);
  assert.equal((await switchState(env)).state, "on");
  assert.equal(stripe.refunds.length, 2);
}));

test("a refund Stripe will not take, or a list it cannot give, is recorded as a failed run", () => liveBar(async ({ env, paid, stripe }) => {
  await on(env);
  const price = await lost(paid, "c");
  stripe.paid = [[sold("c", price, { amount: price - 1 })]];
  stripe.noRefunds = true;
  assert.equal(await look(env), false);
  stripe.paid = [[]];
  assert.equal(await look(env), true);
  stripe.down = true;
  const tickRun = await tick(env, new Date(), "https://booth.invalid");
  assert.ok(tickRun.failed.includes("money checks"), JSON.stringify(tickRun));
}));

test("the daily compare stops sales when Stripe holds a different amount than the books", () => liveBar(async ({ env, paid, order, stripe }) => {
  await run(paid, "UPDATE orders SET stripe_livemode = 1, is_sample = 0, stripe_payment_intent = 'pi_live_books' WHERE id = ?1", order);
  const booked = (await paid.DB.prepare("SELECT SUM(gross_cents) AS g FROM ledger WHERE order_id = ?1").bind(order).first()).g;
  const share = (await paid.DB.prepare("SELECT venue_cents FROM orders WHERE id = ?1").bind(order).first()).venue_cents;
  const intent = (captured) => ({ livemode: true, latest_charge: { amount_captured: captured, amount_refunded: 0, transfer_data: { amount: share } } });
  await on(env);
  seeing(stripe, { intent: intent(booked) });
  await watch(env, { origin: "https://booth.invalid" });
  assert.equal((await switchState(env)).state, "on", "they agree");
  await run(paid, "DELETE FROM meta WHERE key = 'live_compare'");
  seeing(stripe, { intent: intent(booked + 100) });
  await watch(env, { origin: "https://booth.invalid" });
  assert.equal((await switchState(env)).reason, "the books and Stripe do not match");
}));

test("terms, refunds and privacy open to anyone, say DRAFT and their version, and the accepted version is kept on the sale", async () => {
  const made = await makeEnv();
  try {
    for (const path of ["/terms", "/refunds", "/privacy"]) {
      const page = await send(made.env, { path });
      assert.equal(page.status, 200, path);
      assert.match(page.text, /DRAFT, not yet approved\. The booth is in test/, path);
      assert.ok(page.text.includes(`Version ${POLICY.version}`), path);
    }
    const me = await customer(made.env);
    const { checkout } = await me.open();
    await me.pay(checkout.id);
    await me.post("/api/checkout/simulate", { checkout: checkout.id, outcome: "success" });
    const order = await made.env.DB.prepare("SELECT terms_version FROM orders LIMIT 1").first();
    assert.equal(order.terms_version, POLICY.version);
  } finally {
    await made.dispose();
  }
});

const guestMail = (env, now, kind = "song") => sendMail(env, { to: "guest@person.invalid", subject: "your song", text: "x", kind, is_sample: 0, now });
// How many of this kind leave before the day's share says no.
async function until(env, now, kind) {
  for (let n = 0; n <= LIVE_DAILY_EMAIL_CAP; n += 1) {
    const r = await guestMail(env, now, kind);
    if (r.status !== "accepted") { assert.equal(r.status, "cap"); return n; }
  }
  return assert.fail(`${kind} mail never stopped`);
}

test("live mail goes to the person with no TEST, only the kinds the booth sends, under its own cap", () => liveBar(async ({ env, stripe }) => {
  const now = new Date("2030-01-01T15:00:00Z");
  const mail = (more = {}, on = env) => sendMail(on, { to: "guest@person.invalid", subject: "your song", text: "x", kind: "song", is_sample: 0, now, ...more });
  assert.equal((await mail()).status, "accepted"); // not on any allowlist: live mail needs none
  assert.deepEqual([stripe.mail.at(-1).subject, stripe.mail.at(-1).to], ["your song", ["guest@person.invalid"]]);
  const sent = stripe.mail.length;
  assert.equal((await mail({ kind: "news" })).reason, "kind_not_sent_live");
  assert.equal((await mail({ kind: undefined })).reason, "kind_not_sent_live");
  assert.equal((await mail({ is_sample: 1 })).reason, "sample_data");
  assert.equal((await mail({}, { ...env, APP_ENV: "preview" })).reason, "mail_closed");
  assert.equal(stripe.mail.length, sent);
}));

test("codes and staff alerts can never use up the song mails", () => liveBar(async ({ env }) => {
  const busy = new Date("2030-01-01T15:00:00Z");
  assert.equal(await until(env, busy, "code"), LIVE_SHARE.turnAndCode);
  assert.equal(await until(env, busy, "turn"), 0, "turn and code mail share one part");
  assert.equal(await mailReady(env, busy, "code"), false);
  assert.equal(await mailReady(env, busy, "song"), true);
  assert.equal(await until(env, busy, "staff"), LIVE_SHARE.staff);
  assert.equal(await until(env, busy, "song"), 60);
  // A night of songs alone still leaves the alerts their room.
  const songs = new Date("2030-01-02T15:00:00Z");
  assert.equal(await until(env, songs, "song"), LIVE_DAILY_EMAIL_CAP - LIVE_SHARE.staffHeld);
  assert.equal(await until(env, songs, "staff"), LIVE_SHARE.staffHeld);
}));

test("the owner is told once when 70% of the day's mail is used, and the Go live page shows the count", () => liveBar(async ({ env, stripe, owner }) => {
  const now = new Date();
  const alerts = () => stripe.mail.filter((m) => /70% of today/.test(m.subject));
  for (let i = 1; i < LIVE_WARN_AT; i += 1) await guestMail(env, now);
  await watch(env, { now, origin: "https://booth.invalid" });
  assert.equal(alerts().length, 0);
  await guestMail(env, now);
  await watch(env, { now, origin: "https://booth.invalid" });
  await watch(env, { now, origin: "https://booth.invalid" });
  assert.equal(alerts().length, 1);
  assert.deepEqual(alerts()[0].to, ["hq-owner@booth.invalid"]);
  const page = await owner.get();
  assert.deepEqual(page.body.mail, { total: LIVE_WARN_AT + 1, turnAndCode: 0, staff: 1, cap: LIVE_DAILY_EMAIL_CAP, live: true }, page.text);
}));

test("a live page is marked live and never says test; a test page carries no mark", () => liveBar(async ({ env, paid }) => {
  const ASSETS = { fetch: async () => new Response('<!doctype html><html lang="en"><body>x</body></html>', { headers: { "content-type": "text/html; charset=utf-8", etag: '"same"' } }) };
  const live = await send({ ...env, ASSETS }, { path: "/login" });
  assert.match(live.text, /<html data-mode="live" lang="en">/, live.text);
  const ask = (on) => send(on, { method: "POST", path: "/api/lost/code", body: { email: "guest@person.invalid" } });
  const said = await ask(env);
  assert.equal(said.body.ok, true, said.text);
  assert.doesNotMatch(said.body.message, /TEST/);
  await run(paid, "UPDATE meta SET value = 'test' WHERE key = 'mode'"); // a test deployment never runs on a live database
  const tested = await send({ ...paid, ASSETS }, { path: "/login" });
  assert.match(tested.text, /<html lang="en">/, tested.text);
  assert.match((await ask(paid)).body.message, /In TEST mode/);
}));

test("a live answer with no body is passed on as it is", () => liveBar(async ({ env }) => {
  for (const status of [204, 205, 304]) {
    const ASSETS = { fetch: async () => new Response(null, { status, headers: { "content-type": "text/html" } }) };
    assert.equal((await send({ ...env, ASSETS }, { path: "/login" })).status, status);
  }
}));
