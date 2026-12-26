// The one-time link for the first headquarters account, from an EMPTY database: it works once, for 60 minutes, only while no
// account exists, is written to the activity log, and never carries a password.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { makeEnv, send } from "./helpers.mjs";
import { makeFirstOwnerLink } from "../scripts/first-owner.mjs";

const PASSWORD = "a long first password 42";
const form = { password: PASSWORD, again: PASSWORD };

// Stands in for `wrangler d1 execute`: the same SQL, against the test database. No statement holds a ";\n" of its own.
const runner = (env) => async (sql) => {
  let rows = [];
  for (const statement of sql.split(";\n")) rows = (await env.DB.prepare(statement).all()).results || [];
  return rows;
};
const make = (env, extra = {}) => makeFirstOwnerLink({ where: "staging", email: "first.owner@booth.invalid", name: "First O'Owner", run: runner(env), ...extra });
const path = (link) => new URL(link).pathname;
const count = async (env, sql) => (await env.DB.prepare(sql).first()).n;
const opened = [];
after(async () => { for (const dispose of opened) await dispose(); });
// No account and no other data; the one row a booth database carries is its mode, without which every page answers 503.
const empty = async () => {
  const { env, dispose } = await makeEnv({}, { seed: false });
  opened.push(dispose);
  await env.DB.prepare("INSERT INTO meta (key, value, updated_at) VALUES ('mode', 'test', ?1) ON CONFLICT(key) DO NOTHING").bind(new Date().toISOString()).run();
  return env;
};

test("on an empty database the link makes the first owner, once, and both steps are in the activity log", async () => {
  const env = await empty();
  const made = await make(env);
  assert.equal(made.minutes, 60);
  assert.ok(!JSON.stringify(made).includes(PASSWORD));

  const page = await send(env, { path: path(made.link) });
  assert.equal(page.status, 200);
  assert.match(page.text, /Create my account/);

  const done = await send(env, { method: "POST", path: path(made.link), form });
  assert.equal(done.status, 303);
  const owner = await env.DB.prepare("SELECT email, name, role, active FROM accounts").all();
  assert.deepEqual(owner.results, [{ email: "first.owner@booth.invalid", name: "First O'Owner", role: "hq_owner", active: 1 }]);
  const log = (await env.DB.prepare("SELECT action FROM audit_log ORDER BY id").all()).results.map((r) => r.action);
  assert.deepEqual(log.filter((a) => a.startsWith("first_owner")), ["first_owner_link_made", "first_owner_created"]);
  const stored = JSON.stringify([
    (await env.DB.prepare("SELECT * FROM first_owner_links").all()).results,
    (await env.DB.prepare("SELECT * FROM audit_log").all()).results,
  ]);
  assert.ok(!stored.includes(path(made.link).split("/").pop()), "the link itself is never stored, only its hash");

  assert.equal((await send(env, { method: "POST", path: path(made.link), form })).status, 410, "a second press makes nothing");
  assert.equal(await count(env, "SELECT COUNT(*) AS n FROM accounts"), 1);
});

test("an account already there: no link is made, and a link made earlier is dead", async () => {
  const env = await empty();
  const early = await make(env);
  await env.DB.prepare("INSERT INTO accounts (id, email, name, role, venue_id, pw_hash, pw_salt, pw_iterations, active, created_at) VALUES ('acct_x', 'x@booth.invalid', 'X', 'hq_viewer', NULL, 'h', 's', 1, 0, '2026-01-01T00:00:00.000Z')").run();
  assert.equal((await make(env)).error, "account_exists", "even a switched-off viewer counts");
  assert.equal((await send(env, { path: path(early.link) })).status, 410);
  assert.equal((await send(env, { method: "POST", path: path(early.link), form })).status, 410);
  assert.equal(await count(env, "SELECT COUNT(*) AS n FROM accounts"), 1);
});

test("the link ends after 60 minutes, and a new link cancels the old one", async () => {
  const env = await empty();
  const old = await make(env, { now: new Date(Date.now() - 61 * 60_000) });
  assert.equal((await send(env, { path: path(old.link) })).status, 410);
  assert.equal((await send(env, { method: "POST", path: path(old.link), form })).status, 410);

  const nearly = await make(env, { now: new Date(Date.now() - 59 * 60_000) });
  assert.equal((await send(env, { path: path(nearly.link) })).status, 200);
  const newer = await make(env);
  assert.equal((await send(env, { path: path(nearly.link) })).status, 410);
  assert.equal((await send(env, { path: path(newer.link) })).status, 200);
});

test("a database that cannot be read gives no link; a wrong token or weak password makes no account", async () => {
  const env = await empty();
  assert.equal((await make(env, { run: async () => { throw new Error("no network"); } })).error, "database_unreadable");
  assert.equal((await make(env, { run: async () => [] })).error, "not_made");
  assert.equal((await make(env, { where: "elsewhere" })).error, "bad_where");
  assert.equal((await make(env, { email: "not an email" })).error, "bad_email");

  const made = await make(env);
  assert.equal((await send(env, { path: `/first-owner/${"A".repeat(43)}` })).status, 410);
  const weak = await send(env, { method: "POST", path: path(made.link), form: { password: "short", again: "short" } });
  assert.equal(weak.status, 200);
  assert.equal(await count(env, "SELECT COUNT(*) AS n FROM accounts"), 0);
});
