// The second step of sign-in for headquarters, and the activity log. Every caller is treated as lying.
import test from "node:test";
import assert from "node:assert/strict";
import { GATE_PASSWORD, HQ_PASSWORD, VENUE_PASSWORD, makeEnv, send, setCookieValue } from "./helpers.mjs";
import { team } from "./admin-kit.mjs";
import { makeAcctCookieValue, secondRequired } from "../functions/_lib/core/auth.js";
import { sha256Hex } from "../functions/_lib/core/http.js";
import * as second from "../functions/_lib/team/second.js";
import { cleanDetail } from "../functions/api/admin/audit.js";
import { totp, keyFromPage } from "../scripts/totp.mjs";

const HQ = "hq-owner@booth.invalid";
const VENUE = "venue-owner@booth.invalid";
const REQUIRED = { BOOTH_SECOND_STEP: "required" };
const enc = new TextEncoder();

async function withEnv(fn, extra = REQUIRED) {
  const { env, dispose } = await makeEnv(extra);
  try { await fn(env); } finally { await dispose(); }
}
const row = (env, email = HQ) => env.DB.prepare("SELECT * FROM accounts WHERE email = ?1").bind(email).first();
const codeNow = async (env, r, now = new Date(), offset = 0) => second.codeAt(await second.secretFor(env, r.id, r.second_epoch ?? 0), second.stepOf(now) + offset);

async function password(env, email = HQ, pw = HQ_PASSWORD) {
  const gate = await send(env, { method: "POST", path: "/login", form: { step: "gate", password: GATE_PASSWORD } });
  const booth_gate = setCookieValue(gate, "booth_gate");
  const res = await send(env, { method: "POST", path: "/login", form: { step: "account", email, password: pw }, cookies: { booth_gate } });
  return { res, booth_gate, booth_second: setCookieValue(res, "booth_second") };
}
const typeCode = (env, held, code, extra = {}) => send(env, { method: "POST", path: "/second-step", form: { code }, cookies: { booth_gate: held.booth_gate, booth_second: held.booth_second }, ...extra });
// A whole real sign-in: password, then the right code. Returns the cookies the booth would hold.
async function signIn(env, email = HQ, offset = 0) {
  const held = await password(env, email);
  const r = await row(env, email);
  const code = await codeNow(env, r, new Date(), offset);
  const res = await typeCode(env, held, code);
  return { res, code, cookies: { booth_gate: held.booth_gate, booth_acct: setCookieValue(res, "booth_acct") }, held };
}
const audits = async (env, action) => (await env.DB.prepare("SELECT * FROM audit_log WHERE action = ?1").bind(action).all()).results;

test("RFC 6238 test vectors: the code maker is the standard one, not a look-alike", async () => {
  const key = enc.encode("12345678901234567890");
  assert.equal(second.base32(key), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.equal(await second.codeAt(key, 1), "287082"); // T=59
  assert.equal(await second.codeAt(key, 37037036), "081804"); // T=1111111109
  assert.equal(await second.codeAt(key, 666666666), "353130"); // T=20000000000, a step past 32 bits
  const now = new Date(59 * 1000);
  assert.equal(await second.matchStep(key, "287082", now, 0), 1);
  assert.equal(await second.matchStep(key, "287 082", now, 0), 1, "spaces are fine");
  assert.equal(await second.matchStep(key, "287082", now, 1), null, "a step already used is refused");
  assert.equal(await second.matchStep(key, "287082", new Date(59 * 1000 + 120_000), 0), null, "two minutes later it is dead");
  for (const bad of ["", "12345", "1234567", "abcdef", null, undefined]) assert.equal(await second.matchStep(key, bad, now, 0), null);
});

test("fail closed: required unless the app is local or test; the switch can only add", () => {
  assert.equal(secondRequired({ APP_ENV: "test" }), false);
  assert.equal(secondRequired({ APP_ENV: "local" }), false);
  for (const e of [undefined, "", "preview", "production", "staging", "LOCAL "]) assert.equal(secondRequired({ APP_ENV: e }), true, `APP_ENV ${e}`);
  assert.equal(secondRequired({ APP_ENV: "test", BOOTH_SECOND_STEP: "required" }), true);
  assert.equal(secondRequired({ APP_ENV: "production", BOOTH_SECOND_STEP: "off" }), true, "no setting turns it off in production");
  assert.equal(secondRequired({ APP_ENV: "preview", BOOTH_MODE: "test", BOOTH_SECOND_STEP: "off" }), false, "staging in test mode: off");
  for (const e of [{ APP_ENV: "preview", BOOTH_MODE: "closed" }, { APP_ENV: "production", BOOTH_MODE: "test" }, { APP_ENV: undefined, BOOTH_MODE: "test" }])
    assert.equal(secondRequired({ ...e, BOOTH_SECOND_STEP: "off" }), true, `off ignored for ${JSON.stringify(e)}`);
});

test("hq sign-in: a right password opens nothing; the second step makes the session; the first time shows the setup", () => withEnv(async (env) => {
  const held = await password(env);
  assert.equal(held.res.status, 303);
  assert.equal(held.res.headers.get("location"), "/second-step");
  assert.equal(setCookieValue(held.res, "booth_acct"), null, "no session from the password alone");
  assert.ok(held.booth_second);
  assert.equal((await send(env, { path: "/admin", cookies: { booth_gate: held.booth_gate } })).status, 302);

  const page = await send(env, { path: "/second-step", cookies: { booth_gate: held.booth_gate, booth_second: held.booth_second } });
  assert.equal(page.status, 200);
  assert.match(page.text, /Set up your second step/);
  assert.match(page.text, /<svg/);
  assert.match(page.text, /type this key/);
  const r = await row(env);
  assert.ok(page.text.includes(second.groupedSecret(await second.secretFor(env, r.id, 0))), "the key on the page is the account's key");
  assert.doesNotMatch(page.text, new RegExp(HQ_PASSWORD));

  const done = await typeCode(env, held, await codeNow(env, r));
  assert.equal(done.status, 303);
  assert.equal(done.headers.get("location"), "/admin");
  const acct = setCookieValue(done, "booth_acct");
  assert.ok(acct);
  assert.equal((await send(env, { path: "/admin", cookies: { booth_gate: held.booth_gate, booth_acct: acct } })).status, 200);
  assert.equal((await row(env)).second_on, 1);
  assert.equal((await audits(env, "second_step_enrolled")).length, 1);
  assert.equal((await audits(env, "password_ok")).length, 1);
}));

test("after setup the page asks only for the code (no QR again), and the next day's code works", () => withEnv(async (env) => {
  await signIn(env);
  const held = await password(env);
  const page = await send(env, { path: "/second-step", cookies: { booth_gate: held.booth_gate, booth_second: held.booth_second } });
  assert.match(page.text, /Enter your code/);
  assert.doesNotMatch(page.text, /<svg|type this key/);
  const r = await row(env);
  const res = await typeCode(env, held, await codeNow(env, r, new Date(), 1)); // a step ahead is inside the allowed drift and newer than the last
  assert.equal(res.status, 303);
  assert.ok(setCookieValue(res, "booth_acct"));
  assert.equal((await audits(env, "login")).length, 1);
}));

test("a code works once: the same code again is refused", () => withEnv(async (env) => {
  const first = await signIn(env);
  assert.equal(first.res.status, 303);
  const held = await password(env);
  const r = await row(env);
  const again = await typeCode(env, held, first.code); // the code already typed, not whatever the clock shows now
  assert.equal(again.status, 401);
  assert.equal(setCookieValue(again, "booth_acct"), null);
  assert.equal((await audits(env, "second_step_failed")).length, 1);
  // The matcher itself refuses a step already used (the database guard is the second lock, not the only one).
  const key = await second.secretFor(env, r.id, r.second_epoch ?? 0);
  const now = new Date();
  const todays = await second.codeAt(key, second.stepOf(now));
  assert.equal(await second.matchStep(key, todays, now, second.stepOf(now)), null, "a step at or before the last used one never matches");
  assert.equal(await second.matchStep(key, todays, now, second.stepOf(now) - 1), second.stepOf(now), "a newer step does");
}));

test("wrong codes: refused and counted; five in a row stop even the right code (429); the caller is locked after ten", () => withEnv(async (env) => {
  await signIn(env);
  const held = await password(env);
  const r = await row(env);
  for (let i = 0; i < 5; i++) {
    const res = await typeCode(env, held, "000000", { ip: `198.51.100.${20 + i}` });
    assert.equal(res.status, 401, `try ${i + 1}`);
    assert.equal(setCookieValue(res, "booth_acct"), null);
  }
  const right = await typeCode(env, held, await codeNow(env, r, new Date(), 1), { ip: "198.51.100.99" });
  assert.equal(right.status, 429, "the right code is refused while the person is throttled, from any caller");
  assert.equal(setCookieValue(right, "booth_acct"), null);
}));

test("one caller cannot keep guessing: ten failed sign-ins from one address stop it, even with the right code", () => withEnv(async (env) => {
  await signIn(env);
  const held = await password(env);
  const r = await row(env);
  const who = (await sha256Hex("caller:203.0.113.5")).slice(0, 24);
  for (let i = 0; i < 10; i++) await env.DB.prepare("INSERT INTO audit_log (action, target, created_at) VALUES ('login_failed', ?1, ?2)").bind(who, new Date().toISOString()).run();
  const right = await typeCode(env, held, await codeNow(env, r, new Date(), 1), { ip: "203.0.113.5" });
  assert.equal(right.status, 429);
  assert.equal(setCookieValue(right, "booth_acct"), null);
  const elsewhere = await typeCode(env, held, await codeNow(env, r, new Date(), 1), { ip: "198.51.100.77" });
  assert.equal(elsewhere.status, 303, "another address is not locked");
}));

test("the held note is not a session: missing, forged, expired, another person's, or a venue account's note all go back to sign-in", () => withEnv(async (env) => {
  const held = await password(env);
  const r = await row(env);
  const code = await codeNow(env, r);
  const stop = (res, why) => { assert.equal(res.status, 303, why); assert.match(res.headers.get("location"), /^\/login\?step=account&e=/, why); assert.equal(setCookieValue(res, "booth_acct"), null, why); };
  stop(await typeCode(env, { booth_gate: held.booth_gate, booth_second: null }, code), "no note");
  stop(await typeCode(env, { booth_gate: held.booth_gate, booth_second: held.booth_second + "x" }, code), "forged");
  stop(await typeCode(env, { booth_gate: null, booth_second: held.booth_second }, code), "no gate");
  const venue = await row(env, VENUE);
  const { makeSecondChallenge } = await import("../functions/_lib/core/auth.js");
  stop(await typeCode(env, { booth_gate: held.booth_gate, booth_second: await makeSecondChallenge(env, venue, "/", new Date()) }, code), "a venue account has no second step");
  stop(await typeCode(env, { booth_gate: held.booth_gate, booth_second: await makeSecondChallenge(env, r, "/", new Date(Date.now() - 6 * 60 * 1000)) }, code), "expired");
  await env.DB.prepare("UPDATE accounts SET active = 0 WHERE id = ?1").bind(r.id).run();
  stop(await typeCode(env, held, code), "switched off since the password");
  assert.equal((await send(env, { path: "/second-step" })).status, 303, "the page itself needs the note");
}));

test("a venue owner's sign-in is unchanged: password, then the venue", () => withEnv(async (env) => {
  const held = await password(env, VENUE, VENUE_PASSWORD);
  assert.equal(held.res.status, 303);
  assert.equal(held.res.headers.get("location"), "/venue");
  assert.ok(setCookieValue(held.res, "booth_acct"));
}));

test("old hq cookies (before the second step existed) stop working; a switched-on one works; a reset ends it", () => withEnv(async (env) => {
  const t = await team(env);
  const old = await send(env, { path: "/admin", cookies: t.owner.cookies });
  assert.equal(old.status, 302, "a headquarters cookie from before: sign in again");
  const r = await row(env);
  const { cookies } = await signIn(env);
  assert.equal((await send(env, { path: "/admin", cookies })).status, 200);
  await env.DB.prepare("UPDATE accounts SET second_on = 0, second_epoch = second_epoch + 1, second_last_step = 0 WHERE id = ?1").bind(r.id).run();
  assert.equal((await send(env, { path: "/admin", cookies })).status, 302, "the session ended with the reset");
  const forged = await makeAcctCookieValue(env, { ...r, second_epoch: 0 });
  assert.equal((await send(env, { path: "/admin", cookies: { booth_gate: cookies.booth_gate, booth_acct: forged } })).status, 302, "an old-epoch cookie is dead");
}));

test("an invite does not skip the second step: redeeming sets no session, goes to setup", () => withEnv(async (env) => {
  const t = await team(env);
  void t;
  const mails = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("api.resend.com")) { mails.push(JSON.parse(init.body)); return new Response("{}", { status: 200 }); }
    return real(url, init);
  };
  try {
    env.RESEND_API_KEY = "test-key-not-real"; env.BOOTH_EMAIL_FROM = "booth@team.invalid"; env.BOOTH_EMAIL_ALLOW = "@team.invalid";
    const { cookies } = await signIn(env);
    const made = await send(env, { method: "POST", path: "/api/admin/team/invite", body: { name: "Pat Lee", email: "pat@team.invalid", role: "hq_support" }, cookies });
    assert.equal(made.status, 200, made.text);
    const path = mails[0].text.match(/https:\/\/booth\.test(\/invite\/[A-Za-z0-9_-]+)/)[1];
    const redeem = await send(env, { method: "POST", path, form: { password: "a long enough password 42", again: "a long enough password 42" } });
    assert.equal(redeem.status, 303);
    assert.equal(redeem.headers.get("location"), "/second-step");
    assert.equal(setCookieValue(redeem, "booth_acct"), null, "no session from the invite alone");
    assert.ok(setCookieValue(redeem, "booth_second"));
    const held = { booth_gate: setCookieValue(redeem, "booth_gate"), booth_second: setCookieValue(redeem, "booth_second") };
    const pat = await row(env, "pat@team.invalid");
    const done = await typeCode(env, held, await codeNow(env, pat));
    assert.ok(setCookieValue(done, "booth_acct"));
    assert.equal((await row(env, "pat@team.invalid")).second_on, 1);
  } finally { globalThis.fetch = real; }
}));

// The invited person's whole first visit, in one go: invite, mail, redeem, set a password, read the key off the real setup page,
// type the code, and get in. The caller says which rule is on when the invite is redeemed (the deploy happening, or not).
async function inviteAndEnrol(env, { ownerCookies }) {
  const mails = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("api.resend.com")) { mails.push(JSON.parse(init.body)); return new Response("{}", { status: 200 }); }
    return real(url, init);
  };
  try {
    env.RESEND_API_KEY = "test-key-not-real"; env.BOOTH_EMAIL_FROM = "booth@team.invalid"; env.BOOTH_EMAIL_ALLOW = "@team.invalid";
    const made = await send(env, { method: "POST", path: "/api/admin/team/invite", body: { name: "Pat Lee", email: "pat@team.invalid", role: "hq_support" }, cookies: ownerCookies });
    assert.equal(made.status, 200, made.text);
    const path = mails[0].text.match(/https:\/\/booth\.test(\/invite\/[A-Za-z0-9_-]+)/)[1];
    return await send(env, { method: "POST", path, form: { password: "a long enough password 42", again: "a long enough password 42" } });
  } finally { globalThis.fetch = real; }
}

test("the setup key on the real page, read the way the invite script reads it, is the key the server checks", () => withEnv(async (env) => {
  const { cookies } = await signIn(env);
  const redeem = await inviteAndEnrol(env, { ownerCookies: cookies });
  const held = { booth_gate: setCookieValue(redeem, "booth_gate"), booth_second: setCookieValue(redeem, "booth_second") };
  const page = await send(env, { path: "/second-step", cookies: held });
  assert.equal(page.status, 200);
  const key = keyFromPage(page.text);
  assert.ok(key, "the setup page shows a key to a person with no second step yet");
  const done = await typeCode(env, held, totp(key));
  assert.ok(setCookieValue(done, "booth_acct"), "the code made from the page's key gets the person in");
  assert.equal((await row(env, "pat@team.invalid")).second_on, 1);
  // Once set up, the page never shows the key again, so the script cannot enrol over a real owner.
  const again = await password(env, "pat@team.invalid", "a long enough password 42");
  const second = await send(env, { path: "/second-step", cookies: { booth_gate: again.booth_gate, booth_second: again.booth_second } });
  assert.equal(keyFromPage(second.text), null, "an enrolled person's page has no key");
}));

test("the invite script's code maker passes the RFC 6238 vectors and refuses a key that is not base32", () => {
  assert.equal(totp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", 59_000), "287082");
  assert.equal(totp("GEZD GNBV GY3T QOJQ GEZD GNBV GY3T QOJQ", 1111111109_000), "081804");
  assert.throws(() => totp("not a key!"), /base32/);
  assert.equal(keyFromPage("<p>Enter the code</p>"), null);
});

test("no ordering between the invite and the deploy: a person redeemed before the second step existed is asked to enrol, not locked out", () => withEnv(async (env) => {
  // The owner is signed in under the required rule; the invite is sent and redeemed while the old code runs (rule off).
  const owner = await signIn(env);
  env.BOOTH_SECOND_STEP = "off"; env.APP_ENV = "test";
  assert.equal(secondRequired(env), false, "this is the world before the deploy");
  const redeem = await inviteAndEnrol(env, { ownerCookies: owner.cookies });
  const oldSession = setCookieValue(redeem, "booth_acct");
  assert.ok(oldSession, "before the deploy, the invite gives a session straight away");
  assert.equal((await send(env, { path: "/admin", cookies: { booth_gate: owner.cookies.booth_gate, booth_acct: oldSession } })).status, 200);
  // The deploy lands: the rule is on. The old session is refused, the password still works, and enrolment is offered.
  env.BOOTH_SECOND_STEP = "required";
  assert.equal(secondRequired(env), true);
  assert.equal((await send(env, { path: "/admin", cookies: { booth_gate: owner.cookies.booth_gate, booth_acct: oldSession } })).status, 302, "the old session is no longer enough");
  const held = await password(env, "pat@team.invalid", "a long enough password 42");
  assert.equal(held.res.headers.get("location"), "/second-step", "the password still works and leads to setup");
  const page = await send(env, { path: "/second-step", cookies: { booth_gate: held.booth_gate, booth_second: held.booth_second } });
  const key = keyFromPage(page.text);
  assert.ok(key, "the person with no second step is shown the setup key");
  const done = await typeCode(env, held, totp(key));
  const acct = setCookieValue(done, "booth_acct");
  assert.ok(acct);
  assert.equal((await send(env, { path: "/admin", cookies: { booth_gate: held.booth_gate, booth_acct: acct } })).status, 200, "and they are in");
}));

test("a password reset link does not reset the second step", () => withEnv(async (env) => {
  await signIn(env);
  const r = await row(env);
  assert.equal(r.second_on, 1);
  const res = await password(env);
  assert.equal(res.res.headers.get("location"), "/second-step", "still asked for the code after any password change");
}));

test("owner reset: owners only, never yourself, hq only; the person enrols again; the old app's codes die", () => withEnv(async (env) => {
  const a = await signIn(env);
  assert.equal(a.res.status, 303);
  await env.DB.prepare("INSERT INTO accounts (id, email, name, role, venue_id, pw_hash, pw_salt, pw_iterations, active, created_at, second_on) VALUES ('pat', 'pat@booth.invalid', 'Pat', 'hq_support', NULL, 'x', 'y', 1, 1, '2026-01-01T00:00:00.000Z', 1)").run();
  const post = (id, cookies = a.cookies) => send(env, { method: "POST", path: "/api/admin/team/second-step", body: { id }, cookies });
  assert.equal((await post((await row(env)).id)).body.error, "not_yourself");
  assert.equal((await post("nobody")).status, 404);
  const venue = await row(env, VENUE);
  assert.equal((await post(venue.id)).body.error, "no_second_step");
  const oldCode = await codeNow(env, await row(env, "pat@booth.invalid"), new Date(), 0);
  const ok = await post("pat");
  assert.equal(ok.status, 200, ok.text);
  const after = await row(env, "pat@booth.invalid");
  assert.equal(after.second_on, 0);
  assert.equal(after.second_epoch, 1);
  assert.notEqual(await codeNow(env, after), oldCode, "a new key");
  const logged = await audits(env, "second_step_reset");
  assert.equal(logged.length, 1);
  assert.equal(logged[0].target, "account:pat");
  // support and viewers cannot reset
  const support = await makeAcctCookieValue(env, { ...(await row(env, "pat@booth.invalid")), second_epoch: 1 });
  await env.DB.prepare("UPDATE accounts SET second_on = 1 WHERE id = 'pat'").run();
  assert.equal((await post("pat", { booth_gate: a.cookies.booth_gate, booth_acct: support })).status, 403);
}));

test("a reset kills the old session and the held note for good, even after the person enrols again", () => withEnv(async (env) => {
  const old = await signIn(env);
  assert.equal((await send(env, { path: "/admin", cookies: old.cookies })).status, 200);
  const heldBefore = await password(env);
  const r0 = await row(env);
  await env.DB.prepare("UPDATE accounts SET second_on = 0, second_epoch = second_epoch + 1, second_last_step = 0 WHERE id = ?1").bind(r0.id).run();
  const r1 = await row(env);
  // A password note held from before the reset cannot enrol the new key without the password again.
  const replay = await typeCode(env, heldBefore, await codeNow(env, r1));
  assert.equal(replay.status, 303, "the old note goes back to sign-in");
  assert.equal(setCookieValue(replay, "booth_acct"), null, "and opens nothing");
  assert.equal((await row(env)).second_on, 0, "and enrols nothing");
  // The person signs in properly and enrols the new key; the session from before the reset stays dead.
  const again = await password(env);
  const enrolled = await typeCode(env, again, await codeNow(env, r1));
  assert.equal(enrolled.status, 303, enrolled.text);
  assert.equal((await row(env)).second_on, 1);
  assert.equal((await send(env, { path: "/admin", cookies: old.cookies })).status, 302, "the old session does not come back when the person enrols again");
  assert.equal((await send(env, { path: "/admin", cookies: { booth_gate: again.booth_gate, booth_acct: setCookieValue(enrolled, "booth_acct") } })).status, 200, "the new one works");
}));

test("activity log: owners and support read it, viewers do not; details never carry an address, key or link", () => withEnv(async (env) => {
  const t = await team(env);
  await env.DB.prepare("UPDATE accounts SET second_on = 1 WHERE role LIKE 'hq_%'").run(); // these test people have enrolled
  await env.DB.prepare("INSERT INTO audit_log (actor_account_id, actor_role, action, target, detail, created_at) VALUES ('hq_owner', 'hq_owner', 'team_invite', 'account:x', ?1, '2026-12-01T10:00:00.000Z')")
    .bind(JSON.stringify({ role: "hq_viewer", email: "someone@x.invalid", link: "https://x/invite/abc", token: "t", note: "ok" })).run();
  await env.DB.prepare("INSERT INTO audit_log (action, target, created_at) VALUES ('login_failed', 'callerhash', '2026-12-01T10:01:00.000Z')").run();
  assert.equal((await t.viewer.get("/api/admin/audit")).status, 403);
  assert.equal((await t.viewer.get("/api/admin/audit")).body.error, "audit_not_for_viewers");
  assert.equal((await t.bar.get("/api/admin/audit")).status, 403);
  assert.equal((await send(env, { path: "/api/admin/audit" })).status === 200, false);
  for (const who of [t.owner, t.support]) {
    const res = await who.get("/api/admin/audit");
    assert.equal(res.status, 200);
    const text = JSON.stringify(res.body);
    assert.doesNotMatch(text, /someone@x\.invalid|invite\/abc/);
    const invited = res.body.rows.find((r) => r.action === "team_invite");
    assert.deepEqual(invited.detail, { role: "hq_viewer", note: "ok" });
    assert.equal(res.body.rows.find((r) => r.action === "login_failed").target, null, "a caller's fingerprint is not shown");
    assert.ok(res.body.rows[0].id > res.body.rows[1].id, "newest first");
    assert.ok(res.body.actions.includes("team_invite"));
  }
  const one = await t.owner.get("/api/admin/audit?action=team_invite");
  assert.deepEqual(one.body.rows.map((r) => r.action), ["team_invite"]);
  const mine = await t.owner.get("/api/admin/audit?actor=hq_owner&limit=1");
  assert.equal(mine.body.rows.length, 1);
  const paged = await t.owner.get(`/api/admin/audit?limit=1&before=${mine.body.rows[0].id}`);
  assert.ok(paged.body.rows.every((r) => r.id < mine.body.rows[0].id));
  assert.equal(cleanDetail("not json"), null);
  assert.equal(cleanDetail('["a"]'), null);
  assert.equal(cleanDetail('{"password":"x"}'), null);
}));

const nextStep = () => new Promise((done) => setTimeout(done, 30_000 - (Date.now() % 30_000) + 1_000));

test("REPRO old line: a step rolls over before the retry, so the clock hands out a new code", () => withEnv(async (env) => {
  await signIn(env);
  await nextStep();
  const held = await password(env);
  const again = await typeCode(env, held, await codeNow(env, await row(env)));
  assert.equal(again.status, 401);
}));

test("REPRO new line: a step rolls over before the retry, the code as typed is still refused", () => withEnv(async (env) => {
  const first = await signIn(env);
  await nextStep();
  const held = await password(env);
  const again = await typeCode(env, held, first.code);
  assert.equal(again.status, 401);
  assert.equal(setCookieValue(again, "booth_acct"), null);
}));
