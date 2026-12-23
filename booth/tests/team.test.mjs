// The team: invite by email, set your own password, change a role, switch access off. Every caller is treated as lying.
import test from "node:test";
import assert from "node:assert/strict";
import { GATE_PASSWORD, makeEnv, send, setCookieValue } from "./helpers.mjs";
import { team } from "./admin-kit.mjs";
import * as db from "../functions/_lib/team/db.js";
import { BAR, OTHER, song } from "./venue-facts.mjs";

const MAIL = { RESEND_API_KEY: "test-key-not-real", BOOTH_EMAIL_FROM: "booth@team.invalid", BOOTH_EMAIL_ALLOW: "@team.invalid" };
const GOOD = "a long enough password 42";

async function withTeam(fn, extra = MAIL) {
  const { env, dispose } = await makeEnv(extra);
  const real = globalThis.fetch;
  const mails = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("api.resend.com")) { mails.push(JSON.parse(init.body)); return new Response("{}", { status: 200 }); }
    return real(url, init);
  };
  try { await fn(env, await team(env), mails); } finally { globalThis.fetch = real; await dispose(); }
}
const linkOf = (mail) => mail.text.match(/https:\/\/booth\.test(\/invite\/[A-Za-z0-9_-]+)/)[1];
const invite = (t, o = {}) => t.owner.post("/api/admin/team/invite", { name: "Sam Rivera", email: "sam@team.invalid", role: "hq_viewer", ...o });
const accept = (env, path, password = GOOD, again = password) => send(env, { method: "POST", path, form: { password, again } });
const accounts = async (env, email) => (await env.DB.prepare("SELECT * FROM accounts WHERE email = ?1").bind(email).all()).results;
const cookiesOf = (res) => ({ booth_gate: setCookieValue(res, "booth_gate"), booth_acct: setCookieValue(res, "booth_acct") });
const login = async (env, email, password) => {
  const gate = await send(env, { method: "POST", path: "/login", form: { step: "gate", password: GATE_PASSWORD } });
  return send(env, { method: "POST", path: "/login", form: { step: "account", email, password }, cookies: { booth_gate: setCookieValue(gate, "booth_gate") } });
};

test("invite → email → set own password → lands on headquarters; the link works once", () => withTeam(async (env, t, mails) => {
  const made = await invite(t);
  assert.equal(made.status, 200, made.text);
  assert.equal(made.body.link, null, "when the mail went out the link is not in the answer");
  assert.equal(mails.length, 1);
  assert.equal(mails[0].subject, "TEST: you are invited to the booth team");
  assert.deepEqual(mails[0].to, ["sam@team.invalid"]);
  const path = linkOf(mails[0]);

  const page = await send(env, { path }); // no gate password, no cookie: the link is the proof
  assert.equal(page.status, 200);
  assert.match(page.text, /Welcome, Sam Rivera/);
  assert.match(page.text, /type="password"/);

  for (const [pw, again] of [["short", "short"], [GOOD, "a different long password"], ["sam@team.invalid", "sam@team.invalid"]]) {
    const bad = await accept(env, path, pw, again);
    assert.equal(bad.status, 200);
    assert.match(bad.text, /form-error/);
  }
  assert.equal((await accounts(env, "sam@team.invalid")).length, 0, "nothing is made until a good password is sent");

  const ok = await accept(env, path);
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.get("location"), "/admin");
  const cookies = cookiesOf(ok);
  assert.ok(cookies.booth_gate && cookies.booth_acct);
  const [row] = await accounts(env, "sam@team.invalid");
  assert.equal(row.role, "hq_viewer");
  assert.equal(row.venue_id, null);
  assert.equal(row.pw_iterations, 100000);
  assert.notEqual(row.pw_hash, GOOD);
  assert.ok(!JSON.stringify(row).includes(GOOD));
  const me = await send(env, { path: "/api/admin/overview?range=today", cookies });
  assert.equal(me.status, 200, me.text);
  assert.equal(me.body.me.role, "hq_viewer");
  assert.equal((await login(env, "sam@team.invalid", GOOD)).status, 303, "the new password signs in");
  assert.equal((await login(env, "sam@team.invalid", `${GOOD}x`)).headers.get("location").startsWith("/login"), true);

  assert.equal((await accept(env, path, "another long password 77")).status, 410, "second use is refused");
  assert.equal((await send(env, { path })).status, 410);
  assert.equal((await accounts(env, "sam@team.invalid")).length, 1);
}));

test("every dead link looks the same: unknown, malformed, used, cancelled, expired, replaced", () => withTeam(async (env, t, mails) => {
  const make = async (email) => { await invite(t, { email }); return linkOf(mails.at(-1)); };
  const used = await make("a@team.invalid"); await accept(env, used);
  const cancelled = await make("b@team.invalid");
  const pend = await db.listPending(env, new Date().toISOString());
  await t.owner.post("/api/admin/team/cancel", { id: pend.find((p) => p.email === "b@team.invalid").id });
  const expired = await make("c@team.invalid");
  await env.DB.prepare("UPDATE team_invites SET expires_at = '2020-01-01T00:00:00.000Z' WHERE email = 'c@team.invalid'").run();
  const first = await make("d@team.invalid"); const second = await make("d@team.invalid");
  assert.equal((await send(env, { path: second })).status, 200, "the newest link works");
  const answers = [];
  for (const p of [used, cancelled, expired, first, "/invite/" + "A".repeat(43), "/invite/short"]) {
    const g = await send(env, { path: p }); const po = await accept(env, p);
    assert.equal(g.status, 410, p); assert.equal(po.status, 410, p);
    answers.push(g.text);
  }
  assert.equal(new Set(answers).size, 1, "the page never says which kind of dead it is");
  assert.ok(!/team\.invalid/.test(answers[0]), "the page never shows an address to a stranger");
  for (const email of ["b", "c", "d"]) assert.equal((await accounts(env, `${email}@team.invalid`)).length, 0);
}));

test("the link itself is never stored: only its hash; and neither it nor the password reaches the audit log", () => withTeam(async (env, t, mails) => {
  await invite(t);
  const path = linkOf(mails[0]); const token = path.split("/").pop();
  await accept(env, path);
  const dump = JSON.stringify([(await env.DB.prepare("SELECT * FROM team_invites").all()).results, (await env.DB.prepare("SELECT * FROM audit_log").all()).results, (await env.DB.prepare("SELECT * FROM email_log").all()).results]);
  assert.ok(!dump.includes(token));
  assert.ok(!dump.includes(GOOD));
  const logs = JSON.stringify([(await env.DB.prepare("SELECT * FROM audit_log").all()).results, (await env.DB.prepare("SELECT * FROM email_log").all()).results]);
  assert.ok(!logs.includes("sam@team.invalid"), "the address is not in the mail log or audit log");
  const actions = (await env.DB.prepare("SELECT action FROM audit_log WHERE action LIKE 'team_%' OR action = 'invite_accepted'").all()).results.map((r) => r.action);
  assert.deepEqual(actions.sort(), ["invite_accepted", "team_invite"]);
}));

test("only an owner: support, viewer, a bar and a stranger are refused every team route, reads included", () => withTeam(async (env, t) => {
  const calls = [["GET", "/api/admin/team"], ["POST", "/api/admin/team/invite", { name: "X", email: "x@team.invalid", role: "hq_owner" }], ["POST", "/api/admin/team/role", { id: "hq_viewer", role: "hq_owner" }],
    ["POST", "/api/admin/team/access", { id: "hq_viewer", active: false }], ["POST", "/api/admin/team/link", { id: "hq_viewer" }], ["POST", "/api/admin/team/cancel", { id: "inv_x" }]];
  const owners = async () => (await db.listMembers(env)).filter((m) => m.role === "hq_owner").map((m) => m.id).sort();
  const ownersBefore = await owners();
  for (const who of [t.support, t.viewer, t.bar]) {
    for (const [method, path, body] of calls) {
      const r = method === "GET" ? await who.get(path) : await who.post(path, body);
      assert.ok([401, 403].includes(r.status), `${method} ${path} → ${r.status}`);
      assert.ok(!/@booth\.invalid/.test(r.text), "no address in a refusal");
    }
  }
  const gateOnly = { booth_gate: t.owner.cookies.booth_gate };
  assert.ok([401, 403].includes((await send(env, { path: "/api/admin/team", cookies: gateOnly })).status));
  assert.ok([401, 403].includes((await send(env, { path: "/api/admin/team" })).status));
  assert.deepEqual(await owners(), ownersBefore, "nobody became an owner");
  assert.ok((await db.listPending(env, new Date().toISOString())).length === 0, "nothing was invited");
  assert.equal((await send(env, { path: "/api/admin/team", cookies: t.owner.cookies })).status, 200);
}));

test("the owner's list shows members and pending invites, never a link or a password hash", () => withTeam(async (env, t) => {
  await invite(t, { email: "p@team.invalid" });
  const r = await t.owner.get("/api/admin/team");
  assert.equal(r.status, 200);
  assert.ok(r.body.members.length >= 4 && r.body.pending.length === 1 && r.body.venues.length >= 1 && r.body.roles.length === 5);
  assert.ok(r.body.members.every((m) => !("pw_hash" in m) && !("pw_salt" in m)));
  assert.ok(!/invite\/[A-Za-z0-9_-]{20}/.test(r.text) && !/token/.test(r.text));
}));

test("when the email cannot go out the owner is handed the link once; when it did, never", async () => {
  for (const [extra, status] of [[{ BOOTH_EMAIL_ALLOW: "@team.invalid" }, "unconfigured"], [{ ...MAIL, BOOTH_EMAIL_ALLOW: "@other.invalid" }, "team_only"]]) {
    await withTeam(async (env, t, mails) => {
      const r = await invite(t);
      assert.equal(r.status, 200);
      assert.equal(r.body.invite.mail_status, status);
      assert.equal(mails.length, 0);
      assert.match(r.body.link, /^https:\/\/booth\.test\/invite\//);
      assert.equal((await accept(env, new URL(r.body.link).pathname)).status, 303, "the handed link works");
    }, extra);
  }
  await withTeam(async (env, t) => {
    globalThis.fetch = async () => { throw new Error("mail is down"); };
    const r = await invite(t);
    assert.equal(r.body.invite.mail_status, "failed");
    assert.ok(r.body.link, "a mail outage never locks the team out");
  });
});

test("bad input is refused before anything is made", () => withTeam(async (env, t, mails) => {
  const refused = async (o, error) => { const r = await invite(t, o); assert.equal(r.status, 400, JSON.stringify(o)); assert.equal(r.body.error, error); };
  await refused({ email: "not-an-email" }, "bad_email");
  await refused({ email: "a@b" }, "bad_email");
  await refused({ name: "" }, "bad_name");
  await refused({ name: "x".repeat(81) }, "bad_name");
  await refused({ role: "superuser" }, "bad_role");
  await refused({ role: undefined }, "bad_role");
  await refused({ role: "venue_manager" }, "bad_venue");
  await refused({ role: "venue_manager", venue_id: "no-such-bar" }, "bad_venue");
  const dupe = await invite(t, { email: "HQ_OWNER@booth.invalid" });
  assert.equal(dupe.status, 409);
  assert.equal(dupe.body.error, "already_member");
  assert.equal(mails.length, 0);
  assert.equal((await db.listPending(env, new Date().toISOString())).length, 0);
  const hq = await invite(t, { role: "hq_support", venue_id: BAR });
  assert.equal(hq.status, 200);
  assert.equal((await db.listPending(env, new Date().toISOString()))[0].venue_id, null, "an hq role never carries a bar");
}));

test("a bar manager invited to one bar: own bar only, never headquarters, never payouts, URL tampering changes nothing", () => withTeam(async (env, t, mails) => {
  await invite(t, { email: "mgr@team.invalid", name: "Bar Manager", role: "venue_manager", venue_id: BAR });
  const ok = await accept(env, linkOf(mails[0]));
  assert.equal(ok.headers.get("location"), "/venue");
  const c = cookiesOf(ok);
  const [row] = await accounts(env, "mgr@team.invalid");
  assert.equal(row.venue_id, BAR);
  await song(env, { venue_id: OTHER, title: "Other bar secret" });
  const mine = await send(env, { path: "/api/venue/live", cookies: c });
  assert.equal(mine.status, 200, mine.text);
  for (const q of [`?venue=${OTHER}`, `?venue_id=${OTHER}`, `?venue=${OTHER}&venue_id=${OTHER}&booth=booth-sample-2`]) {
    const tampered = await send(env, { path: `/api/venue/live${q}`, cookies: c });
    assert.deepEqual({ ...tampered.body, now: 0 }, { ...mine.body, now: 0 }, q);
  }
  assert.ok(!mine.text.includes("Other bar secret") && !mine.text.includes(OTHER));
  const before = (await env.DB.prepare("SELECT COUNT(*) AS n FROM prices WHERE booth_id IN (SELECT id FROM booths WHERE venue_id = ?1)").bind(OTHER).first()).n;
  const forged = await send(env, { method: "POST", path: "/api/venue/price", body: { venue_id: OTHER, booth: "booth-sample-2", price_cents: 500 }, cookies: c });
  assert.equal(forged.status, 404, forged.text);
  assert.equal(forged.body.error, "unknown_booth");
  const after = (await env.DB.prepare("SELECT COUNT(*) AS n FROM prices WHERE booth_id IN (SELECT id FROM booths WHERE venue_id = ?1)").bind(OTHER).first()).n;
  assert.equal(after, before, "the other bar's price was not touched");
  for (const p of ["/api/admin/overview", "/api/admin/team", "/api/connect", "/api/connect/payout"]) {
    const r = await send(env, { method: p.endsWith("payout") ? "POST" : "GET", path: p, body: p.endsWith("payout") ? {} : undefined, cookies: c });
    assert.ok([401, 403].includes(r.status) || r.status === 303, `${p} → ${r.status}`);
    assert.ok(!r.text.includes("hq_owner@booth.invalid"));
  }
  const admin = await send(env, { path: "/admin", cookies: c });
  assert.notEqual(admin.status, 200, "a bar login never opens headquarters");
}));

test("two people opening one link at once: exactly one account", () => withTeam(async (env, t, mails) => {
  await invite(t);
  const path = linkOf(mails[0]);
  const results = await Promise.all([accept(env, path, "first long password 111"), accept(env, path, "second long password 222")]);
  assert.deepEqual(results.map((r) => r.status).sort(), [303, 410]);
  assert.equal((await accounts(env, "sam@team.invalid")).length, 1);
}));

test("change a role: audited, signs the person's open session out of the old role, never your own, never the last owner", () => withTeam(async (env, t, mails) => {
  await invite(t);
  const c = cookiesOf(await accept(env, linkOf(mails[0])));
  const sam = (await accounts(env, "sam@team.invalid"))[0];
  assert.equal((await send(env, { path: "/api/admin/team", cookies: c })).status, 403);
  const up = await t.owner.post("/api/admin/team/role", { id: sam.id, role: "hq_support" });
  assert.equal(up.status, 200, up.text);
  assert.ok([401, 403].includes((await send(env, { path: "/api/admin/overview", cookies: c })).status), "the old session no longer works");
  const audit = (await env.DB.prepare("SELECT detail FROM audit_log WHERE action = 'team_role'").all()).results;
  assert.equal(audit.length, 1);
  assert.deepEqual([JSON.parse(audit[0].detail).from, JSON.parse(audit[0].detail).to], ["hq_viewer", "hq_support"]);
  assert.equal((await t.owner.post("/api/admin/team/role", { id: "hq_owner", role: "hq_viewer" })).body.error, "not_yourself");
  assert.equal((await t.owner.post("/api/admin/team/role", { id: sam.id, role: "venue_owner" })).body.error, "bad_venue");
  assert.equal((await t.owner.post("/api/admin/team/role", { id: "nobody", role: "hq_viewer" })).status, 404);
  assert.equal((await t.owner.post("/api/admin/team/role", { id: sam.id, role: "root" })).status, 400);
  assert.equal((await accounts(env, "sam@team.invalid"))[0].role, "hq_support");
  // the last active owner can be neither demoted nor switched off, by any route (the seeded placeholder owner is switched off first)
  await env.DB.prepare("UPDATE accounts SET active = 0 WHERE id = 'acct-hq-owner'").run();
  assert.equal(await db.setRole(env, "hq_owner", "hq_viewer", null), false);
  assert.equal(await db.setActive(env, "hq_owner", false), false);
  assert.equal((await t.owner.get("/api/admin/team")).status, 200);
  // with a second owner either can step down, but then the survivor is protected
  assert.equal((await t.owner.post("/api/admin/team/role", { id: sam.id, role: "hq_owner" })).status, 200);
  assert.equal(await db.setRole(env, "hq_owner", "hq_viewer", null), true);
  assert.equal(await db.setActive(env, sam.id, false), false, "the one remaining owner cannot be switched off");
  assert.equal(await db.setRole(env, sam.id, "hq_viewer", null), false);
}));

test("remove access: signed out at the next click, links die, can sign in no more, and can be given back", () => withTeam(async (env, t, mails) => {
  await invite(t);
  const c = cookiesOf(await accept(env, linkOf(mails[0])));
  const sam = (await accounts(env, "sam@team.invalid"))[0];
  assert.equal((await send(env, { path: "/api/admin/overview?range=today", cookies: c })).status, 200);
  const link = await t.owner.post("/api/admin/team/link", { id: sam.id });
  assert.equal(link.status, 200, link.text);
  const resetPath = linkOf(mails.at(-1));
  assert.match(mails.at(-1).subject, /sign-in link/);
  assert.equal((await t.owner.post("/api/admin/team/access", { id: "hq_owner", active: false })).body.error, "not_yourself");
  assert.equal((await t.owner.post("/api/admin/team/access", { id: sam.id, active: "no" })).status, 400);
  assert.equal((await t.owner.post("/api/admin/team/access", { id: sam.id, active: false })).status, 200);
  assert.ok([401, 403].includes((await send(env, { path: "/api/admin/overview?range=today", cookies: c })).status));
  assert.equal((await login(env, "sam@team.invalid", GOOD)).headers.get("location").startsWith("/login"), true);
  assert.equal((await send(env, { path: resetPath })).status, 410, "a waiting link dies with the access");
  assert.equal((await accept(env, resetPath, "brand new long password 9")).status, 410);
  assert.equal((await t.owner.post("/api/admin/team/link", { id: sam.id })).body.error, "access_revoked");
  assert.equal((await t.owner.post("/api/admin/team/access", { id: sam.id, active: true })).status, 200);
  assert.equal((await login(env, "sam@team.invalid", GOOD)).status, 303);
  assert.deepEqual((await env.DB.prepare("SELECT action FROM audit_log WHERE action IN ('team_revoke','team_restore','team_link') ORDER BY id").all()).results.map((r) => r.action), ["team_link", "team_revoke", "team_restore"]);
}));

test("a forgotten password: a new link sets a new one, once, and the old one stops working", () => withTeam(async (env, t, mails) => {
  await invite(t);
  await accept(env, linkOf(mails[0]));
  const sam = (await accounts(env, "sam@team.invalid"))[0];
  await t.owner.post("/api/admin/team/link", { id: sam.id });
  const path = linkOf(mails.at(-1));
  const page = await send(env, { path });
  assert.match(page.text, /Set a new password/);
  const ok = await accept(env, path, "the new long password 55");
  assert.equal(ok.headers.get("location"), "/admin");
  assert.equal((await login(env, "sam@team.invalid", GOOD)).headers.get("location").startsWith("/login"), true, "the old password is gone");
  assert.equal((await login(env, "sam@team.invalid", "the new long password 55")).status, 303);
  assert.equal((await accept(env, path, "yet another long password 6")).status, 410);
  assert.equal((await accounts(env, "sam@team.invalid")).length, 1);
  assert.equal((await accounts(env, "sam@team.invalid"))[0].role, "hq_viewer", "a reset never changes the role");
}));

test("the pending list: a new invite replaces the old link; cancel works once", () => withTeam(async (env, t) => {
  await invite(t); await invite(t);
  const pending = await db.listPending(env, new Date().toISOString());
  assert.equal(pending.length, 1);
  assert.equal((await t.owner.post("/api/admin/team/cancel", { id: pending[0].id })).status, 200);
  assert.equal((await t.owner.post("/api/admin/team/cancel", { id: pending[0].id })).status, 404);
  assert.equal((await t.owner.post("/api/admin/team/cancel", { id: "' OR 1=1 --" })).status, 404);
}));

test("with no mail provider and no secrets configured the invite page refuses everything", () => withTeam(async (env, t, mails) => {
  await invite(t);
  const path = linkOf(mails[0]);
  const broke = { ...env, BOOTH_SESSION_SECRET: "" };
  assert.equal((await send(broke, { path })).status, 410);
  assert.equal((await accounts(env, "sam@team.invalid")).length, 0);
}));
