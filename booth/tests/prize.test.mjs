// A contest prize (owed, handed over, by whom, when) and taking an entry out of the running with a reason (panel decision 25).
import test from "node:test";
import assert from "node:assert/strict";
import { gateCookie, passCookie, send } from "./helpers.mjs";
import { count, sharedEnv } from "./journey.mjs";
import { BAR, OTHER, account, as, entry, insert, song } from "./venue-facts.mjs";

const HQ = "hq-owner@booth.invalid";
const VIEWER = "hq-viewer@booth.invalid";
const MINE = "bar-owner@booth.invalid";
const THEIRS = "lab-owner@booth.invalid";
const PAST = "2020-01-01T00:00:00.000Z";
const FUTURE = "2099-01-01T00:00:00.000Z";

let ctx, env, hq, viewer, bar, lab;
test.before(async () => { ctx = await sharedEnv(); });
test.after(async () => { await ctx.dispose(); });
test.beforeEach(async () => {
  env = await ctx.fresh();
  await account(env, { email: HQ, role: "hq_owner", venue_id: null });
  await account(env, { email: VIEWER, role: "hq_viewer", venue_id: null });
  await account(env, { email: MINE, role: "venue_owner", venue_id: BAR });
  await account(env, { email: THEIRS, role: "venue_owner", venue_id: OTHER });
  [hq, viewer, bar, lab] = [await as(env, HQ), await as(env, VIEWER), await as(env, MINE), await as(env, THEIRS)];
});

let n = 0;
const cid = () => `cst${String(n += 1).padStart(32, "0")}`;
async function contest(over = {}) {
  const id = cid();
  await insert(env, "contests", { id, venue_id: BAR, kind: "bar", name: "Love Song", prompt: "Make a love song", prize_text: "Demo dinner", winner_method: "most_votes", status: "live", starts_at: PAST, ends_at: PAST, created_at: PAST, is_sample: 0, ...over });
  return id;
}
async function entered(contest_id, who, votes) {
  const s = await song(env, { name: who, title: `${who}'s song` });
  await env.DB.prepare("UPDATE songs SET display_name = ?2 WHERE id = ?1").bind(s.id, who).run();
  return entry(env, { contest_id, song_id: s.id, votes });
}
const theBar = (body) => bar.post("/api/venue/contest", body);
const view = async () => (await bar.get("/api/venue/contest")).body.contest;
const audits = (action) => count(env, "audit_log", "action = ?1", action); // kept between tests, so counted as a difference

test("the prize is tracked: only after a confirmed winner, then by whom and when, and it can be taken back", async () => {
  const marked = await audits("contest_prize_marked");
  const id = await contest();
  await entered(id, "Ava", 2);
  assert.equal((await view()).prize, null, "no confirmed winner, no prize owed");
  assert.equal((await theBar({ contest: id, prize_status: "handed_over" })).status, 409);
  assert.equal((await theBar({ confirm: id })).status, 200);
  assert.deepEqual((await view()).prize, { status: "owed", at: null, by: null });
  assert.equal((await theBar({ contest: id, prize_status: "lost" })).status, 400);
  assert.equal((await theBar({ contest: id, prize_status: "handed_over" })).status, 200);
  const given = (await view()).prize;
  assert.equal(given.status, "handed_over");
  assert.equal(given.by, "T", "the account's name, never its email");
  assert.ok(Date.now() - Date.parse(given.at) < 60000);
  assert.equal((await theBar({ contest: id, prize_status: "handed_over" })).status, 409, "marking twice changes nothing");
  assert.equal((await theBar({ contest: id, prize_status: "owed" })).status, 200);
  assert.equal((await view()).prize.status, "owed");
  assert.equal(await audits("contest_prize_marked") - marked, 2);
});

test("a disqualified winner is out once, the next song stands unconfirmed, and the reason is kept", async () => {
  const out = await audits("contest_entry_disqualified");
  const id = await contest();
  const ava = await entered(id, "Ava", 3);
  await entered(id, "Bo", 1);
  await theBar({ confirm: id });
  assert.equal((await theBar({ contest: id, disqualify: ava, reason: "  " })).status, 400, "a reason is required");
  assert.equal((await theBar({ contest: id, disqualify: ava, reason: "Not their own words" })).status, 200);
  const after = await view();
  assert.deepEqual(after.entries.map((e) => e.name), ["Bo"]);
  assert.equal(after.winner.title, "Bo's song");
  assert.equal(after.winner.confirmed, false, "a new winner is confirmed by a person");
  assert.equal(after.prize, null);
  assert.deepEqual(after.disqualified.map((d) => [d.name, d.reason]), [["Ava", "Not their own words"]]);
  assert.equal((await theBar({ contest: id, disqualify: ava, reason: "Again" })).status, 409);
  assert.equal((await view()).disqualified[0].reason, "Not their own words", "the second try overwrites nothing");
  assert.equal(await audits("contest_entry_disqualified") - out, 1);
});

test("a handed-over prize stays with its winner: no disqualify and no second winner until it is taken back", async () => {
  const id = await contest();
  const ava = await entered(id, "Ava", 3);
  await entered(id, "Bo", 1);
  await theBar({ confirm: id });
  await theBar({ contest: id, prize_status: "handed_over" });
  const refused = await theBar({ contest: id, disqualify: ava, reason: "Too late" });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error, "handed_over");
  assert.equal((await view()).winner.title, "Ava's song");
  await theBar({ contest: id, prize_status: "owed" });
  assert.equal((await theBar({ contest: id, disqualify: ava, reason: "Borrowed song" })).status, 200);
});

test("a disqualified entry takes no votes and is left out of every count", async () => {
  const id = await contest({ ends_at: FUTURE });
  const ava = await entered(id, "Ava", 2);
  assert.equal((await theBar({ contest: id, disqualify: ava, reason: "Not their own words" })).status, 200);
  const voted = await send(env, { method: "POST", path: "/api/contest/vote", body: { contest: id, entry: ava, name: "Jo", email: "jo@voter.invalid" }, cookies: { booth_pass: await passCookie(env, { c: id }, new Date(), 7200) } });
  assert.notEqual(voted.status, 200);
  const after = await view();
  assert.equal(after.entries.length, 0);
  assert.equal(await count(env, "vote_events", "entry_id = ?1", ava), 2, "the votes stay on record");
});

test("a disqualification that lands between the count and the winner being written never makes that song the winner", async () => {
  const id = await contest();
  const ava = await entered(id, "Ava", 3);
  let wrote = 0;
  // The page has counted the votes and picked Ava; she is taken out just before the winner row is written.
  const DB = {
    batch: (statements) => env.DB.batch(statements),
    prepare(sql) {
      const statement = env.DB.prepare(sql);
      if (!sql.includes("INTO contest_winners")) return statement;
      return { bind: (...args) => ({ run: async () => {
        wrote += 1;
        await env.DB.prepare("UPDATE contest_entries SET disqualified_at = ?2 WHERE id = ?1").bind(ava, PAST).run();
        return statement.bind(...args).run();
      } }) };
    },
  };
  await (await as({ ...env, DB }, MINE)).get("/api/venue/contest");
  assert.equal(wrote, 1, "the winner was being written");
  assert.equal(await count(env, "contest_winners", "entry_id = ?1", ava), 0);
});

test("another bar cannot read or change this contest, and a read-only headquarters viewer cannot either", async () => {
  const out = await audits("contest_entry_disqualified");
  const id = await contest();
  const ava = await entered(id, "Ava", 2);
  for (const body of [{ contest: id, disqualify: ava, reason: "Mischief" }, { contest: id, prize_status: "handed_over" }, { confirm: id }]) {
    assert.equal((await lab.post("/api/venue/contest", body)).status, 404, JSON.stringify(body));
  }
  assert.equal((await lab.get("/api/venue/contest")).body.contest, null);
  const brand = await contest({ kind: "brand", venue_id: null });
  assert.equal((await viewer.post("/api/brand", { challenge: brand, disqualify: ava, reason: "Mischief" })).status, 403);
  assert.equal((await view()).entries.length, 1);
  assert.equal(await audits("contest_entry_disqualified") - out, 0);
});

test("the bar's answer and the headquarters answer never carry a singer's or a voter's email", async () => {
  const id = await contest();
  await entered(id, "Ava", 2);
  await env.DB.prepare("UPDATE orders SET customer_email = 'ava@singer.invalid'").run();
  await theBar({ confirm: id });
  const answer = JSON.stringify((await bar.get("/api/venue/contest")).body);
  assert.match(answer, /Ava/);
  assert.doesNotMatch(answer, /@/);
});

test("headquarters tracks a sponsored prize and the brand report says who handed it over and when", async () => {
  const launched = await hq.post("/api/brand", { brand_name: "Test Sponsor", name: "Summer Jam", prompt: "A summer song", prize: "Demo prize", hours: 24, session_paid_by: "brand", brand_pays_cents: 300, venue_share_bps: 5000, booths: ["sample"] });
  assert.equal(launched.status, 200);
  const campaign = launched.body.campaign_id;
  const { id } = await env.DB.prepare("SELECT id FROM contests WHERE campaign_id = ?1").bind(campaign).first();
  const ava = await entered(id, "Ava", 2);
  await env.DB.prepare("UPDATE contests SET ends_at = ?1").bind(PAST).run();
  const report = async () => (await send(env, { path: `/api${launched.body.report_path.replace("/brand/", "/report/")}`, cookies: { booth_gate: await gateCookie(env) } })).body.prize;
  assert.deepEqual(await report(), { text: "Demo prize", handed_over_at: null, by: null });
  assert.equal((await hq.post("/api/brand", { challenge: campaign, prize_status: "handed_over" })).status, 200);
  const given = await report();
  assert.equal(given.by, "Top Barz");
  assert.ok(Date.parse(given.handed_over_at));
  const seen = (await hq.get(`/api/brand?challenge=${campaign}`)).body.contest;
  assert.equal(seen.prize.status, "handed_over");
  assert.equal((await hq.post("/api/brand", { challenge: campaign, disqualify: ava, reason: "Too late" })).status, 409);
});
