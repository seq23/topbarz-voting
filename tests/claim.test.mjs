// Record first, claim the song later (Scooter, 31 Dec 2026), against a real local D1 and R2.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import * as booth from "../functions/api/booth/[[path]].js";
import * as party from "../functions/api/party/[[path]].js";
import { NYE_TERMS_VERSION } from "../functions/_lib/party.js";
import { songsCsv } from "../functions/_lib/party-export.js";
import { signTeamToken } from "../functions/_lib/team.js";
import { call, freshIp, makeEnv } from "./helpers.mjs";

let env, dispose, token;
before(async () => {
  ({ env, dispose } = await makeEnv({ HOLIDAY_EVENT: "on", PARTY_EVENT: "nye", CLAIM_FIRST: "on" }));
  const row = await env.DB.prepare("INSERT INTO team_members (email, added_at, words_editor) VALUES ('lead@example.com', ?1, 1) RETURNING id").bind(Date.now()).first();
  token = await signTeamToken(env, row.id, Math.floor(Date.now() / 1000));
});
after(async () => { await dispose(); });

const API = (path, body, { e = env, ip = freshIp(), ...o } = {}) => call(booth.onRequest, e, { method: "POST", path: `/api/booth/${path}`, body, ip, params: { path: path.split("/") }, ...o });
const lookup = (code, o) => API("claim/lookup", { code }, o);
const claim = (code, name, email, { agree = true, ...o } = {}) => API(`tracks/${code}/claim`, { name, email, agree_terms: agree }, o);
const enter = (code, email, o) => API(`tracks/${code}/enter`, { email }, o);
const count = async (sql, ...binds) => (await env.DB.prepare(sql).bind(...binds).first()).n;
const peopleOn = (code) => count("SELECT COUNT(*) AS n FROM booth_people p JOIN booth_tracks b ON b.id = p.track_id WHERE b.code = ?1", code);

async function upload(e = env) {
  const shown = (await call(booth.onRequest, e, { path: "/api/booth/sessions", params: { path: ["sessions"] } })).body.next?.key ?? "none";
  const headers = new Headers({ "cf-connecting-ip": freshIp(), "x-file-name": "Test Claim.mp3", "content-type": "audio/mpeg", "content-length": "1024", "x-party-take": String(shown), authorization: `Bearer ${token}` });
  const res = await booth.onRequest({ request: new Request("https://voting.test/api/booth/tracks", { method: "POST", headers, body: new Uint8Array(1024).fill(7) }), env: e, params: { path: ["tracks"] }, waitUntil: () => {} });
  return (await res.json()).code;
}

test("a song uploaded with nobody on it gets 12 random digits; with the switch off it gets TBZ<n> and nothing can be claimed", async () => {
  const off = { ...env, CLAIM_FIRST: "off" };
  const a = await upload(), b = await upload();
  assert.match(a, /^\d{12}$/);
  assert.match(b, /^\d{12}$/);
  assert.notEqual(a, b);
  const old = await upload(off);
  assert.match(old, /^TBZ\d+$/);
  for (const code of [a, old]) {
    const l = await lookup(code, { e: off });
    assert.equal(l.status, 200);
    assert.deepEqual(l.body, { state: "email" }, "off, no song asks to be claimed");
    assert.equal((await claim(code, "Mallory", "mallory@example.com", { e: off })).body.error, "claim_off");
  }
  // Not the NYE night: the NYE terms are not the ones to record, so no claim.
  const { PARTY_EVENT: _nye, ...december } = env;
  assert.equal((await claim(a, "Mallory", "mallory@example.com", { e: december })).body.error, "claim_off");
  assert.equal(await peopleOn(a), 0);
});

test("claim: terms ticked, then the claimer hears, downloads and shares with no emailed code; friends claim the same code; the same email again changes nothing", async () => {
  const code = await upload();
  assert.deepEqual((await lookup(code)).body, { state: "open" });
  for (const agree of [false, "yes", 1, null]) {
    const r = await claim(code, "Ava", "ava@example.com", { agree });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, "terms_required");
  }
  assert.equal((await claim(code, "  ", "ava@example.com")).body.error, "name_required");
  assert.equal((await claim(code, "Ava", "not-an-email")).body.error, "bad_email");
  assert.equal(await peopleOn(code), 0);

  const voters = await count("SELECT COUNT(*) AS n FROM voters");
  const ava = await claim(code, "Ava Walker", "Ava@Example.com");
  assert.equal(ava.status, 200, ava.text);
  assert.equal(ava.body.locked, false);
  assert.equal(ava.body.you.email, "ava@example.com");
  assert.equal(ava.body.you.verified, true);
  assert.equal(ava.body.contest.you.can_manage, true);
  assert.match(ava.body.download_url, /^\/media\/booth\//);
  assert.equal(await count("SELECT COUNT(*) AS n FROM voters"), voters, "no emailed code");
  const row = await env.DB.prepare("SELECT claim_name, claim_terms_at, claim_terms_version FROM booth_people WHERE email = 'ava@example.com'").first();
  assert.equal(row.claim_name, "Ava Walker");
  assert.ok(row.claim_terms_at > 0);
  assert.equal(row.claim_terms_version, NYE_TERMS_VERSION);
  assert.equal((await API(`tracks/${code}/public`, { email: "ava@example.com", public: true })).status, 200, "shares");

  const bo = await claim(code, "Bo Reed", "bo@example.com");
  assert.equal(bo.status, 200);
  assert.deepEqual(bo.body.contest.access, ["Ava", "Bo"]);
  assert.ok(!bo.text.includes("ava@example.com"), "nobody else's email");

  for (const email of ["ava@example.com", "ava+again@example.com"]) {
    const again = await claim(code, "Someone Else", email);
    assert.equal(again.status, 200);
    assert.equal(again.body.you.email, "ava@example.com");
  }
  assert.equal(await peopleOn(code), 2);
  assert.equal(await count("SELECT COUNT(*) AS n FROM booth_people WHERE claim_name = 'Someone Else'"), 0);
  assert.equal((await enter(code, "bo@example.com")).body.locked, false, "gets back in with code + email");
  assert.equal((await enter(code, "stranger@example.com")).body.locked, true, "the code alone adds nobody");
  assert.equal(await peopleOn(code), 2);
  assert.deepEqual((await lookup(code)).body, { state: "open" }, "the lookup says nothing about who is on it");
  assert.deepEqual((await API("claim/lookup", { code, email: "Bo@Example.com" })).body, { state: "email", claim: true }, "coming back, they are not asked to claim again, and the page can offer a friend the claim");
  assert.deepEqual((await API("claim/lookup", { code, email: "new@example.com" })).body, { state: "open" }, "a friend still gets the claim step");
});

test("ten people at most", async () => {
  const code = await upload();
  for (let i = 0; i < 10; i++) assert.equal((await claim(code, `P${i}`, `p${i}@example.com`)).status, 200);
  const eleventh = await claim(code, "Late", "late@example.com");
  assert.equal(eleventh.status, 409);
  assert.equal(eleventh.body.error, "song_full");
  assert.equal(await peopleOn(code), 10);
});

test("a TBZ song, an old 4-digit song and a song with /join or team people cannot be claimed", async () => {
  const tbz = await upload({ ...env, CLAIM_FIRST: "off" });
  const line = await upload();
  const { id } = await env.DB.prepare("SELECT id FROM booth_tracks WHERE code = ?1").bind(line).first();
  await env.DB.prepare("INSERT INTO booth_people (track_id, email, attached_at) VALUES (?1, 'lined@example.com', 1)").bind(id).run();
  await env.DB.prepare("INSERT INTO booth_tracks (code, file_name, content_type, size, media_key, uploaded_at) VALUES ('4821', 'Old.mp3', 'audio/mpeg', 1, 'booth/4821-x.mp3', 1)").run();
  for (const code of [tbz, line, "4821"]) {
    const had = await peopleOn(code);
    assert.deepEqual((await lookup(code)).body, { state: "email" }, code);
    const r = await claim(code, "Mallory", "mallory@example.com");
    assert.equal(r.status, 409, code);
    assert.equal(r.body.error, "not_claimable");
    assert.equal(await peopleOn(code), had);
  }
});

test("guessing: wrong codes are counted (5 a minute), a blocked connection learns nothing even with a right code, and right codes cost nothing", async () => {
  const code = await upload();
  const wifi = freshIp();
  for (let i = 0; i < 12; i++) assert.equal((await lookup(code, { ip: wifi })).status, 200, "friends on one Wi-Fi");
  const ip = "198.51.100.77";
  for (let i = 0; i < 5; i++) assert.equal((await lookup("123412341234", { ip })).status, 404);
  assert.equal((await lookup("123412341234", { ip })).status, 429);
  assert.equal((await lookup(code, { ip })).status, 429);
  assert.equal((await claim(code, "Mallory", "mallory@example.com", { ip })).status, 429);
  assert.equal(await peopleOn(code), 0);
});

test("the team sees claimed songs and who claimed them; changing who is on one keeps the claimers", async () => {
  const code = await upload();
  await claim(code, "Cy Claim", "cy@example.com");
  const P = (path, o = {}) => call(party.onRequest, env, { path: `/api/party/${path}`, params: { path: path.split("/") }, token, ip: freshIp(), ...o });
  const song = (await P("team/songs")).body.songs.find((s) => s.code === code);
  assert.deepEqual(song.members.map((m) => m.name), ["Cy Claim"]);
  const log = await call(booth.onRequest, env, { path: "/api/booth/tracks", params: { path: ["tracks"] }, token, ip: freshIp() });
  assert.deepEqual(log.body.tracks.find((t) => t.code === code).names, ["Cy"]);
  const csv = await (await songsCsv(env)).text();
  assert.ok(csv.split("\r\n").find((r) => r.includes(code)).includes("Cy Claim <cy@example.com>"), csv);
  const moved = await P(`team/songs/${code}/people`, { method: "POST", body: { guest_ids: [], note: "n" } });
  assert.equal(moved.status, 200, moved.text);
  assert.equal(await peopleOn(code), 1);
  assert.deepEqual(moved.body.song.repoints[0].after, ["Cy Claim"]);
});

// A TBZ or old 4-digit code is guessable, so trying emails against it through the claim route must run
// into the same limit as /enter; a song that can be claimed still costs friends on one Wi-Fi nothing.
test("guessing emails: asking to claim a song that cannot be claimed costs a try (5 a minute); claiming an open one does not", async () => {
  const tbz = await upload({ ...env, CLAIM_FIRST: "off" });
  const ip = "198.51.100.91";
  for (let i = 0; i < 5; i++) assert.equal((await claim(tbz, "Mallory", `guess${i}@example.com`, { ip })).status, 409);
  assert.equal((await claim(tbz, "Mallory", "guess5@example.com", { ip })).status, 429);
  const open = await upload();
  const wifi = freshIp();
  for (let i = 0; i < 8; i++) assert.equal((await claim(open, `F${i}`, `f${i}@example.com`, { ip: wifi })).status, 200);
});
