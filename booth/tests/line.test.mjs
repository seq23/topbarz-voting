// The line: nobody pays into a full one, the wait is an estimate, and a person who waited is told once that it is their turn.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { age, count, customer, sharedEnv } from "./journey.mjs";

const KEY = ["sk", "test", "x"].join("_");
let ctx, env, server, fake;

test.before(async () => { ctx = await sharedEnv(); });
test.after(async () => { await ctx.dispose(); });
test.beforeEach(async () => {
  fake = { calls: [], mail: [], expire: "ok", sessions: {} };
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => {
      const say = (status, json) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(json)); };
      if (req.url === "/mail") { fake.mail.push(JSON.parse(body)); return say(200, { id: "m" }); }
      fake.calls.push({ url: req.url, key: req.headers["idempotency-key"], form: new URLSearchParams(body) });
      if (req.url === "/v1/checkout/sessions") return say(200, { id: "cs_test_1", url: "https://checkout.example.com/cs_test_1" });
      if (req.url === "/v1/checkout/sessions/cs_test_1/expire") return fake.expire === "ok" ? say(200, { status: "expired" }) : say(500, { error: {} });
      if (req.url === "/v1/checkout/sessions/cs_test_1") return fake.sessions.cs_test_1 ? say(200, fake.sessions.cs_test_1) : say(500, { error: {} });
      say(404, { error: {} });
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  env = await ctx.fresh(mailEnv());
});
test.afterEach(() => { server.close(); });

const base = () => `http://127.0.0.1:${server.address().port}`;
const mailEnv = () => ({ RESEND_API_KEY: "k", BOOTH_EMAIL_FROM: "booth@example.invalid", BOOTH_EMAIL_ALLOW: "@example.invalid", BOOTH_RESEND_ENDPOINT: `${base()}/mail` });
const withStripe = () => ({ ...env, STRIPE_SECRET_KEY: KEY, STRIPE_WEBHOOK_SECRET: "s", STRIPE_API_BASE: base() });
const lineMax = (n) => env.DB.prepare("UPDATE settings SET value = ?1 WHERE key = 'line_max'").bind(String(n)).run();
const guest = async (name, e = env) => {
  const c = await customer(e);
  const email = `${name}@example.invalid`;
  return {
    ...c, email,
    pay: (checkout, extra = {}) => c.pay(checkout, { email, ...extra }),
    again: async (release) => (await c.post("/api/checkout/open", { booth: "sample", release })),
  };
};

test("a full line refuses before anything is typed, and one place below the limit still sells", async () => {
  await lineMax(2);
  await (await guest("a")).buy({ email: "a@example.invalid" });
  const b = await guest("b");
  assert.equal((await b.open()).ok, true, "one of two places is taken");
  await b.buy({ email: b.email });
  const full = await (await guest("c")).post("/api/checkout/open", { booth: "sample" });
  assert.equal(full.status, 409);
  assert.equal(full.body.error, "line_full");
  assert.match(full.body.message, /Nothing was charged/);
});

test("two people cannot both take the last place: the second is refused at pay, and no money page is opened", async () => {
  await lineMax(1);
  const e = withStripe();
  const [a, b] = [await guest("a", e), await guest("b", e)];
  const [one, two] = [(await a.open()).checkout.id, (await b.open()).checkout.id]; // both saw a free place
  const both = await Promise.all([a.pay(one), b.pay(two)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], JSON.stringify(both.map((r) => r.body)));
  assert.equal(both.find((r) => r.status === 409).body.error, "line_full");
  assert.equal(fake.calls.filter((c) => c.url === "/v1/checkout/sessions").length, 1, "only one Stripe page exists");
});

test("the simulated path cannot be used to step past a full line either", async () => {
  await lineMax(1);
  const [a, b] = [await guest("a"), await guest("b")];
  const [one, two] = [(await a.open()).checkout.id, (await b.open()).checkout.id];
  assert.equal((await a.pay(one)).status, 200);
  assert.equal((await b.pay(two)).body.error, "line_full");
  const sim = await b.post("/api/checkout/simulate", { checkout: two });
  assert.equal(sim.body.error, "details_first");
  assert.equal(await count(env, "orders"), 0);
});

test("Stripe stops taking money when the held place lapses, and a second tap is the same page", async () => {
  const e = withStripe();
  const a = await guest("a", e);
  const { checkout } = await a.open();
  const before = Date.now();
  assert.equal((await a.pay(checkout.id)).body.next, "stripe");
  assert.equal((await a.pay(checkout.id)).body.next, "stripe");
  const [first, second] = fake.calls;
  const held = (await env.DB.prepare("SELECT expires_at FROM checkouts WHERE id = ?1").bind(checkout.id).first()).expires_at;
  assert.equal(Number(first.form.get("expires_at")), Math.floor(Date.parse(held) / 1000));
  assert.ok(Date.parse(held) - before >= 30 * 60000, "Stripe needs at least 30 minutes");
  assert.equal(first.key, second.key, "the same tap twice is one Stripe page");
  assert.match(first.form.get("cancel_url"), new RegExp(`release=${checkout.id}`));
  assert.doesNotMatch(first.form.get("cancel_url"), /checkout=/);
});

test("minutes later the same tap is still the same Stripe page, and changed details close that page first", async () => {
  const e = withStripe();
  const a = await guest("a", e);
  const { checkout } = await a.open();
  await a.pay(checkout.id);
  await age(env, "checkouts", ["expires_at"], 6 * 60); // six minutes on: less than Stripe's 30 is left
  const held = (await env.DB.prepare("SELECT expires_at FROM checkouts WHERE id = ?1").bind(checkout.id).first()).expires_at;
  assert.equal((await a.pay(checkout.id)).body.next, "stripe");
  assert.equal(Number(fake.calls[1].form.get("expires_at")), Math.floor(Date.parse(held) / 1000));
  assert.equal((await env.DB.prepare("SELECT expires_at FROM checkouts WHERE id = ?1").bind(checkout.id).first()).expires_at, held);

  const other = () => a.pay(checkout.id, { email: "other@example.invalid" });
  fake.expire = "down";
  const refused = await other();
  assert.equal(refused.body.error, "payment_open", JSON.stringify(refused.body));
  assert.equal(fake.calls.filter((c) => c.url === "/v1/checkout/sessions").length, 2, "no second page while the first may be open");

  fake.expire = "ok";
  fake.calls = [];
  assert.equal((await other()).body.next, "stripe");
  assert.deepEqual(fake.calls.map((c) => c.url), ["/v1/checkout/sessions/cs_test_1/expire", "/v1/checkout/sessions"]);
  assert.ok(Number(fake.calls[1].form.get("expires_at")) * 1000 - Date.now() >= 30 * 60000, "a new page gets a full hold");
});

test("a place nobody paid for lapses by itself", async () => {
  await lineMax(1);
  const a = await guest("a");
  await a.pay((await a.open()).checkout.id);
  const b = await guest("b");
  assert.equal((await b.open()).error, "line_full");
  await age(env, "checkouts", ["expires_at"], 36 * 60);
  assert.equal((await b.open()).ok, true);
});

test("coming back from a payment page gives the place up, but only once Stripe says no money can arrive", async () => {
  await lineMax(1);
  const e = withStripe();
  const a = await guest("a", e);
  const { checkout } = await a.open();
  await a.pay(checkout.id);

  fake.expire = "down";
  assert.equal((await a.again(checkout.id)).body.error, "line_full", "Stripe did not confirm, so the place is still held");
  assert.equal((await env.DB.prepare("SELECT customer_email FROM checkouts WHERE id = ?1").bind(checkout.id).first()).customer_email, a.email);

  fake.expire = "ok";
  const back = await a.again(checkout.id);
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal((await env.DB.prepare("SELECT customer_email FROM checkouts WHERE id = ?1").bind(checkout.id).first()).customer_email, null);
});

test("the wait is the bar's minutes times the people ahead, on the pay page and on the code screen", async () => {
  await env.DB.prepare("UPDATE settings SET value = '7' WHERE key = 'line_minutes'").run();
  const inside = await (await guest("a")).enter({ email: "a@example.invalid" });
  assert.ok(inside.session);
  await (await guest("b")).buy({ email: "b@example.invalid" });
  const c = await guest("c");
  const page = await c.open();
  assert.equal(page.people_ahead, 2);
  assert.equal(page.wait_minutes, 14);
  const mine = await c.buy({ email: c.email });
  const status = await c.status(mine.checkout);
  assert.deepEqual([status.code.people_ahead, status.code.wait_minutes], [2, 14]);
});

test("a person who waited gets one 'your turn' email with the code; a person who just paid gets none", async () => {
  const a = await guest("a");
  const session = await a.enter({ email: a.email });
  assert.equal(fake.mail.length, 0, "their turn began while they were looking at the screen");
  const b = await guest("b");
  const theirs = await b.buy({ email: b.email });
  await age(env, "access_codes", ["created_at"], 120);
  await a.leave(session.session);
  await b.status(theirs.checkout);
  assert.equal(fake.mail.length, 1);
  assert.deepEqual(fake.mail[0].to, [b.email]);
  assert.match(fake.mail[0].subject, /^TEST: It is your turn/);
  assert.match(fake.mail[0].text, new RegExp(`${theirs.code}\\. Use it by \\d{1,2}:\\d{2}`));

  await env.DB.prepare("UPDATE access_codes SET turn_started_at = NULL, expires_at = NULL WHERE code = ?1 AND state = 'unused'").bind(theirs.code).run();
  await b.status(theirs.checkout); // the clock starts again after a pause
  assert.equal(fake.mail.length, 1, "one email per turn");
});

test("the line moves even when the email record cannot be written", async () => {
  const a = await guest("a");
  const session = await a.enter({ email: a.email });
  const b = await guest("b");
  const theirs = await b.buy({ email: b.email });
  await age(env, "access_codes", ["created_at"], 120);
  await a.leave(session.session);
  const broken = { ...env, DB: { prepare: (sql) => { if (/turn_emails/.test(sql)) throw new Error("D1 down"); return env.DB.prepare(sql); }, batch: (s) => env.DB.batch(s) } };
  const seen = await (await customer(broken)).status(theirs.checkout);
  assert.equal(seen.ok, true, JSON.stringify(seen));
  assert.ok(seen.code.expires_at, "their clock started");
  assert.equal(fake.mail.length, 0);
});

test("a full line of unused codes says why and about when a place opens, and it does open then", async () => {
  await lineMax(2);
  for (const name of ["a", "b"]) await (await guest(name)).buy({ email: `${name}@example.invalid` });
  const c = await guest("c");
  const full = await c.open();
  assert.equal(full.message, "The line is full: all 2 places are taken. Nothing was charged. Try again in about 15 minutes.");
  await age(env, "access_codes", ["expires_at"], 16 * 60);
  assert.equal((await c.open()).ok, true, "the first unused code ran out, so one place is free");
});

test("a line held by somebody still paying says about how long the hold lasts", async () => {
  await lineMax(1);
  const a = await guest("a");
  await a.pay((await a.open()).checkout.id);
  const full = await (await guest("b")).open();
  const minutes = Number(full.message.match(/the one place is taken\. Nothing was charged\. Try again in about (\d+) minutes\./)?.[1]);
  assert.ok(minutes >= 29 && minutes <= 36, `${full.message}`);
});


// Ten minutes (unpaid_minutes) is the longest an unpaid checkout keeps a place. Stripe's page lives longer, so it is closed there.
const tenMinutesOn = () => age(env, "checkouts", ["held_at"], 11 * 60);
const row = (id) => env.DB.prepare("SELECT * FROM checkouts WHERE id = ?1").bind(id).first();
const asked = () => fake.calls.filter((c) => c.url.startsWith("/v1/checkout/sessions/"));
const paidPage = (checkout) => ({ id: "cs_test_1", status: "complete", payment_status: "paid", livemode: false, currency: "usd", amount_total: checkout.price_cents, payment_intent: "pi_1", metadata: { checkout_id: checkout.id } });
const holding = async (name, e) => {
  const g = await guest(name, e);
  const { checkout } = await g.open();
  assert.equal((await g.pay(checkout.id)).body.next, "stripe");
  return { ...g, checkout };
};

test("an unpaid checkout keeps its place for ten minutes, then Stripe's page is closed and the next guest gets in", async () => {
  await lineMax(1);
  const e = withStripe();
  const a = await holding("a", e);
  const b = await guest("b", e);
  await age(env, "checkouts", ["held_at"], 9 * 60);
  const early = await b.open();
  assert.equal(early.error, "line_full");
  assert.match(early.message, /about 1 minute\./, "nine minutes in, the place is one minute from free");
  assert.equal(asked().length, 0);

  await age(env, "checkouts", ["held_at"], 2 * 60);
  assert.equal((await b.open()).ok, true);
  assert.deepEqual(asked().map((c) => c.url), ["/v1/checkout/sessions/cs_test_1/expire"]);
  const gone = await row(a.checkout.id);
  assert.equal(gone.customer_email, null);
  const late = await a.pay(a.checkout.id);
  assert.equal(late.body.error, "checkout_expired", "the old page cannot take the place back");
});

test("a payment that lands as the page is being closed wins: the guest gets the code, once, and keeps the money paid", async () => {
  await lineMax(1);
  const e = withStripe();
  const a = await holding("a", e);
  fake.expire = "down"; // Stripe refuses to expire a page that has just been paid
  fake.sessions.cs_test_1 = paidPage(a.checkout);
  await tenMinutesOn();
  assert.equal((await (await guest("b", e)).open()).error, "line_full", "the place is now a paid code");
  assert.equal((await row(a.checkout.id)).state, "paid");
  assert.equal(await count(env, "orders"), 1);
  assert.equal(await count(env, "access_codes"), 1);
  assert.equal(fake.calls.filter((c) => c.url === "/v1/refunds").length, 0);
  assert.equal((await a.status(a.checkout.id)).code.state, "unused");
});

test("when Stripe cannot say, the place stays held and nothing is booked; it is asked again a minute later, not on every refresh", async () => {
  await lineMax(1);
  const e = withStripe();
  const a = await holding("a", e);
  fake.expire = "down";
  await tenMinutesOn();
  const b = await guest("b", e);
  assert.equal((await b.open()).error, "line_full");
  assert.equal((await b.open()).error, "line_full");
  assert.equal(asked().length, 2, "one expire and one read, not a pair per refresh");
  assert.equal((await row(a.checkout.id)).customer_email, a.email);
  assert.equal(await count(env, "orders"), 0);

  fake.expire = "ok";
  await age(env, "checkouts", ["checked_at"], 61);
  assert.equal((await b.open()).ok, true);
});

test("a page that says paid for another amount or another checkout is not booked", async () => {
  await lineMax(1);
  const e = withStripe();
  const a = await holding("a", e);
  fake.expire = "down";
  fake.sessions.cs_test_1 = { ...paidPage(a.checkout), amount_total: 1 };
  await tenMinutesOn();
  const b = await guest("b", e);
  assert.equal((await b.open()).error, "line_full");
  assert.equal(await count(env, "orders"), 0);
});

test("Start again after the money has already arrived shows the code, not a second form", async () => {
  const e = withStripe();
  const a = await holding("a", e);
  fake.expire = "down";
  fake.sessions.cs_test_1 = paidPage(a.checkout);
  const back = await a.again(a.checkout.id);
  assert.equal(back.body.paid_checkout, a.checkout.id, JSON.stringify(back.body));
  assert.equal(await count(env, "orders"), 1);
});

test("with no payment page yet the place is given up after the same ten minutes", async () => {
  await lineMax(1);
  const a = await guest("a");
  await a.pay((await a.open()).checkout.id);
  const b = await guest("b");
  assert.equal((await b.open()).error, "line_full");
  await tenMinutesOn();
  assert.equal((await b.open()).ok, true);
});
