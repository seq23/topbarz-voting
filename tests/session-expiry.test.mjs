// The voter's sign-in ends (review note 3 on #28, 9 Dec 2026): a phone handed round a bar must not vote,
// or change a song, as its last owner once the night is over. 12 hours, or the end of voting if sooner.
// The clock is mocked (node:test mock.timers, Date only), so every route reads the mocked time.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { after, before, mock, test } from "node:test";
import * as likes from "../functions/api/likes.js";
import * as me from "../functions/api/me.js";
import * as voters from "../functions/api/voters.js";
import { VOTER_SESSION } from "../functions/_lib/config.js";
import { sessionExpiresAtMs, signVoterToken, verifyVoterToken } from "../functions/_lib/token.js";
import { voterTokenEndsMs, voterTokenLive } from "../public/js/logic.js";
import { SECRET, addTrack, call, freshIp, makeEnv, signUp } from "./helpers.mjs";

const HOUR = 3600 * 1000;
const T0 = Date.parse("2026-12-13T21:00:00Z"); // the party night, 1 PM Pacific
let env, dispose;
before(async () => { ({ env, dispose } = await makeEnv()); await addTrack(env, "brian"); });
after(() => dispose());

// Runs `fn` with the wall clock at T0; `at(ms)` moves it.
async function onTheClock(fn) {
  mock.timers.enable({ apis: ["Date"], now: T0 });
  try { return await fn((ms) => mock.timers.setTime(ms)); } finally { mock.timers.reset(); }
}
const meWith = (e, token) => call(me.onRequest, e, { method: "GET", path: "/api/me", token, ip: freshIp() });
const like = (e, token) => call(likes.onRequest, e, { method: "POST", path: "/api/likes", body: { track: "brian", liked: true }, token, ip: freshIp() });

test("a gate sign-in lasts 12 hours: in at 11:59:59, refused at 12:00:00 by /api/me and by a like", () => onTheClock(async (at) => {
  assert.equal(VOTER_SESSION.hours, 12);
  const res = await signUp(env, voters, { email: "night.one@example.com" });
  assert.equal(res.expires_at, new Date(T0 + 12 * HOUR).toISOString(), "the answer says when the sign-in ends");
  assert.equal(voterTokenEndsMs(res.token), T0 + 12 * HOUR, "the page reads the same end from the token");
  assert.equal((await meWith(env, res.token)).status, 200);
  at(T0 + 12 * HOUR - 1000);
  assert.equal((await meWith(env, res.token)).status, 200, "one second before the end it still works");
  assert.equal((await like(env, res.token)).status, 200);
  at(T0 + 12 * HOUR);
  const gone = await meWith(env, res.token);
  assert.deepEqual([gone.status, gone.body.error], [401, "invalid_token"], "at the end the phone is signed out");
  assert.equal((await like(env, res.token)).status, 401, "and a like on it is refused");
  assert.equal(voterTokenLive(res.token, Date.now()), false, "the page agrees it has ended");
}));

test("when voting ends sooner than 12 hours, the sign-in ends with it", () => onTheClock(async (at) => {
  const ends = T0 + 2 * HOUR;
  const soon = { ...env, VOTING_ENDS_AT: new Date(ends).toISOString() };
  const res = await signUp(soon, voters, { email: "night.two@example.com" });
  assert.equal(res.expires_at, new Date(ends).toISOString());
  at(ends - 1000);
  assert.equal(await verifyVoterToken(soon, res.token), (await verifyVoterToken(soon, res.token, T0)));
  assert.notEqual(await verifyVoterToken(soon, res.token), null);
  at(ends);
  assert.equal((await meWith(soon, res.token)).status, 401, "ended with voting, not 12 hours later");
}));

test("after voting has closed a sign-in (a song owner on /track) still gets its 12 hours, never an instant end", () => {
  assert.equal(sessionExpiresAtMs(T0, T0 - HOUR), T0 + 12 * HOUR, "voting closed an hour ago");
  assert.equal(sessionExpiresAtMs(T0, T0), T0 + 12 * HOUR, "voting closes this very millisecond");
  assert.equal(sessionExpiresAtMs(T0, Infinity), T0 + 12 * HOUR, "no end set");
  assert.equal(sessionExpiresAtMs(T0, T0 + 1), T0 + 1, "one millisecond left: that is the end");
});

test("old never-ending tokens and a stretched end are refused, even with a true signature", async () => {
  const { id } = await env.DB.prepare("SELECT id FROM voters WHERE email = 'night.one@example.com'").first();
  const sig = (payload) => createHmac("sha256", SECRET).update(payload).digest("base64url");
  const v1 = `v1.${id}.${sig(`v1.${id}`)}`;
  assert.equal(await verifyVoterToken(env, v1), null, "a v1 token we signed before expiry existed");
  assert.equal((await meWith(env, v1)).status, 401);
  const real = await signVoterToken(env, id, Date.now() + HOUR);
  const [, , exp, s] = real.split(".");
  const stretched = `v2.${id}.${Number(exp) + 365 * 24 * 3600}.${s}`;
  assert.notEqual(await verifyVoterToken(env, real), null, "the real one works");
  assert.equal(await verifyVoterToken(env, stretched), null, "moving the end changes the signature");
  for (const bad of [`v2.${id}.0.${s}`, `v2.${id}.-5.${s}`, `v2.${id}..${s}`, `v2.${id}.${exp}`]) assert.equal(await verifyVoterToken(env, bad), null, bad);
});

test("the phone forgets an ended sign-in on its next read, and its cookie lasts no longer than the token", async () => {
  const store = new Map();
  const cookies = [];
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const jar = new Map(); // a real browser keeps one cookie per name: Max-Age=0 deletes it
  globalThis.document = { get cookie() { return [...jar].map(([k, v]) => `${k}=${v}`).join("; "); }, set cookie(v) { cookies.push(v); const [kv] = v.split(";"); const [k, val] = kv.split("="); if (/Max-Age=0(;|$)/.test(v)) jar.delete(k); else jar.set(k, val); } };
  globalThis.location = { protocol: "https:" };
  try {
    const { loadVoter, saveVoter, VOTER_KEY } = await import("../public/js/api.js");
    const token = await signVoterToken(env, 7, Date.now() + 2 * HOUR);
    saveVoter({ token, first_name: "Jane" });
    const maxAge = Number(/Max-Age=(\d+)/.exec(cookies.at(-1))[1]);
    assert.ok(maxAge > 2 * 3600 - 60 && maxAge <= 2 * 3600, `cookie Max-Age ${maxAge} is the token's two hours`);
    assert.deepEqual(loadVoter(), { token, first_name: "Jane" });
    assert.equal(loadVoter(Date.now() + 2 * HOUR), null, "at the end: signed out");
    assert.equal(store.has(VOTER_KEY), false, "the stored token is removed");
    assert.match(cookies.at(-1), /Max-Age=0/, "and the cookie is cleared");
    const ended = await signVoterToken(env, 7, Date.now() - 1000);
    saveVoter({ token: ended, first_name: "Old" });
    assert.equal(store.has(VOTER_KEY), false, "an ended token is never saved");
    store.set(VOTER_KEY, JSON.stringify({ token: `v1.7.${"a".repeat(43)}`, first_name: "Old" }));
    assert.equal(loadVoter(), null, "an old v1 token is forgotten");
    assert.equal(store.has(VOTER_KEY), false);
  } finally {
    delete globalThis.localStorage; delete globalThis.document; delete globalThis.location;
  }
});

// There is no browser suite (CLAUDE.md, Checks), so the two open pages are read as source: the vote page signs out
// on its next poll once the token has ended, by the server's clock, and /track never sends an ended owner session.
test("an open page signs out on time: the vote page's poll and /track's session read the token's end", async () => {
  const fs = await import("node:fs");
  const src = (p) => fs.readFileSync(new URL(`../public/js/${p}`, import.meta.url), "utf8");
  const app = src("app.js");
  const poll = app.slice(app.indexOf("async function poll()"), app.indexOf("} catch (err) {", app.indexOf("async function poll()")));
  assert.match(poll, /const at = now\(\);\s*if \(app\.voter && at !== null && !voterTokenLive\(app\.voter\.token, at\)\) \{ signOut\(\);/, "poll signs out an ended voter, on the server's clock");
  const track = src("track.js");
  const sessionFor = track.slice(track.indexOf("function sessionFor"), track.indexOf("function rememberSession"));
  assert.match(sessionFor, /voterTokenLive\(s\.token, Date\.now\(\)\) && cleanEmail\(s\.email\) === email \? s\.token : undefined/, "an ended session is never sent");
});

test("outage: when the end of voting cannot be read, the gate gives no token (refused, never an endless session)", async () => {
  const { END_SETTING_SQL } = await import("../functions/_lib/config.js");
  const DB = new Proxy(env.DB, { get(target, prop) {
    if (prop === "prepare") return (sql) => { if (sql === END_SETTING_SQL) return { first: async () => { throw new Error("D1 down"); } }; return target.prepare(sql); };
    const v = target[prop]; return typeof v === "function" ? v.bind(target) : v;
  } });
  const res = await call(voters.onRequest, { ...env, DB }, { method: "POST", path: "/api/voters", ip: freshIp(), body: { name: "Down Night", email: "down.night@example.com", city: "Atlanta" } });
  assert.ok(res.status >= 500, `refused: ${res.status} ${res.text}`);
  assert.equal(res.body?.token, undefined, "no token");
});
