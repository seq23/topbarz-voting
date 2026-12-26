// The master password (owner's ruling, 25 Dec 2026): one password that opens the door and any active account, everywhere, with no
// second step. Unset, short or changed, it opens nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { makeEnv, send, setCookieValue, GATE_PASSWORD, HQ_PASSWORD } from "./helpers.mjs";

const HQ = "hq-owner@booth.invalid";
const VENUE = "venue-owner@booth.invalid";
const MASTER = "test-master-value";
const door = async (env, password) => setCookieValue(await send(env, { method: "POST", path: "/login", form: { step: "gate", password } }), "booth_gate");
const signIn = (env, booth_gate, email, password) => send(env, { method: "POST", path: "/login", form: { step: "account", email, password }, cookies: { booth_gate } });
const logins = async (env) => (await env.DB.prepare("SELECT detail FROM audit_log WHERE action = 'login' ORDER BY id").all()).results.map((r) => r.detail || "");

test("the master password opens the door, headquarters and the bar owner's page, even where the second step is required", async () => {
  const { env, dispose } = await makeEnv({ BOOTH_MASTER_PASSWORD: MASTER, BOOTH_SECOND_STEP: "required" });
  try {
    const booth_gate = await door(env, MASTER);
    assert.ok(booth_gate, "the door opens");
    for (const [email, page] of [[HQ, "/admin"], [VENUE, "/venue"]]) {
      const res = await signIn(env, booth_gate, email, MASTER);
      assert.equal(res.headers.get("location"), page);
      const booth_acct = setCookieValue(res, "booth_acct");
      assert.equal((await send(env, { path: page, cookies: { booth_gate, booth_acct } })).status, 200);
    }
    const rows = await logins(env);
    assert.equal(rows.length, 2);
    for (const d of rows) { assert.match(d, /"master":true/); assert.ok(!d.includes(MASTER)); }
    // A person's own password still goes to the second step.
    assert.match((await signIn(env, booth_gate, HQ, HQ_PASSWORD)).headers.get("location"), /^\/second-step/);
  } finally { await dispose(); }
});

test("a wrong, unset or short master, an unknown email and a switched-off account open nothing", async () => {
  const { env, dispose } = await makeEnv({ BOOTH_MASTER_PASSWORD: MASTER });
  try {
    const booth_gate = await door(env, GATE_PASSWORD);
    const refused = async (e, email, password, why) => assert.match((await signIn(e, booth_gate, email, password)).headers.get("location"), /e=wrong/, why);
    await refused(env, HQ, `${MASTER}x`, "wrong");
    await refused(env, "nobody@booth.invalid", MASTER, "unknown email");
    await refused({ ...env, BOOTH_MASTER_PASSWORD: undefined }, HQ, "undefined", "unset");
    await refused({ ...env, BOOTH_MASTER_PASSWORD: "short" }, HQ, "short", "short");
    assert.equal(await door({ ...env, BOOTH_MASTER_PASSWORD: "short" }, "short"), null);
    await env.DB.prepare("UPDATE accounts SET active = 0 WHERE email = ?1").bind(HQ).run();
    await refused(env, HQ, MASTER, "switched off");
  } finally { await dispose(); }
});

test("changing the master password ends the sessions it opened", async () => {
  const { env, dispose } = await makeEnv({ BOOTH_MASTER_PASSWORD: MASTER });
  try {
    const booth_gate = await door(env, GATE_PASSWORD);
    const booth_acct = setCookieValue(await signIn(env, booth_gate, HQ, MASTER), "booth_acct");
    const open = async (e) => (await send(e, { path: "/admin", cookies: { booth_gate, booth_acct } })).status === 200;
    assert.equal(await open(env), true);
    assert.equal(await open({ ...env, BOOTH_MASTER_PASSWORD: "another-master-value" }), false);
    assert.equal(await open({ ...env, BOOTH_MASTER_PASSWORD: undefined }), false);
  } finally { await dispose(); }
});

test("ten wrong tries lock the caller out for the master password too", async () => {
  const { env, dispose } = await makeEnv({ BOOTH_MASTER_PASSWORD: MASTER });
  try {
    for (let i = 0; i < 10; i++) await door(env, `guess-number-${i}`);
    const res = await send(env, { method: "POST", path: "/login", form: { step: "gate", password: MASTER } });
    assert.match(res.headers.get("location"), /e=locked/);
  } finally { await dispose(); }
});
