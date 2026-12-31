// The NYE night at Dumbo House (Scooter, 30 Dec 2026: "Same sign-up, line, upload and song pickup for NYE
// / No voting, contest or prize / New NYE recording terms / Start with an empty line and keep all the old
// data"). The API against a real local D1 and R2; the pages themselves are walked in tests/smoke.mjs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import * as booth from "../functions/api/booth/[[path]].js";
import * as party from "../functions/api/party/[[path]].js";
import * as state from "../functions/api/state.js";
import { _resetStateMemo } from "../functions/api/state.js";
import { NYE_TERMS_VERSION, TERMS_VERSION, nyeOn } from "../functions/_lib/party.js";
import { signTeamToken, teamInviteEmail } from "../functions/_lib/team.js";
import { NYE_WORDS } from "../functions/_lib/words.js";
import { NYE_PRIVACY } from "../functions/_lib/party-privacy.js";
import { COPY as JOIN, NYE_COPY as NYE_JOIN } from "../public/js/join-copy.js";
import { COPY as TRACK, NYE_COPY as NYE_TRACK } from "../public/js/track-copy.js";
import { COPY as TEAM, NYE_COPY as NYE_TEAM } from "../public/js/team-copy.js";
import { cleanContest } from "../public/js/party-rules.js";
import { trackLink } from "../public/js/logic.js";
import { clearStatements, COUNT_SQL } from "../scripts/new-night.mjs";
import { ROOT, call, freshIp, makeEnv, songSession } from "./helpers.mjs";

let env, holiday, dispose, token;
before(async () => {
  ({ env, dispose } = await makeEnv({ HOLIDAY_EVENT: "on", PARTY_EVENT: "nye" }));
  const { PARTY_EVENT: _nye, ...rest } = env;
  holiday = rest; // the same data on the December 13 site
  const row = await env.DB.prepare("INSERT INTO team_members (email, added_at, words_editor) VALUES ('lead@example.com', ?1, 1) RETURNING id").bind(Date.now()).first();
  token = await signTeamToken(env, row.id, Math.floor(Date.now() / 1000));
});
after(async () => { await dispose(); });

const P = (p) => ({ path: p.split("/").filter(Boolean) });
const post = (route, body, { e = env, ...o } = {}) => call(party.onRequest, e, { method: "POST", path: `/api/party/${route}`, body, ip: freshIp(), params: P(route), ...o });
const get = (route, { e = env, ...o } = {}) => call(party.onRequest, e, { path: `/api/party/${route}`, params: P(route), ...o });
const person = (name, email) => ({ name, phone: "(555) 010-2030", email, city: "Brooklyn", instagram: "", website: "", agree_terms: true });
const B = async (code, what, body, e = env) => call(booth.onRequest, e, { method: "POST", path: `/api/booth/tracks/${code}/${what}`, ip: freshIp(), body, token: await songSession(e, body.email), params: { path: ["tracks", code, what] } });
const guestRow = (email) => env.DB.prepare("SELECT g.id, g.session_id, g.terms_version, g.guest_key FROM party_guests g WHERE g.email = ?1").bind(email).first();
const move = async (email, from, status) => post(`team/sessions/${(await guestRow(email)).session_id}/status`, { from, status }, { token });
const line = async () => (await get("team/line", { token })).body.sessions;
async function upload(name) {
  const bytes = new Uint8Array(1024).fill(7);
  const shown = (await call(booth.onRequest, env, { path: "/api/booth/sessions", params: { path: ["sessions"] } })).body.next?.key ?? "none";
  const headers = new Headers({ "cf-connecting-ip": freshIp(), "x-file-name": name, "content-type": "audio/mpeg", "content-length": "1024", "x-party-take": String(shown), authorization: `Bearer ${token}` });
  const res = await booth.onRequest({ request: new Request("https://voting.test/api/booth/tracks", { method: "POST", headers, body: bytes }), env, params: { path: ["tracks"] }, waitUntil: () => {} });
  return res.json();
}

test("the switch: NYE needs the party on, both environments have it, and /api/party says which night it is", async () => {
  assert.equal(nyeOn({ HOLIDAY_EVENT: "on", PARTY_EVENT: "nye" }), true);
  assert.equal(nyeOn({ HOLIDAY_EVENT: "off", PARTY_EVENT: "nye" }), false);
  assert.equal(nyeOn({ HOLIDAY_EVENT: "on" }), false);
  const toml = fs.readFileSync(path.join(ROOT, "wrangler.toml"), "utf8");
  for (const half of toml.split("[env.preview.vars]")) assert.match(half, /\nPARTY_EVENT = "nye"\n/);
  assert.deepEqual((await get("")).body, { on: true, night: "nye" });
  assert.deepEqual((await get("", { e: holiday })).body, { on: true });
});

test("new terms: a December guest is asked to sign up again (no one-tap skip), and the NYE sign-up records the NYE terms", async () => {
  assert.equal((await post("join", person("Old Guest", "old@example.com"), { e: holiday })).status, 201);
  const old = await guestRow("old@example.com");
  assert.equal(old.terms_version, TERMS_VERSION);
  await env.DB.prepare("UPDATE party_sessions SET status = 'out', done_at = ?2 WHERE id = ?1").bind(old.session_id, Date.now()).run();
  const me = await post("me", { guest_key: old.guest_key });
  assert.equal(me.body.needs_terms, true);
  const again = await post("rejoin", { guest_key: old.guest_key });
  assert.equal(again.status, 409);
  assert.equal(again.body.error, "terms_required");
  assert.equal((await post("join", { ...person("Old Guest", "old@example.com"), agree_terms: false })).status, 400, "the tick is required");
  const signed = await post("join", person("Old Guest", "old@example.com"));
  assert.equal(signed.status, 201, signed.text);
  assert.equal((await guestRow("old@example.com")).terms_version, NYE_TERMS_VERSION);
  assert.ok(!("needs_terms" in (await post("me", { guest_key: signed.body.guest_key })).body));
});

test("an empty line that keeps everything: npm run new-night closes every open place, deletes nothing, and the team's line shows nobody from before", async () => {
  for (const [n, e] of [["Booth Guest", "booth@example.com"], ["Station Guest", "station@example.com"], ["Waiting Guest", "waiting@example.com"]]) assert.equal((await post("join", person(n, e))).status, 201);
  assert.equal((await move("station@example.com", "waiting", "booth")).status, 200);
  assert.equal((await move("station@example.com", "booth", "upload")).status, 200);
  assert.equal((await move("booth@example.com", "waiting", "booth")).status, 200);
  const count = async () => (await env.DB.prepare(COUNT_SQL).first());
  const before = await count();
  assert.deepEqual([before.waiting >= 1, before.booth, before.upload >= 1], [true, 1, true]);
  for (const sql of clearStatements(Date.now())) await env.DB.prepare(sql).run();
  const after = await count();
  assert.deepEqual([after.waiting, after.booth, after.upload, after.recordings], [0, 0, 0, 0]);
  assert.equal(after.guests, before.guests, "every sign-up is kept");
  assert.equal(after.songs, before.songs);
  assert.deepEqual(await line(), [], "nobody from before is on the line, in any lane");
  const events = await env.DB.prepare("SELECT COUNT(*) AS n FROM party_status_events WHERE member_id = 0 AND to_status = 'done'").first();
  assert.ok(events.n >= 3, "each move is on record");
  // Before new-night (or if it were missed), a December place cannot be tapped into the booth.
  assert.equal((await post("join", person("Late December", "late@example.com"), { e: holiday })).status, 201);
  const tapped = await move("late@example.com", "waiting", "booth");
  assert.deepEqual([tapped.status, tapped.body.error], [409, "terms_required"]);
  await env.DB.prepare("UPDATE party_sessions SET status = 'out', done_at = 1 WHERE id = ?1").bind((await guestRow("late@example.com")).session_id).run();
  // Anyone can come back the same night.
  assert.equal((await post("join", person("Waiting Guest", "waiting@example.com"))).status, 201);
  assert.deepEqual((await line()).map((s) => s.status), ["waiting"]);
});

test("same upload and pickup, no contest: the song lands on the recording's people, and every contest route answers contest_off", async () => {
  assert.equal((await post("join", person("Singer One", "one@example.com"))).status, 201);
  assert.equal((await move("one@example.com", "waiting", "booth")).status, 200);
  assert.equal((await move("one@example.com", "booth", "upload")).status, 200);
  const song = await upload("NYE Take.mp3");
  assert.match(song.code, /^TBZ\d+$/);
  assert.equal(song.tagged, true);
  const entered = await B(song.code, "enter", { email: "one@example.com" });
  assert.equal(entered.status, 200, entered.text);
  assert.ok(entered.body.audio_url, "their song plays");
  const c = cleanContest(entered.body.contest);
  assert.equal(c.night, "nye", "the page is told there is no contest");
  assert.equal(c.you.can_manage, true);
  for (const [what, body] of [["contest", { enter: true, agree: true }], ["title", { title: "x" }], ["vote", { opt_in: true }]]) {
    const res = await B(song.code, what, { email: "one@example.com", ...body });
    assert.deepEqual([res.status, res.body.error], [404, "contest_off"], what);
  }
  assert.equal((await B(song.code, "public", { email: "one@example.com", public: true })).status, 200, "Share still works");
  _resetStateMemo();
  assert.ok(!(await call(state.onRequest, env, { path: "/api/state" })).text.includes("NYE Take"), "nothing new reaches the vote");
  assert.equal((await post("team/window", { starts_at: "2027-01-01T00:00:00Z", ends_at: "2027-01-02T00:00:00Z" }, { token })).body.error, "contest_off", "the vote cannot be reopened");
  assert.equal((await post(`team/songs/${song.code}/pull`, { pulled: true }, { token })).body.error, "contest_off");
});

test("no NYE words say vote, contest, prize or entry, and none names a December partner", () => {
  const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
  const text = (html) => html.replace(/<!--[\s\S]*?-->/g, " ").replace(/(https:\/\/)?voting\.topbarz\.com/g, " "); // the site's own address
  const all = {
    "nye.html": text(read("public/nye.html")), "nye-terms.html": text(read("public/nye-terms.html")),
    "the sign-up": JSON.stringify({ ...JOIN, ...NYE_JOIN, beatsButton: "", beatsUrl: "" }),
    "the song page": JSON.stringify(NYE_TRACK), "the team page": JSON.stringify(NYE_TEAM),
    "the privacy note": JSON.stringify(NYE_PRIVACY), "the words editor": JSON.stringify(NYE_WORDS),
  };
  for (const [where, s] of Object.entries(all)) {
    assert.doesNotMatch(s, /\b(vote[sd]?|voting|voters?|contest|prize|entry|entries|winner)\b|dick|blitz|flow ?music|christmas|culturecon/i, where);
  }
  assert.match(all["nye-terms.html"], /You own your song/);
  assert.match(all["nye-terms.html"], /Top Barz marketing/);
  assert.match(all["nye-terms.html"], /nonexclusive, worldwide, royalty-free/);
  assert.match(all["nye-terms.html"], /I am 18 or older\. I have read and agree to the Top Barz guest recording terms/);
  // The words that replace a December line are the ones the pages use.
  assert.ok(!NYE_WORDS.some((w) => w.name === "beatsButton"));
  assert.match(NYE_WORDS.find((w) => w.name === "placeDone").shipped, /hear it and download it\.$/);
  assert.ok(TRACK.youreOn.includes("contest") && !NYE_TRACK.youreOn.includes("contest") && TEAM.songsIntro !== NYE_TEAM.songsIntro);
});

test("old links: a song on the December page is linked at /holiday-party", () => {
  assert.equal(trackLink("https://voting.topbarz.com", "bria", "/holiday-party"), "https://voting.topbarz.com/holiday-party#bria");
  assert.equal(trackLink("https://voting.topbarz.com", "bria", "/"), "https://voting.topbarz.com/#bria");
  assert.match(fs.readFileSync(path.join(ROOT, "public/js/nye.js"), "utf8"), /location\.replace\(`\/holiday-party\$\{location\.hash\}`\)/);
});

test("the December close stops nothing for tonight's team: a song can still be re-pointed", async () => {
  const late = { ...env, VOTING_ENDS_AT: "2020-06-01T00:00:00Z" };
  assert.equal((await post("join", person("Nia Fix", "nia.fix@example.com"))).status, 201);
  const nia = await guestRow("nia.fix@example.com");
  const { code } = await upload("Fix Me.mp3");
  const fixed = await post(`team/songs/${code}/people`, { guest_ids: [nia.id], note: "wrong sign-up" }, { token, e: late });
  assert.equal(fixed.status, 200, fixed.text);
  assert.equal(fixed.body.song.people, 1);
});

test("the team invite names tonight, not the Christmas party", () => {
  const night = teamInviteEmail("123456", "https://voting.topbarz.com", true);
  for (const body of [night.text, night.html]) {
    assert.match(body, /New Year's Eve at Dumbo House/);
    assert.doesNotMatch(body, /Christmas/);
  }
  assert.match(teamInviteEmail("123456", "https://voting.topbarz.com").text, /Christmas party/);
});
