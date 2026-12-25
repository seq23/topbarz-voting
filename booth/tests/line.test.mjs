// The line: nobody pays into a full one, the wait is an estimate, and a person who waited is told once that it is their turn.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { team } from "./admin-kit.mjs";
import { passCookie, send, setCookieValue } from "./helpers.mjs";
import { age, count, customer, sharedEnv } from "./journey.mjs";
import { account, as, OTHER } from "./venue-facts.mjs";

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
  // Ten minutes (unpaid_minutes) is the whole hold: the payment page is closed there, however long Stripe would keep it open.
  assert.ok(minutes >= 9 && minutes <= 11, `${full.message}`);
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
  await env.DB.prepare("UPDATE checkouts SET device = 'a-phone' WHERE customer_name IS NOT NULL").run();
  await tenMinutesOn();
  assert.equal((await b.open()).ok, true);
  assert.equal(await count(env, "checkouts", "device = 'a-phone'"), 0, "a given-up place forgets the phone, as it forgets the name");
});

// "Not here, next guest": the first guest in line has left the bar.
const boothLine = async (bar) => (await bar.get("/api/venue/live?view=live")).body.booths.find((b) => b.slug === "sample").line;
const press = (who, path, code_id, extra = {}) => who.post(path, { booth: "sample", code_id, ...extra });
const skippedCodes = () => count(env, "access_codes", "skipped_at IS NOT NULL");
const twoWaiting = async () => {
  const [a, b] = [await guest("a"), await guest("b")];
  const one = await a.buy({ email: a.email });
  const two = await b.buy({ email: b.email });
  return { a, b, one, two, t: await team(env) };
};

test("the bar passes over a guest who left: one press, the next guest is up, the code is not spent and no money moves", async () => {
  await lineMax(2);
  const { a, one, two, t } = await twoWaiting();
  const c = await guest("c");
  assert.equal((await c.open()).error, "line_full");

  const before = await boothLine(t.bar);
  assert.equal(before.waiting, 2);
  assert.equal(before.next.ending, one.code.slice(-2));
  assert.doesNotMatch(JSON.stringify(before), new RegExp(`"${one.code}"|"${two.code}"`), "the whole code opens the door and is never sent to the bar");

  const done = await press(t.bar, "/api/venue/line", before.next.id);
  assert.equal(done.status, 200, done.text);
  assert.equal(done.body.line.next.ending, two.code.slice(-2));
  assert.equal(done.body.line.undo.id, before.next.id);
  const log = await env.DB.prepare("SELECT * FROM audit_log WHERE action = 'guest_not_here'").all();
  assert.equal(log.results.length, 1);
  assert.ok(log.results[0].actor_account_id, "who pressed it");
  assert.equal((await env.DB.prepare("SELECT skipped_by FROM access_codes WHERE id = ?1").bind(before.next.id).first()).skipped_by, log.results[0].actor_account_id);

  const status = await a.status(one.checkout);
  assert.equal(status.code.state, "unused");
  assert.equal(status.code.passed_over, true);
  assert.equal(await count(env, "orders_now", "status_now = 'refunded'"), 0, "no money moves");
  assert.equal((await c.open()).ok, true, "the place is free for somebody else");

  const again = await press(t.bar, "/api/venue/line", before.next.id);
  assert.equal(again.status, 409, "a second press moves nobody");
  assert.equal(await skippedCodes(), 1);

  assert.equal((await a.post("/api/checkout/rejoin", { checkout: one.checkout })).status, 200);
  const after = await boothLine(t.bar);
  assert.equal(after.next.ending, two.code.slice(-2), "back at the end of the line, not the front");
  assert.equal((await a.status(one.checkout)).code.passed_over, false);
  assert.equal((await a.status(one.checkout)).code.people_ahead, 1);
});

test("a passed-over code still works at the keypad: it joins the end, and with nobody waiting it opens the door", async () => {
  const { a, b, one, t } = await twoWaiting();
  await press(t.bar, "/api/venue/line", (await boothLine(t.bar)).next.id);
  const early = await a.unlock(one.code);
  assert.equal(early.status, 409);
  assert.equal(early.body.error, "rejoined");
  assert.equal(early.body.ahead, 1);
  assert.equal(await count(env, "access_codes", "state = 'unused'"), 2, "nothing was used up");

  await press(t.bar, "/api/venue/line", (await boothLine(t.bar)).next.id); // now the other one is not here
  assert.equal((await b.door()).ok, true);
  assert.equal((await a.unlock(one.code)).body.ok, true);
});

test("only the bar and headquarters can press it: no guest, sponsor, look-only account or other bar", async () => {
  const { a, t } = await twoWaiting();
  const id = (await boothLine(t.bar)).next.id;
  const other = await as(env, await account(env, { email: "other@booth.invalid", role: "venue_owner", venue_id: OTHER }));
  const nobody = { post: (path, body) => send(env, { method: "POST", path, body }) };
  // A sponsor holds a report address and the booth password, the same standing as a guest at the gate.
  for (const [who, caller] of [["a guest or sponsor", a], ["no sign-in at all", nobody], ["another bar", other], ["a look-only account", t.viewer]]) {
    for (const path of ["/api/venue/line", "/api/admin/line"]) {
      const r = await press(caller, path, id);
      assert.notEqual(r.status, 200, `${who} on ${path}: ${r.text}`);
      assert.equal(await skippedCodes(), 0, `${who} on ${path}`);
    }
  }
  assert.equal((await press(t.bar, "/api/admin/line", id)).status, 403, "a bar is not headquarters");
  const look = (await t.viewer.get("/api/admin/booth?slug=sample")).body.line;
  assert.deepEqual({ ...look }, { waiting: 2, next: null, undo: null }, "a look-only account sees no names");
  assert.equal((await press(t.support, "/api/admin/line", id)).status, 200);
  assert.equal(await count(env, "audit_log", "action = 'guest_not_here' AND actor_role = 'hq_support'"), 1);
});

test("undo puts the guest back at the front, for one minute and for this bar only", async () => {
  const { one, t } = await twoWaiting();
  const id = (await boothLine(t.bar)).next.id;
  const other = await as(env, await account(env, { email: "other@booth.invalid", role: "venue_owner", venue_id: OTHER }));
  await press(t.bar, "/api/venue/line", id);
  assert.notEqual((await press(other, "/api/venue/line", id, { undo: true })).status, 200);
  const back = await press(t.bar, "/api/venue/line", id, { undo: true });
  assert.equal(back.status, 200, back.text);
  assert.equal(back.body.line.next.ending, one.code.slice(-2));
  assert.equal(back.body.line.undo, null);

  await press(t.owner, "/api/admin/line", id);
  await age(env, "access_codes", ["skipped_at"], 61);
  const late = await press(t.owner, "/api/admin/line", id, { undo: true });
  assert.equal(late.status, 409);
  assert.match(late.body.message, /too late/);
  assert.equal(await skippedCodes(), 1);
});

// A guest on their own phone: the pass from the sign, and the cookie the pay page gives it. Every phone shares one address,
// as at a bar.
const phone = async (name, e = env) => {
  const cookies = { booth_pass: await passCookie(e, { b: "sample" }) };
  const post = (path, body) => send(e, { method: "POST", path, body, cookies });
  const open = async () => {
    const r = await post("/api/checkout/open", { booth: "sample" });
    cookies.booth_phone = setCookieValue(r, "booth_phone") || cookies.booth_phone;
    return r.body;
  };
  const pay = (checkout) => post("/api/checkout/pay", { checkout, name, email: `${name}@example.invalid`, consents: { recording_terms: true, age_21: true, marketing: false } });
  const free = async () => {
    const { checkout } = await open();
    await post("/api/checkout/promo", { checkout: checkout.id, code: "FREETEST" });
    return pay(checkout.id);
  };
  return { cookies, post, open, pay, free };
};
const holds = () => count(env, "checkouts", "state = 'open' AND customer_name IS NOT NULL AND expires_at > ?1", new Date().toISOString());

test("one phone can have three free codes waiting, not a fourth; the next phone on the same wifi still gets one", async () => {
  await lineMax(10);
  const a = await phone("a");
  for (let i = 0; i < 3; i += 1) assert.equal((await a.free()).body.next, "code", `free code ${i + 1}`);
  const fourth = await a.free();
  assert.equal(fourth.status, 409);
  assert.equal(fourth.body.error, "free_limit");
  assert.match(fourth.body.message, /3 free codes waiting/);
  assert.equal(await count(env, "access_codes"), 3, "no fourth code was made");
  assert.equal(await holds(), 0, "and it holds no place");
  assert.equal((await (await phone("b")).free()).body.next, "code");

  // Code ids are random, so "the first one" could be the other phone's: use up one of this phone's own.
  await env.DB.prepare("UPDATE access_codes SET state = 'used' WHERE id = (SELECT code_id FROM checkouts WHERE customer_name = 'a' AND code_id IS NOT NULL LIMIT 1)").run();
  assert.equal((await a.free()).body.next, "code", "a used code frees one");
});

test("the free-code limit is for a guest's phone, not the booth's own iPad", async () => {
  await lineMax(10);
  const staff = await guest("staff");
  for (let i = 0; i < 4; i += 1) assert.ok((await staff.buy({ promo: "FREETEST", email: staff.email })).code, `code ${i + 1} at the bar`);
});

test("one phone holds one unpaid place: paying again closes its last payment page first; another phone's is left", async () => {
  await lineMax(10);
  const e = withStripe();
  const a = await phone("a", e);
  const b = await phone("b", e);
  const first = (await a.open()).checkout.id;
  assert.equal((await a.pay(first)).body.next, "stripe");
  const theirs = (await b.open()).checkout.id;
  assert.equal((await b.pay(theirs)).body.next, "stripe");
  assert.equal(await holds(), 2);
  const second = (await a.open()).checkout.id;
  fake.calls.length = 0;
  assert.equal((await a.pay(second)).body.next, "stripe");
  assert.equal(fake.calls.filter((c) => c.url.endsWith("/expire")).length, 1, "closed at Stripe before its place went");
  assert.equal(await holds(), 2, "one each");
  assert.equal((await row(first)).customer_name, null);
  assert.equal((await row(theirs)).customer_name, "b");
});

test("if the phone's last page was paid as it closed, it is shown that code and not asked to pay again", async () => {
  await lineMax(10);
  const e = withStripe();
  const a = await phone("a", e);
  const first = (await a.open()).checkout.id;
  await a.pay(first);
  fake.expire = "down";
  fake.sessions.cs_test_1 = paidPage(await row(first));
  const second = (await a.open()).checkout.id;
  fake.calls.length = 0;
  const r = await a.pay(second);
  assert.equal(r.status, 409);
  assert.equal(r.body.paid_checkout, first);
  assert.equal(fake.calls.filter((c) => c.url === "/v1/checkout/sessions").length, 0, "no second payment page");
  assert.equal((await row(first)).state, "paid");
  assert.equal(await count(env, "access_codes"), 1);
});


const WAITS = { access_code_minutes: "20", unpaid_minutes: "5", line_minutes: "7" };
const waitsOf = async (who) => (await who.get("/api/admin/booth?slug=sample")).body.waits.map((w) => [w.key, w.value]);
const TODAY = [["access_code_minutes", 15], ["unpaid_minutes", 10], ["line_minutes", 10]];

test("the three wait times start at today's values, and only an owner changes them", async () => {
  const { a, t } = await twoWaiting();
  assert.deepEqual(await waitsOf(t.owner), TODAY);
  const nobody = { post: (path, body) => send(env, { method: "POST", path, body }) };
  for (const [who, caller] of [["support", t.support], ["a look-only account", t.viewer], ["a bar", t.bar], ["a guest", a], ["no sign-in at all", nobody]]) {
    const r = await caller.post("/api/admin/waits", { booth: "sample", ...WAITS });
    assert.notEqual(r.status, 200, `${who}: ${r.text}`);
    assert.deepEqual(await waitsOf(t.owner), TODAY, who);
  }
  const saved = await t.owner.post("/api/admin/waits", { booth: "sample", ...WAITS });
  assert.equal(saved.status, 200, saved.text);
  assert.deepEqual(await waitsOf(t.viewer), [["access_code_minutes", 20], ["unpaid_minutes", 5], ["line_minutes", 7]]);
  assert.equal(await count(env, "audit_log", "action = 'waits_changed' AND actor_role = 'hq_owner'"), 1);
});

test("a wait time outside its limits changes none of the three", async () => {
  const { t } = await twoWaiting();
  for (const bad of [{ unpaid_minutes: "4" }, { unpaid_minutes: "31" }, { access_code_minutes: "4" }, { line_minutes: "0" }, { line_minutes: "2.5" }, { line_minutes: "" }, { line_minutes: undefined }, { access_code_minutes: "soon" }]) {
    const r = await t.owner.post("/api/admin/waits", { booth: "sample", ...WAITS, ...bad });
    assert.equal(r.status, 400, `${JSON.stringify(bad)}: ${r.text}`);
    assert.deepEqual(await waitsOf(t.owner), TODAY, JSON.stringify(bad));
  }
});

test("a changed unpaid time is the one the line goes by", async () => {
  await lineMax(1);
  const e = withStripe();
  await holding("a", e);
  await env.DB.prepare("INSERT INTO settings (scope, key, value, updated_at) VALUES ('global', 'unpaid_minutes', '30', ?1) ON CONFLICT (scope, key) DO UPDATE SET value = '30'").bind(new Date().toISOString()).run();
  const b = await guest("b", e);
  await age(env, "checkouts", ["held_at"], 11 * 60);
  assert.equal((await b.open()).error, "line_full", "eleven minutes is inside the thirty the owner set");
  await age(env, "checkouts", ["held_at"], 20 * 60);
  assert.equal((await b.open()).ok, true);
});
