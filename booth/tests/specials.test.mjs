// What a bar sets for itself about price: specials, its own promo codes, and no sales when the bar is about to close.
import test from "node:test";
import assert from "node:assert/strict";
import { count, customer, sharedEnv } from "./journey.mjs";
import { BAR, OTHER, OWNER, account, as } from "./venue-facts.mjs";
import { closesAt } from "../functions/_lib/health/hours.js";
import { parseWall } from "../functions/_lib/venue/zone.js";

let ctx, env, me, bar, zone;
test.before(async () => { ctx = await sharedEnv(); });
test.after(async () => { await ctx.dispose(); });
test.beforeEach(async () => {
  env = await ctx.fresh();
  me = await customer(env);
  bar = await as(env, await account(env, { email: OWNER, role: "venue_owner", venue_id: BAR }));
  zone = (await env.DB.prepare("SELECT timezone FROM venues WHERE id = ?1").bind(BAR).first()).timezone;
});

const HOUR = 3600000;
const at = (ms) => new Date(Date.now() + ms);
// The wall clock a bar types, in its own time zone.
const wall = (date) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};
const special = (over = {}) => ({ booth: "sample", name: "Tonight", starts: wall(at(-HOUR)), ends: wall(at(2 * HOUR)), price_cents: 50, ...over });
const add = async (body) => (await bar.post("/api/venue/special", body)).body;
const price = async () => { const { checkout } = await me.open(); return [checkout.price_cents, checkout.price_source]; };

test("a special changes the price only between its start and end, the lowest window wins, and the bar is told about an overlap", async () => {
  assert.deepEqual(await price(), [100, "base"]);
  const later = await add(special({ name: "Later", starts: wall(at(3 * HOUR)), ends: wall(at(4 * HOUR)), price_cents: 10 }));
  assert.equal(later.warning, null, "nothing to overlap");
  assert.deepEqual(await price(), [100, "base"], "a special that has not started changes nothing");
  const first = await add(special({ name: "First", price_cents: 50 }));
  assert.deepEqual(await price(), [50, "schedule"]);
  const second = await add(special({ name: "Second", price_cents: 70 }));
  assert.match(second.warning, /overlaps First\. While both run, customers pay the lower price\./);
  assert.deepEqual(await price(), [50, "schedule"], "the lower of the two");
  assert.equal((await bar.post("/api/venue/special", { stop: first.id })).status, 200);
  assert.deepEqual(await price(), [70, "schedule"]);
  assert.equal(await count(env, "specials", "active = 0"), 1, "stopped, not deleted");
  const report = (await bar.get("/api/venue/live")).body;
  const booth = report.booths.find((b) => b.slug === "sample");
  assert.equal(booth.price_cents, 70);
  assert.equal(booth.next_change.price_cents, 100, "Second ends before Later starts");
  assert.deepEqual(booth.specials.map((s) => s.name).sort(), ["Later", "Second"]);
});

test("a special that ends before it starts, is over, runs past a month or breaks the price range is refused, and another bar cannot stop one", async () => {
  for (const [body, why] of [
    [special({ ends: wall(at(-2 * HOUR)) }), "ends before it starts"],
    [special({ starts: wall(at(-3 * HOUR)), ends: wall(at(-2 * HOUR)) }), "already over"],
    [special({ ends: wall(at(33 * 24 * HOUR)) }), "longer than a month"],
    [special({ price_cents: 100000 }), "above the bar's range"],
    [special({ name: "" }), "no name"],
    [special({ booth: "sample-2" }), "another bar's booth"],
  ]) assert.ok((await bar.post("/api/venue/special", body)).status >= 400, why);
  assert.equal(await count(env, "specials"), 0);
  const mine = await add(special());
  const theirs = await as(env, await account(env, { email: "other-owner@booth.invalid", role: "venue_owner", venue_id: OTHER }));
  assert.equal((await theirs.post("/api/venue/special", { stop: mine.id })).status, 404);
  assert.equal(await count(env, "specials", "active = 1"), 1);
});

const promo = (over = {}) => bar.post("/api/venue/promo", { code: "friday", price_cents: 0, max_uses: 2, ends: "", ...over });
async function withCode(code, who = me) {
  const { checkout } = await who.open();
  const res = await who.post("/api/checkout/promo", { checkout: checkout.id, code });
  return { id: checkout.id, res };
}

test("a bar's own code is limited: two people cannot both take the last use, and the bar sees what is left", async () => {
  assert.equal((await promo({ max_uses: 1 })).body.code, "FRIDAY");
  const other = await customer(env);
  const [a, b] = await Promise.all([withCode("Friday"), withCode("FRIDAY", other)]);
  const won = [a, b].filter((r) => r.res.body.ok), lost = [a, b].filter((r) => !r.res.body.ok);
  assert.equal(won.length, 1);
  assert.equal(won[0].res.body.checkout.price_cents, 0);
  assert.equal(lost[0].res.body.error, "promo_used_up");
  assert.equal(await count(env, "checkouts", "promo_code = 'FRIDAY'"), 1);
  const [mine] = (await bar.get("/api/venue/live")).body.promos;
  assert.deepEqual([mine.code, mine.used, mine.max_uses, mine.ended], ["FRIDAY", 1, 1, false]);
});

test("a page that gave up paying, or sat unpaid until it expired, gives its use back; the one who lost it is refused at pay with the normal price back", async () => {
  await promo({ max_uses: 1 });
  const a = await withCode("FRIDAY");
  assert.equal(a.res.body.ok, true);
  await env.DB.prepare("UPDATE checkouts SET released_at = ?2 WHERE id = ?1").bind(a.id, new Date().toISOString()).run();
  const other = await customer(env);
  const b = await withCode("FRIDAY", other);
  assert.equal(b.res.body.ok, true, "a payment that did not go through holds nothing");
  const lost = await me.pay(a.id);
  assert.equal(lost.body.error, "promo_used_up");
  assert.match(lost.body.message, /used up\. Nothing was charged\./);
  assert.equal(lost.body.checkout.price_cents, 100, "the price goes back");
  await env.DB.prepare("UPDATE checkouts SET expires_at = ?2 WHERE id = ?1").bind(b.id, new Date(Date.now() - 1000).toISOString()).run();
  const third = await customer(env);
  const c = await withCode("FRIDAY", third);
  assert.equal(c.res.body.ok, true, "the expired page gave the use back");
  assert.equal((await third.pay(c.id)).body.ok, true);
  assert.equal(await count(env, "orders", "1 = 1"), 1);
});

test("a stopped code, an ended code and another bar's code are refused, and a code already taken cannot be made again", async () => {
  assert.equal((await promo()).status, 200);
  assert.equal((await promo()).body.error, "code_taken");
  assert.equal((await promo({ code: "FREETEST" })).body.error, "code_taken", "nobody takes over a code that exists");
  for (const [over, why] of [[{ code: "a b" }, "a space"], [{ code: "NEG", price_cents: -1 }, "a negative price"], [{ code: "MANY", max_uses: 0 }, "no uses"], [{ code: "PAST", ends: wall(at(-HOUR)) }, "already over"]]) {
    assert.equal((await promo(over)).status, 400, why);
  }
  const held = await withCode("FRIDAY");
  assert.equal((await bar.post("/api/venue/promo", { stop: "friday" })).status, 200);
  const paid = await me.pay(held.id);
  assert.equal(paid.body.error, "promo_stopped");
  assert.equal((await withCode("FRIDAY")).res.status, 404);
  assert.equal((await promo({ code: "SOON", ends: wall(at(2 * HOUR)) })).status, 200);
  await env.DB.prepare("UPDATE promo_codes SET ends_at = ?1 WHERE code = 'SOON'").bind(at(-HOUR).toISOString()).run();
  assert.equal((await withCode("SOON")).res.body.error, "promo_ended");
  const elsewhere = await customer(env, "sample-2");
  assert.equal((await withCode("SOON", elsewhere)).res.status, 404, "a code works only at the bar that made it");
});

test("twenty codes at once is the most a bar can have", async () => {
  for (let i = 0; i < 20; i += 1) assert.equal((await promo({ code: `C${i}AB` })).status, 200, `code ${i}`);
  assert.equal((await promo({ code: "ONEMORE" })).body.error, "too_many");
});

const hoursRow = async (weekday, open, close) => env.DB.prepare("INSERT OR REPLACE INTO venue_hours (venue_id, weekday, open_time, close_time, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)").bind(BAR, weekday, open, close, new Date().toISOString()).run();
const weekdayOf = (date) => new Date(`${wall(date).slice(0, 10)}T12:00:00Z`).getUTCDay();
// A bar that opened an hour ago and closes in `minutes`.
const closingIn = (minutes) => hoursRow(weekdayOf(at(-HOUR)), wall(at(-HOUR)).slice(11), wall(at(minutes * 60000)).slice(11));

test("no payment is taken when the bar is closed, and near closing only as many places as still fit are sold", async () => {
  await hoursRow((weekdayOf(at(0)) + 3) % 7, "17:00", "23:00");
  const shut = await me.post("/api/checkout/open", { booth: "sample" });
  assert.deepEqual([shut.status, shut.body.error], [409, "bar_closed"]);
  assert.equal(await count(env, "checkouts"), 0);
  assert.equal((await me.door()).shut, "closed", "the door says so before anyone scans");

  await env.DB.prepare("DELETE FROM venue_hours").run();
  assert.equal((await me.door()).shut, null, "a bar with no hours set is never shut by the clock");
  await closingIn(5);
  assert.equal((await me.post("/api/checkout/open", { booth: "sample" })).body.error, "closing_soon", "one turn takes ten minutes");

  await env.DB.prepare("DELETE FROM venue_hours").run();
  await closingIn(25);
  const people = [me, await customer(env), await customer(env)];
  const opened = [];
  for (const [i, person] of people.entries()) opened[i] = (await person.open()).checkout;
  assert.ok(opened.every((x) => x.id), "opening the page holds nothing");
  assert.equal((await people[0].pay(opened[0].id)).body.ok, true);
  assert.equal((await people[1].pay(opened[1].id)).body.ok, true);
  const third = await people[2].pay(opened[2].id);
  assert.deepEqual([third.status, third.body.error], [409, "closing_soon"], "two ten-minute turns fit in 25 minutes, not three");
});

test("a bar sets its own opening hours, sales follow them, bad hours are refused and the other bar is untouched", async () => {
  const manager = await as(env, await account(env, { email: "venue-manager@booth.invalid", role: "venue_manager", venue_id: BAR }));
  const save = (hours) => manager.post("/api/venue/hours", { hours });
  const rows = (venue) => env.DB.prepare("SELECT weekday, open_time, close_time FROM venue_hours WHERE venue_id = ?1 ORDER BY weekday").bind(venue).all().then((r) => r.results);
  const others = await rows(OTHER);
  const closedToday = [{ weekday: (weekdayOf(at(0)) + 3) % 7, open: "17:00", close: "23:00" }];
  assert.deepEqual((await save(closedToday)).body, { ok: true, open_days: 1 });
  assert.equal((await me.post("/api/checkout/open", { booth: "sample" })).body.error, "bar_closed");
  assert.deepEqual((await bar.get("/api/venue/live")).body.open_hours.map((d) => [d.weekday, d.open_time, d.close_time]), [[closedToday[0].weekday, "17:00", "23:00"]]);
  // The owner's page and the door agree: a checked-in iPad at a closed bar is not "Open".
  await env.DB.prepare("INSERT INTO device_checkins (id, booth_id, kind, created_at, is_sample) SELECT 'shut-checkin', id, 'heartbeat', ?1, 0 FROM booths WHERE slug = 'sample'").bind(at(0).toISOString()).run();
  const said = async () => (await bar.get("/api/venue/live")).body.booths.find((b) => b.slug === "sample").status.text;
  assert.match(await said(), /^Not selling: closed by your opening hours/);

  for (const bad of [[{ weekday: 1, open: "17:00" }], [{ weekday: 9, open: "17:00", close: "23:00" }], [{ weekday: 1, open: "25:00", close: "23:00" }], "always"]) {
    const res = await save(bad);
    assert.deepEqual([res.status, res.body.error], [400, "bad_hours"], JSON.stringify(bad));
  }
  assert.equal((await rows(BAR)).length, 1, "a refused save changes nothing");
  assert.deepEqual(await rows(OTHER), others);
});

test("closing time is the bar's own clock: past midnight, windows that touch, a clock change and always open", () => {
  const NY = "America/New_York";
  const row = (weekday, open_time, close_time) => ({ weekday, open_time, close_time });
  const iso = (ms) => (ms === null || ms === Infinity ? ms : new Date(ms).toISOString());
  const friday = new Date("2026-01-09T23:30:00-05:00");
  assert.equal(iso(closesAt([row(5, "17:00", "02:00")], NY, friday)), "2026-01-10T07:00:00.000Z");
  assert.equal(iso(closesAt([row(5, "17:00", "00:00"), row(6, "00:00", "03:00")], NY, friday)), "2026-01-10T08:00:00.000Z", "one stretch, not two");
  assert.equal(closesAt([row(5, "17:00", "22:00")], NY, friday), null, "closed now");
  assert.equal(iso(closesAt([row(6, "22:00", "04:00")], NY, new Date("2026-03-07T23:00:00-05:00"))), "2026-03-08T08:00:00.000Z", "spring forward: 4 a.m. comes an hour sooner");
  assert.equal(closesAt([0, 1, 2, 3, 4, 5, 6].map((d) => row(d, "00:00", "00:00")), NY, friday), Infinity);
  assert.equal(parseWall("2026-02-30T10:00", NY), null);
});

test("a special that is stopped while someone is paying does not change the price they were shown", async () => {
  const made = await add(special({ price_cents: 50 }));
  const { checkout } = await me.open();
  assert.equal(checkout.price_cents, 50);
  assert.equal((await bar.post("/api/venue/special", { stop: made.id })).status, 200);
  const paid = await me.pay(checkout.id);
  assert.equal(paid.body.ok, true);
  assert.equal((await env.DB.prepare("SELECT price_cents FROM checkouts WHERE id = ?1").bind(checkout.id).first()).price_cents, 50);
  assert.deepEqual(await price(), [100, "base"], "the next person pays the normal price");
});

test("a code stopped after the Stripe page was made: that page is closed first, and only then does the price go back", async () => {
  await promo({ price_cents: 50, max_uses: 2 });
  const { id } = await withCode("FRIDAY");
  // The guest went to Stripe's page with the code and came back; then the bar stopped the code.
  await env.DB.prepare("UPDATE checkouts SET stripe_session_id = 'cs_test_old', customer_name = 'Marcus', customer_email = 'marcus@example.com' WHERE id = ?1").bind(id).run();
  await env.DB.prepare("UPDATE promo_codes SET active = 0 WHERE code = 'FRIDAY'").run();
  const guest = await customer({ ...env, STRIPE_SECRET_KEY: "sk_test_not_real", STRIPE_WEBHOOK_SECRET: "whsec_not_real" });
  guest.cookies.booth_gate = me.cookies.booth_gate;
  const row = () => env.DB.prepare("SELECT price_cents, price_source, stripe_session_id FROM checkouts WHERE id = ?1").bind(id).first();
  const real = globalThis.fetch, calls = [];
  let answer = new Response("{}", { status: 500 });
  globalThis.fetch = async (url, init) => (String(url).startsWith("https://api.stripe.com/") ? (calls.push(String(url)), answer) : real(url, init));
  try {
    const open = await guest.pay(id);
    assert.equal(open.body.error, "payment_open", "Stripe did not say the page is closed");
    assert.deepEqual(await row(), { price_cents: 50, price_source: "promo", stripe_session_id: "cs_test_old" });
    answer = Response.json({ id: "cs_test_old", status: "expired" });
    const gone = await guest.pay(id);
    assert.equal(gone.body.error, "promo_stopped");
    assert.equal(gone.body.checkout.price_cents, 100);
    assert.deepEqual(await row(), { price_cents: 100, price_source: "base", stripe_session_id: null });
  } finally { globalThis.fetch = real; }
  assert.deepEqual(calls, Array(2).fill("https://api.stripe.com/v1/checkout/sessions/cs_test_old/expire"));
});
