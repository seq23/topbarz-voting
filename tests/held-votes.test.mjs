// Outside the holiday party, a like from a voter let in without a code is kept, and counted once that
// voter enters their email's code. Everyone else counts as before. Resend and DNS are stubs.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import * as likes from "../functions/api/likes.js";
import * as me from "../functions/api/me.js";
import * as state from "../functions/api/state.js";
import * as voters from "../functions/api/voters.js";
import * as confirm from "../functions/api/voters/confirm.js";
import * as verify from "../functions/api/voters/verify.js";
import { siteVoting, tallyCounts } from "../scripts/export.mjs";
import { _resetStateMemo } from "../functions/api/state.js";
import { VERIFICATION, voterSendBudget } from "../functions/_lib/config.js";
import { addTrack, call, freshIp, makeEnv } from "./helpers.mjs";
import { VERIFY_ENV, stubMail } from "./verify-helpers.mjs";

let env, dispose;
before(async () => { ({ env, dispose } = await makeEnv(VERIFY_ENV)); await addTrack(env, "brian"); });
after(() => dispose());
beforeEach(async () => {
  for (const table of ["email_sends", "email_codes", "like_events", "voters", "rate_limits"]) await env.DB.prepare(`DELETE FROM ${table}`).run();
});

const nowS = () => Math.floor(Date.now() / 1000);
const gate = (email, e = env, ip = freshIp()) => call(voters.onRequest, e, { method: "POST", path: "/api/voters", body: { name: "Jane Doe", email, city: "Atlanta" }, ip });
const like = (token) => call(likes.onRequest, env, { method: "POST", path: "/api/likes", token, body: { track: "brian", liked: true } });
// What /api/me says: [code entered, likes waiting for it].
const whoAmI = async (token, e = env) => { const { body } = await call(me.onRequest, e, { token }); return [body.confirmed, body.held]; };
const siteState = async (e = env) => { _resetStateMemo(); return (await call(state.onRequest, e)).body; };
const shown = async (e = env) => (await siteState(e)).tracks.find((t) => t.slug === "brian").likes;
const ask = (token, e = env, ip = freshIp()) => call(confirm.onRequest, e, { method: "POST", path: "/api/voters/confirm", token, ip });
const enter = (token, code, e = env) => call(verify.onRequest, e, { method: "POST", path: "/api/voters/verify", token, body: { code }, ip: freshIp() });
// The export counts with what the site says (scripts/export.mjs, siteVoting).
const exported = async (e = env) => {
  const body = await siteState(e);
  const site = await siteVoting("https://site.example", async () => ({ ok: true, json: async () => body }));
  const rows = (await env.DB.prepare("SELECT v.verified, v.verified_at, v.unverified_reason FROM like_events e JOIN voters v ON v.id = e.voter_id").all()).results;
  return rows.filter((r) => tallyCounts(r, { party: false, ...site })).length;
};

// Today's codes are all used up, so the next voter is let in without one.
async function spendBudget() {
  await env.DB.prepare("INSERT INTO voters (id, name, email, email_key, city, created_at) VALUES (9000, 'Filler', 'filler@example.com', 'filler@example.com', 'X', '2026-10-01T00:00:00.000Z')").run();
  for (let i = 0; i < voterSendBudget(env); i++) await env.DB.prepare("INSERT INTO email_sends (voter_id, sent_at) VALUES (9000, ?1)").bind(nowS() - 3 * 3600).run();
}
const freeBudget = () => env.DB.prepare("DELETE FROM email_sends").run();

for (const reason of ["mail_budget", "mail_error"]) {
  test(`let in without a code (${reason}): the like is kept, waits, then counts once`, async (t) => {
    const mail = stubMail(t);
    if (reason === "mail_budget") await spendBudget();
    else mail.resend = () => new Response("down", { status: 500 });
    const letIn = await gate(`late.${reason}@example.com`);
    assert.deepEqual([letIn.status, letIn.body.verification, letIn.body.reason], [200, "skipped", reason]);
    const { token } = letIn.body;

    const first = await like(token);
    assert.deepEqual([first.status, first.body.liked, first.body.likes], [200, true, 0], "kept, not counted yet");
    assert.deepEqual([await shown(), await exported()], [0, 0], "the page and the export agree");
    assert.deepEqual(await whoAmI(token), [false, true], "the page asks them to confirm");

    await freeBudget();
    mail.resend = () => new Response('{"id":"stub"}', { status: 200 });
    assert.equal((await ask(token)).body.verification, "code_sent");
    assert.equal((await ask(token)).body.sent, false, "a second tap sends nothing");
    const done = await enter(token, mail.sent.at(-1).code);
    assert.equal(done.body.verification, "verified", done.text);
    assert.deepEqual([await shown(), await exported(), await whoAmI(done.body.token)], [1, 1, [true, false]]);
    assert.equal((await like(done.body.token)).body.likes, 1, "tapping like again adds nothing");
  });
}

for (const reason of ["verification_off", "before_verification"]) {
  test(`a voter saved as ${reason} counts as before and is not asked to confirm`, async () => {
    const off = await gate(`old.${reason}@example.com`, { ...env, EMAIL_VERIFICATION: "off" });
    await env.DB.prepare("UPDATE voters SET unverified_reason = ?1").bind(reason).run();
    assert.equal((await like(off.body.token)).body.likes, 1);
    assert.deepEqual([await shown(), await exported(), await whoAmI(off.body.token)], [1, 1, [false, false]]);
    assert.deepEqual(await whoAmI(off.body.token, { ...env, HOLIDAY_EVENT: "on" }), [false, false], "the party's rule is unchanged: no code, not confirmed");
  });
}

test("a code entered after voting has closed adds no vote", async (t) => {
  const mail = stubMail(t);
  await spendBudget();
  const { token } = (await gate("after.close@example.com")).body;
  await like(token);
  await freeBudget();
  await ask(token);
  const closed = { ...env, VOTING_ENDS_AT: new Date(Date.now() - 1000).toISOString() };
  const done = await enter(token, mail.sent.at(-1).code, closed);
  assert.equal(done.body.verification, "verified", done.text);
  assert.deepEqual([await shown(closed), await exported(closed)], [0, 0]);
  assert.deepEqual(await whoAmI(done.body.token), [true, false], "not asked for a second code");
  // Voting is reopened with a later end: the code was entered before it, so the like counts.
  const reopened = { ...env, VOTING_ENDS_AT: new Date(Date.now() + 3600e3).toISOString() };
  assert.deepEqual([await shown(reopened), await exported(reopened)], [1, 1]);
});

for (const [name, off] of [["switched off", { EMAIL_VERIFICATION: "off" }], ["without its mail key", { RESEND_API_KEY: undefined }]]) {
  test(`codes ${name}: a waiting like counts, nobody is left unable to confirm`, async (t) => {
    stubMail(t);
    await spendBudget();
    const { token } = (await gate(`outage.${name.length}@example.com`)).body;
    await like(token);
    const down = { ...env, ...off };
    assert.deepEqual([await shown(down), await exported(down), await whoAmI(token, down)], [1, 1, [false, false]]);
    assert.equal((await call(likes.onRequest, down, { method: "POST", path: "/api/likes", token, body: { track: "brian", liked: true } })).body.likes, 1);
    assert.deepEqual([await shown(), await whoAmI(token)], [0, [false, true]], "codes back on: it waits again");
  });
}

test("the export stops when the site's answer cannot be read", async () => {
  const answers = [
    async () => { throw new Error("offline"); },
    async () => ({ ok: false, json: async () => ({ verification: { available: true }, voting_ends_at: null }) }),
    async () => ({ ok: true, json: async () => ({ voting_ends_at: null }) }),
    async () => ({ ok: true, json: async () => ({ verification: { available: true } }) }),
    async () => ({ ok: true, json: async () => { throw new Error("not JSON"); } }),
  ];
  for (const get of answers) await assert.rejects(siteVoting("https://site.example", get), /could not read/);
});

const share = VERIFICATION.sendsPerAddressPerDay;
const venue = "198.51.100.77";
const signUps = async (n, e, tag) => {
  const out = [];
  for (let i = 0; i < n; i++) out.push((await gate(`${tag}.${i}@example.com`, e, venue)).body);
  return out;
};

test("one address takes only its share of the day's codes, and everyone there can still sign in and vote", async (t) => {
  stubMail(t);
  const answers = await signUps(share + 2, env, "venue");
  assert.deepEqual(answers.map((a) => a.verification), [...Array(share).fill("code_sent"), "skipped", "skipped"]);
  const { token } = answers.at(-1);
  assert.equal((await like(token)).status, 200);
  assert.equal((await ask(token, env, venue)).status, 503, "no way round through Confirm my email");
  assert.equal((await ask(token)).body.verification, "code_sent", "from another connection they confirm now");
  assert.equal((await gate("elsewhere@example.com")).body.verification, "code_sent", "other addresses still get codes");
});

test("during the holiday party a shared address is not held to a share", async (t) => {
  stubMail(t);
  const party = { ...env, HOLIDAY_EVENT: "on" };
  const answers = await signUps(share + 2, party, "party");
  assert.deepEqual(answers.map((a) => a.verification), Array(share + 2).fill("code_sent"));
});

test("a code the mail service refused does not count against the address", async (t) => {
  const mail = stubMail(t);
  mail.resend = () => new Response("no", { status: 422 });
  await signUps(share, env, "refused");
  mail.resend = () => new Response('{"id":"stub"}', { status: 200 });
  assert.equal((await gate("after.refused@example.com", env, venue)).body.verification, "code_sent");
});
