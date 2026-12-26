// The bar's dashboard: its money, its feed, its prices and its quick contest, and nobody else's.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT, makeEnv, gateCookie, send } from "./helpers.mjs";
import { BAR, OTHER, OWNER, account, as, entry, insert, order, song } from "./venue-facts.mjs";
import { boothStatus, busiestHours, feedLine } from "../functions/_lib/venue/report.js";
import { nextMonday, parseWall, periodStarts, wallToUtc } from "../functions/_lib/venue/zone.js";
import { salesSince } from "../functions/_lib/venue/db.js";
import { ago, busiestLine, clockLabel, dollarsToCents, timeLeft, typedWhen } from "../public/js/venue-format.js";

const NY = "America/New_York";
async function withBar(fn, extra) {
  const { env, dispose } = await makeEnv(extra);
  try { await fn(env, await as(env, OWNER)); } finally { await dispose(); }
}
const live = async (bar, view = "live") => { const r = await bar.get(`/api/venue/live?view=${view}`); assert.equal(r.status, 200, r.text); return r.body; };
const LOVE = { name: "Love Song Contest", prompt: "Make a love song", prize: "Dinner", ends: "2027-02-14T23:00" };

// ── the bar's clock ──
test("clock: today, this week (Monday first) and this month start at the bar's midnight, also when the clocks change", () => {
  assert.deepEqual(periodStarts(new Date("2026-12-23T03:30:00Z"), NY), { today: "2026-12-22T05:00:00.000Z", week: "2026-12-21T05:00:00.000Z", month: "2026-12-01T05:00:00.000Z" });
  assert.equal(periodStarts(new Date("2026-12-28T04:59:00Z"), NY).week, "2026-12-21T05:00:00.000Z", "Sunday night still belongs to the week before");
  assert.equal(periodStarts(new Date("2026-03-10T16:00:00Z"), NY).month, "2026-03-01T05:00:00.000Z", "March began on winter time");
  assert.equal(periodStarts(new Date("2026-03-10T16:00:00Z"), NY).today, "2026-03-10T04:00:00.000Z", "and is now on summer time");
  assert.equal(wallToUtc({ year: 2026, month: 11, day: 1, hour: 12 }, NY).toISOString(), "2026-11-01T17:00:00.000Z");
  assert.equal(nextMonday(new Date("2026-12-23T12:00:00Z"), NY), "2026-12-28");
  assert.equal(nextMonday(new Date("2026-12-28T12:00:00Z"), NY), "2027-01-04");
});

test("clock: an end time is the bar's wall time; a date that does not exist is refused", () => {
  assert.equal(parseWall("2027-02-14T23:00", NY).toISOString(), "2027-02-15T04:00:00.000Z");
  for (const bad of ["2027-02-30T10:00", "2027-02-14", "", null, "2027-02-14T25:00"]) assert.equal(parseWall(bad, NY), null, String(bad));
});

// ── money ──
test("a sale shows on the next look: totals, session count and the feed line", async () => withBar(async (env, bar) => {
  assert.equal((await live(bar)).totals.today.sessions, 0);
  await order(env, { price_cents: 100, venue_cents: 30, fee_cents: 33 });
  const r = await live(bar);
  assert.deepEqual(r.totals.today, { sessions: 1, sales_cents: 100, venue_cents: 30, venue_fee_cents: 0, platform_cents: 70 });
  assert.equal(r.feed[0].text, "Marcus paid $1.00");
  assert.equal(r.hours.reduce((a, b) => a + b), 1);
}));

test("FREETEST adds a session and $0; a refunded sale is not counted, and the feed says it was given back", async () => withBar(async (env, bar) => {
  await order(env, { price_cents: 0, payment_kind: "freetest" });
  await order(env, { price_cents: 500, status: "refunded" });
  const r = await live(bar);
  assert.equal(r.totals.month.sessions, 1);
  assert.equal(r.totals.month.sales_cents, 0);
  // Not counted, and not vanished either: the bar sees the sale it saw before, with what went back said apart.
  assert.deepEqual(r.feed.map((f) => f.text), ["Marcus paid $5.00, $5.00 given back", "Marcus started a free test session"]);
}));

test("the split is the one saved on the order, not today's setting", async () => withBar(async (env, bar) => {
  await order(env, { price_cents: 1000, venue_cents: 300 });
  await env.DB.prepare("UPDATE venues SET venue_share_bps = 9000 WHERE id = ?1").bind(BAR).run();
  const t = (await live(bar)).totals.today;
  assert.equal(t.venue_cents, 300);
  assert.equal(t.platform_cents, 700);
}));

test("what the bar, Top Barz and the bar's card fees show always adds up to the sales", async () => withBar(async (env, bar) => {
  await order(env, { price_cents: 1000, venue_cents: 441, fee_cents: 59, fee_payer: "venue" });
  await order(env, { price_cents: 700, venue_cents: 210, fee_cents: 50 });
  const t = (await live(bar)).totals.today;
  assert.equal(t.venue_cents + t.platform_cents + t.venue_fee_cents, t.sales_cents);
  assert.equal(t.venue_fee_cents, 59);
}));

test("older sales fall out of today, the week and the month", async () => withBar(async (env, bar) => {
  await order(env, { created_at: "2025-01-01T12:00:00.000Z" });
  const r = await live(bar);
  assert.equal(r.totals.month.sessions, 0);
  assert.equal(r.hours.reduce((a, b) => a + b), 0);
  assert.equal(r.feed.length, 1, "the feed still remembers it");
}));

test("live and sample never mix, in any number, line, song or contest", async () => withBar(async (env, bar) => {
  await order(env, { price_cents: 100, customer_name: "Live" });
  await order(env, { price_cents: 900, customer_name: "Sample", is_sample: 1 });
  await song(env, { is_sample: 1, visibility: "public", title: "Sample song", name: "Sample" });
  await insert(env, "sponsorship_lines", { id: "sp1", venue_id: BAR, label: "Sponsored by Sample Burger Co.", amount_cents: 777, created_at: new Date().toISOString(), is_sample: 1 });
  await insert(env, "contests", { id: "c-sample", venue_id: BAR, kind: "bar", name: "Sample contest", prize_text: "x", winner_method: "most_votes", status: "live", created_at: new Date().toISOString(), is_sample: 1 });
  const a = await live(bar); const b = await live(bar, "sample");
  assert.equal(a.totals.today.sales_cents, 100);
  assert.equal(b.totals.today.sales_cents, 900);
  assert.ok(!JSON.stringify([a.feed, a.top_song, a.contest, a.sponsors]).includes("Sample"));
  assert.ok(!JSON.stringify(b.feed).includes("Live"));
  assert.equal(b.contest.name, "Sample contest");
  assert.throws(() => salesSince(env, { venue_id: BAR }, undefined, ""), /VENUE_NEEDS_SAMPLE/);
}));

test("sponsorship money is its own line and never in session sales", async () => withBar(async (env, bar) => {
  await insert(env, "sponsorship_lines", { id: "sp1", venue_id: BAR, label: "Sponsored by Sample Burger Co.", amount_cents: 777, created_at: new Date().toISOString(), is_sample: 0 });
  const r = await live(bar);
  assert.equal(r.totals.month.sales_cents, 0);
  assert.deepEqual(r.sponsors, [{ label: "Sponsored by Sample Burger Co.", amount_cents: 777 }]);
}));

// ── whose data ──
test("another bar's session sees none of it and can change none of it, whatever the address or body says", async () => withBar(async (env, bar) => {
  await order(env, { price_cents: 100 });
  const mine = await song(env, { visibility: "public" });
  const c = await bar.post("/api/venue/contest", LOVE);
  const h = await bar.post("/api/venue/schedule", { booth: "sample", name: "Happy", days: ["Mon"], start: "16:00", end: "18:00", price_cents: 50 });
  const other = await as(env, await account(env, { email: "lab@booth.invalid", role: "venue_owner", venue_id: OTHER }));
  const r = await other.get(`/api/venue/live?view=live&venue_id=${BAR}&venue=${BAR}`);
  assert.equal(r.body.venue.name, "Sample Lab");
  assert.equal(r.body.totals.month.sessions, 0);
  assert.equal(r.body.feed.length, 0);
  assert.equal(r.body.contest, null);
  assert.deepEqual(r.body.booths.map((b) => b.slug), ["sample-2"]);
  assert.equal((await other.get(`/api/venue/song?take=${mine.take}`)).status, 404);
  assert.equal((await other.post("/api/venue/price", { booth: "sample", price_cents: 1, venue_id: BAR })).status, 404);
  assert.equal((await other.post("/api/venue/pause", { booth: "sample", paused: true, venue_id: BAR })).status, 404);
  assert.equal((await other.post("/api/venue/schedule", { stop: h.body.id })).status, 404);
  assert.equal((await other.post("/api/venue/schedule", { booth: "sample", name: "x", days: ["Mon"], start: "16:00", end: "18:00", price_cents: 50 })).status, 404);
  assert.equal((await other.post("/api/venue/contest", { end: c.body.id })).status, 409);
  const after = await live(bar);
  assert.equal(after.booths[0].base_cents, 100);
  assert.equal(after.booths[0].paused, false);
  assert.equal(after.booths[0].schedules.length, 1);
  assert.equal(after.contest.status, "live");
}));

test("no account, no dashboard: the booth password alone is not enough, and head office has no bar session", async () => withBar(async (env) => {
  const gate = await gateCookie(env);
  for (const path of ["/api/venue/live", "/api/venue/song?take=x", "/api/connect"]) assert.equal((await send(env, { path, cookies: { booth_gate: gate } })).status, 401, path);
  assert.equal((await send(env, { path: "/venue", cookies: { booth_gate: gate } })).status, 302);
  const hq = await as(env, "hq-owner@booth.invalid");
  assert.equal((await hq.get("/api/venue/live")).status, 403);
}));

// ── test mode ──
test("outside test mode the bar's page and every one of its routes answer the named stop, and nothing is written", async () => withBar(async (env, bar) => {
  await order(env, { price_cents: 1000, venue_cents: 300 });
  await bar.post("/api/connect/onboard", { result: "finished" });
  const rows = async () => (await env.DB.prepare("SELECT (SELECT COUNT(*) FROM payout_records) AS payouts, (SELECT COUNT(*) FROM prices) AS prices, (SELECT COUNT(*) FROM contests) AS contests, (SELECT COUNT(*) FROM price_schedules) AS schedules, (SELECT SUM(sales_paused) FROM booths) AS paused").first());
  const before = await rows();
  const live_key = `sk_${"li" + "ve"}_${"x".repeat(24)}`; // built here, so this file never holds a live key's shape
  for (const [change, stop] of [[{ STRIPE_SECRET_KEY: live_key, STRIPE_WEBHOOK_SECRET: "w" }, "BOOTH_LIVE_KEY_REFUSED"], [{ BOOTH_MODE: "live" }, "BOOTH_LIVE_NOT_PRODUCTION"], [{ APP_ENV: "production" }, "BOOTH_ENV_PRODUCTION"]]) {
    const there = await as({ ...env, ...change }, OWNER);
    for (const path of ["/venue", "/api/venue/live", "/api/venue/song?take=x", "/api/connect"]) {
      const r = await there.get(path);
      assert.deepEqual([r.status, r.body?.stop], [503, stop], path);
    }
    for (const [path, body] of [["/api/connect/payout", {}], ["/api/connect/onboard", { result: "disconnect" }], ["/api/venue/price", { booth: "sample", price_cents: 700 }], ["/api/venue/pause", { booth: "sample", paused: true }],
      ["/api/venue/contest", LOVE], ["/api/venue/schedule", { booth: "sample", name: "x", days: ["Mon"], start: "16:00", end: "18:00", price_cents: 50 }]]) {
      const r = await there.post(path, body);
      assert.deepEqual([r.status, r.body?.stop], [503, stop], path);
    }
  }
  assert.deepEqual(await rows(), before);
  assert.equal((await bar.get("/api/connect")).body.state, "ready");
}));

// ── songs ──
test("only a public song is named or played; its private link never leaves the server", async () => withBar(async (env, bar) => {
  const hidden = await song(env, { title: "Private one" });
  let r = await bar.get("/api/venue/live");
  assert.equal(r.body.top_song, null);
  assert.equal(r.body.feed[0].text.includes("Private one") || r.text.includes(hidden.id), false);
  assert.equal((await bar.get(`/api/venue/song?take=${hidden.take}`)).status, 404);
  const older = await song(env, { title: "Winner", visibility: "public", created_at: "2026-01-01T00:00:00.000Z" });
  await song(env, { title: "Newer", visibility: "public" });
  const c = await bar.post("/api/venue/contest", LOVE);
  await entry(env, { contest_id: c.body.id, song_id: older.id, votes: 2 });
  r = await bar.get("/api/venue/live");
  assert.deepEqual(r.body.top_song, { title: "Winner", name: "Marcus", votes: 2, take: older.take });
  assert.ok(!r.text.includes("secret-link"));
  assert.ok(r.body.feed.some((f) => f.text === "New contest entry: Love Song Contest"));
  assert.equal(r.body.contest.entries, 1);
  assert.equal(r.body.contest.votes, 2);
  assert.equal((await bar.get(`/api/venue/song?take=${older.take}`)).status, 200);
  assert.equal((await bar.get(`/api/venue/song?take=${older.take}&view=sample`)).status, 404);
}));

// ── price ──
test("price: the newest price wins at once; out of range, not whole cents or an unknown booth is refused", async () => withBar(async (env, bar) => {
  assert.equal((await bar.post("/api/venue/price", { booth: "sample", price_cents: 700 })).status, 200);
  assert.equal((await live(bar)).booths[0].price_cents, 700);
  // The same read the door and the pay page use (newest effective_from first).
  const row = await env.DB.prepare("SELECT price_cents FROM prices WHERE booth_id = 'booth-sample-1' AND effective_from <= ?1 ORDER BY effective_from DESC, created_at DESC LIMIT 1").bind(new Date().toISOString()).first();
  assert.equal(row.price_cents, 700);
  for (const price_cents of [1001, -1, 1.5, "500", null]) assert.equal((await bar.post("/api/venue/price", { booth: "sample", price_cents })).status, 400, String(price_cents));
  assert.equal((await bar.post("/api/venue/price", { booth: "nope", price_cents: 100 })).status, 404);
  assert.equal((await live(bar)).booths[0].price_cents, 700);
  const log = await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'price_changed'").first();
  assert.equal(log.n, 1, "a change is written down, a refusal is not a change");
}));

test("happy hour: runs in the bar's time, stops when told, keeps its row, and there is a limit", async () => withBar(async (env, bar) => {
  const all = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const base = { booth: "sample", name: "All day", days: all, price_cents: 50 };
  // Two halves that cover the whole day, so the test does not care when it runs.
  const a = await bar.post("/api/venue/schedule", { ...base, start: "00:00", end: "12:00" });
  const b = await bar.post("/api/venue/schedule", { ...base, start: "12:00", end: "00:00" });
  assert.equal(a.status, 200);
  const r = (await live(bar)).booths[0];
  assert.equal(r.price_cents, 50);
  assert.equal(r.base_cents, 100);
  assert.ok([a.body.id, b.body.id].includes(r.schedule_now));
  for (const id of [a.body.id, b.body.id]) assert.equal((await bar.post("/api/venue/schedule", { stop: id })).status, 200);
  assert.equal((await live(bar)).booths[0].price_cents, 100);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM price_schedules").first()).n, 2, "stopped, not deleted");
  for (const bad of [{ days: [] }, { start: "9:00" }, { start: "12:00", end: "12:00" }, { name: "" }, { price_cents: 5000 }]) assert.equal((await bar.post("/api/venue/schedule", { ...base, start: "01:00", end: "02:00", ...bad })).status, 400, JSON.stringify(bad));
  for (let i = 0; i < 10; i += 1) assert.equal((await bar.post("/api/venue/schedule", { ...base, start: "01:00", end: "02:00" })).status, 200);
  assert.equal((await bar.post("/api/venue/schedule", { ...base, start: "01:00", end: "02:00" })).status, 409);
}));

test("pause: one tap stops sales, one tap brings them back", async () => withBar(async (env, bar) => {
  const flag = async () => (await env.DB.prepare("SELECT sales_paused FROM booths WHERE slug = 'sample'").first()).sales_paused;
  assert.equal((await bar.post("/api/venue/pause", { booth: "sample", paused: true })).status, 200);
  assert.equal(await flag(), 1);
  assert.equal((await live(bar)).booths[0].status.state, "paused");
  assert.equal((await bar.post("/api/venue/pause", { booth: "sample", paused: "no" })).status, 400);
  await bar.post("/api/venue/pause", { booth: "sample", paused: false });
  assert.equal(await flag(), 0);
}));

test("status: never 'open' for a booth nobody has heard from; a closed page or silence is Down", () => {
  const now = new Date("2026-12-23T12:00:00Z");
  const at = (s) => new Date(now.getTime() - s * 1000).toISOString();
  const st = (last, paused = false) => boothStatus({ paused, last, limitSeconds: 60, now }).state;
  assert.equal(st(null), "unknown");
  assert.equal(st({ kind: "heartbeat", created_at: at(10) }), "up");
  assert.equal(st({ kind: "heartbeat", created_at: at(60) }), "down");
  assert.equal(st({ kind: "closing", created_at: at(59) }), "up", "a goodbye counts once it has stayed closed");
  assert.equal(st({ kind: "closing", created_at: at(60) }), "down");
  assert.equal(st({ kind: "closing", created_at: at(60) }, true), "down", "down is said even when sales are paused");
  assert.equal(boothStatus({ last: { kind: "heartbeat", created_at: at(300) }, limitSeconds: 900, now }).text, "Selling, but the iPad has been quiet for a few minutes");
  assert.equal(st({ kind: "heartbeat", created_at: at(1) }, true), "paused");
  // 25 Dec 2026: the door said closed while the owner's page said "Open and checking in".
  const shut = (why, s = 10) => boothStatus({ last: { kind: "heartbeat", created_at: at(s) }, limitSeconds: 60, now, shut: why });
  assert.match(shut("closed").text, /^Not selling: closed by your opening hours/);
  assert.match(shut("no_beats").text, /^Not selling: no beats/);
  assert.equal(shut(null).text, "Open and checking in");
  assert.equal(shut("closed", 60).state, "down", "a silent iPad is still Down after closing");
});

// The door screen and the pay page arrive with P1. Until its route is in this tree there is no door to ask, and this says so by name.
const NO_DOOR = fs.existsSync(path.join(ROOT, "functions/api/door/state.js")) ? false : "the door (P1) is not in this tree yet";
test("the door and the pay page show the bar's new price, happy hour and pause on their next look", { skip: NO_DOOR }, async () => withBar(async (env, bar) => {
  const cookies = { booth_gate: await gateCookie(env) };
  const door = async () => (await send(env, { path: "/api/door/state?booth=sample", cookies })).body;
  const pays = async () => (await send(env, { method: "POST", path: "/api/checkout/open", body: { booth: "sample" }, cookies })).body.checkout.price_cents;
  assert.equal((await door()).price_cents, 100);
  await bar.post("/api/venue/price", { booth: "sample", price_cents: 700 });
  assert.equal((await door()).price_cents, 700);
  assert.equal(await pays(), 700);
  const all = { booth: "sample", name: "All day", days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], price_cents: 50 };
  for (const [start, end] of [["00:00", "12:00"], ["12:00", "00:00"]]) await bar.post("/api/venue/schedule", { ...all, start, end });
  assert.equal((await door()).price_cents, 50);
  assert.equal(await pays(), 50);
  assert.equal((await door()).sales_paused, false);
  await bar.post("/api/venue/pause", { booth: "sample", paused: true });
  assert.equal((await door()).sales_paused, true);
}));

// ── the quick contest ──
test("contest: launch puts it live in the bar's time with a demo prize; the row is what the door reads", async () => withBar(async (env, bar) => {
  const r = await bar.post("/api/venue/contest", LOVE);
  assert.equal(r.status, 200, r.text);
  const row = await env.DB.prepare("SELECT * FROM contests WHERE id = ?1").bind(r.body.id).first();
  assert.equal(row.venue_id, BAR);
  assert.equal(row.kind, "bar");
  assert.equal(row.status, "live");
  assert.equal(row.ends_at, "2027-02-15T04:00:00.000Z");
  assert.equal(row.prize_real, 0);
  assert.equal(row.prize_text, "Dinner (Demo prize, not awarded)");
  assert.equal(row.is_sample, 0);
  assert.equal((await live(bar)).contest.name, "Love Song Contest");
}));

test("contest: a real prize, an empty box, a past end and a second live contest are refused", async () => withBar(async (env, bar) => {
  for (const [bad, error] of [[{ prize_real: 1 }, "real_prize_refused"], [{ name: " " }, "name"], [{ prompt: "" }, "prompt"], [{ prize: "" }, "prize"], [{ ends: "2020-01-01T10:00" }, "ends"], [{ ends: "soon" }, "ends"], [{ ends: "2090-01-01T10:00" }, "ends"]]) {
    const r = await bar.post("/api/venue/contest", { ...LOVE, ...bad });
    assert.equal(r.status, 400, error);
    assert.equal(r.body.error, error);
  }
  const both = await Promise.all([bar.post("/api/venue/contest", LOVE), bar.post("/api/venue/contest", LOVE)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], "two taps at once make one contest");
}));

test("contest: END CONTEST NOW closes it at that moment, once, and another can start; one past its end reads as ended", async () => withBar(async (env, bar) => {
  const a = await bar.post("/api/venue/contest", LOVE);
  assert.equal((await bar.post("/api/venue/contest", { end: a.body.id })).status, 200);
  assert.equal((await bar.post("/api/venue/contest", { end: a.body.id })).status, 409);
  const row = await env.DB.prepare("SELECT status, ends_at FROM contests WHERE id = ?1").bind(a.body.id).first();
  assert.equal(row.status, "ended");
  assert.ok(row.ends_at <= new Date().toISOString());
  const b = await bar.post("/api/venue/contest", { ...LOVE, name: "Second" });
  assert.equal(b.status, 200);
  await env.DB.prepare("UPDATE contests SET ends_at = '2026-01-01T00:00:00.000Z' WHERE id = ?1").bind(b.body.id).run();
  assert.equal((await live(bar)).contest.status, "ended");
  assert.equal((await bar.post("/api/venue/contest", { ...LOVE, name: "Third" })).status, 200);
}));

// ── words ──
test("feed words: a first name only, a sponsor by name, and a missing name is Someone", () => {
  assert.equal(feedLine({ type: "sale", name: "Marcus Lee", cents: 550, kind: "simulated" }), "Marcus paid $5.50");
  assert.equal(feedLine({ type: "sale", name: null, cents: 100, kind: "stripe_test" }), "Someone paid $1.00");
  assert.equal(feedLine({ type: "sale", name: "Ana", cents: 0, kind: "brand", label: "Sample Burger Co." }), "Ana started a session. Sponsored by Sample Burger Co.");
  assert.equal(feedLine({ type: "song", name: "Ana" }), "Ana finished a song");
});

test("page helpers: dollars, hours, time left", () => {
  assert.deepEqual(["5", "5.5", "$5.50", "0", "0.07"].map(dollarsToCents), [500, 550, 550, 0, 7]);
  for (const bad of ["", "five", "5.555", "-5", "1,000", "5."]) assert.equal(dollarsToCents(bad), null, bad);
  assert.equal(busiestLine(Array(24).fill(0)), "No sessions yet.");
  const hours = busiestHours([{ hour: "2026-12-23T03", n: 4 }, { hour: "2026-12-22T15", n: 1 }], NY);
  assert.equal(hours[22], 4);
  assert.equal(busiestLine(hours), "10 PM to 11 PM is your busiest hour: 4 sessions.");
  assert.equal(timeLeft("2026-12-23T01:30:00Z", "2026-12-23T00:00:00Z"), "1 h 30 min left");
  assert.equal(timeLeft("2026-12-23T00:00:00Z", "2026-12-23T00:00:00Z"), "Ended");
  assert.equal(ago("2026-12-23T00:00:00Z", "2026-12-23T00:00:03Z"), "just now");
});

test("times read the way a bar says them", () => {
  assert.deepEqual(["00:00", "09:05", "12:00", "17:00", "23:59"].map(clockLabel), ["12:00 AM", "9:05 AM", "12:00 PM", "5:00 PM", "11:59 PM"]);
  assert.equal(typedWhen("2026-12-26T14:00"), "Sat, Dec 26 at 2:00 PM");
  assert.equal(typedWhen("2027-01-01T00:30"), "Fri, Jan 1 at 12:30 AM");
});
