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
import { tallyCounts } from "../scripts/export.mjs";
import { _resetStateMemo } from "../functions/api/state.js";
import { voterSendBudget } from "../functions/_lib/config.js";
import { addTrack, call, freshIp, makeEnv } from "./helpers.mjs";
import { VERIFY_ENV, stubMail } from "./verify-helpers.mjs";

let env, dispose;
before(async () => { ({ env, dispose } = await makeEnv(VERIFY_ENV)); await addTrack(env, "brian"); });
after(() => dispose());
beforeEach(async () => {
  for (const table of ["email_sends", "email_codes", "like_events", "voters"]) await env.DB.prepare(`DELETE FROM ${table}`).run();
});

const nowS = () => Math.floor(Date.now() / 1000);
const gate = (email, e = env) => call(voters.onRequest, e, { method: "POST", path: "/api/voters", body: { name: "Jane Doe", email, city: "Atlanta" }, ip: freshIp() });
const like = (token) => call(likes.onRequest, env, { method: "POST", path: "/api/likes", token, body: { track: "brian", liked: true } });
// What /api/me says: [code entered, likes waiting for it].
const whoAmI = async (token, e = env) => { const { body } = await call(me.onRequest, e, { token }); return [body.confirmed, body.held]; };
const shown = async () => { _resetStateMemo(); return (await call(state.onRequest, env)).body.tracks.find((t) => t.slug === "brian").likes; };
const ask = (token) => call(confirm.onRequest, env, { method: "POST", path: "/api/voters/confirm", token });
const enter = (token, code, e = env) => call(verify.onRequest, e, { method: "POST", path: "/api/voters/verify", token, body: { code }, ip: freshIp() });
const exported = async () => (await env.DB.prepare("SELECT v.verified, v.verified_at, v.unverified_reason FROM like_events e JOIN voters v ON v.id = e.voter_id").all()).results
  .filter((e) => tallyCounts(e, { party: false })).length;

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
  assert.deepEqual([await shown(), await exported()], [0, 0]);
  assert.deepEqual(await whoAmI(done.body.token), [true, false], "not asked for a second code");
});
