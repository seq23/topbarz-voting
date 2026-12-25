// The song contest (bar contests and a brand's sponsored challenge): who may vote, what a vote is worth, who wins, and where the money goes.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { policyFor } from "../functions/_lib/core/auth.js";
import { acctCookie, gateCookie, passCookie, send, setCookieValue } from "./helpers.mjs";
import { customer, sharedEnv } from "./journey.mjs";
import { BAR, OTHER, account, insert, song } from "./venue-facts.mjs";
import { standings } from "../functions/_lib/contest/tally.js";
import { hashReportToken, readChallenge } from "../functions/_lib/contest/brand.js";
import { fallbackFlyer, flyerKey, isJpeg } from "../functions/_lib/contest/flyer.js";
import { fulfil, sponsorshipFor } from "../functions/_lib/pay/fulfil.js";
import { cropRect } from "../public/js/flyer.js";
import { HOUSE_IDEAS, ideasOf } from "../functions/_lib/contest/ideas.js";
import { liveContest } from "../functions/_lib/door/db.js";

const HQ = "hq-owner@booth.invalid";
const VENUE = "venue-owner@booth.invalid";
const PAST = "2020-01-01T00:00:00.000Z";
const FUTURE = "2099-01-01T00:00:00.000Z";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);

let ctx, env;
test.before(async () => { ctx = await sharedEnv(); });
test.after(async () => { await ctx.dispose(); });
test.beforeEach(async () => { env = await ctx.fresh(); });

let n = 0;
const cid = () => `cst${String(n += 1).padStart(32, "0")}`;
async function contest(over = {}) {
  const id = over.id || cid();
  await insert(env, "contests", { id, venue_id: BAR, kind: "bar", name: "Love Song", prompt: "Make a love song", prize_text: "Demo dinner", winner_method: "most_votes", status: "live", starts_at: PAST, ends_at: FUTURE, created_at: PAST, is_sample: 0, ...over });
  return id;
}
// A finished song by a singer (own email, never shown to anyone), entered in a contest.
async function entered(contest_id, { who = "Ava", email = `${who.toLowerCase()}@singer.invalid`, public_ok = 1, is_sample = 0 } = {}) {
  const s = await song(env, { name: who, is_sample });
  const row = await env.DB.prepare("SELECT s.session_id, s.venue_id, o.id AS order_id FROM songs s JOIN sessions z ON z.id = s.session_id JOIN orders o ON o.id = z.order_id WHERE s.id = ?1").bind(s.id).first();
  await env.DB.prepare("UPDATE orders SET customer_email = ?2 WHERE id = ?1").bind(row.order_id, email).run();
  await env.DB.prepare("UPDATE songs SET display_name = ?2, title = ?3 WHERE id = ?1").bind(s.id, who, `${who}'s song`).run();
  const id = `ent_${s.id}`.slice(0, 44);
  await insert(env, "contest_entries", { id, contest_id, song_id: s.id, venue_id: row.venue_id, public_ok, entered_at: new Date().toISOString(), is_sample });
  return { id, song: s.id, session: row.session_id, email };
}
const voterPass = async (id) => ({ booth_pass: await passCookie(env, { c: id }, new Date(), 7200) });
const vote = async (contest, entry, over = {}, cookies) => send(env, { method: "POST", path: "/api/contest/vote", body: { contest, entry, name: "Jo", email: "jo@voter.invalid", ...over }, cookies: cookies || await voterPass(contest) });
const ensure = async (email, role, venue_id) => { if (!(await env.DB.prepare("SELECT 1 AS x FROM accounts WHERE email = ?1").bind(email).first())) await account(env, { email, role, venue_id }); };
const hq = async () => { await ensure(HQ, "hq_owner", null); return { booth_gate: await gateCookie(env, new Date()), booth_acct: await acctCookie(env, HQ) }; };
const bar = async () => { await ensure(VENUE, "venue_owner", BAR); return { booth_gate: await gateCookie(env, new Date()), booth_acct: await acctCookie(env, VENUE) }; };
const CHALLENGE = { brand_name: "Test Sponsor", name: "Summer Jam", prompt: "A summer song", prize: "Demo prize", hours: 24, session_paid_by: "brand", brand_pays_cents: 300, venue_share_bps: 5000, booths: ["sample"] };
const launch = async (over = {}) => send(env, { method: "POST", path: "/api/brand", body: { ...CHALLENGE, ...over }, cookies: await hq() });

// ── voting ──
test("a vote after the end, on an ended contest, or in a draft is refused and nothing is written", async () => {
  const late = await contest({ ends_at: PAST });
  const ended = await contest({ status: "ended" });
  const draft = await contest({ status: "draft" });
  const a = await entered(late), b = await entered(ended), c = await entered(draft);
  assert.deepEqual([(await vote(late, a.id)).status, (await vote(ended, b.id)).status, (await vote(draft, c.id)).status], [403, 403, 403]);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM vote_events").first()).n, 0);
});

test("one vote per voter per song, a second song is another vote, and a stranger's pass opens nothing here", async () => {
  const id = await contest();
  const a = await entered(id, { who: "Ava" }), b = await entered(id, { who: "Ben" });
  const first = await vote(id, a.id);
  assert.equal(first.status, 200);
  const device = setCookieValue(first, "tbzb_voter");
  assert.ok(device, "the phone is remembered by cookie");
  const again = await vote(id, a.id, {}, { ...(await voterPass(id)), tbzb_voter: device });
  assert.equal(again.status, 409);
  assert.equal((await vote(id, b.id, {}, { ...(await voterPass(id)), tbzb_voter: device })).status, 200);
  const other = cid();
  await contest({ id: other });
  assert.equal((await vote(id, a.id, {}, await voterPass(other))).status, 403, "a pass for another contest");
  assert.equal((await vote(id, a.id, {}, {})).status, 401, "no pass at all");
});

test("a song that is not in this contest, is private, or is the voter's own cannot be voted for", async () => {
  const id = await contest(), other = await contest();
  const mine = await entered(id, { who: "Ava" }), elsewhere = await entered(other, { who: "Ben" }), hidden = await entered(id, { who: "Cy", public_ok: 0 });
  assert.equal((await vote(id, elsewhere.id)).status, 404);
  assert.equal((await vote(id, hidden.id)).status, 404);
  assert.equal((await vote(id, "ent_nope")).status, 404);
  assert.equal((await vote(id, mine.id, { email: mine.email.toUpperCase() })).status, 403, "own song, whatever the letter case");
  for (const bad of [{ name: "" }, { email: "nope" }, { name: "x".repeat(41) }]) assert.equal((await vote(id, mine.id, bad)).status, 400, JSON.stringify(bad));
});

test("a song whose order has no email on file can still be voted for, never a 500", async () => {
  const id = await contest();
  const e = await entered(id, { who: "Dee" });
  await env.DB.prepare("UPDATE orders SET customer_email = NULL WHERE id = (SELECT z.order_id FROM sessions z WHERE z.id = ?1)").bind(e.session).run();
  const r = await vote(id, e.id);
  assert.equal(r.status, 200, r.text);
});

test("a tie goes to the entry that reached the count first, then to the earlier entry", () => {
  const e = [{ id: "a", entered_at: "1" }, { id: "b", entered_at: "2" }];
  const v = (id, entry_id, created_at) => ({ id, entry_id, created_at });
  assert.equal(standings(e, [v("1", "b", "t1"), v("2", "a", "t2")])[0].id, "b", "b got there first");
  assert.equal(standings(e, [v("1", "a", "t1"), v("2", "b", "t2")])[0].id, "a");
  assert.equal(standings(e, [v("1", "a", "t1"), v("2", "b", "t2"), v("3", "b", "t3")])[0].id, "b", "more votes beats earlier");
  assert.equal(standings(e, [])[0].id, "a", "no votes at all: the earlier entry");
});

// ── entering ──
test("entering needs the song public; a brand's ad use is its own tick and a bar contest never records it", async () => {
  const id = await contest();
  const s = await song(env, {});
  const ses = (await env.DB.prepare("SELECT session_id FROM songs WHERE id = ?1").bind(s.id).first()).session_id;
  const cookies = { booth_pass: await passCookie(env, { b: "sample" }, new Date(), 7200) };
  const enter = (body, c = cookies) => send(env, { method: "POST", path: "/api/contest/enter", body: { session: ses, contest: id, ...body }, cookies: c });
  assert.equal((await enter({ public_ok: false })).status, 400);
  assert.equal((await enter({ public_ok: true }, { booth_pass: await passCookie(env, { b: "sample-2" }, new Date(), 7200) })).status, 403, "another booth's pass");
  const ok = await enter({ public_ok: true, ad_use_ok: true });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.ad_use, false);
  assert.equal((await env.DB.prepare("SELECT ad_use_ok FROM contest_entries").first()).ad_use_ok, 0);
  assert.equal((await enter({ public_ok: true })).status, 409, "the same song twice");
});

test("a contest of another place or another kind of data cannot take the song", async () => {
  const away = await contest({ venue_id: OTHER }), sample = await contest({ is_sample: 1 });
  const s = await song(env, {});
  const ses = (await env.DB.prepare("SELECT session_id FROM songs WHERE id = ?1").bind(s.id).first()).session_id;
  const cookies = { booth_gate: await gateCookie(env, new Date()) };
  for (const c of [away, sample]) assert.equal((await send(env, { method: "POST", path: "/api/contest/enter", body: { session: ses, contest: c, public_ok: true }, cookies })).status, 409, c);
});

// ── a brand's challenge ──
test("a real prize is refused, and so are a bad colour, hours, booth list and share", () => {
  for (const bad of [{ prize_real: true }, { prize_real: 1 }, { accent_color: "red" }, { hours: 0 }, { hours: 500 }, { hours: 1.5 }, { booths: [] }, { booths: ["A B"] }, { venue_share_bps: 10001 }, { session_paid_by: "" }, { brand_name: "" }]) {
    assert.ok(readChallenge({ ...CHALLENGE, ...bad }).error, JSON.stringify(bad));
  }
  assert.ok(readChallenge(CHALLENGE).value);
});

test("HQ launches a challenge, the report address works once shown and a new one retires the old", async () => {
  const sent = await send(env, { method: "POST", path: "/api/brand", body: CHALLENGE, cookies: await bar() });
  assert.equal(sent.status, 403, "a bar owner cannot launch one");
  const r = await launch();
  assert.equal(r.status, 200, r.text);
  const token = r.body.report_path.split("/").pop();
  const stored = await env.DB.prepare("SELECT report_token_hash FROM campaigns").first();
  assert.equal(stored.report_token_hash, await hashReportToken(token));
  assert.notEqual(stored.report_token_hash, token, "only a hash is kept");
  const cookies = { booth_gate: await gateCookie(env, new Date()) };
  assert.equal((await send(env, { path: `/api/report/${token}`, cookies })).status, 200);
  assert.equal((await send(env, { path: `/api/report/${"x".repeat(30)}`, cookies })).status, 404);
  const campaign = (await env.DB.prepare("SELECT id FROM campaigns").first()).id;
  const fresh = await send(env, { method: "POST", path: "/api/brand", body: { new_report_link: campaign }, cookies: await hq() });
  assert.equal((await send(env, { path: `/api/report/${token}`, cookies })).status, 404, "the old address stops");
  assert.equal((await send(env, { path: `/api${fresh.body.report_path.replace("/brand/", "/report/")}`, cookies })).status, 200);
});

test("a booth holds one live challenge; a second is refused whole, an ended one frees it", async () => {
  assert.equal((await launch()).status, 200);
  const second = await launch({ name: "Other" });
  assert.equal(second.status, 409);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM campaigns").first()).n, 2, "the refused one is written, as ended");
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM campaigns WHERE status = 'live'").first()).n, 1, "never live");
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM contests WHERE status = 'live'").first()).n, 1);
  assert.equal((await launch({ name: "Elsewhere", booths: ["sample-2"] })).status, 200, "another booth is free");
  const live = (await env.DB.prepare("SELECT id FROM campaigns WHERE status = 'live' AND name = 'Summer Jam'").first()).id;
  assert.equal((await send(env, { method: "POST", path: "/api/brand", body: { end: live }, cookies: await hq() })).status, 200);
  assert.equal((await launch({ name: "Third" })).status, 200);
});

test("the sponsor's report holds counts only: no email, no phone, no voter, and sample never adds to live", async () => {
  const r = await launch();
  const token = r.body.report_path.split("/").pop();
  const id = r.body.contest_id;
  const a = await entered(id);
  await vote(id, a.id, { name: "Zed", email: "zed-secret@voter.invalid" });
  const rep = await send(env, { path: `/api/report/${token}`, cookies: { booth_gate: await gateCookie(env, new Date()) } });
  assert.equal(rep.status, 200);
  assert.equal(rep.body.totals.voters, 1);
  assert.equal(rep.body.data_kind, "live_test");
  for (const secret of ["zed-secret", "voter.invalid", "singer.invalid", "Zed"]) assert.ok(!rep.text.includes(secret), secret);
  assert.ok(!/@/.test(rep.text), "no email-shaped text anywhere in the report");
  assert.ok(!/\d{3}[ -.]?\d{3,4}[ -.]?\d{4}/.test(rep.text.replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, "")), "no phone-shaped number in the report");
  const demo = await launch({ sample: true, name: "Demo", booths: ["sample-2"] });
  const demoRep = await send(env, { path: `/api/report/${demo.body.report_path.split("/").pop()}`, cookies: { booth_gate: await gateCookie(env, new Date()) } });
  assert.equal(demoRep.body.data_kind, "sample", "a sample challenge is reported as sample");
  assert.equal(demoRep.body.totals.voters, 0, "live votes are never added into a sample report");
});

test("a brand-paid session is $0, takes no promo code, and earns the bar one sponsorship line, apart from session sales", async () => {
  assert.equal((await launch()).status, 200);
  const campaign = (await env.DB.prepare("SELECT id FROM campaigns").first()).id;
  const me = await customer(env, "sample");
  const { checkout } = await me.open();
  assert.equal(checkout.price_cents, 0);
  const promo = await me.post("/api/checkout/promo", { checkout: checkout.id, code: "FREETEST" });
  assert.equal(promo.status, 409);
  assert.equal(promo.body.error, "brand_pays");
  const paid = await me.pay(checkout.id);
  if (paid.body.next === "simulate") await me.post("/api/checkout/simulate", { checkout: checkout.id });
  await me.post("/api/checkout/simulate", { checkout: checkout.id }); // a second tap
  await fulfil(env, { checkout_id: checkout.id, payment_kind: "brand" }); // a repeated message
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM orders").first()).n, 1);
  const lines = (await env.DB.prepare("SELECT * FROM sponsorship_lines").all()).results;
  assert.equal(lines.length, 1, "one line per order, however many taps");
  assert.deepEqual([lines[0].campaign_id, lines[0].brand_cents, lines[0].amount_cents], [campaign, 300, 150]);
  const live = await send(env, { path: "/api/venue/live?view=live", cookies: await bar() });
  assert.equal(live.body.totals.month.sales_cents, 0, "a sponsorship is not a session sale");
  assert.deepEqual(live.body.sponsors.map((s) => [s.label, s.amount_cents]), [["Test Sponsor", 150]]);
  await assert.rejects(env.DB.prepare("INSERT INTO sponsorship_lines (id, campaign_id, venue_id, booth_id, label, amount_cents, brand_cents, order_id, created_at, is_sample) SELECT 'dup', campaign_id, venue_id, booth_id, label, 1, 1, order_id, created_at, is_sample FROM sponsorship_lines").run(), /UNIQUE|constraint/i);
});

test("a brand checkout whose campaign cannot be read is refused, never given a code for free", async () => {
  await assert.rejects(sponsorshipFor(env, { price_source: "brand", campaign_id: "cmp-gone" }), /FULFIL_BRAND_NO_CAMPAIGN/);
  await assert.rejects(sponsorshipFor(env, { price_source: "brand", campaign_id: null }), /FULFIL_BRAND_NO_CAMPAIGN/);
  assert.equal(await sponsorshipFor(env, { price_source: "base", campaign_id: null }), null);
});

// ── the bar confirms the winner ──
test("the winner is written once at the end; only that bar confirms it, once, and not while voting is open", async () => {
  const open = await contest(), over = await contest({ ends_at: PAST }), theirs = await contest({ ends_at: PAST, venue_id: OTHER });
  const b = await entered(over, { who: "Ben" }), t = await entered(theirs, { who: "Tia" });
  for (const [i, e] of [[1, b], [2, b]]) await insert(env, "vote_events", { id: `v${i}`, contest_id: over, entry_id: e.id, voter_key: `k${i}`, first_name: "T", email: "t@x.invalid", device_id: "d", created_at: PAST, is_sample: 0 });
  await insert(env, "vote_events", { id: "v9", contest_id: theirs, entry_id: t.id, voter_key: "k9", first_name: "T", email: "t@x.invalid", device_id: "d", created_at: PAST, is_sample: 0 });
  const post = async (body) => send(env, { method: "POST", path: "/api/venue/contest", body, cookies: await bar() });
  assert.equal((await post({ confirm: open })).status, 409, "voting is still open");
  assert.equal((await post({ confirm: theirs })).status, 404, "another bar's contest");
  assert.equal((await post({ confirm: over })).status, 200);
  assert.equal((await post({ confirm: over })).status, 409, "twice");
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM contest_winners WHERE contest_id = ?1").bind(over).first()).n, 1);
  assert.equal((await env.DB.prepare("SELECT confirmed_at FROM contest_winners WHERE contest_id = ?1").bind(theirs).first())?.confirmed_at ?? null, null, "the other bar's winner was never confirmed by us");
});

test("the bar's contest has a voting address that opens that contest only, and none once it is over", async () => {
  const made = await send(env, { method: "POST", path: "/api/venue/contest", body: { name: "Love Song", prompt: "Make a love song", prize: "Dinner", ends: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 16) }, cookies: await bar() });
  assert.equal(made.status, 200, made.text);
  const view = await send(env, { path: "/api/venue/contest", cookies: await bar() });
  const url = view.body.contest.vote_url;
  assert.match(url, /^https:\/\/booth\.test\/vote\/cst[0-9a-f]{32}\?pass=/);
  const id = url.split("/vote/")[1].split("?")[0];
  assert.equal((await send(env, { path: `/vote/${id}`, cookies: { booth_pass: url.split("?pass=")[1] } })).status, 200);
  assert.equal((await send(env, { path: `/vote/${cid()}`, cookies: { booth_pass: url.split("?pass=")[1] } })).status, 403, "the address opens this contest only");
  await env.DB.prepare("UPDATE contests SET ends_at = ?2 WHERE id = ?1").bind(id, PAST).run();
  assert.equal((await send(env, { path: "/api/venue/contest", cookies: await bar() })).body.contest.vote_url, null);
});

test("nobody voted: there is no winner to confirm", async () => {
  const over = await contest({ ends_at: PAST });
  await entered(over);
  assert.equal((await send(env, { method: "POST", path: "/api/venue/contest", body: { confirm: over }, cookies: await bar() })).status, 409);
});

// ── the flyer ──
test("a flyer must be a real JPEG, small, and for the bar's own contest; a contest with none gets a drawn one", async () => {
  const id = await contest(), theirs = await contest({ venue_id: OTHER });
  const put = async (target, bytes, extra = {}) => send(env, { method: "POST", path: `/api/venue/flyer?contest=${target}`, body: bytes, headers: { "content-length": String(bytes.length), ...extra }, cookies: await bar() });
  assert.equal((await put(id, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]))).status, 415, "a PNG is not accepted, whatever it says");
  assert.equal((await put(id, new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]))).status, 415, "a start without an end");
  assert.equal((await put(id, new Uint8Array(1.6 * 1024 * 1024).fill(1))).status, 413);
  assert.equal((await put(theirs, JPEG)).status, 404, "another bar's contest");
  assert.equal((await put("nope", JPEG)).status, 400);
  assert.equal((await env.MEDIA.get(flyerKey(id))), null, "nothing was kept");
  const drawn = await send(env, { path: `/api/contest/flyer?contest=${id}`, cookies: await voterPass(id) });
  assert.match(drawn.headers.get("content-type"), /svg/);
  assert.equal((await put(id, JPEG)).status, 200);
  const real = await send(env, { path: `/api/contest/flyer?contest=${id}`, cookies: await voterPass(id) });
  assert.equal(real.headers.get("content-type"), "image/jpeg");
  assert.equal((await send(env, { path: `/api/contest/flyer?contest=${id}`, cookies: await voterPass(cid()) })).status, 403);
  assert.ok(isJpeg(JPEG) && !isJpeg(new Uint8Array([1, 2, 3, 4, 5])));
});

test("the picture is cut to 4:5 from the middle, for a wide, a tall and an empty picture", () => {
  assert.deepEqual(cropRect(1000, 1000), { sx: 100, sy: 0, sw: 800, sh: 1000 });
  assert.deepEqual(cropRect(800, 2000), { sx: 0, sy: 500, sw: 800, sh: 1000 });
  assert.deepEqual(cropRect(800, 1000), { sx: 0, sy: 0, sw: 800, sh: 1000 });
  assert.equal(cropRect(0, 100), null);
  assert.deepEqual([cropRect(800, 2000, 0).sy, cropRect(800, 2000, 1).sy, cropRect(2000, 1000, 1).sx], [0, 1000, 1200], "the person says which part shows");
  assert.deepEqual([cropRect(800, 2000, -3).sy, cropRect(800, 2000, 9).sy, cropRect(800, 2000, NaN).sy], [0, 1000, 500], "the frame never leaves the picture");
});

test("the drawn flyer escapes what a person typed", () => {
  const svg = fallbackFlyer({ name: `a"><script>x</script>`, prompt: "<b>p</b>", prize_text: "z", presented_by: "<i>x</i>" });
  for (const raw of ["<script", "<b>", "<i>"]) assert.ok(!svg.includes(raw), raw);
});

test("the words to say and the starter ideas reach the screen as typed, and house lines stand in for none", async () => {
  for (const bad of [{ must_include: "x".repeat(101) }, { starter_ideas: ["a", "b", "c", "d"] }, { starter_ideas: ["x".repeat(81)] }]) assert.ok(readChallenge({ ...CHALLENGE, ...bad }).error, JSON.stringify(bad));
  assert.equal(readChallenge({ ...CHALLENGE, must_include: "x".repeat(100), starter_ideas: ["a", "  ", "<b>c</b>"] }).value.starter_ideas, "a\nbc/b");
  assert.equal(HOUSE_IDEAS.length, 3);
  assert.deepEqual(ideasOf(null), HOUSE_IDEAS);
  const r = await launch({ must_include: "Say the sponsor's name", starter_ideas: ["Shout out your block."] });
  assert.equal(r.status, 200, r.text);
  const { booth_id } = await env.DB.prepare("SELECT booth_id FROM campaign_booths LIMIT 1").first();
  const { venue_id } = await env.DB.prepare("SELECT venue_id FROM booths WHERE id = ?1").bind(booth_id).first();
  const live = await liveContest(env, venue_id, new Date().toISOString(), booth_id);
  assert.equal(live.must_include, "Say the sponsor's name");
  assert.deepEqual(live.starter_ideas, ["Shout out your block."]);
  const report = await send(env, { path: `/api/report/${r.body.report_path.split("/").pop()}`, cookies: { booth_gate: await gateCookie(env, new Date()) } });
  assert.equal(report.body.must_include, "Say the sponsor's name");
});

test("a sponsor opens its report with the link alone: counts only; a wrong or missing token gets nothing; no other address opens", async () => {
  const r = await launch();
  const token = r.body.report_path.split("/").pop();
  const a = await entered(r.body.contest_id);
  await vote(r.body.contest_id, a.id, { name: "Zed", email: "zed-secret@voter.invalid" });
  const rep = await send(env, { path: `/api/report/${token}` });
  assert.equal(rep.status, 200, "no cookie at all");
  assert.equal(rep.body.totals.entries, 1);
  assert.deepEqual(rep.body.top_songs, [{ votes: 1 }], "a standing is a number, never a title or a name");
  for (const typed of ["Ava", "Zed", "singer.invalid", "voter.invalid"]) assert.ok(!rep.text.includes(typed), typed);
  for (const wrong of ["x".repeat(43), "short", `${token}x`]) {
    const no = await send(env, { path: `/api/report/${wrong}` });
    assert.equal(no.status, 404, wrong);
    assert.deepEqual(no.body, { ok: false, error: "not_found" });
  }
  for (const [path, method] of [["/api/report", "GET"], ["/api/report/", "GET"], [`/api/report/${token}/more`, "GET"], ["/api/brand", "GET"], ["/api/admin/report", "GET"], ["/api/venue/contest", "GET"], ["/api/session/start", "POST"]]) {
    const no = await send(env, { path, method });
    assert.equal(no.status, 401, `${method} ${path}`);
  }
  for (const path of ["/brand", "/brand-report.html", "/booth/sample", "/admin", "/venue"]) assert.equal((await send(env, { path })).status, 302, path);
  // Everything the page itself loads is open, or the sponsor would see an unstyled or empty page.
  const html = readFileSync(new URL("../public/brand-report.html", import.meta.url), "utf8");
  const script = readFileSync(new URL("../public/js/brand-report.js", import.meta.url), "utf8");
  const loaded = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g), ...script.matchAll(/from "(\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(loaded.length >= 3, String(loaded));
  for (const path of loaded) assert.equal(policyFor(path).who, "open", path);
});

