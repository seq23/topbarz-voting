// The vote's email codes and the confirmed-votes CSV (Scooter, 13 Dec 2026: "investigate what's
// stopping the code from sending ... Please keep email verification required" and "a staff-only CSV
// of verified votes ... one row per active, email-confirmed vote: track ID, vote timestamp, an internal
// voter ID ... and self-reported city ... Leave out names, emails, phone numbers, votes that were undone
// or never confirmed"). Against a real local D1; Resend and DNS are stubs.
import assert from "node:assert/strict";
import fs from "node:fs";
import { after, before, beforeEach, test } from "node:test";
import * as likes from "../functions/api/likes.js";
import * as me from "../functions/api/me.js";
import * as party from "../functions/api/party/[[path]].js";
import * as voters from "../functions/api/voters.js";
import * as verify from "../functions/api/voters/verify.js";
import * as confirm from "../functions/api/voters/confirm.js";
import { voterSendBudget } from "../functions/_lib/config.js";
import { VOTERS_HEADER, VOTES_HEADER, voteRows, votesSql } from "../functions/_lib/party-export.js";
import { buildState } from "../functions/_lib/state.js";
import { signTeamToken } from "../functions/_lib/team.js";
import { signVoterToken } from "../functions/_lib/token.js";
import { showConfirm } from "../public/js/logic.js";
import { call, freshIp, makeEnv } from "./helpers.mjs";
import { TOKEN_RE, VERIFY_ENV, stubMail } from "./verify-helpers.mjs";

let env, dispose;
before(async () => { ({ env, dispose } = await makeEnv({ ...VERIFY_ENV, HOLIDAY_EVENT: "on" })); });
after(() => dispose());
beforeEach(async () => { await env.DB.prepare("DELETE FROM email_sends").run(); });

const nowS = () => Math.floor(Date.now() / 1000);
const gate = (email, e = env) => call(voters.onRequest, e, { method: "POST", path: "/api/voters", body: { name: "Jane Doe", email, city: "Atlanta" }, ip: freshIp() });
const check = (email, code) => call(verify.onRequest, env, { method: "POST", path: "/api/voters/verify", body: { email, code }, ip: freshIp() });
const row = (email) => env.DB.prepare("SELECT id, verified, unverified_reason FROM voters WHERE email = ?1").bind(email).first();
async function spendBudget() {
  await env.DB.prepare("INSERT OR IGNORE INTO voters (name, email, email_key, city, created_at) VALUES ('Filler', 'filler@example.com', 'filler@example.com', 'X', '2026-10-01T00:00:00.000Z')").run();
  const id = (await row("filler@example.com")).id;
  for (let i = 0; i < voterSendBudget(env); i++) await env.DB.prepare("INSERT INTO email_sends (voter_id, sent_at) VALUES (?1, ?2)").bind(id, nowS() - 3600).run();
}
let songN = 0;
async function partySong({ active = 1, party: isParty = true } = {}) {
  const n = ++songN;
  const iso = new Date().toISOString();
  const t = await env.DB.prepare("INSERT INTO tracks (slug, label, source_name, audio_key, sort, active, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7) RETURNING id, slug")
    .bind(`song-${n}`, `Song ${n}`, isParty ? `booth:${1000 + n}` : `Jane Doe ${n}`, `tracks/song-${n}.mp3`, n, active, iso).first();
  const code = `TBZ${900 + n}`;
  if (isParty) await env.DB.prepare("INSERT INTO booth_tracks (code, file_name, media_key, uploaded_at, vote_track_id) VALUES (?1, ?2, ?3, ?4, ?5)").bind(code, `take-${n}.wav`, `booth/${n}.wav`, Date.now(), t.id).run();
  return { ...t, code };
}
async function voter(email, { verified = 1, verifiedAt = "2026-12-13T18:00:00.000Z", flagged = 0, city = "Memphis", reason = null } = {}) {
  return (await env.DB.prepare("INSERT INTO voters (name, email, email_key, city, created_at, verified, verified_at, flagged, unverified_reason) VALUES ('Private Person', ?1, ?1, ?2, '2026-12-13T17:30:00.000Z', ?3, ?4, ?5, ?6) RETURNING id")
    .bind(email, city, verified, verified ? verifiedAt : null, flagged, verified ? null : reason ?? "mail_budget").first()).id;
}
let tick = 0;
const event = (voterId, trackId, action) => env.DB.prepare("INSERT INTO like_events (voter_id, track_id, action, created_at) VALUES (?1, ?2, ?3, ?4)")
  .bind(voterId, trackId, action, new Date(Date.parse("2026-12-13T19:00:00Z") + 1000 * ++tick).toISOString()).run();
async function teamToken() {
  const m = await env.DB.prepare("INSERT INTO team_members (email, added_at) VALUES ('crew@example.com', ?1) ON CONFLICT (email) DO UPDATE SET removed_at = NULL RETURNING id").bind(Date.now()).first();
  return signTeamToken(env, m.id, nowS());
}
const P = (p) => ({ path: p.split("/").filter(Boolean) });
const getCsv = (token) => call(party.onRequest, env, { path: "/api/party/team/export/votes.csv", token, params: P("team/export/votes.csv") });
const parseCsv = (text) => text.replace(/^﻿/, "").trim().split("\r\n").map((l) => [...l.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1].replace(/""/g, '"')));

test("party on: no code, no way in — budget spent or mail down answers 503 code_unavailable, never a token", async (t) => {
  const mail = stubMail(t);
  await spendBudget();
  const res = await gate("new.voter@example.com");
  assert.deepEqual([res.status, res.body.error], [503, "code_unavailable"], res.text);
  assert.ok(!TOKEN_RE.test(res.text), "no token");
  assert.deepEqual({ ...(await row("new.voter@example.com")) }, { id: (await row("new.voter@example.com")).id, verified: 0, unverified_reason: "pending" }, "still pending: never let in");
  assert.equal(mail.attempts.length, 0, "nothing sent past the budget");
  for (const [why, resend] of [["429", () => new Response("{}", { status: 429 })], ["500", () => new Response("{}", { status: 500 })], ["network", () => { throw new TypeError("fetch failed"); }]]) {
    await env.DB.prepare("DELETE FROM email_sends").run();
    mail.resend = resend;
    const down = await gate(`down.${why}@example.com`);
    assert.deepEqual([down.status, down.body.error], [503, "code_unavailable"], why);
    assert.ok(!TOKEN_RE.test(down.text), `${why}: no token`);
  }
  // Party off, the same spent budget still lets a new voter in (the CultureCon rule is unchanged).
  await env.DB.prepare("DELETE FROM email_sends").run();
  mail.resend = () => new Response('{"id":"stub"}', { status: 200 });
  await spendBudget();
  const off = await gate("off.party@example.com", { ...env, HOLIDAY_EVENT: "off" });
  assert.deepEqual([off.status, off.body.verification, off.body.reason], [200, "skipped", "mail_budget"]);
});

test("with room in the budget, a voter gets the code, enters it, and their like counts", async (t) => {
  const mail = stubMail(t);
  const song = await partySong();
  const sent = await gate("fresh.voter@example.com");
  assert.deepEqual([sent.status, sent.body.verification, sent.body.sent], [200, "code_sent", true]);
  assert.equal(mail.sent.at(-1).to, "fresh.voter@example.com");
  const ok = await check("fresh.voter@example.com", mail.sent.at(-1).code);
  assert.equal(ok.body.verification, "verified");
  const liked = await call(likes.onRequest, env, { method: "POST", path: "/api/likes", token: ok.body.token, body: { track: song.slug, liked: true }, ip: freshIp() });
  assert.deepEqual([liked.status, liked.body.likes], [200, 1], "counted at once");
});

test("a voter let in unconfirmed: /api/me says so, their likes wait, and confirming makes them count", async (t) => {
  const mail = stubMail(t);
  const song = await partySong();
  const id = await voter("earlier.voter@example.com", { verified: 0, reason: "mail_budget" });
  const token = await signVoterToken(env, id);
  const liked = await call(likes.onRequest, env, { method: "POST", path: "/api/likes", token, body: { track: song.slug, liked: true }, ip: freshIp() });
  assert.deepEqual([liked.status, liked.body.likes], [200, 0], "kept, not counted yet");
  const before = await call(me.onRequest, env, { path: "/api/me", token });
  assert.deepEqual([before.body.confirmed, before.body.liked], [false, [song.slug]]);
  assert.ok(!before.text.includes("@"), "no email in /api/me");

  // The banner opens the gate: the same email gets a code (never let in again without one).
  const sent = await gate("earlier.voter@example.com");
  assert.deepEqual([sent.body.verification, sent.body.sent], ["code_sent", true], sent.text);
  const ok = await check("earlier.voter@example.com", mail.sent.at(-1).code);
  assert.equal(ok.status, 200);
  const after = await call(me.onRequest, env, { path: "/api/me", token: ok.body.token });
  assert.equal(after.body.confirmed, true);
  const state = await buildState(env);
  assert.equal(state.tracks.find((s) => s.slug === song.slug).likes, 1, "the earlier like now counts");
});

test("one tap: /api/voters/confirm sends the code to the email ON FILE for the token, never one in the body, and shows none", async (t) => {
  const mail = stubMail(t);
  const song = await partySong();
  const id = await voter("on.file@example.com", { verified: 0, reason: "mail_budget" });
  const token = await signVoterToken(env, id);
  const liked = await call(likes.onRequest, env, { method: "POST", path: "/api/likes", token, body: { track: song.slug, liked: true }, ip: freshIp() });
  assert.deepEqual([liked.status, liked.body.likes], [200, 0], "kept, not counted yet");
  const tap = (tok, body) => call(confirm.onRequest, env, { method: "POST", path: "/api/voters/confirm", token: tok, body, ip: freshIp() });

  for (const bad of [undefined, "v1.forged.token"]) {
    const refused = await tap(bad);
    assert.deepEqual([refused.status, refused.body.error], [401, "invalid_token"]);
  }
  assert.equal(mail.attempts.length, 0, "nothing sent without a voter token");

  // A typed email in the body is ignored: the code goes to the voter's own address only.
  const sent = await tap(token, { email: "someone.else@example.com" });
  assert.deepEqual([sent.status, sent.body.verification, sent.body.sent], [200, "code_sent", true], sent.text);
  assert.deepEqual(mail.sent.map((m) => m.to), ["on.file@example.com"]);
  assert.ok(!sent.text.includes("@") && !/on\.file|o\*+/i.test(sent.text), "no email, not even masked, in the answer");
  assert.ok(!TOKEN_RE.test(sent.text), "sending a code is never a token");

  // Tapping again inside a minute: the code already sent is still good, nothing new goes out.
  const again = await tap(token);
  assert.deepEqual([again.body.verification, again.body.sent], ["code_sent", false]);
  assert.equal(mail.sent.length, 1);

  // A wrong code by token is a try used; the right code by token confirms, with no email typed.
  const wrong = await call(verify.onRequest, env, { method: "POST", path: "/api/voters/verify", token, body: { code: String((Number(mail.sent[0].code) + 1) % 1e6).padStart(6, "0") }, ip: freshIp() });
  assert.deepEqual([wrong.status, wrong.body.error], [400, "wrong_code"]);
  const forged = await call(verify.onRequest, env, { method: "POST", path: "/api/voters/verify", token: "v1.forged.token", body: { code: mail.sent[0].code }, ip: freshIp() });
  assert.equal(forged.status, 401, "a forged token confirms nothing");
  const ok = await call(verify.onRequest, env, { method: "POST", path: "/api/voters/verify", token, body: { code: mail.sent[0].code }, ip: freshIp() });
  assert.deepEqual([ok.status, ok.body.verification], [200, "verified"], ok.text);
  assert.ok(!ok.text.includes("@"), "no email in the answer");
  assert.equal((await row("on.file@example.com")).verified, 1);
  const state = await buildState(env);
  assert.equal(state.tracks.find((s) => s.slug === song.slug).likes, 1, "the earlier like now counts");

  // Already confirmed: nothing is sent.
  const done = await tap(token);
  assert.deepEqual([done.status, done.body.verification], [200, "confirmed"]);
  assert.equal(mail.sent.length, 1);
});

test("one tap keeps the limits: spent budget or mail down is 503 code_unavailable, the hourly cap is 429", async (t) => {
  const mail = stubMail(t);
  const tap = (tok) => call(confirm.onRequest, env, { method: "POST", path: "/api/voters/confirm", token: tok, ip: freshIp() });
  const token = await signVoterToken(env, await voter("limits.tap@example.com", { verified: 0, reason: "mail_budget" }));
  await spendBudget();
  const spent = await tap(token);
  assert.deepEqual([spent.status, spent.body.error], [503, "code_unavailable"]);
  assert.equal(mail.attempts.length, 0);
  await env.DB.prepare("DELETE FROM email_sends").run();
  mail.resend = () => new Response("{}", { status: 500 });
  const down = await tap(token);
  assert.deepEqual([down.status, down.body.error], [503, "code_unavailable"]);
  assert.ok(!TOKEN_RE.test(down.text));
  // Three sends in the hour already (past the cooldown): the fourth is refused.
  await env.DB.prepare("DELETE FROM email_sends").run();
  mail.resend = () => new Response('{"id":"stub"}', { status: 200 });
  const id = (await row("limits.tap@example.com")).id;
  for (const ago of [3000, 2000, 1000]) await env.DB.prepare("INSERT INTO email_sends (voter_id, sent_at) VALUES (?1, ?2)").bind(id, nowS() - ago).run();
  const capped = await tap(token);
  assert.deepEqual([capped.status, capped.body.error], [429, "code_limit"]);
});

test("the confirm line shows only for a signed-in, known-unconfirmed voter during the party, with codes on and voting open", () => {
  const yes = { holiday: true, signedIn: true, meLoaded: true, confirmed: false, codesOn: true, closed: false };
  assert.equal(showConfirm(yes), true);
  for (const [k, v] of [["holiday", false], ["signedIn", false], ["meLoaded", false], ["confirmed", true], ["confirmed", null], ["codesOn", false], ["closed", true]]) {
    assert.equal(showConfirm({ ...yes, [k]: v }), false, `${k}: ${v}`);
  }
});

test("outside the party the confirm line shows for a voter whose likes wait for the code, and for nobody else", () => {
  const off = { holiday: false, signedIn: true, meLoaded: true, confirmed: false, codesOn: true, closed: false };
  assert.equal(showConfirm({ ...off, held: true }), true);
  assert.equal(showConfirm({ ...off, held: false }), false);
  assert.equal(showConfirm({ ...off, held: true, confirmed: true }), false);
  // The page hands the server's answer to the line, from /api/me and from the gate.
  const app = fs.readFileSync(new URL("../public/js/app.js", import.meta.url), "utf8");
  assert.match(app, /showConfirm\(\{ holiday: app\.holiday, held: app\.held,/);
  assert.match(app, /app\.held = data\.held === true;/);
  assert.match(app, /app\.held = response\.verification === "skipped";/);
});

test("confirmed-votes CSV: team only; one row per standing, confirmed vote; no personal data; adds up to the page", async () => {
  await env.DB.prepare("DELETE FROM like_events").run();
  await env.DB.prepare("UPDATE tracks SET active = 0").run();
  const end = "2026-12-18T07:59:00.000Z";
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('party_voting_ends_at', ?1)").bind(end).run();
  const s1 = await partySong(), s2 = await partySong();
  const withdrawn = await partySong({ active: 0 });
  const culturecon = await partySong({ party: false });
  const a = await voter("a@example.com", { city: "Memphis" });
  const b = await voter("b@example.com", { city: "=HYPERLINK(\"x\")" });
  const undone = await voter("c@example.com");
  const unconfirmed = await voter("d@example.com", { verified: 0 });
  const flagged = await voter("e@example.com", { flagged: 1 });
  const late = await voter("f@example.com", { verifiedAt: "2026-12-18T08:30:00.000Z" });
  await event(a, s1.id, "like"); await event(a, s2.id, "like");
  await event(b, s1.id, "like"); await event(b, s1.id, "unlike"); await event(b, s1.id, "like"); // undone, then back: one row
  await event(undone, s1.id, "like"); await event(undone, s1.id, "unlike");
  await event(unconfirmed, s1.id, "like");
  await event(flagged, s1.id, "like");
  await event(late, s2.id, "like");
  await event(a, withdrawn.id, "like");
  await event(a, culturecon.id, "like");

  for (const token of [undefined, "v1.forged.token", await signVoterToken(env, a)]) {
    const refused = await getCsv(token);
    assert.equal(refused.status, 401, "team only");
    assert.ok(!refused.text.includes("example.com"));
  }
  const res = await getCsv(await teamToken());
  assert.equal(res.status, 200, res.text);
  assert.match(res.headers.get("content-type"), /^text\/csv/);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.match(res.headers.get("content-disposition"), /attachment; filename="topbarz-confirmed-votes-/);
  const [header, ...rows] = parseCsv(res.text);
  assert.deepEqual(header, VOTES_HEADER);
  assert.deepEqual(header, ["track_id", "song_code", "vote_time_utc", "voter_id", "city"]);
  const got = rows.map(([track, code, , voterId, city]) => [Number(track), code, Number(voterId), city]).sort();
  assert.deepEqual(got, [
    [s1.id, s1.code, a, "Memphis"],
    [s1.id, s1.code, b, "'=HYPERLINK(\"x\")"],
    [s2.id, s2.code, a, "Memphis"],
  ].sort(), "undone, unconfirmed, flagged, confirmed-after-close, withdrawn and non-party votes are out");
  for (const [, , time] of rows) assert.ok(Number.isFinite(Date.parse(time)) && time.endsWith("Z"), `a UTC time: ${time}`);
  const bRow = rows.find((r) => Number(r[3]) === b);
  assert.equal(bRow[2], (await env.DB.prepare("SELECT MAX(created_at) AS t FROM like_events WHERE voter_id = ?1 AND track_id = ?2").bind(b, s1.id).first()).t, "the time of the like now standing");
  assert.ok(!/@|Private|Person|phone/i.test(res.text), "no emails, names or phones");

  // Each song's rows are exactly the likes the voting page shows.
  const state = await buildState(env);
  const shown = Object.fromEntries(state.tracks.map((s) => [s.slug, s.likes]));
  assert.deepEqual(shown, { [s1.slug]: 2, [s2.slug]: 1 });
  assert.equal(rows.filter((r) => Number(r[0]) === s1.id).length, shown[s1.slug]);
  assert.equal(rows.filter((r) => Number(r[0]) === s2.id).length, shown[s2.slug]);

  // The script's file comes from the same query.
  const viaScript = (await env.DB.prepare(votesSql({ HOLIDAY_EVENT: "on" }, Date.parse(end))).all()).results;
  assert.equal(voteRows(viaScript).length, 3);
  await env.DB.prepare("DELETE FROM settings WHERE key = 'party_voting_ends_at'").run();
});

// The voters (Scooter, 20 Dec 2026: "the full list of everyone who voted ... one row per person ...
// name, email, city, and whether they checked the box to get Top Barz updates ... keep the contact
// details in the backend and don't publish anything").
test("voters CSV: team only; one row per person who liked a holiday song; name, email, city, opt-in, counted", async () => {
  await env.DB.prepare("DELETE FROM like_events").run();
  const end = "2026-12-18T07:59:00.000Z";
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('party_voting_ends_at', ?1)").bind(end).run();
  const s1 = await partySong(), s2 = await partySong();
  const culturecon = await partySong({ party: false });
  const yes = await voter("v1@example.com", { city: "Memphis" });
  const undone = await voter("v2@example.com", { city: "Atlanta" });
  const pending = await voter("v3@example.com", { verified: 0 });
  const octoberOnly = await voter("v4@example.com");
  await env.DB.prepare("UPDATE voters SET marketing_opt_in = 1 WHERE id = ?1").bind(yes).run();
  await event(yes, s1.id, "like"); await event(yes, s2.id, "like"); await event(yes, s1.id, "unlike");
  await event(undone, s2.id, "like"); await event(undone, s2.id, "unlike");
  await event(pending, s1.id, "like");
  await event(octoberOnly, culturecon.id, "like");

  const get = (token) => call(party.onRequest, env, { path: "/api/party/team/export/voters.csv", token, params: P("team/export/voters.csv") });
  for (const token of [undefined, "v1.forged.token", await signVoterToken(env, yes)]) {
    const refused = await get(token);
    assert.equal(refused.status, 401, "team only");
    assert.ok(!refused.text.includes("example.com"), "no email to anyone not on the team");
  }
  const res = await get(await teamToken());
  assert.equal(res.status, 200, res.text);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.match(res.headers.get("content-disposition"), /attachment; filename="topbarz-voters-/);
  const [header, ...rows] = parseCsv(res.text);
  assert.deepEqual(header, VOTERS_HEADER);
  assert.deepEqual(rows.map((r) => r.slice(0, 5)), [
    ["Private Person", "v1@example.com", "Memphis", "yes", "yes"],
    ["Private Person", "v2@example.com", "Atlanta", "no", "yes"],
    ["Private Person", "v3@example.com", "Memphis", "no", "no"],
  ], "one row each, first vote first; a CultureCon-only voter is not in the holiday list");
  for (const r of rows) assert.ok(r[5].endsWith("Z"), "first vote in UTC");
  await env.DB.prepare("DELETE FROM settings WHERE key = 'party_voting_ends_at'").run();
});
